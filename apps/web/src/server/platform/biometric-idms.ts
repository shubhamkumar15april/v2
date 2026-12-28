import "server-only";
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { Problem, invalid } from "../domain/problem";
import { secret } from "./crypto";
import {
  assertSafeOutboundTarget,
  isNonPublicIp,
  isPermittedPrivateLanAddress,
  readBoundedJsonResponse,
  redactUpstreamMessage,
} from "./outbound-security";

export interface IdmsConnectionConfig {
  baseUrl: string;
  apiKey: string;
  allowLanHttp?: boolean;
  /** How long a call may take; ten seconds when left out. */
  timeoutMs?: number;
}

export interface IdmsDeviceRecord {
  DeviceID: number;
  SerialNumber: string;
  DeviceName: string;
  DeviceIP: string | null;
  LastConnected: string | null;
  LastLog: string | null;
  UserCount: number;
  FaceCount: number;
  FingerCount: number;
  Status: string;
}

export interface IdmsCommandRecord {
  CommandId: number;
  SerialNumber: string;
  TransferToDevice: string | null;
  DeviceName: string | null;
  Executed: boolean;
  CreatedOn: string | null;
  ExecutedOn: string | null;
  QueryResult: string | null;
  CommandData: string | null;
  Priority: number;
  UserID: string | null;
}

export interface IdmsPunchRecord {
  UserID: string;
  PunchTime: string;
  InsertedOn: string | null;
  DeviceID: string;
  DeviceName: string | null;
  InOutMode: string | null;
  VerifyMode: string | null;
}

export interface IdmsUserRecord {
  RowID?: number;
  Name: string;
  UserID: string;
  DeviceID: string;
  TimeZoneID?: number;
  AccesstimeFrom?: string | null;
  AccesstimeTo?: string | null;
  UpdatedOn?: string | null;
  FaceTemplate?: string | null;
}

interface IdmsEnvelope<T> {
  Success?: boolean;
  Message?: string;
  Data?: T;
}

function derivedCipherKey(): Buffer {
  return createHmac("sha256", Buffer.from(secret(), "base64url")).update("forge:m5:biometric-idms-key:v1").digest();
}

