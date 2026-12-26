import "server-only";
import type { Context } from "../api/context";
import { decryptProviderSecret } from "../platform/provider-crypto";
import type { RazorpayKeys } from "../platform/razorpay";

/** Payments are collected through Razorpay only; also the ledger's `method` for them. */
export const PAYMENT_PROVIDER = "razorpay";
/** The key secret is encrypted for this use only: a webhook secret pasted into its column would not decrypt. */
export const paymentKeyAad = (branchId: string) => `provider:${branchId}:payment:api`;

/** The API keys of the branch's connector; null while Razorpay is not connected for taking payments. */
export async function paymentKeys(context: Context, branchId: string): Promise<RazorpayKeys | null> {
  const row = await context.db.one<{ api_key_id: string | null; api_key_ciphertext: string | null }>(
    `SELECT to_jsonb(c)->>'api_key_id' AS api_key_id, to_jsonb(c)->>'api_key_ciphertext' AS api_key_ciphertext
     FROM forge.provider_connectors c WHERE branch_id=$1 AND category='payment' AND enabled`,
    [branchId],
  );
  if (!row?.api_key_id || !row.api_key_ciphertext) return null;
  return { keyId: row.api_key_id, keySecret: decryptProviderSecret(row.api_key_ciphertext, paymentKeyAad(branchId)) };
}
