import "server-only";
import { Problem } from "../domain/problem";
import { readBoundedJsonResponse, redactUpstreamMessage } from "./outbound-security";

/** Fixed host: never taken from a setting, so it needs no SSRF guard. */
const API = "https://api.razorpay.com/v1";
const TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 262_144;

export interface RazorpayKeys {
  keyId: string;
  keySecret: string;
}

export interface CapturedPayment {
  id: string;
  amountMinor: number;
}

export interface PaymentLink {
  id: string;
  url: string;
  /** created, partially_paid, paid, cancelled or expired. */
  status: string;
  currency: string;
  captured: CapturedPayment | null;
}

export interface NewPaymentLink {
  referenceId: string;
  amountMinor: number;
  currency: string;
  description: string;
  expiresAt: Date;
  notes: Record<string, string>;
}

/** A refund as Razorpay reports it. */
export interface ProviderRefund {
  id: string;
  amountMinor: number;
  /** pending, processed or failed. */
  status: string;
}

export interface NewRefund {
  /** Razorpay's payment id. */
  paymentId: string;
  /** Forge's request: the refund's receipt, and the key that makes sending it twice safe. */
  requestId: string;
  amountMinor: number;
}

/** Forge's refund request ids start with this, so a webhook can be recognised as one of ours. */
export const REFUND_REQUEST_PREFIX = "rfr";

/** Razorpay understood the call and refused it (HTTP 4xx other than 401). */
export class RazorpayRefusal extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** Key IDs look like rzp_live_… and rzp_test_…; test keys take no real money. */
export const isTestKey = (keyId: string | null | undefined) => (keyId ?? "").startsWith("rzp_test_");

const unavailable = () =>
  new Problem(
    502,
    "payment-provider-unavailable",
    "Razorpay could not be reached. Try again, or take the payment another way.",
  );

export const keysRejected = () =>
  new Problem(
    409,
    "payment-provider-keys-rejected",
    "Razorpay did not accept the Key ID and Key Secret. An owner can enter them again.",
  );

