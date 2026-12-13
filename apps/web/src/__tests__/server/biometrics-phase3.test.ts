// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]),
}));

import { classifyBiometricPunch } from "@/server/platform/biometric-punches";
import { idmsGetPunchData } from "@/server/platform/biometric-idms";

describe("M5 Phase 3 TimeWatch punch classification & replay/clock-skew rules", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  const baseNow = new Date("2026-12-09T06:00:00.000Z"); // 11:30 IST (Asia/Kolkata)

  it("classifies admitted, revoked, clock-skew, unmapped, policy-rejected, and cooldown punches accurately", () => {
    const valid = classifyBiometricPunch({
      branchTimeZone: "Asia/Kolkata",
      punchTimeRaw: "2026-12-09T11:28:00", // 2 mins ago UTC
      serverNow: baseNow,
      maxFutureSkewMinutes: 5,
      deviceRevoked: false,
      mapping: { memberId: "m_1", memberStatus: "active", accessStatus: "active" },
      lastCheckInAt: null,
      cooldownMinutes: 60,
    });
    expect(valid.ingestStatus).toBe("admitted");
    expect(valid.punchGymDay).toBe("2026-12-09");

    const revoked = classifyBiometricPunch({
      branchTimeZone: "Asia/Kolkata",
      punchTimeRaw: "2026-12-09T11:28:00",
      serverNow: baseNow,
      maxFutureSkewMinutes: 5,
      deviceRevoked: true,
      mapping: { memberId: "m_1", memberStatus: "active", accessStatus: "active" },
      lastCheckInAt: null,
      cooldownMinutes: 60,
    });
    expect(revoked.ingestStatus).toBe("revoked_device");

    const skewed = classifyBiometricPunch({
      branchTimeZone: "Asia/Kolkata",
      punchTimeRaw: "2026-12-09T11:45:00", // +15 mins ahead (> 5m skew tolerance)
      serverNow: baseNow,
      maxFutureSkewMinutes: 5,
      deviceRevoked: false,
      mapping: { memberId: "m_1", memberStatus: "active", accessStatus: "active" },
      lastCheckInAt: null,
      cooldownMinutes: 60,
    });
    expect(skewed.ingestStatus).toBe("clock_skew_review");
    expect(skewed.clockSkewInvalid).toBe(true);

    const unmapped = classifyBiometricPunch({
      branchTimeZone: "Asia/Kolkata",
      punchTimeRaw: "2026-12-09T11:25:00",
      serverNow: baseNow,
      maxFutureSkewMinutes: 5,
      deviceRevoked: false,
      mapping: null,
      lastCheckInAt: null,
      cooldownMinutes: 60,
    });
    expect(unmapped.ingestStatus).toBe("unmapped");

    const frozen = classifyBiometricPunch({
      branchTimeZone: "Asia/Kolkata",
      punchTimeRaw: "2026-12-09T11:25:00",
      serverNow: baseNow,
      maxFutureSkewMinutes: 5,
      deviceRevoked: false,
      mapping: { memberId: "m_1", memberStatus: "active", accessStatus: "frozen" },
      lastCheckInAt: null,
      cooldownMinutes: 60,
    });
    expect(frozen.ingestStatus).toBe("rejected_policy");

    const cooldown = classifyBiometricPunch({
      branchTimeZone: "Asia/Kolkata",
      punchTimeRaw: "2026-12-09T11:28:00", // 20 mins after last check-in (cooldown 60m)
      serverNow: baseNow,
      maxFutureSkewMinutes: 5,
      deviceRevoked: false,
      mapping: { memberId: "m_1", memberStatus: "active", accessStatus: "active" },
      lastCheckInAt: new Date("2026-12-09T05:38:00.000Z"), // 11:08 IST
      cooldownMinutes: 60,
    });
    expect(cooldown.ingestStatus).toBe("cooldown_duplicate");
  });

  it("requests GetPunchData with yyyy-mm-dd range and parses punch records", async () => {
    const cfg = { baseUrl: "https://idms.forgegym.example", apiKey: "phase3-key" };
    let capturedBody: Record<string, unknown> | null = null;
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          Success: true,
          Message: "Punch Data Fetched Successfully.",
          Data: [
            {
              UserID: "FG-0001",
              PunchTime: "2026-12-09T07:53:49",
              InsertedOn: "2026-12-09T07:54:00",
              DeviceID: "TW-SN-001",
              DeviceName: "Front Turnstile",
              InOutMode: "0",
              VerifyMode: "Face",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const res = await idmsGetPunchData(cfg, {
      fromDate: "2026-12-01",
      toDate: "2026-12-09",
      deviceId: "TW-SN-001",
    });
    expect(res.punches).toHaveLength(1);
    expect(res.punches[0]?.VerifyMode).toBe("Face");
    expect(capturedBody).toEqual({
      FromDate: "2026-12-01",
      ToDate: "2026-12-09",
      DeviceID: "TW-SN-001",
    });
  });
});
