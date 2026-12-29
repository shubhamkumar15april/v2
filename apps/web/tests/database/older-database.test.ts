// The live database gets its updates after the code, so a screen that worked yesterday must still open on a database
// without the newest ones: new columns and tables are looked for, never assumed.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import { routes } from "@/server/api/registry";
import type { Client } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { fakeFetch } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

/** The last migration the everyday work below may rely on. */
const lastRequired = "20261222000100_import_codes_without_gaps.sql";

/** The last migration the online database has (docs/migration/online-database-plan.md). Move it when that one moves. */
const lastOnline = "20261209000400_m5_providers_integrations.sql";

/** The owner's reads that end in a server error, or in anything but 200 for a record named in `ids`. */
async function brokenReads(owner: Client, ids: Record<string, string>) {
  const broken: { path: string; answer: string }[] = [];
  for (const { method, path, access } of routes) {
    if (method !== "GET" || (typeof access !== "string" && !access.includes("owner"))) continue;
    // Asks the device server, not the database.
    if (path === "/integrations/biometrics/commands") continue;
    const id = ids[path] ?? (path.startsWith("/members/{id}") ? ids["/members/{id}"] : undefined) ?? "unknown";
    const target = path.replace("{name}", "monthly_accounts").replace(/\{\w+\}/, id);
    const { status, text } = await owner.send("GET", target);
    if (status >= 500 || (ids[path] && status !== 200))
      broken.push({ path, answer: `${status} ${text.slice(0, 200)}` });
  }
  return broken;
}

// A member cannot be added at this level (the shared member counter is missing), so the gym stays empty.
// The oldest level goes first: the BFF remembers per process that an update is there, because databases only move forward.
describe.skipIf(!hasTestServer())("a database at the level of the online one", { timeout: 60_000 }, () => {
  let database: TestDatabase;

  beforeAll(async () => {
    vi.stubEnv("FORGE_ROW_SECURITY", "off"); // needs the newest update
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    database = await createTestDatabase({ upTo: lastOnline });
    useAuthDatabase(database);
  }, 60_000);

  afterAll(async () => {
    await database?.drop();
  });

  // A screen whose table is still to come says so with a 409 (waiting-for-update.test.ts); none may fail.
  it("fails on no screen", async () => {
    const { owner, branchId } = await setUpGym(database, `Test-${randomBytes(12).toString("base64url")}`);
    expect(await brokenReads(owner, { "/branches/{id}/history": branchId })).toEqual([]);
  });
});

describe.skipIf(!hasTestServer())("a database without the newest updates", { timeout: 60_000 }, () => {
  let database: TestDatabase;
  let owner: Client;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    vi.stubEnv("FORGE_ROW_SECURITY", "off"); // needs the newest update
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    database = await createTestDatabase({ upTo: lastRequired });
    useAuthDatabase(database);
  }, 60_000);

  afterAll(async () => {
    await database?.drop();
  });

  it("still takes a member, a membership and a payment", async () => {
    const gym = await setUpGym(database, `Test-${randomBytes(12).toString("base64url")}`);
    owner = gym.owner;
    ids["/branches/{id}/history"] = gym.branchId;
    await owner.ok("POST", "/plans", {
      name: "Monthly",
      description: "One month",
      durationDays: 30,
      priceMinor: 200_000,
      currency: "INR",
      freezeAllowed: true,
      maxFreezeDays: 10,
      effectiveFrom: null,
    });
    const plan = (await owner.ok("GET", "/plans")).items[0];
    const enrolled = await owner.ok("POST", "/enrollments", {
      memberId: null,
      member: {
        firstName: "Meera",
        lastName: "Test",
        phone: "9812345678",
        email: "meera@example.test",
        notes: null,
        legacyReference: null,
      },
      planVersionId: plan.versions[0].id,
      startDate: new Date().toISOString().slice(0, 10),
      trainerId: null,
    });
    ids["/invoices/{id}"] = enrolled.invoice.id;
    const member = (await owner.ok("GET", "/members")).items[0];
    ids["/members/{id}"] = member.id;
    const payment = await owner.ok("POST", "/payments", {
      memberId: member.id,
      amountMinor: 200_000,
      currency: "INR",
      method: "cash",
      receivedAt: null,
      externalReference: null,
      allocations: [{ invoiceId: enrolled.invoice.id, amountMinor: 200_000 }],
    });
    ids["/payments/{id}"] = payment.id;
  });

  it("still opens every screen", async () => {
    expect(await brokenReads(owner, ids)).toEqual([]);
  });
});
