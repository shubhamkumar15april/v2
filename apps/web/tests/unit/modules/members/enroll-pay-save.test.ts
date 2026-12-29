import { describe, expect, it, vi } from "vitest";
import { saveOnServer, type SaveRequest } from "@/modules/members/screens/join/enroll-pay-save";
import type { ApiFetch } from "@/shared/auth/session-context";

const request: SaveRequest = {
  person: { kind: "existing", memberId: "mem_1", memberCode: "M-000001" },
  displayName: "Asha Rao",
  plan: { versionId: "pv_1", startDate: "2026-12-29", trainerId: "", discountMinor: 50_000, discountReason: "Loyal" },
  payment: { amountMinor: 150_000, method: "cash", reference: "" },
};

describe("saving an enrollment", () => {
  it("takes no payment for a plan whose discount waits for a second person, and says so", async () => {
    const apiFetch = vi.fn(async () => ({
      data: { approval: { id: "ap_1", kind: "discount" }, member: { id: "mem_1", memberCode: "M-000001" } },
    }));
    const result = await saveOnServer(apiFetch as unknown as ApiFetch, request);
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      ok: true,
      outcome: { memberId: "mem_1", memberCode: "M-000001", membership: null, invoice: null, paidMinor: 0 },
    });
    const waiting = result.ok ? result.outcome.waiting : "";
    expect(waiting).toContain("This discount needs a second person.");
    expect(waiting).toContain("No payment was recorded");
  });
});
