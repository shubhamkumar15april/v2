// What Forge sends to Razorpay and how it reads the answers. No test here talks to Razorpay.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  cancelPaymentLink,
  createPaymentLink,
  createRefund,
  findPaymentLink,
  findRefund,
  getPaymentLink,
  isTestKey,
  RazorpayRefusal,
  verifyKeys,
} from "@/server/platform/razorpay";
import { parseRazorpayWebhook } from "@/server/features/online-payments";

const keys = { keyId: "rzp_test_abcdef123456", keySecret: "not-a-real-secret" };
const link = (change: Record<string, unknown> = {}) => ({
  id: "plink_1",
  short_url: "https://rzp.io/i/abc",
  status: "created",
  currency: "INR",
  payments: null,
  ...change,
});
const answer = (body: unknown, status = 200) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

describe("Razorpay client", () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => vi.stubGlobal("fetch", fetchMock));
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("asks for a payment link with the invoice only: no member name, phone or email", async () => {
    fetchMock.mockResolvedValueOnce(answer(link()));
    const made = await createPaymentLink(keys, {
      referenceId: "opr_1",
      amountMinor: 150000,
      currency: "INR",
      description: "Invoice INV-1",
      expiresAt: new Date("2026-12-24T00:00:00.000Z"),
      notes: { forge_invoice_id: "inv_1", forge_invoice_number: "INV-1" },
    });
    expect(made).toEqual({
      id: "plink_1",
      url: "https://rzp.io/i/abc",
      status: "created",
      currency: "INR",
      captured: null,
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.razorpay.com/v1/payment_links/");
    expect(init).toMatchObject({ method: "POST", redirect: "error", cache: "no-store" });
    expect((init!.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from("rzp_test_abcdef123456:not-a-real-secret").toString("base64")}`,
    );
    expect(JSON.parse(String(init!.body))).toEqual({
      amount: 150000,
      currency: "INR",
      accept_partial: false,
      description: "Invoice INV-1",
      reference_id: "opr_1",
      expire_by: 1798070400,
      notify: { sms: false, email: false },
      reminder_enable: false,
      notes: { forge_invoice_id: "inv_1", forge_invoice_number: "INV-1" },
    });
  });

  it("reads a captured payment, and ignores one that was not captured", async () => {
    fetchMock.mockResolvedValueOnce(
      answer(link({ status: "paid", payments: [{ payment_id: "pay_a", amount: 150000, status: "failed" }] })),
    );
    expect((await getPaymentLink(keys, "plink_1")).captured).toBeNull();
    fetchMock.mockResolvedValueOnce(
      answer(link({ status: "paid", payments: [{ payment_id: "pay_b", amount: 150000, status: "captured" }] })),
    );
    expect((await getPaymentLink(keys, "plink_1")).captured).toEqual({ id: "pay_b", amountMinor: 150000 });
  });

  it("refuses a pay address that is not plain HTTPS: it becomes a link and a QR code", async () => {
    for (const address of ["javascript:alert(1)", "http://rzp.io/i/abc", "https://rzp.io/i/a b", ""]) {
      fetchMock.mockResolvedValueOnce(answer(link({ short_url: address })));
      await expect(getPaymentLink(keys, "plink_1")).rejects.toMatchObject({ code: "payment-provider-unavailable" });
    }
  });

  it("tells wrong keys, a refusal and an outage apart, and never repeats the secret", async () => {
    fetchMock.mockResolvedValueOnce(answer({ error: { description: "Authentication failed" } }, 401));
    await expect(verifyKeys(keys)).rejects.toMatchObject({ status: 409, code: "payment-provider-keys-rejected" });

    fetchMock.mockResolvedValueOnce(answer({ error: { description: `Bad not-a-real-secret amount` } }, 400));
    const refusal = await cancelPaymentLink(keys, "plink_1").catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(RazorpayRefusal);
    expect((refusal as Error).message).toContain("amount");
    expect((refusal as Error).message).not.toContain("not-a-real-secret");

    for (const response of [answer("<html>", 200), answer({}, 500), answer({}, 429)]) {
      fetchMock.mockResolvedValueOnce(response);
      await expect(verifyKeys(keys)).rejects.toMatchObject({ status: 502, code: "payment-provider-unavailable" });
    }
    fetchMock.mockRejectedValueOnce(new TypeError("network"));
    await expect(verifyKeys(keys)).rejects.toMatchObject({ status: 502 });
  });

  it("finds a link by Forge's own reference, or finds nothing", async () => {
    fetchMock.mockResolvedValueOnce(answer({ payment_links: [link({ reference_id: "opr_1" })] }));
    expect((await findPaymentLink(keys, "opr_1"))?.id).toBe("plink_1");
    expect(String(fetchMock.mock.calls[0]![0])).toContain("reference_id=opr_1");
    fetchMock.mockResolvedValueOnce(answer({ payment_links: [] }));
    expect(await findPaymentLink(keys, "opr_1")).toBeNull();
  });

  it("asks for a refund with a key that makes sending it twice safe, and nothing about the member or the reason", async () => {
    const refund = { id: "rfnd_1", amount: 5000, status: "pending", receipt: "rfr_1" };
    fetchMock.mockResolvedValueOnce(answer(refund));
    expect(await createRefund(keys, { paymentId: "pay_1", requestId: "rfr_1", amountMinor: 5000 })).toEqual({
      id: "rfnd_1",
      amountMinor: 5000,
      status: "pending",
      requestId: "rfr_1",
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(/\/payments\/pay_1\/refund$/);
    expect(new Headers(init!.headers).get("x-refund-idempotency")).toBe("rfr_1");
    expect(JSON.parse(String(init!.body))).toEqual({ amount: 5000, speed: "normal", receipt: "rfr_1" });
  });

  it("keeps a refusal apart from an answer that is still being made", async () => {
    fetchMock.mockResolvedValueOnce(answer({ error: { description: "Not enough balance" } }, 400));
    const refund = { paymentId: "pay_1", requestId: "rfr_1", amountMinor: 5000 };
    await expect(createRefund(keys, refund)).rejects.toMatchObject({ status: 400, message: "Not enough balance" });
    fetchMock.mockResolvedValueOnce(answer({ error: { description: "In progress" } }, 409));
    await expect(createRefund(keys, refund)).rejects.toMatchObject({ status: 409 });
  });

  it("finds a refund by Forge's own reference among those of the payment", async () => {
    const items = [
      { id: "rfnd_0", amount: 100, status: "processed", receipt: null },
      { id: "rfnd_1", amount: 5000, status: "processed", receipt: "rfr_1" },
    ];
    fetchMock.mockImplementation(async () => answer({ items }));
    expect(await findRefund(keys, "pay_1", "rfr_1")).toMatchObject({ id: "rfnd_1" });
    expect(await findRefund(keys, "pay_1", "rfr_2")).toBeNull();
  });

  it("knows a test key", () => {
    expect(isTestKey("rzp_test_x")).toBe(true);
    expect(isTestKey("rzp_live_x")).toBe(false);
    expect(isTestKey(null)).toBe(false);
  });
});

describe("Razorpay payment messages", () => {
  it("links a paid payment link to the request that made it", () => {
    const parsed = parseRazorpayWebhook({
      event: "payment_link.paid",
      payload: {
        payment_link: {
          entity: { id: "plink_1", reference_id: "opr_1", notes: { forge_invoice_id: "inv_1" } },
        },
        payment: { entity: { id: "pay_1", amount: 150000, currency: "INR", status: "captured" } },
      },
    } as never);
    expect(parsed).toMatchObject({ requestId: "opr_1", invoiceId: "inv_1", amountMinor: 150000 });
  });

  it("reads each refund as an event of its own, with the refund's amount and not the payment's", () => {
    const read = (refund: Record<string, unknown>) =>
      parseRazorpayWebhook({
        event: "refund.processed",
        payload: {
          refund: { entity: { status: "processed", currency: "INR", ...refund } },
          payment: { entity: { id: "pay_1", amount: 150000, currency: "INR", status: "refunded" } },
        },
      } as never);
    const ours = read({ id: "rfnd_1", amount: 5000, receipt: "rfr_1" });
    expect(ours).toMatchObject({ amountMinor: 5000, paymentReference: "pay_1", refund: { requestId: "rfr_1" } });
    const outside = read({ id: "rfnd_2", amount: 700, receipt: "their own note" });
    expect(outside.refund).toMatchObject({ id: "rfnd_2", requestId: null });
    expect(new Set([ours.externalEventId, outside.externalEventId])).toEqual(
      new Set(["refund.processed:rfnd_1", "refund.processed:rfnd_2"]),
    );
  });
});
