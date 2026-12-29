// Refunds sent through Razorpay, on a real PostgreSQL: the ledger is written once, and only when the money went back.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/supabase-auth", () => import("./support/fake-auth"));

import { runScheduledJobs } from "@/server/features/scheduled-jobs";
import { Client, type Body } from "./support/client";
import { useAuthDatabase } from "./support/fake-auth";
import { fakeFetch, refunds } from "./support/fake-outside";
import { setUpGym } from "./support/gym";
import { createTestDatabase, hasTestServer, type TestDatabase } from "./support/test-database";

const password = `Test-${randomBytes(12).toString("base64url")}`;
const secret = randomBytes(24).toString("base64url");

describe.skipIf(!hasTestServer())("refunds through Razorpay", { timeout: 30_000 }, () => {
  let database: TestDatabase;
  let owner: Client;
  let branchId: string;
  let count = 0;
  let payment: string;
  let invoice: string;

  beforeAll(async () => {
    vi.stubEnv("FORGE_APP_SECRET", randomBytes(32).toString("base64url"));
    vi.stubGlobal("fetch", fakeFetch);
    database = await createTestDatabase();
    useAuthDatabase(database);
    ({ owner, branchId } = await setUpGym(database, password));
    await owner.ok("PUT", "/integrations/providers/payment", {
      provider: "razorpay",
      enabled: true,
      secret,
      keyId: "rzp_test_0123456789abcd",
      keySecret: randomBytes(18).toString("base64url"),
      currentPassword: password,
    });
    await database.admin(
      `INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,status,version,created_at,allow_duplicate_phone)
       VALUES ('mem_1',$1,'M-1','Asha','Rao','active',1,now(),false)`,
      [branchId],
    );
  }, 60_000);

  // A paid invoice of 1,000.00 for every test: 900.00 of the 1,000.00 payment is on it, 100.00 is credit.
  beforeEach(async () => {
    count += 1;
    payment = `pay_${count}`;
    invoice = `inv_${count}`;
    refunds.made = [];
    refunds.asked = 0;
    refunds.next = "processed";
    await database.admin("DELETE FROM forge.payment_webhook_events");
    await database.admin(
      `INSERT INTO forge.invoices (id,branch_id,member_id,number,issue_date,due_date,status,total_minor,currency,version,created_by,created_at)
       VALUES ($2::text,$1,'mem_1',$2::text,current_date,current_date,'paid',90000,'INR',1,'test',now())`,
      [branchId, invoice],
    );
    await database.admin(
      `INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,external_reference,recorded_by,created_at)
       VALUES ($2,$1,'mem_1',100000,'INR','razorpay',now(),$3,'webhook:razorpay',now())`,
      [branchId, payment, `pay_rzp${count}`],
    );
    await database.admin(
      `INSERT INTO forge.payment_allocations (id,branch_id,payment_id,invoice_id,amount_minor,created_by,created_at)
       VALUES ('al_'||$2::text,$1,$2::text,$3,90000,'test',now())`,
      [branchId, payment, invoice],
    );
  });

  afterAll(async () => {
    await database?.drop();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const ask = (amountMinor: number, fromInvoice: number, change: Body = {}, key: string = randomUUID()) =>
    owner.send(
      "POST",
      `/payments/${payment}/refunds`,
      {
        amountMinor,
        reason: "Moved away",
        deallocations: fromInvoice ? [{ invoiceId: invoice, amountMinor: fromInvoice }] : [],
        currentPassword: password,
        throughProvider: true,
        ...change,
      },
      { "idempotency-key": key },
    );
  const read = () => owner.ok("GET", `/payments/${payment}`);
  const webhook = async (event: string, refund: Body) => {
    const body = JSON.stringify({
      event,
      payload: {
        refund: { entity: refund },
        payment: { entity: { id: `pay_rzp${count}`, amount: 100_000, currency: "INR", status: "captured", notes: [] } },
      },
    });
    return new Client(database).ok("POST", `/webhooks/payments/${branchId}`, body, {
      "x-razorpay-signature": createHmac("sha256", secret).update(body).digest("hex"),
    });
  };
  const runJob = async () => {
    await database.admin("UPDATE forge.payment_refund_requests SET last_checked_at=now()-interval '5 minutes'");
    return runScheduledJobs(new NextRequest("http://localhost:3000/"), new Date("2026-12-24T09:30:00Z"));
  };

  it("sends the money back and records it once, also when the same press arrives twice", async () => {
    expect(await read()).toMatchObject({ canRefundOnline: true, refundRequests: [] });
    const key = randomUUID();
    const first = await ask(50_000, 40_000, {}, key);
    expect(first).toMatchObject({
      status: 202,
      body: { status: "processed", amountMinor: 50_000, failureReason: null },
    });
    const again = await ask(50_000, 40_000, {}, key);
    expect(again.body).toEqual(first.body);
    expect(refunds.made).toHaveLength(1);

    const after = await read();
    expect(after).toMatchObject({ refundedMinor: 50_000, netAllocatedMinor: 50_000, unallocatedMinor: 0 });
    expect(after.refunds).toHaveLength(1);
    expect(after.refundRequests).toEqual([{ ...(first.body as object), requestedByMe: true }]);
    expect(first.body.refundId).toBe(after.refunds[0].id);
    expect(await owner.ok("GET", `/invoices/${invoice}`)).toMatchObject({
      status: "partially_paid",
      outstandingMinor: 40_000,
    });
    // The owner who asked is the one who approved it; the audit log names both the request and the refund.
    const [row] = await database.admin("SELECT approved_by FROM forge.refunds WHERE payment_id=$1", [payment]);
    expect(row!.approved_by).toMatch(/^usr_/);
    const audited = await database.admin(
      "SELECT action FROM forge.audit_events WHERE metadata->>'paymentId'=$1 ORDER BY occurred_at,action",
      [payment],
    );
    expect(audited.map((event) => event.action).sort()).toEqual(["payment.refund_requested", "payment.refunded"]);
  });

  it("keeps a refund on its way out of the ledger until the webhook confirms it, and reads every one of them", async () => {
    refunds.next = "pending";
    expect((await ask(20_000, 10_000)).body).toMatchObject({ status: "pending", refundId: null });
    expect(await read()).toMatchObject({ refundedMinor: 0, netAllocatedMinor: 90_000, refunds: [] });

    // Neither way of refunding may touch the payment while one is on its way.
    for (const throughProvider of [true, false]) {
      const second = await ask(1_000, 0, { throughProvider });
      expect(second.status).toBe(409);
      expect(second.body.type).toMatch(/refund-in-progress$/);
    }

    const [first] = refunds.made;
    expect(await webhook("refund.processed", { ...first, status: "processed" })).toMatchObject({
      status: "matched",
      paymentId: payment,
    });
    expect(await webhook("refund.processed", { ...first, status: "processed" })).toMatchObject({ duplicate: true });
    expect(await read()).toMatchObject({ refundedMinor: 20_000, netAllocatedMinor: 80_000 });

    // A second partial refund of the same payment is a different event, although it names the same payment.
    await ask(5_000, 5_000);
    await webhook("refund.processed", { ...refunds.made[1], status: "processed" });
    expect(await read()).toMatchObject({ refundedMinor: 25_000, netAllocatedMinor: 75_000 });
    expect((await owner.ok("GET", "/alerts")).failedPayments.count).toBe(0);
  });

  it("tells a refusal in Razorpay's words, writes nothing, and lets the owner try again", async () => {
    refunds.next = "refused";
    expect((await ask(10_000, 0)).body).toMatchObject({
      status: "failed",
      failureReason: "Your account does not have enough balance.",
    });
    expect(await read()).toMatchObject({ refundedMinor: 0, refunds: [] });
    refunds.next = "processed";
    expect((await ask(10_000, 0)).body.status).toBe("processed");
    expect((await read()).refundRequests.map((r: Body) => r.status)).toEqual(["failed", "processed"]);
  });

  it("finds a refund whose answer was lost instead of sending the money again", async () => {
    refunds.next = "lost";
    expect((await ask(10_000, 0)).body.status).toBe("pending");
    refunds.next = "processed";
    expect(await runJob()).toMatchObject({ refunds: 1, failures: 0 });
    expect(refunds).toMatchObject({ asked: 1, made: [{ amount: 10_000 }] });
    expect(await read()).toMatchObject({ refundedMinor: 10_000 });
    expect(await runJob()).toMatchObject({ refunds: 0, failures: 0 });
  });

  it("sends it later when Razorpay could not be reached", async () => {
    refunds.next = "unreachable";
    expect((await ask(10_000, 0)).body.status).toBe("pending");
    expect(await runJob()).toMatchObject({ refunds: 0, failures: 1 });
    refunds.next = "processed";
    expect(await runJob()).toMatchObject({ refunds: 1, failures: 0 });
    expect(refunds.made).toHaveLength(1);
    expect(await read()).toMatchObject({ refundedMinor: 10_000 });
  });

  it("puts a refund Razorpay could not complete on the owner's alerts, whoever hears it first", async () => {
    refunds.next = "pending";
    await ask(10_000, 0);
    refunds.made[0]!.status = "failed";
    expect(await runJob()).toMatchObject({ refunds: 1 });
    await webhook("refund.failed", refunds.made[0]);
    expect((await read()).refundRequests).toMatchObject([{ status: "failed", refundId: null }]);
    expect(await read()).toMatchObject({ refundedMinor: 0 });
    const alerts = await owner.ok("GET", "/alerts");
    expect(alerts.failedPayments).toMatchObject({ count: 1, items: [{ eventType: "refund.failed" }] });
  });

  it("does not force money that no longer fits into the ledger", async () => {
    refunds.next = "refused";
    const { id } = (await ask(80_000, 70_000)).body;
    // The owner refunds by hand instead, and then Razorpay turns out to have sent the first one after all.
    expect((await ask(80_000, 70_000, { throughProvider: false })).status).toBe(201);
    const late = {
      id: "rfnd_late",
      payment_id: "x",
      amount: 80_000,
      currency: "INR",
      receipt: id,
      status: "processed",
    };
    expect(await webhook("refund.processed", late)).toMatchObject({ status: "unmatched", paymentId: payment });
    const after = await read();
    expect(after.refundedMinor).toBe(80_000);
    expect(after.refundRequests).toMatchObject([{ status: "review" }]);
    expect((await owner.ok("GET", "/alerts")).failedPayments.count).toBe(1);
  });

  it("shows the owner a refund made in the Razorpay account, and does not guess its invoice", async () => {
    const outside = { id: "rfnd_outside", amount: 30_000, currency: "INR", receipt: null, status: "processed" };
    expect(await webhook("refund.processed", outside)).toMatchObject({ status: "unmatched", paymentId: payment });
    expect(await read()).toMatchObject({ refundedMinor: 0 });
    expect((await owner.ok("GET", "/alerts")).failedPayments).toMatchObject({
      count: 1,
      items: [{ amountMinor: 30_000 }],
    });
  });

  it("asks Razorpay for nothing it may not", async () => {
    expect((await ask(10_000, 0, { currentPassword: "wrong" })).status).toBeGreaterThanOrEqual(400);
    expect((await ask(200_000, 90_000)).body.type).toMatch(/refund-exceeds-payment$/);
    expect((await ask(50_000, 0)).status).toBe(422);
    await database.admin("UPDATE forge.payments SET method='cash' WHERE id=$1", [payment]);
    expect((await ask(10_000, 0)).status).toBe(422);
    expect((await read()).canRefundOnline).toBe(false);
    expect(refunds.asked).toBe(0);
    expect(
      await database.admin("SELECT id FROM forge.payment_refund_requests WHERE payment_id=$1", [payment]),
    ).toHaveLength(0);
  });
});
