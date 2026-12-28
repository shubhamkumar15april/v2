import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { invalid } from "../domain/problem";
import { decryptApiKey, encryptApiKey, maskApiKey } from "./biometric-idms";
import { isNonPublicIp } from "./outbound-security";

export const encryptProviderSecret = (plaintext: string, aad?: string) => encryptApiKey(plaintext, aad);
export const decryptProviderSecret = (ciphertext: string, aad?: string) => decryptApiKey(ciphertext, aad);
export const maskProviderSecret = maskApiKey;

/**
 * Validates external payment/messaging endpoint URLs: requires HTTPS and blocks private/CGNAT/metadata hosts.
 */
export function normalizeProviderEndpointUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    invalid("Enter a valid HTTPS endpoint URL for the external provider.");
  }
  if (parsed.protocol !== "https:") {
    invalid("External provider endpoints must use HTTPS.");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    invalid("Provider endpoint URL must not contain embedded credentials, query strings, or fragments.");
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    host === "localhost" ||
    host === "metadata" ||
    host === "metadata.google.internal" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".arpa") ||
    host.endsWith(".nip.io") ||
    host.endsWith(".sslip.io") ||
    isNonPublicIp(host)
  ) {
    invalid("Blocked private, loopback, or metadata host in provider endpoint URL.");
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
}

/** Payment webhooks are Razorpay only: the header carries the hex HMAC-SHA256 of the raw body under the webhook secret. */
export const RAZORPAY_SIGNATURE_HEADER = "X-Razorpay-Signature";

/**
 * Verifies a Razorpay `X-Razorpay-Signature` header: lowercase/uppercase hex HMAC-SHA256 of the exact raw body,
 * compared in constant time. Secrets shorter than 24 characters never verify.
 */
export function verifyRazorpaySignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
): boolean {
  const sig = (signatureHeader ?? "").trim();
  if (!sig || !secret || secret.length < 24) return false;
  if (!/^[a-fA-F0-9]{64}$/.test(sig)) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  return timingSafeEqual(expected, Buffer.from(sig, "hex"));
}

/**
 * Computes bounded exponential retry backoff seconds: 60s, 240s, 960s, 3600s...
 */
export function computeRetryBackoffSeconds(attemptCount: number): number {
  const step = Math.max(1, attemptCount);
  return Math.min(3600, 60 * 4 ** (step - 1));
}