async function call(
  keys: RazorpayKeys,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<Record<string, unknown>> {
  let response: Response;
  let data: unknown;
  try {
    response = await fetch(`${API}${path}`, {
      method,
      headers: {
        Accept: "application/json",
        Authorization: `Basic ${Buffer.from(`${keys.keyId}:${keys.keySecret}`, "utf8").toString("base64")}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...extraHeaders,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    data = await readBoundedJsonResponse<unknown>(response, MAX_RESPONSE_BYTES).catch((error: unknown) => {
      if (error instanceof SyntaxError) return null;
      throw error;
    });
  } catch {
    throw unavailable();
  }
  const fields = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  if (response.status === 401) throw keysRejected();
  if (response.status === 429 || response.status >= 500) throw unavailable();
  if (!response.ok) {
    const error = fields?.error as { description?: unknown } | undefined;
    const description = typeof error?.description === "string" ? error.description : `HTTP ${response.status}`;
    throw new RazorpayRefusal(redactUpstreamMessage(description, [keys.keySecret]), response.status);
  }
  if (!fields) throw unavailable();
  return fields;
}

function readLink(raw: Record<string, unknown>): PaymentLink {
  const url = typeof raw.short_url === "string" ? raw.short_url : "";
  // The address goes into a QR code and a link the payer opens, so only a plain HTTPS address is accepted.
  if (typeof raw.id !== "string" || !/^https:\/\/[a-z0-9.-]+\/[\w\-./]+$/i.test(url) || url.length > 255) {
    throw unavailable();
  }
  const payments = Array.isArray(raw.payments) ? (raw.payments as Array<Record<string, unknown>>) : [];
  const paid = payments.find(
    (p) => p?.status === "captured" && typeof p.payment_id === "string" && Number.isSafeInteger(p.amount),
  );
  return {
    id: raw.id,
    url,
    status: typeof raw.status === "string" ? raw.status : "",
    currency: typeof raw.currency === "string" ? raw.currency.toUpperCase() : "",
    captured: paid ? { id: paid.payment_id as string, amountMinor: paid.amount as number } : null,
  };
}

/** Proves the keys work with a call that reads one payment and changes nothing. */
export async function verifyKeys(keys: RazorpayKeys): Promise<void> {
  try {
    await call(keys, "GET", "/payments?count=1");
  } catch (error) {
    if (error instanceof RazorpayRefusal) throw keysRejected();
    throw error;
  }
}

/** No name, phone or email goes to Razorpay: the payer types their own on its page. */
export async function createPaymentLink(keys: RazorpayKeys, link: NewPaymentLink): Promise<PaymentLink> {
  return readLink(
    await call(keys, "POST", "/payment_links/", {
      amount: link.amountMinor,
      currency: link.currency,
      accept_partial: false,
      description: link.description,
      reference_id: link.referenceId,
      expire_by: Math.floor(link.expiresAt.getTime() / 1000),
      notify: { sms: false, email: false },
      reminder_enable: false,
      notes: link.notes,
    }),
  );
}

export async function getPaymentLink(keys: RazorpayKeys, linkId: string): Promise<PaymentLink> {
  return readLink(await call(keys, "GET", `/payment_links/${encodeURIComponent(linkId)}`));
}

/** The link already made for this reference, when an earlier answer was lost. */
export async function findPaymentLink(keys: RazorpayKeys, referenceId: string): Promise<PaymentLink | null> {
  const found = await call(keys, "GET", `/payment_links/?reference_id=${encodeURIComponent(referenceId)}`);
  const items = Array.isArray(found.payment_links) ? (found.payment_links as Array<Record<string, unknown>>) : [];
  const match = items.find((item) => item?.reference_id === referenceId);
  return match ? readLink(match) : null;
}

export async function cancelPaymentLink(keys: RazorpayKeys, linkId: string): Promise<PaymentLink> {
  return readLink(await call(keys, "POST", `/payment_links/${encodeURIComponent(linkId)}/cancel`));
}

/** Reads a refund entity, from an answer or from a signed webhook; null when it is not one. */
export function readRefund(raw: unknown): (ProviderRefund & { requestId: string | null }) | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const refund = raw as Record<string, unknown>;
  if (typeof refund.id !== "string" || !refund.id || refund.id.length > 64) return null;
  if (!Number.isSafeInteger(refund.amount) || (refund.amount as number) <= 0) return null;
  const receipt = typeof refund.receipt === "string" ? refund.receipt : "";
  return {
    id: refund.id,
    amountMinor: refund.amount as number,
    status: typeof refund.status === "string" ? refund.status : "",
    requestId: receipt.startsWith(`${REFUND_REQUEST_PREFIX}_`) && receipt.length <= 64 ? receipt : null,
  };
}

/**
 * Sends money back to whoever paid. The same request id always means the same refund at Razorpay, so a repeat after a
 * lost answer cannot send the money twice. The reason stays in Forge: it may name a person.
 */
export async function createRefund(keys: RazorpayKeys, refund: NewRefund): Promise<ProviderRefund> {
  const made = readRefund(
    await call(
      keys,
      "POST",
      `/payments/${encodeURIComponent(refund.paymentId)}/refund`,
      { amount: refund.amountMinor, speed: "normal", receipt: refund.requestId },
      { "X-Refund-Idempotency": refund.requestId },
    ),
  );
  if (!made) throw unavailable();
  return made;
}

/** The refund already made for this request, when an earlier answer was lost or it was still on its way. */
export async function findRefund(
  keys: RazorpayKeys,
  paymentId: string,
  requestId: string,
): Promise<ProviderRefund | null> {
  const found = await call(keys, "GET", `/payments/${encodeURIComponent(paymentId)}/refunds?count=100`);
  const items = Array.isArray(found.items) ? found.items : [];
  return items.map(readRefund).find((refund) => refund?.requestId === requestId) ?? null;
}
