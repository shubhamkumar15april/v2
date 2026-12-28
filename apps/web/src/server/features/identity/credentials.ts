import "server-only";
import { createHash } from "node:crypto";
import type { Context } from "../../api/context";
import { string } from "../../api/input";
import { conflict, invalid, Problem } from "../../domain/problem";
import { hash, signature } from "../../platform/crypto";
import { authAdmin } from "../../platform/supabase-auth";
import type { Session } from "../../domain/access";
import { audit } from "../../services/audit";
import { sessionCookie } from "./session";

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

/** The provider gave no verdict on the password (network, 5xx or its own rate limit), so it is not a wrong attempt. */
export function providerUnavailable(error: { status?: number }): boolean {
  return !error.status || error.status >= 500 || error.status === 429;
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
  /** How much this request counts for. */
  cost = 1,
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
    // Still full of running windows (a flood from many addresses): drop the oldest, never every count at once.
    for (const entryKey of buckets.keys()) {
      if (buckets.size <= 8_000) break;
      buckets.delete(entryKey);
    }
  }
  const current = buckets.get(key);
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: cost, resetAt: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0, remaining: Math.max(0, maxRequests - cost) };
  }
  current.count += cost;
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
  knownSessions().clear();
}

const KNOWN_SESSIONS_KEY = Symbol.for("forge.known_sessions");
const maxFailedSessions = 120;
const knownForMs = 600_000;

function knownSessions(): Map<string, number> {
  const store = globalThis as Record<symbol, Map<string, number> | undefined>;
  return (store[KNOWN_SESSIONS_KEY] ??= new Map());
}

/**
 * Stops a client that keeps presenting made-up session cookies before it reaches the database (the burst limit alone
 * is counted per cookie). Failed sessions are counted per client address; past the limit, that address's sessions are
 * refused for the rest of the minute unless this process has seen them work. When the address is unknown ("direct"),
 * nothing is refused, because every client would share the count. Same rule as .NET's SessionFailureGuard.
 */
export const sessionGuard = {
  check(address: string, rawSession: string): { allowed: boolean; retryAfterSeconds: number } {
    const open = { allowed: true, retryAfterSeconds: 0 };
    if (address === "direct") return open;
    const store = globalThis as Record<symbol, Map<string, BurstEntry> | undefined>;
    const failures = store[BURST_THROTTLE_KEY]?.get(`api:bad-session:ip:${address}`);
    const now = Date.now();
    if (!failures || failures.resetAt <= now || failures.count < maxFailedSessions) return open;
    if ((knownSessions().get(hash(rawSession)) ?? 0) > now) return open;
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((failures.resetAt - now) / 1000)) };
  },
  record(address: string, rawSession: string, valid: boolean): void {
    if (address === "direct") return;
    const known = knownSessions();
    const key = hash(rawSession);
    if (!valid) {
      known.delete(key);
      burstThrottle(`api:bad-session:ip:${address}`, maxFailedSessions, 60_000);
      return;
    }
    if (known.size >= 10_000) known.clear();
    known.set(key, Date.now() + knownForMs);
  },
};

/** Counts a wrong password or MFA code; the fifth in a row locks the account for 15 minutes. */
export async function recordFailedLogin(context: Context, userId: string): Promise<void> {
  await context.db.rows(
    `
      UPDATE forge.users SET failed_login_count=CASE WHEN failed_login_count>=4 THEN 0 ELSE failed_login_count+1 END,
        locked_until=CASE WHEN failed_login_count>=4 THEN now()+interval '15 minutes' ELSE locked_until END
      WHERE id=$1 AND (locked_until IS NULL OR locked_until<=now())
    `,
    [userId],
  );
}

/**
 * Refuses a password re-check while the account is locked. Without this a stolen, still-open session could keep
 * guessing the password that the sign-in page has already stopped accepting.
 */
export async function refuseWhileLocked(context: Context, userId: string): Promise<void> {
  const locked = await context.db.one("SELECT 1 FROM forge.users WHERE id=$1 AND locked_until>now()", [userId]);
  if (!locked) return;
  context.headers.set("Retry-After", "900");
  throw new Problem(429, "rate-limit-exceeded", "Too many incorrect attempts. Try again in 15 minutes.");
}

/**
 * A signed-in person entered a wrong password or authenticator code: it counts toward the same lock as a failed
 * sign-in, and the attempt that locks the account also ends this session. Call it outside any transaction that is about to fail.
 */
export async function recordFailedRecheck(
  context: Context,
  actor: Session,
  scopeAction: string,
  factor: "password" | "code",
): Promise<void> {
  const locked = await context.db.transaction(async () => {
    await recordFailedLogin(context, actor.userId);
    const lock = await context.db.one("SELECT 1 FROM forge.users WHERE id=$1 AND locked_until>now()", [actor.userId]);
    if (lock) {
      await context.db.rows(
        "UPDATE forge.sessions SET revoked_at=now(),revoke_reason='step_up_locked' WHERE id=$1 AND revoked_at IS NULL",
        [actor.id],
      );
    }
    await audit(context, "auth.step_up_failed", "user", actor.userId, { scopeAction, factor, locked: !!lock });
    return !!lock;
  });
  if (locked) context.cookie(sessionCookie, "", 0);
}

/** A correct re-check clears earlier typing mistakes, as a successful sign-in does. */
export async function clearFailedRechecks(context: Context, userId: string): Promise<void> {
  await context.db.rows("UPDATE forge.users SET failed_login_count=0 WHERE id=$1 AND failed_login_count<>0", [userId]);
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
