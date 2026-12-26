import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { csvDownload } from "@/server/api/csv";
import { makeContext } from "@/server/api/context";
import { json, limit } from "@/server/api/input";
import { ilikePattern } from "@/server/api/pagination";
import { throttle } from "@/server/features/identity/credentials";
import nextConfig from "../../../../next.config";

describe("Security hardening & pen-test regressions", () => {
  const originalSecret = process.env.FORGE_APP_SECRET;
  const originalTrustProxy = process.env.FORGE_TRUST_PROXY;

  beforeEach(() => {
    process.env.FORGE_APP_SECRET = Buffer.alloc(32, 9).toString("base64url");
    delete process.env.FORGE_TRUST_PROXY;
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.FORGE_APP_SECRET;
    else process.env.FORGE_APP_SECRET = originalSecret;

    if (originalTrustProxy === undefined) delete process.env.FORGE_TRUST_PROXY;
    else process.env.FORGE_TRUST_PROXY = originalTrustProxy;
  });

  it("rejects NUL bytes and truncates oversized search queries in ilikePattern", () => {
    expect(() => ilikePattern("bad\0query")).toThrow(/Invalid search query/i);
    const long = "a".repeat(200);
    expect(ilikePattern(long)).toBe(`%${"a".repeat(120)}%`);
  });

  it("neutralizes spreadsheet formula prefixes including BOM, tabs, and carriage returns in CSV downloads", async () => {
    const req = new NextRequest("https://forge.example/api/v1/reports/test");
    const ctx = makeContext(req, {} as never, {});
    const res = csvDownload(ctx, "test.csv", [
      ["=cmd|' /C calc'!A0", "+1+1", "-2", "@SUM(1,2)", "\ufeff=1+1", "\tcmd", "\rcmd", "normal text"],
    ]);
    const bytes = new Uint8Array(await res.arrayBuffer());
    // Excel reads the file as UTF-8 only with a byte order mark first.
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain(`"'=cmd|' /C calc'!A0"`);
    expect(text).toContain(`"'+1+1"`);
    expect(text).toContain(`"'-2"`);
    expect(text).toContain(`"'@SUM(1,2)"`);
    expect(text).toContain(`"'\ufeff=1+1"`);
    expect(text).toContain(`"'\tcmd"`);
    expect(text).toContain(`"'\rcmd"`);
    expect(text).toContain(`"normal text"`);
  });

  it("ignores spoofed X-Forwarded-For headers when FORGE_TRUST_PROXY is unset and enforces global scope", async () => {
    const seenBuckets: string[] = [];
    const db = {
      one: vi.fn(async (_sql: string, values?: unknown[]) => {
        seenBuckets.push(String(values?.[0] ?? ""));
        return { attempts: 1 };
      }),
    };

    const reqA = new NextRequest("http://127.0.0.1:3000/api/v1/auth/login", {
      headers: { "x-forwarded-for": "198.51.100.1" },
    });
    const reqB = new NextRequest("http://127.0.0.1:3000/api/v1/auth/login", {
      headers: { "x-forwarded-for": "203.0.113.99" },
    });

    await throttle(makeContext(reqA, db as never, {}), "auth", "user@example.com");
    await throttle(makeContext(reqB, db as never, {}), "auth", "user@example.com");
    expect(seenBuckets[0]).toBe(seenBuckets[1]);

    // Even when FORGE_TRUST_PROXY=true, scope="global" still pins to a single non-IP bucket.
    process.env.FORGE_TRUST_PROXY = "true";
    await throttle(makeContext(reqA, db as never, {}), "mfa-challenge", "tok_hash", 5, "global");
    await throttle(makeContext(reqB, db as never, {}), "mfa-challenge", "tok_hash", 5, "global");
    expect(seenBuckets[2]).toBe(seenBuckets[3]);
    expect(seenBuckets[2]).not.toBe(seenBuckets[0]);
  });

  it("forces Secure cookies on production non-localhost domains even without x-forwarded-proto", () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      const req = new NextRequest("http://forge.example/api/v1/auth/login");
      const ctx = makeContext(req, {} as never, {});
      ctx.cookie("forge_session", "a".repeat(43), 600);
      const finalized = ctx.finalize(new Response(null, { status: 200 }));
      const setCookie = finalized.headers.get("set-cookie") ?? "";
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie.toLowerCase()).toContain("secure");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("emits baseline security headers across routes in next.config.ts", async () => {
    const headerRules = await nextConfig.headers?.();
    const globalRule = headerRules?.find((r) => r.source === "/(.*)");
    expect(globalRule).toBeDefined();
    const map = new Map(globalRule!.headers.map((h) => [h.key, h.value]));
    expect(map.get("X-Content-Type-Options")).toBe("nosniff");
    expect(map.get("X-Frame-Options")).toBe("DENY");
    expect(map.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(map.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(map.get("Content-Security-Policy")).toContain("object-src 'none'");
    const permissions = map.get("Permissions-Policy")!.split(", ");
    for (const feature of ["camera", "microphone", "geolocation", "payment", "clipboard-read"])
      expect(permissions).toContain(`${feature}=()`);
    expect(permissions).toContain("clipboard-write=(self)");
    expect(permissions).toContain('fullscreen=(self "https://iframe.mediadelivery.net")');
  });

  it("blocks non-JSON content types, prototype pollution keys, and respects max bounds in input helpers", async () => {
    const plainReq = new NextRequest("https://forge.example/api/v1/members", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ firstName: "Hack" }),
    });
    await expect(json(makeContext(plainReq, {} as never, {}))).rejects.toMatchObject({
      status: 415,
      code: "unsupported-media-type",
    });

    const protoReq = new NextRequest("https://forge.example/api/v1/members", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"__proto__":{"isAdmin":true},"firstName":"Aarav"}',
    });
    await expect(json(makeContext(protoReq, {} as never, {}))).rejects.toMatchObject({
      status: 400,
      code: "validation-error",
    });

    const limOver = new NextRequest("https://forge.example/api/v1/members?limit=200");
    expect(() => limit(makeContext(limOver, {} as never, {}))).toThrow();
    expect(limit(makeContext(limOver, {} as never, {}), 100, 200)).toBe(200);
  });
});
