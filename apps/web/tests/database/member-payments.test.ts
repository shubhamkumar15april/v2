// A member paying their own invoice in the portal, on a real PostgreSQL: which invoices they reach, who decides the
// amount, and that the desk keeps control of its own links.
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import { runScheduledJobs } from "@/server/features/scheduled-jobs";
import { Client } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { fakeFetch, paymentLinks } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

const password = `Test-${randomBytes(12).toString("base64url")}`;

describe.skipIf(!hasTestServer())("a member's own online payment", { timeout: 30_000 }, () => {
  let database: TestDatabase;
  let owner: Client;
  let member: Client;
  let branchId: string;

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    database = await createTestDatabase();
    useAuthDatabase(database);
    ({ owner, branchId } = await setUpGym(database, password));
    for (const id of ["mem_own", "mem_other"]) {
      await database.admin(
        `INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,status,version,created_at,allow_duplicate_phone)
         VALUES ($2::text,$1,$2::text,'Asha','Rao','active',1,now(),false)`,
        [branchId, id],
      );
    }
    const account = await owner.ok("POST", "/users", {
      email: "member@example.test",
      displayName: "Asha",
      role: "member",
      memberId: "mem_own",
      trainerId: null,
      currentPassword: password,
    });
    member = await new Client(database).signIn("member@example.test", account.temporaryPassword);
    await member.ok("POST", "/auth/change-password", {
      currentPassword: account.temporaryPassword,
      newPassword: `${password}-member`,
    });
  }, 60_000);

  afterAll(async () => {
    await database?.drop();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const invoice = (id: string, memberId = "mem_own", totalMinor = 50_000) =>
    database.admin(
      `INSERT INTO forge.invoices (id,branch_id,member_id,number,issue_date,due_date,status,total_minor,currency,version,created_by,created_at)
       VALUES ($2::text,$1,$3,$2::text,current_date,current_date,'open',$4,'INR',1,'test',now())`,
      [branchId, id, memberId, totalMinor],
    );
  const path = (id: string) => `/invoices/${id}/online-payment`;
  const linkOf = (requestId: string) =>
    [...paymentLinks.values()].find((link) => link.reference_id === requestId) as Record<string, unknown>;

  it("needs Razorpay to be connected", async () => {
    await invoice("inv_early");
    const refused = await member.send("POST", path("inv_early"), {});
    expect(refused.status).toBe(409);
    expect(refused.body.type).toMatch(/online-payments-not-connected$/);
    await owner.ok("PUT", "/integrations/providers/payment", {
      provider: "razorpay",
      enabled: true,
      keyId: "rzp_test_0123456789abcd",
      keySecret: randomBytes(18).toString("base64url"),
      currentPassword: password,
    });
    const { items } = await member.ok("GET", "/branches");
    expect(items.find((branch: { isCurrent: boolean }) => branch.isCurrent).onlinePayments).toBe(true);
  });

  it("pays all that is due whatever amount is sent, and records it once", async () => {
    await invoice("inv_all");
    const started = await member.ok("POST", path("inv_all"), { amountMinor: 100 });
    expect(started).toMatchObject({ status: "open", amountMinor: 50_000 });
    // The desk and the member share one link.
    expect(await owner.ok("POST", path("inv_all"), { amountMinor: 50_000 })).toMatchObject({ id: started.id });

    const link = linkOf(started.id);
    link.status = "paid";
    link.payments = [{ payment_id: "pay_member1", status: "captured", amount: 50_000 }];
    await database.admin("UPDATE forge.payment_requests SET last_checked_at=now()-interval '1 minute'");
    expect(await member.ok("POST", path("inv_all"), { requestId: started.id })).toMatchObject({ status: "paid" });
    const { member: portal } = await member.ok("GET", "/portal");
    expect(portal.invoices.find((row: { id: string }) => row.id === "inv_all")).toMatchObject({
      status: "paid",
      outstandingMinor: 0,
    });
    const paid = await database.admin("SELECT member_id, amount_minor FROM forge.payments WHERE branch_id=$1", [
      branchId,
    ]);
    expect(paid).toEqual([{ member_id: "mem_own", amount_minor: "50000" }]);
    expect((await member.send("POST", path("inv_all"), {})).body.detail).toBe("This invoice has nothing left to pay.");
  });

  it("is recorded by the five-minute job when the screen was closed and no webhook came", async () => {
    const job = () =>
      runScheduledJobs(new NextRequest("http://localhost/api/internal/jobs"), new Date("2026-12-24T09:22:00Z"));
    const state = async (id: string) =>
      (await database.admin("SELECT status FROM forge.payment_requests WHERE id=$1", [id]))[0]?.status;
    await invoice("inv_unseen");
    await invoice("inv_waiting");
    const [paid, waiting] = [
      await member.ok("POST", path("inv_unseen"), {}),
      await member.ok("POST", path("inv_waiting"), {}),
    ];
    Object.assign(linkOf(paid.id), {
      status: "paid",
      payments: [{ payment_id: "pay_unseen", status: "captured", amount: 50_000 }],
    });
    // Somebody may still have the screen open, which asks by itself.
    expect(await job()).toMatchObject({ payments: 0, failures: 0 });
    await database.admin(
      "UPDATE forge.payment_requests SET last_checked_at=now()-interval '5 minutes', created_at=now()-interval '9 minutes'",
    );
    expect(await job()).toMatchObject({ payments: 1, failures: 0 });
    expect(await job()).toMatchObject({ payments: 0, failures: 0 });
    expect([await state(paid.id), await state(waiting.id)]).toEqual(["paid", "open"]);
    const recorded = await database.admin(
      "SELECT amount_minor FROM forge.payments WHERE external_reference='pay_unseen'",
    );
    expect(recorded).toEqual([{ amount_minor: "50000" }]);

    // A link that ran out is closed too, so it no longer counts as a payment on its way.
    linkOf(waiting.id).status = "expired";
    await database.admin("UPDATE forge.payment_requests SET last_checked_at=now()-interval '5 minutes'");
    await job();
    expect(await state(waiting.id)).toBe("expired");
  });

  it("cannot reach somebody else's invoice, to start or to look", async () => {
    await invoice("inv_theirs", "mem_other");
    const theirs = await owner.ok("POST", path("inv_theirs"), { amountMinor: 50_000 });
    for (const body of [{}, { requestId: theirs.id }, { requestId: theirs.id, cancel: true }]) {
      const refused = await member.send("POST", path("inv_theirs"), body);
      expect(refused.status).toBe(404);
      expect(refused.body.detail).toBe("Invoice not found.");
    }
    expect(linkOf(theirs.id).status).toBe("created");
  });

  it("cannot stop a link, but paying in full replaces one for part of the invoice", async () => {
    await invoice("inv_part");
    const part = await owner.ok("POST", path("inv_part"), { amountMinor: 20_000 });
    const refused = await member.send("POST", path("inv_part"), { requestId: part.id, cancel: true });
    expect(refused.status).toBe(403);
    expect(refused.body.detail).toBe("Only the front desk can stop an online payment.");
    expect(linkOf(part.id).status).toBe("created");

    const full = await member.ok("POST", path("inv_part"), {});
    expect(full.amountMinor).toBe(50_000);
    expect(linkOf(part.id).status).toBe("cancelled");
  });

  it("refuses an amount too small for Razorpay", async () => {
    await invoice("inv_small", "mem_own", 50);
    expect((await member.send("POST", path("inv_small"), {})).body.detail).toBe(
      "An online payment must be at least 1.00.",
    );
  });
});
