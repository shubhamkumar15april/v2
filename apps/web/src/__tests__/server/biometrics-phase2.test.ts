// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]),
}));

import { Problem } from "@/server/api/problem";
import { branchLocalToUtc, formatBranchLocalDateTime, parseDeviceLocalPunchAt } from "@/server/domain/dates";
import { idmsAddUser, idmsDeleteUser, idmsGetUserDetails } from "@/server/platform/biometric-idms";

describe("M5 Phase 2 TimeWatch member sync & branch timezone conversions", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("converts local branch dates and TimeWatch wall-clock punch timestamps accurately", () => {
    const startUtc = branchLocalToUtc("Asia/Kolkata", "2026-12-09", "00:00:00");
    expect(startUtc.toISOString()).toBe("2026-12-08T18:30:00.000Z");
    expect(formatBranchLocalDateTime("Asia/Kolkata", startUtc)).toBe("2026-12-09 00:00:00");

    const endUtc = branchLocalToUtc("Asia/Kolkata", "2027-01-08", "23:59:59");
    expect(formatBranchLocalDateTime("Asia/Kolkata", endUtc)).toBe("2027-01-08 23:59:59");

    const parsedLocalPunch = parseDeviceLocalPunchAt("Asia/Kolkata", "2026-12-09T07:53:49");
    expect(parsedLocalPunch?.toISOString()).toBe("2026-12-09T02:23:49.000Z");

    const parsedExplicitPunch = parseDeviceLocalPunchAt("Asia/Kolkata", "2026-12-09T07:53:49Z");
    expect(parsedExplicitPunch?.toISOString()).toBe("2026-12-09T07:53:49.000Z");
  });

  it("enforces GetUserDetails, AddUser, and DeleteUser payloads against TimeWatch iDMS", async () => {
    const cfg = { baseUrl: "https://idms.forgegym.example", apiKey: "phase2-key" };

    await expect(idmsGetUserDetails(cfg, {})).rejects.toThrow(Problem);

    const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.push({ path, body });

      if (path.endsWith("/GetUserDetails")) {
        return new Response(
          JSON.stringify({
            Success: true,
            Message: "OK",
            Data: [
              {
                RowID: 1,
                Name: "Aarav Rao",
                UserID: "FG-0001",
                DeviceID: "TW-SN-001",
                FaceTemplate: "BASE64_SHOULD_STAY_SERVER_SIDE",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(JSON.stringify({ Success: true, Message: "Done", Data: "True" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    await idmsAddUser(cfg, {
      userId: "FG-0001",
      name: "Aarav Rao",
      deviceId: "TW-SN-001",
      accesstimeFrom: "2026-12-09 00:00:00",
      accesstimeTo: "2027-01-08 23:59:59",
      card: "88001122",
    });

    const usersRes = await idmsGetUserDetails(cfg, { deviceId: "TW-SN-001", userId: "FG-0001" });
    expect(usersRes.users).toHaveLength(1);
    expect(usersRes.users[0]?.FaceTemplate).toBe("BASE64_SHOULD_STAY_SERVER_SIDE");

    await idmsDeleteUser(cfg, { userId: "FG-0001", deviceId: "TW-SN-001" });

    expect(calls[0]).toEqual({
      path: "/TimeWatchAPI/AddUser",
      body: {
        UserID: "FG-0001",
        Name: "Aarav Rao",
        DeviceID: "TW-SN-001",
        AccesstimeFrom: "2026-12-09 00:00:00",
        AccesstimeTo: "2027-01-08 23:59:59",
        Card: "88001122",
      },
    });
    expect(calls[1]).toEqual({
      path: "/TimeWatchAPI/GetUserDetails",
      body: { UserID: "FG-0001", DeviceID: "TW-SN-001" },
    });
    expect(calls[2]).toEqual({
      path: "/TimeWatchAPI/DeleteUser",
      body: { UserID: "FG-0001", DeviceID: "TW-SN-001" },
    });
  });
});
