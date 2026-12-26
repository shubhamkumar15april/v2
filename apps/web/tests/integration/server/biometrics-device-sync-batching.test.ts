import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { auditMock, deviceListMock } = vi.hoisted(() => ({
  auditMock: vi.fn<(...args: unknown[]) => Promise<undefined>>(async () => undefined),
  deviceListMock: vi.fn(),
}));

vi.mock("@/server/services/audit", () => ({ audit: auditMock }));
vi.mock("@/server/features/identity/credentials", () => ({ throttle: vi.fn(async () => 0) }));
vi.mock("@/server/platform/biometric-idms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/platform/biometric-idms")>()),
  decryptApiKey: () => "test-key",
  idmsGetDeviceList: deviceListMock,
}));

import { makeContext } from "@/server/api/context";
import { biometricRoutes } from "@/server/features/biometrics";

function fakeDb() {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const db = {
    transaction: async <T>(fn: () => Promise<T>) => fn(),
    one: vi.fn(async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      if (sql.includes("FROM forge.biometric_connectors")) {
        return {
          branch_id: "br_flagship",
          base_url: "https://idms.test",
          api_key_ciphertext: "x",
          allow_lan_http: false,
          enabled: true,
        };
      }
      return undefined;
    }),
    rows: vi.fn(async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      return [];
    }),
  };
  return { db, calls };
}

function context(db: unknown) {
  const req = new NextRequest("http://127.0.0.1:3000/api/v1/integrations/biometrics/devices/sync", { method: "POST" });
  const ctx = makeContext(req, db as never, {});
  ctx.session = {
    id: "sess_1",
    userId: "usr_1",
    role: "owner",
    branchId: "br_flagship",
    branchName: "Forge Flagship",
    branchCurrency: "INR",
    branchTimeZone: "Asia/Kolkata",
    branchClosed: false,
    displayName: "Owner",
    email: "owner@example.com",
    expiresAt: new Date(Date.now() + 3600_000),
    mustChangePassword: false,
    memberId: null,
    trainerId: null,
    authUserId: "auth_1",
    authSessionId: "asess_1",
  };
  return ctx;
}

const sync = biometricRoutes.find(
  (r) => r.method === "POST" && r.path === "/integrations/biometrics/devices/sync",
)!.handler;

const device = (serial: string, extra: Record<string, unknown> = {}) => ({
  DeviceID: 7,
  SerialNumber: serial,
  DeviceName: `Door ${serial}`,
  DeviceIP: "10.0.0.5",
  LastConnected: "2026-12-22 08:00:00",
  LastLog: null,
  UserCount: 3,
  FaceCount: 2,
  FingerCount: 1,
  Status: "Online",
  ...extra,
});

describe("biometric device sync batching (AR-04)", () => {
  beforeEach(() => {
    auditMock.mockClear();
  });

  it("upserts the whole gateway list in one statement, last entry winning per serial", async () => {
    deviceListMock.mockResolvedValue({
      message: "ok",
      devices: [
        device("DEV1"),
        device(" DEV2 ", { DeviceName: "  ", Status: undefined, UserCount: Number.NaN }),
        device("", { DeviceName: "no serial" }),
        device("DEV1", { DeviceName: "Front door", UserCount: 9 }),
      ],
    });
    const { db, calls } = fakeDb();
    const result = await sync(context(db));

    const upserts = calls.filter((c) => c.sql.includes("INSERT INTO forge.biometric_devices"));
    expect(upserts).toHaveLength(1);
    const [statement] = upserts;
    expect(statement!.sql).toContain("FROM unnest(");
    expect(statement!.sql).toContain("ON CONFLICT (branch_id, serial_number) DO UPDATE");
    const values = statement!.values;
    expect(values[0]).toBe("br_flagship");
    expect(values[3]).toEqual(["DEV2", "DEV1"]);
    expect(values[4]).toEqual(["DEV2", "Front door"]);
    expect(values[6]).toEqual(["Unknown", "Online"]);
    expect(values[7]).toEqual([0, 9]);
    expect(values[2]).toEqual([7, 7]);
    expect((values[1] as string[]).every((v) => v.startsWith("bdev_"))).toBe(true);
    expect(values[12]).toBeInstanceOf(Date);

    // The response and audit still count what the gateway reported, as before.
    expect(result).toMatchObject({ message: "ok", syncedCount: 4 });
    expect(auditMock).toHaveBeenCalledWith(expect.anything(), "biometric.devices_synced", "branch", "br_flagship", {
      count: 4,
    });
  });

  it("skips the upsert when no device has a serial", async () => {
    deviceListMock.mockResolvedValue({ message: "ok", devices: [device("  ")] });
    const { db, calls } = fakeDb();
    await sync(context(db));
    expect(calls.some((c) => c.sql.includes("INSERT INTO forge.biometric_devices"))).toBe(false);
    expect(calls.some((c) => c.sql.includes("UPDATE forge.biometric_connectors SET last_tested_at=$2"))).toBe(true);
  });
});
