import "server-only";
import { addAssignment, assignmentsReady, joinOrganization, mainOrganization } from "../../services/assignments";
import { created, identify, type Context, type Route } from "../../api/context";
import { json, object, string } from "../../api/input";
import { conflict, invalid, Problem } from "../../domain/problem";
import { needsTwoStepSetup, roles } from "../../domain/access";
import { gymDay } from "../../domain/dates";
import { hash, id, signature } from "../../platform/crypto";
import { insert } from "../../platform/postgres";
import { authClient, passwordClient } from "../../platform/supabase-auth";
import { audit } from "../../services/audit";
import { defaultPolicies } from "../../services/branches";
import {
  badLogin,
  normalizedEmail,
  providerPassword,
  provisionAccount,
  recordFailedLogin,
  providerUnavailable,
  recordFailedRecheck,
  refuseWhileLocked,
  throttle,
  validatePassword,
} from "./credentials";
import { emailCodesOn } from "./email-codes";
import { mfaStatus } from "./mfa";
import { completeSignIn, replacePassword } from "./sign-in";
import { isSetUp } from "./setup-state";
import { issue, logout, refreshCsrf, sessionCookie, sessionUser, switchBranch, type User } from "./session";
import { refuseExpiredTemporaryPassword, temporaryPasswordDeadline } from "./temporary-password";
import { insertAccount } from "../../services/accounts";

async function setup(context: Context) {
  await throttle(context, "setup");
  const body = await json(context);
  const branch = object(body.branch);
  const owner = object(body.owner);
  const email = normalizedEmail(owner.email);
  const displayName = string(owner.displayName, "displayName");
  const branchName = string(branch.name, "name", 120);
  const password = validatePassword(owner.password, email, displayName, branchName);
  const zone = string(branch.timeZone, "timeZone", 100);
  try {
    gymDay(zone);
  } catch {
    invalid("Unknown IANA time zone.");
  }
  const country = string(branch.defaultCountryCode, "defaultCountryCode", 6);
  if (!/^\+?[0-9]{1,4}$/.test(country)) invalid("Invalid default country code.");
  const currency = ((typeof branch.currency === "string" && branch.currency.trim()) || "INR").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) invalid("Invalid currency.");
  const month = branch.financialYearStartMonth;
  if (typeof month !== "number" || !Number.isInteger(month) || month < 1 || month > 12)
    invalid("Invalid financial year start month.");
  const setupHash = hash(string(body.setupToken, "setupToken", 120));
  return context.db.transaction(async () => {
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtext('forge-initial-setup'))");
    if (await context.db.one("SELECT 1 FROM forge.branches LIMIT 1"))
      conflict("Forge is already initialized.", "setup-complete");
    const setupToken = await context.db.one<{ id: string }>(
      `
      SELECT id FROM forge.setup_tokens WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now() FOR UPDATE
    `,
      [setupHash],
    );
    if (!setupToken) throw new Problem(403, "invalid-setup-token", "Invalid or expired setup token.");
    const authUserId = await provisionAccount(context, email, password, signature(`initial-owner:${email}`));
    const branchId = id("br");
    const userId = id("usr");
    const now = new Date();
    await insert(context.db, "branches", {
      id: branchId,
      name: branchName,
      time_zone: zone,
      currency,
      default_country_code: country,
      financial_year_start_month: month,
      is_default: true,
      version: 1,
      created_at: now,
    });
    await insertAccount(context, {
      id: userId,
      authUserId,
      email,
      displayName,
      role: "owner",
      mustChangePassword: false,
      createdAt: now,
    });
    await insert(context.db, "user_branches", { user_id: userId, branch_id: branchId });
    if (await assignmentsReady(context)) {
      await context.db.rows("UPDATE forge.organizations SET name=$2,updated_at=now() WHERE id=$1", [
        mainOrganization,
        branchName,
      ]);
      await joinOrganization(context, mainOrganization, userId);
      await addAssignment(context, {
        organizationId: mainOrganization,
        userId,
        role: "org_head",
        branchId: null,
        by: null,
      });
    }
    await insert(context.db, "settings", {
      branch_id: branchId,
      key: "policies",
      version: 1,
      updated_by: userId,
      updated_at: now,
      value: JSON.stringify(defaultPolicies),
    });
    await context.db.rows("UPDATE forge.setup_tokens SET used_at=now() WHERE id=$1", [setupToken.id]);
    await audit(context, "setup.completed", "branch", branchId, {}, { userId, branchId, role: "owner" });
    return created(context, "/settings", { branch: { id: branchId, name: branchName }, owner: { id: userId, email } });
  });
}

