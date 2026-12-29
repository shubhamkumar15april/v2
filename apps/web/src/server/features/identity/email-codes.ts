import type { Context, Route } from "../../api/context";
import { identify } from "../../api/context";
import { json, type Data } from "../../api/input";
import { roles } from "../../domain/access";
import { invalid, Problem } from "../../domain/problem";
import { logFailure } from "../../api/log";
import { hash } from "../../platform/crypto";
import { authClient, passwordClient } from "../../platform/supabase-auth";
import { afterResponse } from "../../services/after-response";
import { accountActor, audit } from "../../services/audit";
import {
  badLogin,
  normalizedEmail,
  providerUnavailable,
  recordFailedLogin,
  recordFailedRecheck,
  refuseWhileLocked,
  throttle,
  validatePassword,
} from "./credentials";
import type { User } from "./session";
import { completeSignIn, replacePassword } from "./sign-in";

/**
 * Codes sent to an email address by Supabase Auth: to sign in, to choose a new password, and to prove an address.
 * Supabase makes, expires and spends them; Forge adds its throttles, its account lock and its own answers. They are off
 * until FORGE_EMAIL_CODES=on, because without a mail server set up in Supabase no code would ever arrive.
 */
export const emailCodesOn = () => process.env.FORGE_EMAIL_CODES?.trim().toLowerCase() === "on";

function needEmailCodes(): void {
  if (!emailCodesOn())
    throw new Problem(503, "email-codes-off", "Email codes are not set up. Ask your gym's Owner to help you sign in.");
}

export const badCode = () => new Problem(401, "invalid-code", "That code is wrong or has expired. Ask for a new one.");

export function codeOf(body: Data): string {
  const code = typeof body.code === "string" ? body.code.replace(/\s/g, "") : "";
  if (!/^\d{6,10}$/.test(code)) invalid("Enter the code from the email.");
  return code;
}

type Purpose = "sign-in" | "recovery";

/**
 * Whether an account may use a code before signing in. Its address was typed in by somebody else, so a sign-in code
 * needs one the person has proved, and a new password an account that has been used.
 */
const usable: Record<Purpose, string> = {
  "sign-in": "email_verified_at IS NOT NULL",
  recovery: "(email_verified_at IS NOT NULL OR last_login_at IS NOT NULL)",
};

const accountFor = (context: Context, email: string, purpose: Purpose) =>
  context.db.one<User>(
    `SELECT * FROM forge.users WHERE lower(email)=$1 AND status='active' AND ${usable[purpose]}
       AND (NOT auth_change_pending OR auth_self_change IS NOT NULL) AND (locked_until IS NULL OR locked_until<=now())`,
    [email],
  );

/** The same answer, as fast, whoever asks: whether there was an account is only looked up after it. */
const requestCode = (purpose: Purpose) => async (context: Context) => {
  needEmailCodes();
  const email = normalizedEmail((await json(context)).email);
  await throttle(context, "auth-ip", "", 10, "ip");
  await throttle(context, `code-${purpose}`, email, 3, "global");
  await afterResponse(context, async (later) => {
    const failed = (error?: unknown) =>
      logFailure(
        "Email code not sent",
        { traceId: context.traceId, method: "POST", route: `code:${purpose}`, code: "email-unavailable", status: 503 },
        error,
      );
    try {
      if (!(await accountFor(later, email, purpose))) return;
      const provider = passwordClient();
      const { error } =
        purpose === "sign-in"
          ? await provider.signInWithOtp({ email, options: { shouldCreateUser: false } })
          : await provider.resetPasswordForEmail(email);
      if (error) failed(error);
    } catch (error) {
      failed(error);
    }
  });
  return { requested: true };
};

/** Checks a code with Supabase. For an unknown account the same question is asked about nobody, so both take as long. */
async function checkCode(
  context: Context,
  provider: ReturnType<typeof passwordClient>,
  account: User | undefined,
  email: string,
  code: string,
  type: "email" | "recovery",
) {
  if (!account) {
    await provider
      .verifyOtp({ email: `invalid-${hash(email).slice(0, 16)}@invalid.forge.local`, token: code, type })
      .catch(() => undefined);
    throw badCode();
  }
  const { data, error } = await provider.verifyOtp({ email, token: code, type });
  if (error && providerUnavailable(error)) {
    if (error.status === 429) throw new Problem(429, "rate-limit-exceeded", "Try again shortly.");
    throw new Problem(503, "auth-unavailable", "Supabase Auth is temporarily unavailable.");
  }
  if (error || !data.session || data.user?.id !== account.auth_user_id) {
    await recordFailedLogin(context, account.id, "email-code");
    throw badCode();
  }
  return { session: data.session, user: data.user };
}

