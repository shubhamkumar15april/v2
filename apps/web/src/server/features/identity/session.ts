import "server-only";
import { accessRole, permissionsBefore } from "@/shared/lib/permissions";
import { assignmentsReady, storedAccessSql } from "../../services/assignments";
import { accessFields, managesAssignments, usesAssignments, type StoredAccess } from "../../domain/permissions";
import type { NextRequest } from "next/server";
import { identify, type Context } from "../../api/context";
import { choice, json, jsonOrEmpty, string } from "../../api/input";
import { apiPrefix } from "../../api/paths";
import { forbidden, missing, Problem } from "../../domain/problem";
import { roles, type Role, type Session } from "../../domain/access";
import { hash, safeEqual, signature, token } from "../../platform/crypto";
import { rowSecurityOn } from "../../platform/data-scope";
import { insert } from "../../platform/postgres";
import { absoluteSeconds, idleSeconds } from "../../platform/session-lifetime";
import { authClient, verifiedAuthClaims } from "../../platform/supabase-auth";
import { audit } from "../../services/audit";
import { endThisSession, endUserSessions } from "../../services/sessions";

export const sessionCookie = "forge_session";
const csrfCookie = "forge_csrf";

/** The names the first version sent, kept in front of the permission keys. */
const screens: Record<Role, string[]> = {
  owner: [
    "overview",
    "members",
    "billing",
    "refunds",
    "plans",
    "classes",
    "trainers",
    "accounts",
    "settings",
    "audit",
    "retention",
    "reconciliation",
    "reports",
  ],
  manager: [
    "overview",
    "members",
    "billing",
    "plans",
    "classes",
    "trainers",
    "accounts_limited",
    "settings_read",
    "reports",
  ],
  reception: ["overview", "members", "checkin", "billing_record", "classes"],
  trainer: ["portal", "classes_own", "workouts", "assessments", "maintenance"],
  member: ["portal", "classes_read"],
};

export function hasValidSessionCookie(request: NextRequest): boolean {
  const raw = request.cookies.get(sessionCookie)?.value;
  return Boolean(raw && /^[\w-]{43}$/.test(raw));
}