async function login(context: Context) {
  const body = await json(context);
  const email = normalizedEmail(body.email);
  await throttle(context, "auth-ip", "", 10, "ip");
  await throttle(context, "auth", email);
  const password = body.password;
  if (typeof password !== "string" || !password.length || password.length > 256) invalid("Enter a valid password.");
  const account = await context.db.one<User>(
    `
    SELECT id,auth_user_id,display_name,email,role,status,mfa_enabled,must_change_password,locked_until,auth_change_pending,auth_self_change
    FROM forge.users WHERE lower(email)=$1
  `,
    [email],
  );
  const provider = authClient(context);
  if (
    !account ||
    account.status !== "active" ||
    (account.auth_change_pending && !account.auth_self_change) ||
    !roles.includes(account.role) ||
    (account.locked_until && +account.locked_until > Date.now())
  ) {
    // Burn an equivalent password verification round-trip to prevent user-existence timing leaks.
    await provider
      .signInWithPassword({
        email: `invalid-${hash(email).slice(0, 16)}@invalid.forge.local`,
        password: providerPassword(password),
      })
      .catch(() => undefined);
    badLogin();
  }
  const { data, error } = await provider.signInWithPassword({ email, password: providerPassword(password) });
  if (error || !data.session || data.user?.id !== account.auth_user_id) {
    if (error?.status === 429) throw new Problem(429, "rate-limit-exceeded", "Try signing in again shortly.");
    if (error && error.status !== 400 && error.status !== 401) {
      throw new Problem(503, "auth-unavailable", "Supabase Auth is temporarily unavailable.");
    }
    await recordFailedLogin(context, account.id);
    badLogin();
  }
  return completeSignIn(context, account, provider, data.session.access_token, data.user);
}

async function changePassword(context: Context) {
  const user = identify(context);
  await throttle(context, "change-password", user.userId, 10, "global");
  const body = await json(context);
  const newPassword = validatePassword(body.newPassword, user.email, user.displayName);
  if (typeof body.currentPassword !== "string" || body.currentPassword.length > 256)
    invalid("Enter the current password.");
  await refuseWhileLocked(context, user.userId);
  const credentialCheck = passwordClient();
  const { data, error } = await credentialCheck.signInWithPassword({
    email: user.email,
    password: providerPassword(body.currentPassword),
  });
  if (error && providerUnavailable(error))
    throw new Problem(503, "auth-unavailable", "Supabase Auth is temporarily unavailable.");
  if (error || data.user?.id !== user.authUserId) {
    await recordFailedRecheck(context, user, "password.change", "password");
    throw new Problem(403, "invalid-credentials", "Current password is incorrect.");
  }
  await credentialCheck.signOut({ scope: "local" });
  await replacePassword(context, user, newPassword, {
    // The session that asked must still be good, and a temporary password still in time.
    async before() {
      const locked = await context.db.one<{ deadline: Date | null }>(
        `SELECT ${temporaryPasswordDeadline} AS deadline FROM forge.users u WHERE u.id=$1 FOR UPDATE`,
        [user.userId],
      );
      const active = await context.db.one(
        "SELECT 1 FROM forge.sessions WHERE id=$1 AND revoked_at IS NULL AND least(idle_expires_at,absolute_expires_at)>now()",
        [user.id],
      );
      if (!active) throw new Problem(401, "unauthenticated", "Sign in to continue.");
      refuseExpiredTemporaryPassword(locked?.deadline);
    },
    async after() {
      await audit(context, "user.password_changed", "user", user.userId);
      // Owner decision (audit, 2026-12-22): this browser stays signed in on a fresh session (issue() sets the cookie
      // and rotates CSRF); the old session id stays revoked.
      const refreshed = await context.db.one<User>("SELECT * FROM forge.users WHERE id=$1 FOR UPDATE", [user.userId]);
      if (refreshed) await issue(context, refreshed, user.authSessionId, user.branchId);
      else {
        context.cookie(sessionCookie, "", 0);
        refreshCsrf(context, true);
      }
    },
  });
  // Other provider sessions end; this browser's provider session is kept.
  await authClient(context).signOut({ scope: "others" });
  return { changed: true, csrfToken: context.csrfToken };
}

export const authRoutes: Route[] = [
  { method: "POST", path: "/setup", access: "public", handler: setup },
  {
    method: "GET",
    path: "/session",
    access: "public",
    async handler(context) {
      const s = context.session;
      return {
        // A signed-in user proves the first branch exists, so only a signed-out visitor costs this query.
        initialized: !!s || (await isSetUp(context.db)),
        authenticated: !!s,
        user: s && sessionUser(s.userId, s.displayName, s),
        branchId: s?.branchId ?? null,
        branchName: s?.branchName ?? null,
        branchCurrency: s?.branchCurrency ?? null,
        branchTimeZone: s?.branchTimeZone ?? null,
        branchClosed: s?.branchClosed ?? false,
        expiresAt: s?.expiresAt ?? null,
        csrfToken: context.csrfToken,
        mustChangePassword: s?.mustChangePassword ?? false,
        twoStepSetupRequired: s ? needsTwoStepSetup(s) : false,
        // Whether this installation can send sign-in and recovery codes; without it the pages do not offer them.
        emailCodes: emailCodesOn(),
        mfa: s ? ((await mfaStatus(context, s.userId)) ?? null) : null,
      };
    },
  },
  { method: "POST", path: "/auth/login", access: "public", handler: login },
  { method: "POST", path: "/auth/logout", access: "session", handler: logout },
  { method: "POST", path: "/auth/change-password", access: "session", handler: changePassword },
  { method: "POST", path: "/auth/switch-branch", access: "session", handler: switchBranch },
];
