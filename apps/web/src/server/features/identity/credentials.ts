import "server-only";
import { createHash } from "node:crypto";
import type { Context } from "../../api/context";
import { string } from "../../api/input";
import { conflict, invalid, Problem } from "../../api/problem";
import { signature } from "../../platform/crypto";
import { authAdmin } from "../../platform/supabase-auth";

export function validatePassword(raw: unknown): string {
  if (typeof raw !== "string" || raw.length < 12 || raw.length > 256 || raw.includes("\0")) {
    invalid("Password must be between 12 and 256 characters.");
  }
  const breached = [
    "123456789012",
    "password1234",
    "password12345",
    "qwertyuiop12",
    "letmein12345",
    "admin1234567",
    "welcome12345",
    "forgefitness1",
    "changeme1234",
    "iloveyou1234",
  ];
  if (breached.includes(raw.toLowerCase()))
    invalid("Password appears in known breached-password lists. Choose a unique password.");
  return raw;
}

export function providerPassword(password: string): string {
  // Preserve long and multi-byte Forge passphrases across Supabase's bcrypt input boundary.
  const encodingPrefix = "forge-h:";
  if (Buffer.byteLength(password, "utf8") <= 72 && !password.startsWith(encodingPrefix)) return password;
  return `${encodingPrefix}${createHash("sha384").update(password).digest("base64url")}`;
}

export function normalizedEmail(value: unknown): string {
  const email = string(value, "email").toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid("Enter a valid email address.");
  return email;
}

export async function provisionAccount(
  context: Context,
  email: string,
  password: string,
  operation: string,
): Promise<string> {
  const admin = authAdmin();
  const { data, error } = await admin.createUser({
    email,
    password: providerPassword(password),
    email_confirm: true,
    app_metadata: { forge_operation: operation },
  });
  if (data.user && !error) return data.user.id;
  if (error?.status === 422 || error?.code === "email_exists") {
    const previous = await context.db.one<{ uid: string | null }>("SELECT forge.provisioned_auth_user($1,$2) AS uid", [
      email,
      operation,
    ]);
    if (previous?.uid) {
      const retried = await admin.updateUserById(previous.uid, { password: providerPassword(password) });
      if (!retried.error) return previous.uid;
    }
    if (error.code === "weak_password" || error.code === "validation_failed")
      invalid("Supabase rejected the email or password.");
    conflict("Email is already registered.", "duplicate-email");
  }
  throw new Problem(503, "auth-unavailable", "Supabase Auth is temporarily unavailable.");
}

export function clientAddress(request: Pick<Request, "headers">): string {
  // CF-Connecting-IP is only trusted when running on Cloudflare Workers.
  const isCloudflare = Boolean((globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")]);
  const cfIp = isCloudflare ? request.headers.get("cf-connecting-ip")?.trim() || null : null;
  // Outside Cloudflare, only trust X-Forwarded-For (rightmost hop added by proxy) when FORGE_TRUST_PROXY=true.
  const trustProxy = !isCloudflare && process.env.FORGE_TRUST_PROXY?.trim().toLowerCase() === "true";
  const forwardedHops = trustProxy
    ? (request.headers.get("x-forwarded-for") ?? "")
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
    : [];
  const proxyIp = forwardedHops.at(-1) ?? null;
  return cfIp ?? proxyIp ?? "direct";
}

const BURST_THROTTLE_KEY = Symbol.for("forge.burst_throttle");
type BurstEntry = { count: number; resetAt: number };

export function burstThrottle(
  key: string,
  maxRequests: number,
  windowMs = 60_000,
): { allowed: boolean; retryAfterSeconds: number; remaining: number } {
  const store = globalThis as Record<symbol, Map<string, BurstEntry> | undefined>;
  let buckets = store[BURST_THROTTLE_KEY];
  if (!buckets) {
    buckets = new Map<string, BurstEntry>();
    store[BURST_THROTTLE_KEY] = buckets;
  }
  const now = Date.now();
  if (buckets.size > 10_000) {
    for (const [entryKey, entry] of buckets) {
      if (entry.resetAt <= now) buckets.delete(entryKey);
      if (buckets.size <= 8_000) break;
    }
    if (buckets.size > 10_000) buckets.clear();
  }
  const current = buckets.get(key);
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0, remaining: Math.max(0, maxRequests - 1) };
  }
  current.count += 1;
  if (current.count > maxRequests) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
      remaining: 0,
    };
  }
  return {
    allowed: true,
    retryAfterSeconds: 0,
    remaining: Math.max(0, maxRequests - current.count),
  };
}

export function clearBurstThrottle(): void {
  const store = globalThis as Record<symbol, Map<string, BurstEntry> | undefined>;
  store[BURST_THROTTLE_KEY]?.clear();
}

export async function throttle(
  context: Context,
  key: string,
  subject = "",
  maxAttempts = 10,
  scope: "ip" | "global" = "ip",
): Promise<number> {
  const address = scope === "ip" ? clientAddress(context.request) : "global";
  const cappedLimit = Math.min(10, Math.max(1, maxAttempts));
  const row = await context.db.one<{ attempts: number }>(
    `
    INSERT INTO forge.auth_throttles (bucket, minute, attempts)
    VALUES ($1, date_trunc('minute',now()), 1)
    ON CONFLICT (bucket, minute) DO UPDATE SET attempts=least(11,auth_throttles.attempts+1)
    RETURNING attempts
  `,
    [signature(`rate:${address}:${key}:${subject}`)],
  );
  const attempts = row?.attempts ?? 1;
  if (attempts > cappedLimit) {
    context.headers.set("Retry-After", "60");
    throw new Problem(429, "rate-limit-exceeded", "Maximum attempts per minute exceeded. Try again shortly.");
  }
  return attempts;
}

export function badLogin(): never {
  throw new Problem(401, "invalid-credentials", "Invalid email, password, or MFA code.");
}
