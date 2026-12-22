// Biometric gateway API (TimeWatch iDMS): connector, devices, command queue, member mappings and punches.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

type Schemas = components["schemas"];
export type BiometricConnector = Schemas["BiometricConnectorDto"];
export type BiometricDevice = Schemas["BiometricDeviceDto"];
export type BiometricState = Schemas["BiometricStateDto"];
export type BiometricMapping = Schemas["BiometricMappingDto"];
export type BiometricPunch = Schemas["BiometricPunchDto"];
export type BiometricDeviceUser = Schemas["BiometricDeviceUserDto"];
export type BiometricIngestSummary = Schemas["BiometricIngestSummaryDto"];
export type PunchStatusFilter = "needs_review" | "admitted" | "all";
export type PunchResolution = "assign_and_admit" | "admit_override" | "dismiss";

/** A row of the iDMS command queue, passed through as the vendor returns it. */
export interface BiometricCommand {
  CommandId: number;
  SerialNumber: string;
  TransferToDevice: string | null;
  DeviceName: string | null;
  Executed: boolean;
  CreatedOn: string | null;
  ExecutedOn: string | null;
  CommandData: string | null;
  UserID: string | null;
}

export interface ConnectorInput {
  baseUrl: string;
  apiKey: string | null;
  allowLanHttp: boolean;
  enabled: boolean;
}

export interface EnrollInput {
  memberId: string;
  serial: string;
  externalUserId?: string;
  cardNumber?: string;
}

const base = "/api/v1/integrations/biometrics";
const devicePath = (serial: string) => `${base}/devices/${encodeURIComponent(serial)}`;
const mappingPath = (id: string) => `${base}/mappings/${encodeURIComponent(id)}`;

export async function getBiometricState(apiFetch: ApiFetch): Promise<BiometricState> {
  const { data } = await apiFetch<BiometricState>(base);
  return data;
}

export async function saveBiometricConnector(apiFetch: ApiFetch, input: ConnectorInput): Promise<BiometricState> {
  const { data } = await apiFetch<BiometricState>(base, { method: "PUT", body: input });
  return data;
}

export async function syncBiometricDevices(apiFetch: ApiFetch): Promise<Schemas["BiometricDevicesSyncedDto"]> {
  const { data } = await apiFetch<Schemas["BiometricDevicesSyncedDto"]>(`${base}/devices/sync`, { method: "POST" });
  return data;
}

export async function syncDeviceTime(apiFetch: ApiFetch, serial: string): Promise<string> {
  const { data } = await apiFetch<Schemas["BiometricDeviceMessageDto"]>(`${devicePath(serial)}/commands`, {
    method: "POST",
    body: { command: "sync-time" },
  });
  return data.message;
}

export async function pullDeviceLogs(apiFetch: ApiFetch, serial: string): Promise<string> {
  const { data } = await apiFetch<Schemas["BiometricDeviceMessageDto"]>(`${devicePath(serial)}/commands`, {
    method: "POST",
    body: { command: "pull-logs" },
  });
  return data.message;
}

export async function setDeviceRevoked(apiFetch: ApiFetch, serial: string, revoked: boolean): Promise<void> {
  await apiFetch(`${devicePath(serial)}/status`, {
    method: "PUT",
    body: revoked ? { status: "revoked", reason: "Revoked by Owner in Settings" } : { status: "active" },
  });
}

export async function listBiometricCommands(apiFetch: ApiFetch, executed: boolean): Promise<BiometricCommand[]> {
  const { data } = await apiFetch<{ items: BiometricCommand[] }>(`${base}/commands?executed=${String(executed)}`);
  return data.items;
}

export async function listBiometricMappings(apiFetch: ApiFetch): Promise<BiometricMapping[]> {
  const { data } = await apiFetch<Schemas["BiometricMappingListDto"]>(`${base}/mappings`);
  return data.items;
}

export async function enrollBiometricMember(
  apiFetch: ApiFetch,
  input: EnrollInput,
): Promise<Schemas["BiometricMappingEnrolledDto"]> {
  const { data } = await apiFetch<Schemas["BiometricMappingEnrolledDto"]>(`${base}/mappings`, {
    method: "POST",
    body: input,
  });
  return data;
}

export async function resyncBiometricMapping(apiFetch: ApiFetch, mappingId: string): Promise<BiometricMapping> {
  const { data } = await apiFetch<Schemas["BiometricMappingSavedDto"]>(`${mappingPath(mappingId)}/resync`, {
    method: "POST",
  });
  return data.mapping;
}

/** Deletes the user on the device, then the mapping; `force` drops the mapping even when the device is unreachable. */
export async function removeBiometricMapping(apiFetch: ApiFetch, mappingId: string, force = false): Promise<void> {
  await apiFetch(`${mappingPath(mappingId)}${force ? "?force=true" : ""}`, { method: "DELETE" });
}

export async function reconcileBiometricMappings(apiFetch: ApiFetch): Promise<Schemas["BiometricReconcileSummaryDto"]> {
  const { data } = await apiFetch<Schemas["BiometricReconcileSummaryDto"]>(`${base}/reconcile-all`, {
    method: "POST",
  });
  return data;
}

export async function lookupDeviceUsers(
  apiFetch: ApiFetch,
  query: { serial?: string; externalUserId?: string },
): Promise<BiometricDeviceUser[]> {
  const { data } = await apiFetch<Schemas["BiometricDeviceUserListDto"]>(`${base}/device-users`, {
    method: "POST",
    body: query,
  });
  return data.items;
}

export async function listBiometricPunches(apiFetch: ApiFetch, status: PunchStatusFilter): Promise<BiometricPunch[]> {
  const { data } = await apiFetch<Schemas["BiometricPunchListDto"]>(`${base}/punches?status=${status}`);
  return data.items;
}

export async function ingestBiometricPunches(
  apiFetch: ApiFetch,
  input: { fromDate: string; toDate: string; serial?: string },
): Promise<BiometricIngestSummary> {
  const { data } = await apiFetch<BiometricIngestSummary>(`${base}/punches/ingest`, { method: "POST", body: input });
  return data;
}

export async function resolveBiometricPunch(
  apiFetch: ApiFetch,
  punchId: string,
  input: { action: PunchResolution; memberId?: string; reason?: string },
): Promise<void> {
  await apiFetch(`${base}/punches/${encodeURIComponent(punchId)}/resolve`, { method: "POST", body: input });
}
