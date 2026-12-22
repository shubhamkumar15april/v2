// F-14 (docs/audit/FINDINGS.md): removing a biometric member mapping deletes it and writes its audit row in one
// transaction.
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const events: string[] = [];
vi.mock("@/server/services/audit", () => ({
  audit: vi.fn(async (_context: unknown, action: string) => {
    events.push(`audit ${action}`);
  }),
}));
vi.mock("@/server/features/branches", () => ({
  branch: vi.fn(async () => ({ id: "br_1", timeZone: "UTC", currency: "INR", defaultCountryCode: "+91" })),
  branchProjection: "b.id,b.name",
  defaultPolicies: {},
}));

import { makeContext } from "@/server/api/context";
import { biometricRoutes } from "@/server/features/biometrics";

describe("DELETE /integrations/biometrics/mappings/{id} (F-14)", () => {
  it("deletes the mapping and writes the audit row inside one transaction", async () => {
    let inTransaction = false;
    const db = {
      one: vi.fn(async (text: string) =>
        text.includes("FROM forge.biometric_member_mappings mp")
          ? { id: "bm_1", memberId: "mem_1", deviceSerial: "SN1", externalUserId: "U1", deviceRevokedAt: null }
          : undefined,
      ),
      rows: vi.fn(async (text: string) => {
        if (text.startsWith("DELETE")) events.push(`delete inTransaction=${inTransaction}`);
        return [];
      }),
      transaction: async <T>(fn: () => Promise<T>) => {
        inTransaction = true;
        events.push("begin");
        try {
          return await fn();
        } finally {
          events.push("commit");
          inTransaction = false;
        }
      },
    };
    const request = new NextRequest("http://localhost/api/v1/integrations/biometrics/mappings/bm_1?force=true", {
      method: "DELETE",
    });
    const context = makeContext(request, db as never, { id: "bm_1" });
    context.session = { id: "sess_1", userId: "usr_1", role: "owner", branchId: "br_1" } as never;
    const route = biometricRoutes.find(
      (r) => r.method === "DELETE" && r.path === "/integrations/biometrics/mappings/{id}",
    )!;

    expect(await route.handler(context)).toEqual({ deleted: true, id: "bm_1" });
    expect(events).toEqual(["begin", "delete inTransaction=true", "audit biometric.member_removed", "commit"]);
  });
});
