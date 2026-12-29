import type { User as ProviderUser } from "@supabase/supabase-js";
import type { Context } from "../../api/context";
import { conflict, invalid, Problem } from "../../domain/problem";
import { hash, id, token } from "../../platform/crypto";
import { authAdmin, type authClient } from "../../platform/supabase-auth";
import { accountActor, audit } from "../../services/audit";
import { badLogin, providerPassword } from "./credentials";
import { issue, refreshCsrf, sessionCookie, type User } from "./session";
import { refuseExpiredTemporaryPassword } from "./temporary-password";
import { endThisSession, endUserSessions } from "../../services/sessions";

/** The last part of every sign-in, by password or by email code: the MFA challenge, or the session. */
export async function completeSignIn(
  context: Context,
  account: User,
  provider: ReturnType<typeof authClient>,
  accessToken: string,
  user: ProviderUser,
  method: "password" | "email-code" = "password",
) {
  const claims = await provider.getClaims(accessToken);
  const authSessionId = claims.data?.claims.session_id;
  if (typeof authSessionId !== "string")
    throw new Problem(503, "auth-unavailable", "Supabase did not provide a verified session.");
  return context.db.transaction(async () => {
    const current = await context.db.one<User>(
      `
      SELECT * FROM forge.users WHERE id=$1 AND status='active' AND (NOT auth_change_pending OR auth_self_change IS NOT NULL)
        AND auth_user_id=$2 AND (locked_until IS NULL OR locked_until <= now()) FOR UPDATE
    `,
      [account.id, account.auth_user_id],
    );
    if (!current) badLogin();
    const version = user.app_metadata.forge_password_change ?? null;
    if (current.auth_change_pending && current.auth_self_change) {
      const completed = version === current.auth_self_change;
      if (!completed && version !== current.auth_password_version) badLogin();
      await context.db.rows(
        `
        UPDATE forge.users SET auth_change_pending=false,auth_self_change=NULL,
          auth_password_version=CASE WHEN $2 THEN $3 ELSE auth_password_version END,
          must_change_password=CASE WHEN $2 THEN false ELSE must_change_password END WHERE id=$1
      `,
        [current.id, completed, current.auth_self_change],
      );
      if (completed) {
        current.must_change_password = false;
        const actor = await accountActor(context, current.id);
        if (actor) await audit(context, "user.password_changed", "user", current.id, {}, actor);
      }
    } else if (version !== current.auth_password_version) badLogin();
    if (current.must_change_password) refuseExpiredTemporaryPassword(current.temporary_password_expires_at);
    // With MFA on, the password is only half of the sign-in: the counter resets when the challenge succeeds, so wrong
    // codes keep counting toward the account lock across new challenges.
    if (!current.mfa_enabled) {
      await context.db.rows("UPDATE forge.users SET failed_login_count=0,locked_until=NULL WHERE id=$1", [current.id]);
    }
    const previous = context.request.cookies.get(sessionCookie)?.value;
    if (previous) await endThisSession(context, hash(previous), "login_rotation");
    if (current.mfa_enabled) {
      const challenge = token();
      await context.db.rows(
        `
        INSERT INTO forge.mfa_challenges (id,user_id,token_hash,expires_at,created_at,auth_session_id)
        VALUES ($1,$2,$3,now()+interval '5 minutes',now(),$4)
      `,
        [id("mfac"), current.id, hash(challenge), authSessionId],
      );
      context.cookie(sessionCookie, "", 0);
      refreshCsrf(context, true);
      return {
        mfaRequired: true,
        mfaChallengeToken: challenge,
        user: null,
        mustChangePassword: false,
        csrfToken: context.csrfToken,
        expiresAt: null,
      };
    }
    await context.db.rows("UPDATE forge.users SET last_login_at=now() WHERE id=$1", [current.id]);
    const issued = await issue(context, current, authSessionId);
    await recordSignIn(context, current.id, method);
    return { mfaRequired: false, mfaChallengeToken: null, ...issued };
  });
}

/** One line in the sign-in history (My Account, and the audit log of the branch). */
export async function recordSignIn(
  context: Context,
  userId: string,
  method: "password" | "email-code" | "two-step",
): Promise<void> {
  const actor = await accountActor(context, userId);
  if (actor) await audit(context, "auth.signed_in", "user", userId, { method }, actor);
}

/**
 * Replaces a password in Supabase Auth and in Forge. It stays "pending" in between, so an interrupted change is finished
 * or dropped by the next sign-in, and every session ends (AC-028).
 */
export async function replacePassword(
  context: Context,
  user: { userId: string; authUserId: string },
  newPassword: string,
  steps: { before: () => Promise<void>; after: () => Promise<void> },
): Promise<void> {
  const operation = id("pw");
  await context.db.transaction(async () => {
    await steps.before();
    await context.db.rows(
      `
      UPDATE forge.users SET auth_change_pending=true,auth_self_change=$2::text,
        security_stamp=$2::text,version=version+1 WHERE id=$1
    `,
      [user.userId, operation],
    );
    await endUserSessions(context, user.userId, "password_changed");
  });
  const updated = await authAdmin().updateUserById(user.authUserId, {
    password: providerPassword(newPassword),
    app_metadata: { forge_password_change: operation },
  });
  if (updated.error) {
    // The change stays pending, so this session can no longer be used: sign in again to finish or retry.
    context.cookie(sessionCookie, "", 0);
    if (updated.error.status === 422) invalid("Supabase rejected the new password.");
    throw new Problem(503, "auth-unavailable", "Supabase Auth is temporarily unavailable.");
  }
  await context.db.transaction(async () => {
    const pending = await context.db.one(
      "SELECT id FROM forge.users WHERE id=$1 AND auth_self_change=$2 AND auth_change_pending FOR UPDATE",
      [user.userId, operation],
    );
    if (!pending) {
      context.cookie(sessionCookie, "", 0);
      conflict("The password change state changed. Sign in again to continue.");
    }
    await context.db.rows(
      `
      UPDATE forge.users SET must_change_password=false,auth_change_pending=false,auth_self_change=NULL,auth_password_version=$2,
        failed_login_count=0 WHERE id=$1
    `,
      [user.userId, operation],
    );
    await steps.after();
  });
}
