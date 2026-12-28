import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]),
}));

import { Problem } from "@/server/domain/problem";
import {
  decryptApiKey,
  encryptApiKey,
  idmsGetCommands,
  idmsGetDeviceList,
  idmsPullLogs,
  idmsSyncTime,
  maskApiKey,
  normalizeIdmsBaseUrl,
} from "@/server/platform/biometric-idms";

describe("M5 Phase 1 TimeWatch iDMS platform client", () => {
  const originalSecret = process.env.FORGE_APP_SECRET;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.FORGE_APP_SECRET = randomBytes(32).toString("base64url");
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalSecret === undefined) {
      delete process.env.FORGE_APP_SECRET;
    } else {
      process.env.FORGE_APP_SECRET = originalSecret;
    }
    vi.restoreAllMocks();
  });

  it("encrypts, decrypts, and masks iDMS API keys with AES-256-GCM", () => {
    const rawKey = "test-idms-secret-key-9876";
    const first = encryptApiKey(rawKey);
    const second = encryptApiKey(rawKey);

    expect(first).toMatch(/^frg_bio1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(first).not.toBe(second);
    expect(decryptApiKey(first)).toBe(rawKey);
    expect(decryptApiKey(second)).toBe(rawKey);
    expect(maskApiKey(rawKey)).toBe("••••9876");
    expect(maskApiKey("abc")).toBe("••••");

    const parts = first.split(".");
    const tamperedTag = `${parts[2]!.startsWith("A") ? "B" : "A"}${parts[2]!.slice(1)}`;
    const tampered = `${parts[0]}.${parts[1]}.${tamperedTag}.${parts[3]}`;
    expect(() => decryptApiKey(tampered)).toThrow();
    expect(() => decryptApiKey("not-valid")).toThrow();
  });

  it("validates gateway URLs against SSRF and normalizes trailing TimeWatchAPI prefixes", () => {
    expect(normalizeIdmsBaseUrl("https://idms.forgegym.example/TimeWatchAPI/")).toBe("https://idms.forgegym.example");
    expect(normalizeIdmsBaseUrl("https://idms.forgegym.example:8443/bridge/")).toBe(
      "https://idms.forgegym.example:8443/bridge",
    );

    expect(() => normalizeIdmsBaseUrl("http://192.168.1.66:8001", false)).toThrow(Problem);
    expect(normalizeIdmsBaseUrl("http://192.168.1.66:8001/", true)).toBe("http://192.168.1.66:8001");

    expect(() => normalizeIdmsBaseUrl("http://8.8.8.8:8001", true)).toThrow(Problem);
    expect(() => normalizeIdmsBaseUrl("http://169.254.169.254/latest", true)).toThrow(Problem);
    expect(() => normalizeIdmsBaseUrl("https://metadata.google.internal/computeMetadata", false)).toThrow(Problem);
    expect(() => normalizeIdmsBaseUrl("https://user:pass@idms.forgegym.example")).toThrow(Problem);
    expect(() => normalizeIdmsBaseUrl("https://idms.forgegym.example?foo=bar")).toThrow(Problem);
  });

  it("shapes GetDeviceList, SyncTime, PullLogs, and GetCommands payloads correctly", async () => {
    const calls: Array<{ url: string; method?: string; headers?: HeadersInit; body?: string }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push({ url, method: init?.method, headers: init?.headers, body: String(init?.body ?? "") });

      if (url.endsWith("/TimeWatchAPI/GetDeviceList")) {
        return new Response(
          JSON.stringify({
            Success: true,
            Message: "OK",
            Data: [
              {
                DeviceID: 1,
                SerialNumber: "TW-SN-001",
                DeviceName: "Front Turnstile",
                DeviceIP: "192.168.1.150",
                LastConnected: "2026-12-09T10:00:00",
                LastLog: "2026-12-09T09:58:00",
                UserCount: 250,
                FaceCount: 240,
                FingerCount: 0,
                Status: "Online",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith("/TimeWatchAPI/GetCommands")) {
        return new Response(
          JSON.stringify({
            Success: true,
            Message: "OK",
            Data: [
              {
                CommandId: 101,
                SerialNumber: "TW-SN-001",
                TransferToDevice: "TW-SN-001",
                DeviceName: "Front Turnstile",
                Executed: false,
                CreatedOn: "2026-12-09T10:01:00",
                ExecutedOn: null,
                QueryResult: null,
                CommandData: "C:101:SYNC_TIME",
                Priority: 1,
                UserID: null,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(JSON.stringify({ Success: true, Message: "Queued", Data: "True" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const cfg = { baseUrl: "https://idms.forgegym.example/TimeWatchAPI", apiKey: "gw-secret-key" };

    const devs = await idmsGetDeviceList(cfg);
    expect(devs.devices).toHaveLength(1);
    expect(devs.devices[0]?.SerialNumber).toBe("TW-SN-001");

    await idmsSyncTime(cfg, ["TW-SN-001"]);
    await idmsPullLogs(cfg, { deviceList: ["TW-SN-001"], fromDate: "2026-12-01", toDate: "2026-12-09" });
    const cmds = await idmsGetCommands(cfg, { executed: false, transferToDevice: "TW-SN-001" });
    expect(cmds.commands).toHaveLength(1);

    expect(calls.map((c) => new URL(c.url).pathname)).toEqual([
      "/TimeWatchAPI/GetDeviceList",
      "/TimeWatchAPI/SyncTime",
      "/TimeWatchAPI/PullLogs",
      "/TimeWatchAPI/GetCommands",
    ]);
    expect(calls[0]?.method).toBe("POST");
    expect((calls[0]?.headers as Record<string, string>)["X-Api-Key"]).toBe("gw-secret-key");
    expect(JSON.parse(calls[1]!.body!)).toEqual({ DeviceList: ["TW-SN-001"] });
    expect(JSON.parse(calls[2]!.body!)).toEqual({
      DeviceList: ["TW-SN-001"],
      FromDate: "2026-12-01",
      ToDate: "2026-12-09",
    });
    expect(JSON.parse(calls[3]!.body!)).toEqual({
      Executed: "false",
      TransferToDevice: "TW-SN-001",
    });
  });

  // F-13: the URL check sees names only, so every call also resolves the name before the API key is sent.
  it.each([
    ["loopback", ["127.0.0.1"], false],
    ["LAN without the override", ["192.168.1.66"], false],
    ["cloud metadata, even with the override", ["169.254.169.254"], true],
    ["loopback, even with the override", ["127.0.0.1"], true],
    ["one internal address among public ones", ["93.184.216.34", "10.0.0.5"], false],
    ["IPv6 loopback", ["::1"], false],
  ])("refuses a public name that resolves to %s", async (_label, addresses, allowLanHttp) => {
    const records = addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
    vi.mocked(lookup).mockResolvedValueOnce(records as never);
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(
      idmsGetDeviceList({ baseUrl: "https://idms.forgegym.example", apiKey: "key", allowLanHttp }),
    ).rejects.toMatchObject({ status: 422, code: "ssrf-blocked" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reaches a name that resolves to a LAN address when the override is on", async () => {
    vi.mocked(lookup).mockResolvedValueOnce([{ address: "192.168.1.66", family: 4 }] as never);
    globalThis.fetch = vi.fn(async () => Response.json({ Success: true, Message: "OK", Data: [] })) as typeof fetch;

    const cfg = { baseUrl: "https://idms.forgegym.example", apiKey: "key", allowLanHttp: true };
    await expect(idmsGetDeviceList(cfg)).resolves.toEqual({ message: "OK", devices: [] });
  });

  it("surfaces 502/422 Problem errors when gateway is unreachable or rejects API key", async () => {
    const cfg = { baseUrl: "https://idms.forgegym.example", apiKey: "bad-key" };

    globalThis.fetch = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    }) as typeof fetch;

    await expect(idmsGetDeviceList(cfg)).rejects.toMatchObject({ status: 502, code: "biometric-gateway-unreachable" });

    globalThis.fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ Success: false, Message: "Invalid X-Api-Key" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        }),
    ) as typeof fetch;

    await expect(idmsGetDeviceList(cfg)).rejects.toMatchObject({ status: 502, code: "biometric-gateway-rejected" });
  });
});
