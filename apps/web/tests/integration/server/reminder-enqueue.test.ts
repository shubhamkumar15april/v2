import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/server/services/member-records", () => ({
  member: vi.fn(async () => ({
    id: "mem_1",
    branchId: "br_flagship",
    status: "active",
    phone: "+919812345014",
    email: "member@example.com",
  })),
}));
vi.mock("@/server/services/branches", async () => ({
  branch: vi.fn(async () => ({ id: "br_flagship", timeZone: "Asia/Kolkata", currency: "INR" })),
  branchProjection: "b.id,b.name",
  defaultPolicies: {},
}));

import { makeContext } from "@/server/api/context";
import { integrationRoutes } from "@/server/features/integrations";

const transaction = vi.fn(async (run: () => Promise<unknown>) => run());

function context(db: unknown, body: unknown) {
  const req = new NextRequest("http://localhost/api/v1/integrations/reminders", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const ctx = makeContext(req, db as never, {});
  ctx.session = {
    id: "sess_1",
    userId: "usr_1",
    role: "reception",
    branchId: "br_flagship",
    branchName: "Forge Flagship",
    branchCurrency: "INR",
    branchTimeZone: "Asia/Kolkata",
    branchClosed: false,
    displayName: "Desk",
    email: "desk@example.com",
    expiresAt: new Date(Date.now() + 3600_000),
    mustChangePassword: false,
    memberId: null,
    trainerId: null,
    authUserId: "auth_1",
    authSessionId: "asess_1",
  };
  return ctx;
}

const input = {
  memberId: "mem_1",
  channel: "sms",
  templateKey: "membership_activated",
  idempotencyKey: "membership-activated:ms_1:sms",
  payload: { text: "Welcome" },
};

describe("POST /integrations/reminders", () => {
  const route = integrationRoutes.find((r) => r.method === "POST" && r.path === "/integrations/reminders")!;

  it("answers 201 with the queued job as the body (not a { status, body } wrapper)", async () => {
    const one = vi.fn(async (sql: string) => {
      if (sql.includes("messaging_consents")) return { sms_opt_in: true, whatsapp_opt_in: false, email_opt_in: false };
      if (sql.includes("INSERT INTO forge.reminder_jobs")) return { id: "rem_1", status: "queued" };
      return null;
    });
    const ctx = context({ one, rows: vi.fn(async () => []), transaction }, input);
    const result = await route.handler(ctx);
    const response = result instanceof Response ? result : ctx.respond(result);
    expect(response.status).toBe(201);
    expect(response.headers.get("Location")).toBe("/api/v1/integrations/reminders");
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ status: "queued", optedIn: true, recipient: "+919812345014" });
    expect(body).not.toHaveProperty("body");
    expect(transaction).toHaveBeenCalled(); // the job and its audit row are saved together
  });

  it("answers 200 with deduplicated for a repeated idempotency key", async () => {
    const one = vi.fn(async (sql: string) => {
      if (sql.includes("messaging_consents")) return null;
      return null; // ON CONFLICT DO NOTHING inserted nothing
    });
    const ctx = context({ one, rows: vi.fn(async () => []), transaction }, input);
    const result = await route.handler(ctx);
    const response = result instanceof Response ? result : ctx.respond(result);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deduplicated: true, idempotencyKey: input.idempotencyKey });
  });
});
