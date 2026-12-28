// PUT /integrations/providers/messaging checks the sending hours, and that a stored secret stays with its gateway, with
// the same messages as Providers.cs.
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/services/audit", () => ({ audit: vi.fn() }));
vi.mock("@/server/features/identity/credentials", () => ({ throttle: vi.fn() }));
vi.mock("@/server/features/identity/mfa", () => ({ verifyOwnerStepUp: vi.fn() }));
vi.mock("@/server/services/member-records", () => ({ member: vi.fn() }));
vi.mock("@/server/services/branches", () => ({ branch: vi.fn(async () => ({ id: "br_1" })) }));

import { makeContext } from "@/server/api/context";
import { integrationRoutes } from "@/server/features/integrations";

const route = integrationRoutes.find((r) => r.method === "PUT" && r.path.startsWith("/integrations/providers/"))!;

async function save(config: unknown, change: Record<string, unknown> = {}, existing?: Record<string, unknown>) {
  const one = vi.fn(async (sql: string, values: unknown[]) =>
    sql.includes("INSERT INTO") ? { config_json: JSON.parse(values[6] as string) } : existing,
  );
  const request = new NextRequest("http://localhost/api/v1/integrations/providers/messaging", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider: "webhook", config, ...change }),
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

describe("the gateway's secret", () => {
  const stored = { endpoint_url: "https://relay.example.com/send", secret_ciphertext: "stored", version: 1 };
  const refusal = { status: 422, message: "Enter the API secret again when you change the gateway address." };

  it.each(["https://elsewhere.example.net/send", "https://relay.example.com:8443/send"])(
    "does not follow the address to %s",
    async (endpointUrl) => {
      await expect(save({}, { endpointUrl }, stored)).rejects.toMatchObject(refusal);
      // Nor in two steps, by clearing the address first.
      await expect(save({}, { endpointUrl }, { ...stored, endpoint_url: null })).rejects.toMatchObject(refusal);
    },
  );

  it("stays when only the path changes or the address is cleared", async () => {
    expect(await save({}, { endpointUrl: "https://relay.example.com/v2/send" }, stored)).toEqual({});
    expect(await save({}, {}, stored)).toEqual({});
  });
});
