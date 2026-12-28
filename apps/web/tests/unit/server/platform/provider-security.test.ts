import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { Problem } from "@/server/domain/problem";
import {
  computeRetryBackoffSeconds,
  normalizeProviderEndpointUrl,
  verifyRazorpaySignature,
} from "@/server/platform/provider-crypto";

describe("M5 Phase 4 provider security, webhook verification & retry backoff", () => {
  it("verifies Razorpay X-Razorpay-Signature (hex HMAC-SHA256 of the raw body) only", () => {
    const secret = "whsec_forge_test_secret_12345";
    const body = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_1" } } } });
    const rawHex = createHmac("sha256", secret).update(body, "utf8").digest("hex");

    expect(verifyRazorpaySignature(body, rawHex, secret)).toBe(true);
    expect(verifyRazorpaySignature(body, rawHex.toUpperCase(), secret)).toBe(true);
    // Stripe and generic conventions are no longer accepted
    expect(verifyRazorpaySignature(body, `sha256=${rawHex}`, secret)).toBe(false);
    expect(verifyRazorpaySignature(body, `t=1796823000,v1=${rawHex}`, secret)).toBe(false);
    // Tampered payload, bad hex, missing header, weak secret
    expect(verifyRazorpaySignature(`${body} `, rawHex, secret)).toBe(false);
    expect(verifyRazorpaySignature(body, "not-hex", secret)).toBe(false);
    expect(verifyRazorpaySignature(body, null, secret)).toBe(false);
    const weak = "short-secret";
    expect(verifyRazorpaySignature(body, createHmac("sha256", weak).update(body).digest("hex"), weak)).toBe(false);
  });

  it("enforces HTTPS-only SSRF protection on external messaging/payment endpoints", () => {
    expect(normalizeProviderEndpointUrl("https://hooks.forgegym.example/notify/")).toBe(
      "https://hooks.forgegym.example/notify",
    );
    expect(() => normalizeProviderEndpointUrl("http://hooks.forgegym.example/notify")).toThrow(Problem);
    expect(() => normalizeProviderEndpointUrl("https://192.168.1.10/relay")).toThrow(Problem);
    expect(() => normalizeProviderEndpointUrl("https://169.254.169.254/latest")).toThrow(Problem);
    expect(() => normalizeProviderEndpointUrl("https://user:pass@hooks.forgegym.example")).toThrow(Problem);
  });

  it("computes bounded exponential retry backoff windows", () => {
    expect(computeRetryBackoffSeconds(1)).toBe(60);
    expect(computeRetryBackoffSeconds(2)).toBe(240);
    expect(computeRetryBackoffSeconds(3)).toBe(960);
    expect(computeRetryBackoffSeconds(4)).toBe(3600);
    expect(computeRetryBackoffSeconds(10)).toBe(3600);
  });
});
