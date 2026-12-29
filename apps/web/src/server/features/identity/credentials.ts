import "server-only";
import { createHash } from "node:crypto";
import type { Context } from "../../api/context";
import { string } from "../../api/input";
import { easyToGuess } from "../../domain/password";
import { conflict, invalid, Problem } from "../../domain/problem";
import { clientAddress } from "../../platform/client-address";
import { hash, signature } from "../../platform/crypto";
import { authAdmin } from "../../platform/supabase-auth";
import { acrossOrganizations } from "../../platform/data-scope";
import type { Session } from "../../domain/access";
import { accountActor, audit } from "../../services/audit";
import { endThisSession } from "../../services/sessions";
import { sessionCookie } from "./session";

/** `about` is what is known of the person: email address, name, gym. */
export function validatePassword(raw: unknown, ...about: string[]): string {
  if (typeof raw !== "string" || raw.length < 12 || raw.length > 256 || raw.includes("\0")) {
    invalid("Password must be between 12 and 256 characters.");
  }
  if (easyToGuess(raw, about))
    invalid("This password is easy to guess. Avoid common words, number rows and your own name.");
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

/** Marks the sign-in made for somebody who is invited. It belongs to the address, whichever invitation they use. */
export const invitationIdentity = (email: string) => signature(`invitation:${email}`);

/** The sign-in an earlier attempt at one of these operations made, as long as no account uses it. */
export async function unclaimedIdentity(context: Context, email: string, ...operations: string[]) {
  const row = await acrossOrganizations(context, () =>
    context.db.one<{ uid: string }>(
      `SELECT p.uid FROM unnest($2::text[]) AS o(operation)
         CROSS JOIN LATERAL (SELECT forge.provisioned_auth_user($1,o.operation) AS uid) p
       WHERE p.uid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM forge.users u WHERE u.auth_user_id=p.uid) LIMIT 1`,
      [email, operations],
    ),
  );
  return row?.uid ?? null;
}

/**
 * Creates a sign-in at the provider, or takes over the one an earlier attempt of the same operation (or of `orOf`) made.
 * `keepPassword` leaves the password of an existing one alone.
 */
export async function provisionAccount(
  context: Context,
  email: string,
  password: string,
  operation: string,
  { orOf, keepPassword = false }: { orOf?: string; keepPassword?: boolean } = {},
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
    const previous = await unclaimedIdentity(context, email, operation, ...(orOf ? [orOf] : []));
    if (previous) {
      if (keepPassword) return previous;
      const retried = await admin.updateUserById(previous, { password: providerPassword(password) });
      if (!retried.error) return previous;
    }
    if (error.code === "weak_password" || error.code === "validation_failed")
      invalid("Supabase rejected the email or password.");
    conflict("Email is already registered.", "duplicate-email");
  }
  throw new Problem(503, "auth-unavailable", "Supabase Auth is temporarily unavailable.");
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

/** Counts a wrong password or code; the fifth in a row locks the account for 15 minutes. True when it is locked now. */
async function countFailure(context: Context, userId: string): Promise<boolean> {
  const row = await context.db.one<{ locked: boolean }>(
    `
      UPDATE forge.users SET failed_login_count=CASE WHEN failed_login_count>=4 THEN 0 ELSE failed_login_count+1 END,
        locked_until=CASE WHEN failed_login_count>=4 THEN now()+interval '15 minutes' ELSE locked_until END
      WHERE id=$1 AND (locked_until IS NULL OR locked_until<=now()) RETURNING coalesce(locked_until>now(),false) AS locked
    `,
    [userId],
  );
  return row?.locked === true;
}

/** Somebody who is not signed in gave a wrong password or code for this account. */
export async function recordFailedLogin(
  context: Context,
  userId: string,
  factor: "password" | "code" | "email-code" = "password",
): Promise<void> {
  await context.db.transaction(async () => {
    const locked = await countFailure(context, userId);
    const actor = await accountActor(context, userId);
    // Nobody proved to be this person, so the row does not say that they did it.
    if (actor)
      await audit(
        context,
        "auth.sign_in_failed",
        "user",
        userId,
        { factor, locked },
        {
          ...actor,
          userId: null,
          role: "anonymous",
        },
      );
  });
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
    await countFailure(context, actor.userId);
    const lock = await context.db.one("SELECT 1 FROM forge.users WHERE id=$1 AND locked_until>now()", [actor.userId]);
    if (lock) {
      await endThisSession(context, actor.id, "step_up_locked");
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

/** How often `throttle` counted this in the last day, for what a limit per minute alone would still let somebody guess. */
export async function attemptsToday(context: Context, key: string, subject: string): Promise<number> {
  const row = await context.db.one<{ attempts: number }>(
    `SELECT coalesce(sum(attempts),0)::int AS attempts FROM forge.auth_throttles
     WHERE bucket=$1 AND minute>now()-interval '1 day'`,
    [signature(`rate:global:${key}:${subject}`)],
  );
  return row?.attempts ?? 0;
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
