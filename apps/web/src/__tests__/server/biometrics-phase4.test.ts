// @vitest-environment node
import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { Problem } from "@/server/api/problem";
import {
  computeRetryBackoffSeconds,
  normalizeProviderEndpointUrl,
  verifyHmacWebhookSignature,
} from "@/server/platform/provider-crypto";

describe("M5 Phase 4 provider security, webhook verification & retry backoff", () => {
  it("verifies HMAC-SHA256 webhook signatures across raw, sha256=, and timestamped v1= formats", () => {
    const secret = "whsec_forge_test_secret_12345";
    const body = JSON.stringify({ eventId: "evt_001", eventType: "payment.captured", amountMinor: 250000 });
    const rawHex = createHmac("sha256", secret).update(body, "utf8").digest("hex");

    expect(verifyHmacWebhookSignature({ rawBody: body, signatureHeader: rawHex, secret })).toBe(true);
    expect(verifyHmacWebhookSignature({ rawBody: body, signatureHeader: `sha256=${rawHex}`, secret })).toBe(true);

    const nowMs = 1_796_823_000_000;
    const ts = Math.floor(nowMs / 1000);
    const v1Hex = createHmac("sha256", secret).update(`${ts}.${body}`, "utf8").digest("hex");
    expect(
      verifyHmacWebhookSignature({
        rawBody: body,
        signatureHeader: `t=${ts},v1=${v1Hex}`,
        secret,
        nowMs,
      }),
    ).toBe(true);

    // Reject stale timestamp > 300s tolerance
    expect(
      verifyHmacWebhookSignature({
        rawBody: body,
        signatureHeader: `t=${ts - 600},v1=${createHmac("sha256", secret).update(`${ts - 600}.${body}`).digest("hex")}`,
        secret,
        nowMs,
      }),
    ).toBe(false);

    // Reject tampered payload / bad hex
    expect(verifyHmacWebhookSignature({ rawBody: `${body} `, signatureHeader: rawHex, secret })).toBe(false);
    expect(verifyHmacWebhookSignature({ rawBody: body, signatureHeader: "not-hex", secret })).toBe(false);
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
