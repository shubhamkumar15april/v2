import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { invalid } from "../api/problem";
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

export interface WebhookVerifyInput {
  rawBody: string;
  signatureHeader: string;
  secret: string;
  timestampHeader?: string | null;
  toleranceSeconds?: number;
  requireTimestamp?: boolean;
  nowMs?: number;
}

/**
 * Verifies HMAC-SHA256 payment webhook signatures across common provider header conventions:
 *  - Stripe style: `t=<unix>,v1=<hex>`
 *  - Generic style: `sha256=<hex>` + timestamp header
 *  - Raw lowercase hex digest (e.g., Razorpay X-Razorpay-Signature)
 */
export function verifyHmacWebhookSignature(input: WebhookVerifyInput): boolean {
  const sig = input.signatureHeader.trim();
  if (!sig || !input.secret || input.secret.length < 24) return false;

  const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
  const tolerance = input.toleranceSeconds ?? 300;

  const parts = new Map<string, string>();
  if (sig.includes(",") && sig.includes("=")) {
    for (const token of sig.split(",")) {
      const idx = token.indexOf("=");
      if (idx > 0) parts.set(token.slice(0, idx).trim(), token.slice(idx + 1).trim());
    }
  }

  let payloadToSign = input.rawBody;
  let candidateHex = sig;
  const tsValue = parts.get("t") ?? input.timestampHeader?.trim();
  if (input.requireTimestamp && !tsValue) {
    return false;
  }
  if (tsValue) {
    if (!/^\d{9,12}$/.test(tsValue)) return false;
    const tsNum = Number(tsValue);
    if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > tolerance) {
      return false;
    }
    if (parts.has("v1")) {
      payloadToSign = `${tsValue}.${input.rawBody}`;
      candidateHex = parts.get("v1")!;
    } else if (input.timestampHeader?.trim()) {
      payloadToSign = `${tsValue}.${input.rawBody}`;
      candidateHex = sig.toLowerCase().startsWith("sha256=") ? sig.slice(7).trim() : sig;
    }
  } else if (sig.toLowerCase().startsWith("sha256=")) {
    candidateHex = sig.slice(7).trim();
  }

  if (!/^[a-fA-F0-9]{64}$/.test(candidateHex)) return false;

  const expectedHex = createHmac("sha256", input.secret).update(payloadToSign, "utf8").digest("hex");
  return timingSafeEqual(Buffer.from(expectedHex, "hex"), Buffer.from(candidateHex, "hex"));
}

/**
 * Computes bounded exponential retry backoff seconds: 60s, 240s, 960s, 3600s...
 */
export function computeRetryBackoffSeconds(attemptCount: number): number {
  const step = Math.max(1, attemptCount);
  return Math.min(3600, 60 * 4 ** (step - 1));
}