async function codeRequest(context: Context, purpose: Purpose) {
  needEmailCodes();
  const body = await json(context);
  const email = normalizedEmail(body.email);
  const code = codeOf(body);
  await throttle(context, "auth-ip", "", 10, "ip");
  await throttle(context, `code-check-${purpose}`, email, 5, "global");
  return { body, email, code, account: await accountFor(context, email, purpose) };
}

async function signInWithCode(context: Context) {
  const { email, code, account } = await codeRequest(context, "sign-in");
  if (account && !roles.includes(account.role)) badLogin();
  const provider = authClient(context);
  const { session, user } = await checkCode(context, provider, account, email, code, "email");
  return completeSignIn(context, account!, provider, session.access_token, user, "email-code");
}

/** A new password by email code. It signs nobody in: the sign-in that follows still asks for the MFA code. */
async function recoverPassword(context: Context) {
  needEmailCodes();
  // Before the code is spent, so that a password that is too short does not cost a new email.
  const { body, email, code, account } = await codeRequest(context, "recovery");
  const newPassword = validatePassword(body.newPassword, email);
  const provider = passwordClient();
  await checkCode(context, provider, account, email, code, "recovery");
  const user = account!;
  await replacePassword(context, { userId: user.id, authUserId: user.auth_user_id }, newPassword, {
    async before() {
      const active = await context.db.one("SELECT 1 FROM forge.users WHERE id=$1 AND status='active' FOR UPDATE", [
        user.id,
      ]);
      if (!active) throw badCode();
    },
    async after() {
      await context.db.rows("UPDATE forge.users SET email_verified_at=coalesce(email_verified_at,now()) WHERE id=$1", [
        user.id,
      ]);
      const actor = await accountActor(context, user.id);
      if (actor) await audit(context, "user.password_recovered", "user", user.id, {}, actor);
    },
  });
  await provider.signOut({ scope: "global" }).catch(() => undefined);
  return { changed: true };
}

/** Sends a code that proves an address, for a request that may be told whether it worked. */
export async function sendProof(email: string): Promise<void> {
  const { error } = await passwordClient().signInWithOtp({ email, options: { shouldCreateUser: false } });
  if (error?.status === 429)
    throw new Problem(429, "rate-limit-exceeded", "Wait a minute before asking for another code.");
  if (error) throw new Problem(503, "email-unavailable", "The email could not be sent. Try again later.");
}

async function requestVerification(context: Context) {
  needEmailCodes();
  const session = identify(context);
  await throttle(context, "email-verify", session.userId, 2, "global");
  await sendProof(session.email);
  return { requested: true };
}

async function confirmVerification(context: Context) {
  needEmailCodes();
  const session = identify(context);
  const code = codeOf(await json(context));
  await throttle(context, "email-verify-check", session.userId, 5, "global");
  await refuseWhileLocked(context, session.userId);
  const provider = passwordClient();
  const { data, error } = await provider.verifyOtp({ email: session.email, token: code, type: "email" });
  if (error && providerUnavailable(error))
    throw new Problem(503, "auth-unavailable", "Supabase Auth is temporarily unavailable.");
  if (error || data.user?.id !== session.authUserId) {
    await recordFailedRecheck(context, session, "email.verify", "code");
    throw new Problem(403, "invalid-code", "That code is wrong or has expired. Ask for a new one.");
  }
  // The code also opened a session at the provider, which nobody needs.
  await provider.signOut({ scope: "local" }).catch(() => undefined);
  return context.db.transaction(async () => {
    const row = await context.db.one<{ at: Date }>(
      "UPDATE forge.users SET email_verified_at=now() WHERE id=$1 RETURNING email_verified_at AS at",
      [session.userId],
    );
    await audit(context, "user.email_verified", "user", session.userId);
    return { emailVerifiedAt: row!.at };
  });
}

export const emailCodeRoutes: Route[] = [
  { method: "POST", path: "/auth/otp", access: "public", handler: requestCode("sign-in") },
  { method: "POST", path: "/auth/otp/verify", access: "public", handler: signInWithCode },
  { method: "POST", path: "/auth/recovery", access: "public", handler: requestCode("recovery") },
  { method: "POST", path: "/auth/recovery/confirm", access: "public", handler: recoverPassword },
  { method: "POST", path: "/me/email-verification", access: "session", handler: requestVerification },
  { method: "POST", path: "/me/email-verification/confirm", access: "session", handler: confirmVerification },
];