export function encryptApiKey(plaintext: string, aad?: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", derivedCipherKey(), iv);
  if (aad) {
    cipher.setAAD(Buffer.from(aad, "utf8"));
  }
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const prefix = aad ? "frg_bio2" : "frg_bio1";
  return `${prefix}.${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptApiKey(ciphertext: string, aad?: string): string {
  const [prefix, ivB64, tagB64, dataB64, extra] = ciphertext.split(".");
  if ((prefix !== "frg_bio1" && prefix !== "frg_bio2") || !ivB64 || !tagB64 || !dataB64 || extra) {
    throw new Error("Invalid encrypted biometric connector credential.");
  }
  if (prefix === "frg_bio2" && !aad) {
    throw new Error("Biometric credential context is required for decryption.");
  }
  const decipher = createDecipheriv("aes-256-gcm", derivedCipherKey(), Buffer.from(ivB64, "base64url"));
  if (prefix === "frg_bio2" && aad) {
    decipher.setAAD(Buffer.from(aad, "utf8"));
  }
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(dataB64, "base64url")), decipher.final()]);
  return decrypted.toString("utf8");
}

export function maskApiKey(plaintext: string): string {
  const trimmed = plaintext.trim();
  if (trimmed.length <= 4) return "••••";
  return `••••${trimmed.slice(-4)}`;
}

export function normalizeIdmsBaseUrl(rawUrl: string, allowLanHttp = false): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    invalid("Enter a valid TimeWatch iDMS endpoint URL (e.g. https://idms.yourgym.com or http://192.168.1.66:8001).");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    invalid("Biometric gateway URL must not contain embedded credentials, query strings, or fragments.");
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    host === "metadata.google.internal" ||
    host === "metadata" ||
    host.endsWith(".internal") ||
    host.endsWith(".arpa") ||
    host.endsWith(".nip.io") ||
    host.endsWith(".sslip.io")
  ) {
    invalid("Blocked internal or metadata host in biometric gateway URL.");
  }
  if (isNonPublicIp(host)) {
    if (!allowLanHttp || !isPermittedPrivateLanAddress(host)) {
      invalid("Blocked private, loopback, or link-local IP address in biometric gateway URL.");
    }
  }
  if (parsed.protocol === "https:") {
    // HTTPS public tunnel / reverse proxy endpoints
  } else if (parsed.protocol === "http:") {
    if (!allowLanHttp || !isPermittedPrivateLanAddress(host)) {
      invalid("Plaintext HTTP requires enabling the private LAN gateway override with an RFC-1918 LAN address.");
    }
  } else {
    invalid("Biometric gateway URL must use HTTPS (or HTTP with LAN override enabled).");
  }

  // Strip trailing slashes and an optional trailing /TimeWatchAPI so endpoint joining never double-prefixes.
  const cleanedPath = parsed.pathname.replace(/\/+$/, "").replace(/\/TimeWatchAPI$/i, "");
  return `${parsed.origin}${cleanedPath}`;
}

async function callIdms<T>(
  config: IdmsConnectionConfig,
  operation: string,
  payload: Record<string, unknown>,
): Promise<{ message: string; data: T }> {
  const allowLan = Boolean(config.allowLanHttp);
  const base = normalizeIdmsBaseUrl(config.baseUrl, allowLan);
  const url = `${base}/TimeWatchAPI/${operation}`;
  await assertSafeOutboundTarget(url, allowLan);
  const signal =
    typeof AbortSignal !== "undefined" && "timeout" in AbortSignal
      ? AbortSignal.timeout(config.timeoutMs ?? 10_000)
      : undefined;

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Api-Key": config.apiKey,
      },
      body: JSON.stringify(payload),
      redirect: "error",
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    if (err instanceof Problem) throw err;
    throw new Problem(
      502,
      "biometric-gateway-unreachable",
      "Could not reach the biometric gateway. Verify the gateway URL, tunnel, and device bridge availability.",
    );
  }

  let parsed: IdmsEnvelope<T> | null = null;
  try {
    parsed = await readBoundedJsonResponse<IdmsEnvelope<T>>(response, 2 * 1024 * 1024);
  } catch (err) {
    if (err instanceof Problem) throw err;
    throw new Problem(
      502,
      "biometric-gateway-error",
      `Biometric gateway returned an unreadable response (HTTP ${response.status}).`,
    );
  }

  if (!response.ok || parsed?.Success === false) {
    const rawMsg =
      typeof parsed?.Message === "string" && parsed.Message.trim()
        ? parsed.Message.trim()
        : `Biometric gateway rejected ${operation} (HTTP ${response.status}).`;
    const safeMsg = redactUpstreamMessage(rawMsg, [config.apiKey]);
    throw new Problem(
      response.status === 401 || response.status === 403 ? 502 : 422,
      "biometric-gateway-rejected",
      safeMsg,
    );
  }

  return {
    message: typeof parsed?.Message === "string" ? parsed.Message : "OK",
    data: (parsed?.Data as T) ?? ([] as unknown as T),
  };
}

export async function idmsGetDeviceList(config: IdmsConnectionConfig, serialNumber?: string | null) {
  const res = await callIdms<IdmsDeviceRecord[]>(config, "GetDeviceList", {
    ...(serialNumber ? { SerialNumber: serialNumber } : {}),
  });
  return { message: res.message, devices: Array.isArray(res.data) ? res.data : [] };
}

export async function idmsSyncTime(config: IdmsConnectionConfig, deviceList: string[]) {
  if (deviceList.length === 0) invalid("At least one device serial number is required.");
  return callIdms<string | unknown>(config, "SyncTime", { DeviceList: deviceList });
}

export async function idmsPullLogs(
  config: IdmsConnectionConfig,
  input: { deviceList: string[]; fromDate?: string | null; toDate?: string | null },
) {
  if (input.deviceList.length === 0) invalid("At least one device serial number is required.");
  return callIdms<string | unknown>(config, "PullLogs", {
    DeviceList: input.deviceList,
    ...(input.fromDate ? { FromDate: input.fromDate } : {}),
    ...(input.toDate ? { ToDate: input.toDate } : {}),
  });
}

export async function idmsGetCommands(
  config: IdmsConnectionConfig,
  input: { executed: boolean; transferToDevice?: string | null },
) {
  const res = await callIdms<IdmsCommandRecord[]>(config, "GetCommands", {
    Executed: input.executed ? "true" : "false",
    ...(input.transferToDevice ? { TransferToDevice: input.transferToDevice } : {}),
  });
  return { message: res.message, commands: Array.isArray(res.data) ? res.data : [] };
}

export async function idmsGetUserDetails(
  config: IdmsConnectionConfig,
  input: { userId?: string | null; deviceId?: string | null },
) {
  if (!input.userId && !input.deviceId) {
    invalid("Provide either UserID or DeviceID when querying TimeWatch iDMS users.");
  }
  const res = await callIdms<IdmsUserRecord[]>(config, "GetUserDetails", {
    UserID: input.userId ?? "",
    DeviceID: input.deviceId ?? "",
  });
  return { message: res.message, users: Array.isArray(res.data) ? res.data : [] };
}

export async function idmsAddUser(
  config: IdmsConnectionConfig,
  input: {
    userId: string;
    name: string;
    deviceId: string;
    accesstimeFrom?: string | null;
    accesstimeTo?: string | null;
    card?: string | null;
  },
) {
  return callIdms<string | unknown>(config, "AddUser", {
    UserID: input.userId,
    Name: input.name,
    DeviceID: input.deviceId,
    ...(input.accesstimeFrom ? { AccesstimeFrom: input.accesstimeFrom } : {}),
    ...(input.accesstimeTo ? { AccesstimeTo: input.accesstimeTo } : {}),
    ...(input.card ? { Card: input.card } : {}),
  });
}

export async function idmsDeleteUser(config: IdmsConnectionConfig, input: { userId: string; deviceId: string }) {
  return callIdms<string | unknown>(config, "DeleteUser", {
    UserID: input.userId,
    DeviceID: input.deviceId,
  });
}

export async function idmsGetPunchData(
  config: IdmsConnectionConfig,
  input: { fromDate: string; toDate: string; deviceId?: string | null; userId?: string | null },
) {
  const res = await callIdms<IdmsPunchRecord[]>(config, "GetPunchData", {
    FromDate: input.fromDate,
    ToDate: input.toDate,
    ...(input.deviceId ? { DeviceID: input.deviceId } : {}),
    ...(input.userId ? { UserID: input.userId } : {}),
  });
  return { message: res.message, punches: Array.isArray(res.data) ? res.data : [] };
}
