// PUT /integrations/providers/messaging checks the sending hours with the same messages as Providers.cs.
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/audit", () => ({ audit: vi.fn() }));
vi.mock("@/server/features/identity/credentials", () => ({ throttle: vi.fn() }));
vi.mock("@/server/features/identity/mfa", () => ({ verifyOwnerStepUp: vi.fn() }));
vi.mock("@/server/features/members", () => ({ member: vi.fn() }));
vi.mock("@/server/features/branches", () => ({ branch: vi.fn(async () => ({ id: "br_1" })) }));

import { makeContext } from "@/server/api/context";
import { integrationRoutes } from "@/server/features/integrations";

const route = integrationRoutes.find((r) => r.method === "PUT" && r.path.startsWith("/integrations/providers/"))!;

async function save(config: unknown) {
  const one = vi.fn(async (sql: string, values: unknown[]) =>
    sql.includes("INSERT INTO") ? { config_json: JSON.parse(values[6] as string) } : undefined,
  );
  const request = new NextRequest("http://localhost/api/v1/integrations/providers/messaging", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider: "webhook", config }),
  });
  const db = { one, rows: vi.fn(), transaction: (run: () => unknown) => run() };
  const context = makeContext(request, db as never, { category: "messaging" });
  context.session = { userId: "usr_1", role: "owner", branchId: "br_1" } as never;
  const result = (await route.handler(context)) as { item?: { config: unknown } };
  return result.item?.config;
}

describe("sending hours", () => {
  it.each([
    { sendFrom: "09:00", sendTo: "21:00" },
    { sendFrom: "18:00", sendTo: "02:00" },
    { sendFrom: null, sendTo: null },
  ])("keeps %o", async (config) => expect(await save(config)).toEqual(config));

  it.each([
    [{ sendFrom: "09:00" }, "Enter both a start and an end time."],
    [{ sendFrom: "9:00", sendTo: "21:00" }, "Enter sending times as HH:MM, such as 09:00."],
    [{ sendFrom: "09:00", sendTo: "24:00" }, "Enter sending times as HH:MM, such as 09:00."],
    [{ sendFrom: "09:00", sendTo: "09:00" }, "The start and end of the sending hours must differ."],
  ])("refuses %o", async (config, message) => {
    await expect(save(config)).rejects.toMatchObject({ status: 422, message });
  });
});