export function validateCsrfRequest(request: NextRequest): string | null {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return null;
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  const fetchSite = request.headers.get("sec-fetch-site");
  const supplied = request.headers.get("x-csrf-token") ?? "";
  const allowedOrigins = new Set<string>([request.nextUrl.origin]);
  const extraOrigins =
    process.env.FORGE_ALLOWED_ORIGINS?.split(",")
      .map((s) => s.trim())
      .filter(Boolean) ?? [];
  for (const candidate of extraOrigins) {
    try {
      allowedOrigins.add(new URL(candidate).origin);
    } catch {
      // Ignore malformed env entries
    }
  }
  const trustProxy = process.env.FORGE_TRUST_PROXY?.trim().toLowerCase() === "true";
  if (trustProxy && host && /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(host)) {
    allowedOrigins.add(`https://${host}`);
    if (["localhost", "127.0.0.1"].includes(host.split(":")[0] ?? "")) {
      allowedOrigins.add(`http://${host}`);
    }
  }
  // `next start -H 127.0.0.1` reports its own origin as http://localhost:<port>, so a browser on
  // http://127.0.0.1:<port> was rejected (this kept the browser-acceptance CI job red). Accept the loopback alias the
  // browser actually used, only when the server origin and the Host header are both loopback on the same port.
  // Public hosts are unaffected, and DNS rebinding cannot use it (the Host header would be the attacker's name).
  const loopback = /^(localhost|127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$/;
  const hostMatch = host ? loopback.exec(host) : null;
  if (hostMatch && loopback.test(request.nextUrl.host) && (hostMatch[2] ?? "") === request.nextUrl.port) {
    allowedOrigins.add(`${request.nextUrl.protocol}//${host}`);
  }
  const sameOrigin = !origin || allowedOrigins.has(origin);
  const current = request.cookies.get(csrfCookie)?.value;
  if (
    fetchSite === "cross-site" ||
    !sameOrigin ||
    !current ||
    !/^[\w-]{43}$/.test(current) ||
    !safeEqual(supplied, signature(`csrf:${current}`))
  ) {
    throw new Problem(403, "csrf-validation-failed", "The security token is missing or invalid. Refresh and retry.");
  }
  return supplied;
}

export function refreshCsrf(context: Context, rotate = false): void {
  const current = context.request.cookies.get(csrfCookie)?.value;
  const raw = !rotate && current && /^[\w-]{43}$/.test(current) ? current : token();
  if (raw !== current) context.cookie(csrfCookie, raw);
  context.csrfToken = signature(`csrf:${raw}`);
}

export function csrf(context: Context): void {
  if (["GET", "HEAD", "OPTIONS"].includes(context.request.method)) {
    if (context.request.nextUrl.pathname === `${apiPrefix}/session`) refreshCsrf(context);
    return;
  }
  const supplied = validateCsrfRequest(context.request);
  if (supplied) context.csrfToken = supplied;
}

/**
 * What row-level security lets through: every branch the person may open, and the organization they are working in.
 * Without assignments an owner compares and edits every branch of it.
 */
const reachSql = () => `json_build_object('organizationId',b.organization_id,'branchIds',
          (SELECT json_agg(rb.id ORDER BY rb.id) FROM forge.branches rb
            WHERE EXISTS (SELECT 1 FROM forge.user_branches ru WHERE ru.user_id=u.id AND ru.branch_id=rb.id)
              ${managesAssignments() ? "" : "OR (u.role='owner' AND rb.organization_id=b.organization_id)"}))`;

export async function authenticate(context: Context): Promise<void> {
  const raw = context.request.cookies.get(sessionCookie)?.value;
  if (!raw || !/^[\w-]{43}$/.test(raw)) return;
  const claims = await verifiedAuthClaims(context);
  if (!claims) {
    context.cookie(sessionCookie, "", 0);
    return;
  }
  const withAccess = usesAssignments() && (await assignmentsReady(context));
  const found = await context.db.one<Session & { access: StoredAccess | null; reach: Session["reach"] | null }>(
    `
    WITH valid AS (
      SELECT s.id, u.id AS "userId", u.role, b.id AS "branchId", b.name AS "branchName",
        b.currency AS "branchCurrency", b.time_zone AS "branchTimeZone", b.closed AS "branchClosed",
        json_build_object('id',b.id,'name',b.name,'timeZone',b.time_zone,'currency',b.currency,
          'defaultCountryCode',b.default_country_code,'financialYearStartMonth',b.financial_year_start_month,
          'isDefault',b.is_default,'version',b.version) AS branch,
        u.display_name AS "displayName", u.email, u.must_change_password AS "mustChangePassword",u.mfa_enabled AS "mfaEnabled",
        u.member_id AS "memberId", u.trainer_id AS "trainerId", u.auth_user_id AS "authUserId",
        s.auth_session_id AS "authSessionId", s.absolute_expires_at AS "expiresAt",
        ${withAccess ? storedAccessSql("u.id", "b.id") : "NULL::json"} AS access,
        ${rowSecurityOn() ? reachSql() : "NULL::json"} AS reach
      FROM forge.sessions s
      JOIN forge.users u ON u.id=s.user_id
      JOIN LATERAL (
        SELECT b.id, b.name, b.currency, b.time_zone, b.default_country_code, b.financial_year_start_month,
          b.is_default, b.version,${rowSecurityOn() ? "b.organization_id," : ""}
          EXISTS(SELECT 1 FROM forge.settings c WHERE c.branch_id=b.id AND c.key='closure') AS closed
        FROM forge.branches b JOIN forge.user_branches ub ON ub.branch_id=b.id
        WHERE ub.user_id=u.id
        ORDER BY (b.id=s.active_branch_id) DESC NULLS LAST, closed, b.is_default DESC, b.created_at, b.id LIMIT 1
      ) b ON true
      WHERE s.id=$1 AND u.auth_user_id=$2 AND s.auth_session_id=$3 AND s.revoked_at IS NULL
        AND s.idle_expires_at > now() AND s.absolute_expires_at > now()
        AND u.status='active' AND NOT u.auth_change_pending
    ),
    touched AS (
      UPDATE forge.sessions s
      SET last_seen_at=now(), idle_expires_at=least(s.absolute_expires_at,now()+make_interval(secs=>$4))
      FROM valid v
      WHERE s.id=v.id AND s.revoked_at IS NULL AND s.last_seen_at <= now()-interval '60 seconds'
    )
    SELECT * FROM valid
  `,
    [hash(raw), claims.authUserId, claims.authSessionId, idleSeconds()],
  );
  if (found && roles.includes(found.role)) {
    const { access, reach, ...userSession } = found;
    context.session = { ...userSession, ...accessFields(found.role, access), ...(reach ? { reach } : {}) };
    return;
  }
  context.cookie(sessionCookie, "", 0);
}

/** The signed-in person as the browser sees them. It shows and hides by `permissions`; the server decides. */
export function sessionUser(
  id: string,
  displayName: string,
  access: Pick<Session, "role" | "permissions" | "roles" | "organization">,
) {
  const { role } = access;
  return {
    id,
    displayName,
    role,
    permissions: [...screens[role], ...(access.permissions ?? permissionsBefore(role))],
    roles: (access.roles ?? [role]).map((key) => ({ key, name: accessRole(key).name })),
    ...(access.organization ? { organization: access.organization } : {}),
  };
}

export type User = {
  id: string;
  display_name: string;
  role: Role;
  auth_user_id: string;
  email: string;
  mfa_enabled: boolean;
  must_change_password: boolean;
  status: string;
  auth_change_pending: boolean;
  auth_password_version: string | null;
  auth_self_change: string | null;
  locked_until: Date | null;
  /** Only in `SELECT *`, and only once the database has the column. */
  temporary_password_expires_at?: Date | null;
};

export async function issue(context: Context, user: User, authSessionId: string, preferredBranch?: string) {
  const branch = await context.db.one<{ id: string }>(
    `
    SELECT b.id FROM forge.branches b JOIN forge.user_branches ub ON ub.branch_id=b.id WHERE ub.user_id=$1
    ORDER BY (b.id=$2) DESC NULLS LAST, b.is_default DESC, b.created_at, b.id LIMIT 1
  `,
    [user.id, preferredBranch ?? null],
  );
  if (!branch) forbidden("This account has no branch assignment.");
  const access =
    usesAssignments() && (await assignmentsReady(context))
      ? await context.db.one<{ access: StoredAccess | null }>(`SELECT ${storedAccessSql("$1", "$2")} AS access`, [
          user.id,
          branch.id,
        ])
      : undefined;
  const raw = token();
  const createdAt = new Date();
  const expiresAt = new Date(+createdAt + absoluteSeconds() * 1000);
  await insert(context.db, "sessions", {
    id: hash(raw),
    user_id: user.id,
    active_branch_id: branch.id,
    auth_session_id: authSessionId,
    created_at: createdAt,
    last_seen_at: createdAt,
    absolute_expires_at: expiresAt,
    idle_expires_at: new Date(Math.min(+expiresAt, +createdAt + idleSeconds() * 1000)),
    client_summary: (context.request.headers.get("user-agent") ?? "").slice(0, 180),
  });
  context.cookie(sessionCookie, raw, absoluteSeconds());
  refreshCsrf(context, true);
  return {
    user: sessionUser(user.id, user.display_name, accessFields(user.role, access?.access ?? null)),
    mustChangePassword: user.must_change_password,
    expiresAt,
    csrfToken: context.csrfToken,
  };
}

export async function logout(context: Context) {
  const user = identify(context);
  const { scope } = await jsonOrEmpty(context);
  // Without a scope it is this device, as before.
  const everywhere = choice(scope ?? "device", "scope", ["device", "everywhere"]) === "everywhere";
  await context.db.transaction(async () => {
    if (everywhere) await endUserSessions(context, user.userId, "logout_everywhere");
    else await endThisSession(context, user.id, "logout");
    await audit(context, "auth.logout", "user", user.userId, everywhere ? { everywhere } : {});
  });
  await authClient(context).signOut({ scope: everywhere ? "global" : "local" });
  context.cookie(sessionCookie, "", 0);
  refreshCsrf(context, true);
  return { csrfToken: context.csrfToken };
}

export async function switchBranch(context: Context) {
  const session = identify(context);
  const { branchId } = await json(context);
  const branch = await context.db.one<{ id: string; name: string; currency: string; time_zone: string }>(
    "SELECT id,name,currency,time_zone FROM forge.branches WHERE id=$1",
    [string(branchId, "branchId", 64)],
  );
  if (!branch) missing("Branch not found.");
  return context.db.transaction(async () => {
    // Before assignments, an Owner's branches were written down the first time they opened one.
    if (session.role === "owner" && !managesAssignments()) {
      await context.db.rows(
        "INSERT INTO forge.user_branches (user_id,branch_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
        [session.userId, branch.id],
      );
    }
    if (
      !(await context.db.one("SELECT 1 FROM forge.user_branches WHERE user_id=$1 AND branch_id=$2 FOR SHARE", [
        session.userId,
        branch.id,
      ]))
    ) {
      forbidden("You do not have access to the selected branch.");
    }
    if (
      !(await context.db.one(
        "UPDATE forge.sessions SET active_branch_id=$2 WHERE id=$1 AND revoked_at IS NULL RETURNING id",
        [session.id, branch.id],
      ))
    ) {
      missing("Active session not found.");
    }
    await audit(
      context,
      "auth.branch_switched",
      "branch",
      branch.id,
      { branchName: branch.name },
      { ...session, branchId: branch.id },
    );
    return { branchId: branch.id, branchName: branch.name, currency: branch.currency, timeZone: branch.time_zone };
  });
}
