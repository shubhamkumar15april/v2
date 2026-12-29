// Stands in for the services Forge calls over the internet. Any other address is refused, so these tests never leave
// this machine.
import { randomBytes } from "node:crypto";

const relay = "https://relay.example.com/";
const razorpay = "https://api.razorpay.com/v1";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const newId = (prefix: string) => `${prefix}_${randomBytes(7).toString("hex")}`;

/** Payment links by id, as Razorpay would keep them. A test marks one as paid by changing it here. */
export const paymentLinks = new Map<string, Record<string, unknown>>();

interface FakeRefund {
  id: string;
  payment_id: string;
  amount: number;
  currency: string;
  receipt: string;
  status: string;
}
/** Refunds Razorpay made, with the key each was asked with; and how it answers the next ones. */
export const refunds = {
  made: [] as FakeRefund[],
  asked: 0,
  /** What becomes of a new refund; "refused" and "unreachable" make none, "lost" makes it but never answers. */
  next: "processed" as "processed" | "pending" | "refused" | "unreachable" | "lost",
};

/** What the messaging gateway was handed. */
export const relayed: { recipient: string; templateKey: string; payload: Record<string, unknown> }[] = [];

export async function fakeFetch(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const url = input instanceof Request ? input.url : String(input);
  const method = init.method ?? "GET";
  if (url.startsWith(relay)) {
    relayed.push(JSON.parse(String(init.body)));
    return json({ deliveryId: newId("msg") });
  }
  if (url.startsWith(razorpay)) return answerAsRazorpay(method, new URL(url), init);
  throw new Error(`A database test tried to reach ${new URL(url).host}.`);
}

function answerRefund(paymentId: string, { headers, body }: RequestInit): Response {
  refunds.asked += 1;
  const { amount, receipt } = JSON.parse(String(body)) as { amount: number; receipt: string };
  if (new Headers(headers).get("x-refund-idempotency") !== receipt)
    throw new Error("A refund was sent without its key.");
  if (refunds.next === "unreachable") throw new TypeError("fetch failed");
  if (refunds.next === "refused") {
    return json({ error: { description: "Your account does not have enough balance." } }, 400);
  }
  let refund = refunds.made.find((made) => made.receipt === receipt);
  if (!refund) {
    const status = refunds.next === "pending" ? "pending" : "processed";
    refund = { id: newId("rfnd"), payment_id: paymentId, amount, currency: "INR", receipt, status };
    refunds.made.push(refund);
  }
  if (refunds.next === "lost") throw new TypeError("fetch failed");
  return json(refund);
}

function answerAsRazorpay(method: string, url: URL, init: RequestInit): Response {
  const { body } = init;
  const path = url.pathname.replace("/v1", "").replace(/\/$/, "");
  const [, collection, id, action] = path.split("/");
  if (collection === "payments" && id && action === "refund" && method === "POST") return answerRefund(id, init);
  if (collection === "payments" && id && action === "refunds") {
    return json({ entity: "collection", items: refunds.made.filter((refund) => refund.payment_id === id) });
  }
  if (collection === "payments" && method === "GET") return json({ entity: "collection", count: 0, items: [] });
  if (collection === "payment_links") {
    if (method === "POST" && !id) {
      const link = {
        ...(JSON.parse(String(body)) as Record<string, unknown>),
        id: newId("plink"),
        short_url: `https://rzp.io/i/${randomBytes(4).toString("hex")}`,
        status: "created",
        payments: [],
      };
      paymentLinks.set(link.id, link);
      return json(link);
    }
    const link = id ? paymentLinks.get(id) : undefined;
    if (link && action === "cancel") link.status = "cancelled";
    if (link) return json(link);
    if (!id) return json({ payment_links: [] });
  }
  return json({ error: { description: "Not found" } }, 404);
}
