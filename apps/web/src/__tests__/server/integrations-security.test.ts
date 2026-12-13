// @vitest-environment node
import { createHmac, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { Problem } from "@/server/api/problem";
import { decryptApiKey, encryptApiKey, normalizeIdmsBaseUrl } from "@/server/platform/biometric-idms";
import {
  assertSafeOutboundTarget,
  assertStrongConnectorSecret,
  isNonPublicIp,
  readBoundedJsonResponse,
  redactUpstreamMessage,
} from "@/server/platform/outbound-security";
import { normalizeProviderEndpointUrl, verifyHmacWebhookSignature } from "@/server/platform/provider-crypto";

describe("M5 Adversarial Integration Security Hardening", () => {
  const originalSecret = process.env.FORGE_APP_SECRET;

  beforeEach(() => {
    process.env.FORGE_APP_SECRET = randomBytes(32).toString("base64url");
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.FORGE_APP_SECRET;
    } else {
      process.env.FORGE_APP_SECRET = originalSecret;
    }
    vi.restoreAllMocks();
  });

  it("blocks hex, integer, octal, IPv4-mapped IPv6, CGNAT, ULA, and wildcard DNS SSRF bypasses", () => {
    expect(isNonPublicIp("0x7f000001")).toBe(true);
    expect(isNonPublicIp("2130706433")).toBe(true);
    expect(isNonPublicIp("0177.0.0.1")).toBe(true);
    expect(isNonPublicIp("::ffff:169.254.169.254")).toBe(true);
    expect(isNonPublicIp("::ffff:a9fe:a9fe")).toBe(true);
    expect(isNonPublicIp("100.64.0.1")).toBe(true);
    expect(isNonPublicIp("fd00::1")).toBe(true);

    const blockedUrls = [
      "https://[::ffff:169.254.169.254]/latest",
      "https://[::ffff:127.0.0.1]/admin",
      "https://100.64.0.5/internal",
      "https://[fd00::1]/api",
      "https://127.0.0.1.nip.io/hook",
      "https://169.254.169.254.sslip.io/hook",
      "https://metadata.google.internal/computeMetadata",
    ];
    for (const url of blockedUrls) {
      expect(() => normalizeProviderEndpointUrl(url)).toThrow(Problem);
      expect(() => normalizeIdmsBaseUrl(url, true)).toThrow(Problem);
    }

    // Private RFC-1918 IP is still allowed ONLY on local biometric bridge with explicit allowLanHttp=true
    expect(normalizeIdmsBaseUrl("http://192.168.1.66:8001", true)).toBe("http://192.168.1.66:8001");
    // But metadata link-local stays blocked even when allowLanHttp=true
    expect(() => normalizeIdmsBaseUrl("http://169.254.169.254", true)).toThrow(Problem);
  });

  it("binds encrypted credentials to branch & category via AES-256-GCM AAD", () => {
    const raw = "super-secret-tenant-api-key-9999";
    const cipherBranchA = encryptApiKey(raw, "biometric:br_A");

    expect(cipherBranchA.startsWith("frg_bio2.")).toBe(true);
    expect(decryptApiKey(cipherBranchA, "biometric:br_A")).toBe(raw);
    expect(() => decryptApiKey(cipherBranchA, "biometric:br_B")).toThrow();
    expect(() => decryptApiKey(cipherBranchA)).toThrow();
  });

  it("rejects vendor documentation sample keys, weak secrets, and redacts leaked tokens in errors", () => {
    expect(() => assertStrongConnectorSecret("T!meW@tch#123@", 12, "API key")).toThrow(Problem);
    expect(() => assertStrongConnectorSecret("short-key", 12, "API key")).toThrow(Problem);
    expect(() => assertStrongConnectorSecret("aaaaaaaaaaaaaaaaaaaa", 12, "API key")).toThrow(Problem);
    expect(assertStrongConnectorSecret("ForgeProdKey#2026_Secure!", 12, "API key")).toBe("ForgeProdKey#2026_Secure!");

    const scrubbed = redactUpstreamMessage("Auth error: Bearer secret_token_xyz failed for key my-super-secret", [
      "my-super-secret",
    ]);
    expect(scrubbed).not.toContain("secret_token_xyz");
    expect(scrubbed).not.toContain("my-super-secret");
    expect(scrubbed).toContain("[REDACTED]");
  });

  it("enforces bounded JSON reads and timestamped anti-replay signatures", async () => {
    const oversized = new Response("x".repeat(4096), {
      headers: { "Content-Length": "4096" },
    });
    await expect(readBoundedJsonResponse(oversized, 1024)).rejects.toMatchObject({
      status: 502,
      code: "upstream-payload-too-large",
    });

    const streamOversized = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("{" + "a".repeat(2048) + "}"));
          controller.close();
        },
      }),
    );
    await expect(readBoundedJsonResponse(streamOversized, 512)).rejects.toMatchObject({
      status: 502,
      code: "upstream-payload-too-large",
    });

    const secret = "whsec_high_entropy_signing_key_12345";
    const body = JSON.stringify({ eventId: "evt_99", amountMinor: 50000 });
    const nowMs = 1_796_823_000_000;
    const ts = String(Math.floor(nowMs / 1000));
    const sigRawOnly = createHmac("sha256", secret).update(body).digest("hex");

    // When requireTimestamp=true, unsigned-timestamp signatures fail
    expect(
      verifyHmacWebhookSignature({
        rawBody: body,
        signatureHeader: `sha256=${sigRawOnly}`,
        secret,
        requireTimestamp: true,
        nowMs,
      }),
    ).toBe(false);

    // Timestamped signature succeeds within tolerance
    const sigTimestamped = createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
    expect(
      verifyHmacWebhookSignature({
        rawBody: body,
        signatureHeader: `sha256=${sigTimestamped}`,
        timestampHeader: ts,
        secret,
        requireTimestamp: true,
        nowMs,
      }),
    ).toBe(true);
  });

  it("checks live DNS lookups on outbound URLs to stop DNS rebinding", async () => {
    await expect(assertSafeOutboundTarget("https://localhost/hook", false)).rejects.toThrow(Problem);
    await expect(assertSafeOutboundTarget("https://169.254.169.254/latest", true)).rejects.toThrow(Problem);
  });
});
