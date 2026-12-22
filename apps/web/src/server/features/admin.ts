import { management, desk, owners, roles, type Role } from "../domain/access";
import {
  jsonObjectString,
  queryKeys,
  limit,
  choice,
  day,
  integer,
  json,
  object,
  optional,
  string,
  type Data,
} from "../api/input";
import { branch, branchProjection, type Branch, defaultPolicies } from "./branches";
import { audit } from "../services/audit";
import { conflict, forbidden, invalid, missing, Problem } from "../api/problem";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { decodeKeysetCursor, finalizeKeysetPage, ilikePattern } from "../api/pagination";
import { gymDay } from "../domain/dates";
import { id, signature, token } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { authAdmin } from "../platform/supabase-auth";
import { normalizedEmail, provisionAccount, throttle } from "./identity/credentials";

function branchInput(body: Data, fallback: Branch) {
  const name = body.name == null ? fallback.name : string(body.name, "name", 200);
  const timeZone = body.timeZone == null ? fallback.timeZone : string(body.timeZone, "timeZone", 100);
  try {
    gymDay(timeZone);
  } catch {
    invalid("Unknown IANA time zone.");
  }
  const currency = body.currency == null ? fallback.currency : string(body.currency, "currency", 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) invalid("Currency must be a 3-letter ISO code.");
  const defaultCountryCode =
    body.defaultCountryCode == null
      ? fallback.defaultCountryCode
      : string(body.defaultCountryCode, "defaultCountryCode", 8);
  if (!/^\+?[0-9]{1,4}$/.test(defaultCountryCode)) invalid("Invalid default country code.");
  const financialYearStartMonth =
    body.financialYearStartMonth == null
      ? fallback.financialYearStartMonth
      : integer(body.financialYearStartMonth, "financialYearStartMonth", 1, 12);
  return { name, timeZone, currency, defaultCountryCode, financialYearStartMonth };
}

async function settings(context: Context) {
  queryKeys(context, []);
  const b = await branch(context);
  const [prefs, bio, providers] = await Promise.all([
    context.db.rows<{ key: string; value: string }>(
      "SELECT key,value::text FROM forge.settings WHERE branch_id=$1 AND key IN ('policies','workspace_preferences')",
      [b.id],
    ),
    context.db
      .one<{ enabled: boolean; last_error: string | null }>(
        "SELECT enabled, last_error FROM forge.biometric_connectors WHERE branch_id=$1",
        [b.id],
      )
      .catch(() => undefined),
    context.db
      .rows<{ category: string; provider: string; enabled: boolean; last_error: string | null }>(
        "SELECT category, provider, enabled, last_error FROM forge.provider_connectors WHERE branch_id=$1",
        [b.id],
      )
      .catch(() => []),
  ]);
  etag(context, b.version);
  const byCat = new Map(providers.map((p) => [p.category, p]));
  const payment = byCat.get("payment");
  const messaging = byCat.get("messaging");
  const accounting = byCat.get("accounting");
  const bioConnected = Boolean(bio?.enabled);
  return {
    branch: {
      id: b.id,
      name: b.name,
      timeZone: b.timeZone,
      currency: b.currency,
      defaultCountryCode: b.defaultCountryCode,
      financialYearStartMonth: b.financialYearStartMonth,
      version: b.version,
    },
    policiesJson: prefs.find((row) => row.key === "policies")?.value ?? "{}",
    preferencesJson: prefs.find((row) => row.key === "workspace_preferences")?.value ?? "{}",
    integrations: [
      {
        name: "Payment provider",
        status: payment?.enabled ? "Connected" : "Not connected",
        missing: payment?.enabled ? (payment.last_error ?? null) : "Provider credentials and webhook secret (M5)",
      },
      {
        name: "SMS / WhatsApp / email",
        status: messaging?.enabled ? "Connected" : "Not connected",
        missing: messaging?.enabled
          ? (messaging.last_error ?? null)
          : "Channel provider credentials and consent templates (M5)",
      },
      {
        name: "Biometric / door devices",
        status: bioConnected ? "Connected" : "Not connected",
        missing: bioConnected ? (bio?.last_error ?? null) : "TimeWatch iDMS gateway configuration (M5)",
      },
      {
        name: "Accounting export",
        status: accounting?.enabled ? "Connected" : "Not connected",
        missing: accounting?.enabled ? (accounting.last_error ?? null) : "Accountant format profile (M5)",
      },
    ],
  };
}

async function overview(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const b = await branch(context);
  const today = gymDay(b.timeZone);
  const totals = await context.db.one(
    `
    SELECT
      (SELECT count(*)::int FROM forge.attendance WHERE branch_id=$1 AND gym_day=$2) AS "checkInsToday",
      (SELECT count(DISTINCT member_id)::int FROM forge.attendance WHERE branch_id=$1 AND gym_day=$2) AS "distinctCheckInsToday",
      (SELECT count(DISTINCT member_id)::int FROM forge.memberships WHERE branch_id=$1 AND status='active'
        AND start_date <= $2 AND end_date >= $2) AS "activeMembers",
      (SELECT count(DISTINCT member_id)::int FROM forge.memberships WHERE branch_id=$1 AND status='frozen') AS "frozenMembers",
      (SELECT count(*)::int FROM forge.classes WHERE branch_id=$1 AND status='scheduled'
        AND starts_at >= ($2::date::timestamp AT TIME ZONE $3)
        AND starts_at < (($2::date+1)::timestamp AT TIME ZONE $3)) AS "classesToday",
      (SELECT count(*)::int FROM forge.classes WHERE branch_id=$1 AND status='scheduled' AND trainer_id IS NULL
        AND starts_at >= ($2::date::timestamp AT TIME ZONE $3)
        AND starts_at < (($2::date+1)::timestamp AT TIME ZONE $3)) AS "unassignedClassesTodayCount",
      coalesce((
        SELECT sum(i.total_minor - coalesce(a.allocated, 0))
        FROM forge.invoices i
        LEFT JOIN LATERAL (
          SELECT sum(pa.amount_minor) AS allocated
          FROM forge.payment_allocations pa
          WHERE pa.branch_id = $1 AND pa.invoice_id = i.id
        ) a ON true
        WHERE i.branch_id = $1 AND i.status IN ('open', 'partially_paid')
      ), 0)::float8 AS "outstandingMinor",
      (
        SELECT count(*)::int
        FROM forge.invoices i
        WHERE i.branch_id = $1 AND i.status IN ('open', 'partially_paid')
          AND i.total_minor > coalesce((
            SELECT sum(pa.amount_minor) FROM forge.payment_allocations pa
            WHERE pa.branch_id = $1 AND pa.invoice_id = i.id
          ), 0)
      ) AS "openInvoicesCount",
      (
        SELECT count(*)::int
        FROM forge.members m
        WHERE m.branch_id = $1 AND m.status <> 'anonymized' AND EXISTS (
          SELECT 1 FROM (
            SELECT s.id, s.end_date FROM forge.memberships s
            WHERE s.branch_id = $1 AND s.member_id = m.id
              AND s.status IN ('active', 'expired') AND s.cancel_effective_date IS NULL
            ORDER BY s.end_date DESC, s.id LIMIT 1
          ) r
          WHERE abs(r.end_date - $2) <= coalesce((SELECT (value->>'renewalWindowDays')::int FROM forge.settings WHERE branch_id=$1 AND key='policies'),14)
            AND NOT EXISTS (SELECT 1 FROM forge.memberships next WHERE next.previous_membership_id = r.id)
        )
      ) AS "renewalsDueCount",
      (SELECT count(*)::int FROM forge.plans WHERE branch_id=$1 AND active=true) AS "plansCount",
      (SELECT count(*)::int FROM forge.maintenance_tasks WHERE branch_id=$1 AND status <> 'done' AND due_on < $2) AS "overdueMaintenanceCount",
      (SELECT count(*)::int FROM forge.leads WHERE branch_id=$1 AND follow_up_on <= $2 AND stage NOT IN ('won','lost')) AS "followUpsDueTodayCount",
      (SELECT count(*)::int FROM forge.branches b WHERE $4::bool OR EXISTS
        (SELECT 1 FROM forge.user_branches ub WHERE ub.branch_id=b.id AND ub.user_id=$5)) AS "totalBranches"
  `,
    [b.id, today, b.timeZone, a.role === "owner", a.userId],
  );
  return {
    branchId: b.id,
    branchName: b.name,
    gymDay: today,
    currency: b.currency,
    ...totals,
    limitations: "As recorded in Forge; not bank-reconciled.",
  };
}

async function listBranches(context: Context) {
  const a = identify(context);
  const items = await context.db.rows(
    `
    SELECT ${branchProjection}, (b.id=$1) AS "isCurrent",
      (SELECT count(*)::int FROM forge.members m WHERE m.branch_id=b.id AND m.status='active') AS "activeMembers",
      (SELECT count(*)::int FROM forge.user_branches ub WHERE ub.branch_id=b.id) AS "staffCount"
    FROM forge.branches b WHERE $2::bool OR EXISTS
      (SELECT 1 FROM forge.user_branches ub WHERE ub.branch_id=b.id AND ub.user_id=$3)
    ORDER BY b.is_default DESC,b.created_at,b.id
  `,
    [a.branchId, a.role === "owner", a.userId],
  );
  return { currentBranchId: a.branchId, items };
}

async function writeSetting(context: Context, key: string, value: string) {
  const a = identify(context);
  await context.db.rows(
    `
    INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at)
    VALUES ($1,$2,$3::jsonb,1,$4,now())
    ON CONFLICT (branch_id,key) DO UPDATE SET value=excluded.value,version=settings.version+1,
      updated_by=excluded.updated_by,updated_at=excluded.updated_at
  `,
    [a.branchId, key, value, a.userId],
  );
}

async function createBranch(context: Context) {
  const a = identify(context);
  const body = await json(context);
  string(body.name, "name", 200);
  const data = branchInput(body, await branch(context));
  return context.db.transaction(async () => {
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtext('forge-branch-names'))");
    if (await context.db.one("SELECT 1 FROM forge.branches WHERE lower(name)=lower($1)", [data.name]))
      conflict("A branch with this name already exists.");
    const branchId = id("br");
    await insert(context.db, "branches", {
      id: branchId,
      name: data.name,
      time_zone: data.timeZone,
      currency: data.currency,
      default_country_code: data.defaultCountryCode,
      financial_year_start_month: data.financialYearStartMonth,
      is_default: false,
      version: 1,
      created_at: new Date(),
    });
    await context.db.rows(
      `
      INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at)
      SELECT $1,key,value,1,$3,now() FROM forge.settings WHERE branch_id=$2 AND key IN ('policies','workspace_preferences')
    `,
      [branchId, a.branchId, a.userId],
    );
    await context.db.rows(
      `
      INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at)
      VALUES ($1,'policies',$2::jsonb,1,$3,now()) ON CONFLICT DO NOTHING
    `,
      [branchId, JSON.stringify(defaultPolicies), a.userId],
    );
    const accounts = await context.db.rows(
      `
      INSERT INTO forge.user_branches (branch_id,user_id)
      SELECT $1,id FROM forge.users WHERE role='owner' AND status='active' RETURNING user_id
    `,
      [branchId],
    );
    await audit(
      context,
      "branch.created",
      "branch",
      branchId,
      { name: data.name, currency: data.currency, timeZone: data.timeZone },
      { ...a, branchId },
    );
    return created(context, `/branches/${branchId}`, {
      branch: {
        id: branchId,
        ...data,
        isDefault: false,
        activeMembers: 0,
        staffCount: accounts.length,
        isCurrent: false,
      },
    });
  });
}

async function updateSettings(context: Context) {
  const input = await json(context);
  return context.db.transaction(async () => {
    const b = await branch(context, true);
    matchVersion(context, b.version);
    const next = branchInput(input, b);
    if (next.currency !== b.currency) {
      const used = await context.db.one<{ used: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM forge.invoices WHERE branch_id=$1)
           OR EXISTS (SELECT 1 FROM forge.payments WHERE branch_id=$1) AS used`,
        [b.id],
      );
      if (used?.used) conflict("Currency cannot change after invoices or payments are recorded.", "currency-locked");
    }
    const changedFields: string[] = (
      ["name", "timeZone", "currency", "defaultCountryCode", "financialYearStartMonth"] as const
    ).filter((key) => next[key] !== b[key]);
    await context.db.rows(
      `
      UPDATE forge.branches SET name=$2,time_zone=$3,currency=$4,default_country_code=$5,
        financial_year_start_month=$6,version=version+1 WHERE id=$1
    `,
      [b.id, next.name, next.timeZone, next.currency, next.defaultCountryCode, next.financialYearStartMonth],
    );
    if (input.policiesJson != null) {
      const raw = jsonObjectString(input.policiesJson, "policiesJson");
      const proposed = object(JSON.parse(raw));
      for (const [key, maximum] of Object.entries({
        maxFreezeDays: 365,
        graceDays: 90,
        duplicateCheckInMinutes: 1440,
        renewalWindowDays: 365,
        bookingWindowDays: 365,
      })) {
        if (proposed[key] !== undefined) integer(proposed[key], key, 0, maximum);
      }
      await writeSetting(context, "policies", raw);
    }
    if (input.preferencesJson != null)
      await writeSetting(context, "workspace_preferences", jsonObjectString(input.preferencesJson, "preferencesJson"));
    if (input.policiesJson != null) changedFields.push("policies");
    if (input.preferencesJson != null) changedFields.push("preferences");
    await audit(context, "settings.updated", "branch", b.id, { changedFields });
    return settings(context);
  });
}

const workspaceKey = "workspace_preferences";
function preferenceKey(userId: string) {
  return `workspace_preferences_user:${userId}`;
}

async function getPreferences(context: Context, own: boolean) {
  queryKeys(context, []);
  const { branchId, userId } = identify(context);
  const userKey = preferenceKey(userId);
  const prefs = await context.db.rows<{ key: string; data: string }>(
    "SELECT key,value::text AS data FROM forge.settings WHERE branch_id=$1 AND key=ANY($2::text[])",
    [branchId, own ? [workspaceKey, userKey] : [workspaceKey]],
  );
  const branchPreferencesJson = prefs.find((row) => row.key === workspaceKey)?.data ?? "{}";
  const personal = prefs.find((row) => row.key === userKey)?.data;
  return own
    ? {
        branchId,
        userId,
        hasPersonalOverride: personal !== undefined,
        branchPreferencesJson,
        preferencesJson: personal ?? branchPreferencesJson,
      }
    : { branchId, preferencesJson: branchPreferencesJson };
}

async function putPreferences(context: Context, own: boolean) {
  const { branchId, userId } = identify(context);
  const { preferencesJson } = await json(context);
  const value = jsonObjectString(preferencesJson, "preferencesJson");
  return context.db.transaction(async () => {
    await writeSetting(context, own ? preferenceKey(userId) : workspaceKey, value);
    await audit(
      context,
      own ? "preferences.user_updated" : "preferences.updated",
      own ? "user" : "branch",
      own ? userId : branchId,
    );
    return own
      ? { branchId, userId, hasPersonalOverride: true, preferencesJson: value }
      : { branchId, preferencesJson: value };
  });
}

async function resetPreferences(context: Context) {
  const { branchId, userId } = identify(context);
  return context.db.transaction(async () => {
    const result = await context.db.one("DELETE FROM forge.settings WHERE branch_id=$1 AND key=$2 RETURNING key", [
      branchId,
      preferenceKey(userId),
    ]);
    if (result) await audit(context, "preferences.user_reset", "user", userId);
    return getPreferences(context, true);
  });
}

const userProjection = `u.id,u.email,u.display_name AS "displayName",u.role,u.status,
  u.must_change_password AS "mustChangePassword",u.mfa_enabled AS "mfaEnabled",u.member_id AS "memberId",u.trainer_id AS "trainerId",u.version`;

type Account = {
  id: string;
  displayName: string;
  role: Role;
  status: string;
  version: number;
  authUserId: string | null;
  memberId: string | null;
  trainerId: string | null;
};

async function account(context: Context, lock = false, crossBranch = false): Promise<Account> {
  const actor = identify(context);
  const target = await context.db.one<Account>(
    `
    SELECT ${userProjection},u.auth_user_id AS "authUserId" FROM forge.users u
    WHERE u.id=$1 AND ($3::bool OR EXISTS(SELECT 1 FROM forge.user_branches WHERE user_id=u.id AND branch_id=$2))
    ${lock ? "FOR UPDATE OF u" : ""}
  `,
    [context.params.id, actor.branchId, crossBranch && actor.role === "owner"],
  );
  if (!target) missing("User not found.");
  if (actor.role === "manager") {
    if (management.some((role) => target.role === role)) forbidden("Managers cannot manage Owners or other Managers.");
    if (
      await context.db.one("SELECT 1 FROM forge.user_branches WHERE user_id=$1 AND branch_id<>$2 LIMIT 1", [
        target.id,
        actor.branchId,
      ])
    ) {
      forbidden("Only Owners can modify accounts assigned to multiple branches.");
    }
  }
  return target;
}

async function lastOwnerGuard(context: Context, target: Account, remaining: string[] = []) {
  if (target.role !== "owner" || target.status !== "active") return;
  if (
    await context.db.one(
      `
    SELECT 1 FROM forge.user_branches ub WHERE ub.user_id=$1 AND NOT (ub.branch_id=ANY($2::text[]))
      AND NOT EXISTS (SELECT 1 FROM forge.user_branches other JOIN forge.users u ON u.id=other.user_id
        WHERE other.branch_id=ub.branch_id AND other.user_id<>$1 AND u.role='owner' AND u.status='active')
    LIMIT 1
  `,
      [target.id, remaining],
    )
  )
    conflict("Every branch must retain an active Owner.", "last-owner");
}

async function selectedBranches(context: Context, input: unknown, allowDefault = true): Promise<string[]> {
  const a = identify(context);
  if ((input == null || (Array.isArray(input) && input.length === 0)) && allowDefault) return [a.branchId];
  if (!Array.isArray(input) || !input.length || input.length > 100) invalid("Select at least one branch.");
  const branchIds = [...new Set(input.map((item) => string(item, "branchId", 64)))];
  if (a.role !== "owner" && branchIds.some((value) => value !== a.branchId))
    forbidden("Only Owners can assign users to other branches.");
  const present = await context.db.rows("SELECT id FROM forge.branches WHERE id=ANY($1::text[])", [branchIds]);
  if (present.length !== branchIds.length) invalid("One or more selected branches do not exist.");
  return branchIds;
}

async function validateProfileLink(
  context: Context,
  role: Role,
  memberId: string | null,
  trainerId: string | null,
  branchIds: string[],
) {
  if (
    memberId &&
    (role !== "member" ||
      !(await context.db.one(
        "SELECT 1 FROM forge.members WHERE id=$1 AND branch_id=ANY($2::text[]) AND status<>'anonymized' FOR SHARE",
        [memberId, branchIds],
      )))
  )
    invalid("Linked member not found in an assigned branch.");
  if (
    trainerId &&
    (role !== "trainer" ||
      !(await context.db.one(
        "SELECT 1 FROM forge.trainers WHERE id=$1 AND branch_id=ANY($2::text[]) AND status='active' FOR SHARE",
        [trainerId, branchIds],
      )))
  )
    invalid("Linked active trainer not found in an assigned branch.");
}

async function createUser(context: Context) {
  const actor = identify(context);
  await throttle(context, "admin-account-create", actor.userId, 10, "global");
  const body = await json(context);
  const email = normalizedEmail(body.email);
  const displayName = string(body.displayName, "displayName");
  const role = choice(body.role, "role", roles);
  if (actor.role === "manager" && management.some((value) => role === value))
    forbidden("Managers cannot create Owner or Manager accounts.");
  const memberId = optional(body.memberId, "memberId", 64);
  const trainerId = optional(body.trainerId, "trainerId", 64);
  const temporaryPassword = `Tmp!${token().slice(0, 16)}`;
  const branchIds = await selectedBranches(context, body.branchIds);
  await validateProfileLink(context, role, memberId, trainerId, branchIds);
  if (await context.db.one("SELECT 1 FROM forge.users WHERE lower(email)=$1", [email]))
    conflict("A user with this email already exists.");
  const authUserId = await provisionAccount(
    context,
    email,
    temporaryPassword,
    signature(`create-account:${actor.userId}:${email}`),
  );
  return context.db.transaction(async () => {
    const validBranches = await selectedBranches(context, branchIds, false);
    await validateProfileLink(context, role, memberId, trainerId, validBranches);
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtext($1))", [`account:${email}`]);
    if (await context.db.one("SELECT 1 FROM forge.users WHERE lower(email)=$1", [email]))
      conflict("A user with this email already exists.");
    const userId = id("usr");
    await insert(context.db, "users", {
      id: userId,
      email,
      display_name: displayName,
      auth_user_id: authUserId,
      role,
      status: "active",
      must_change_password: true,
      failed_login_count: 0,
      security_stamp: id("sec"),
      member_id: memberId,
      trainer_id: trainerId,
      version: 1,
      created_at: new Date(),
    });
    await context.db.rows("INSERT INTO forge.user_branches (user_id,branch_id) SELECT $1,unnest($2::text[])", [
      userId,
      validBranches,
    ]);
    await audit(context, "user.created", "user", userId, {
      targetUserId: userId,
      role,
      branches: validBranches.join(","),
    });
    return created(context, `/users/${userId}`, {
      user: {
        id: userId,
        email,
        displayName,
        role,
        status: "active",
        mustChangePassword: true,
        version: 1,
        branchIds: validBranches,
      },
      temporaryPassword,
    });
  });
}

async function listUsers(context: Context) {
  const a = identify(context);
  queryKeys(context, ["scope", "q", "limit", "cursor"]);
  const scopeAll = a.role === "owner" && context.query.get("scope")?.toLowerCase() === "all";
  const q = ilikePattern(context.query.get("q"));
  const pageSize = limit(context);
  const filter = JSON.stringify(["users", scopeAll, q]);
  const cursor = decodeKeysetCursor<{ createdAt: string; id: string }>(context, filter);
  const rows = await context.db.rows<{ createdAt: string; id: string }>(
    `
    SELECT ${userProjection},u.created_at AS "createdAt",
      ARRAY(SELECT ub.branch_id FROM forge.user_branches ub WHERE ub.user_id=u.id
        AND ($1::bool OR ub.branch_id=$2) ORDER BY ub.branch_id) AS "branchIds"
    FROM forge.users u WHERE ($1::bool OR EXISTS
      (SELECT 1 FROM forge.user_branches WHERE user_id=u.id AND branch_id=$2))
      AND ($3::text IS NULL OR (u.display_name||' '||u.email) ILIKE $3)
      AND ($4::timestamptz IS NULL OR (u.created_at, u.id) > ($4::timestamptz, $5::text))
    ORDER BY u.created_at,u.id LIMIT $6
  `,
    [scopeAll, a.branchId, q, cursor?.createdAt ?? null, cursor?.id ?? null, pageSize + 1],
  );
  return finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({ createdAt: row.createdAt, id: row.id }));
}

async function changeBranches(context: Context) {
  const body = await json(context);
  return context.db.transaction(async () => {
    const branchIds = await selectedBranches(context, body.branchIds, false);
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtext('forge-active-owners'))");
    const target = await account(context, true, true);
    matchVersion(context, target.version);
    await lastOwnerGuard(context, target, branchIds);
    await validateProfileLink(context, target.role, target.memberId, target.trainerId, branchIds);
    await context.db.rows("DELETE FROM forge.user_branches WHERE user_id=$1 AND NOT (branch_id=ANY($2::text[]))", [
      target.id,
      branchIds,
    ]);
    await context.db.rows(
      "INSERT INTO forge.user_branches (user_id,branch_id) SELECT $1,unnest($2::text[]) ON CONFLICT DO NOTHING",
      [target.id, branchIds],
    );
    await context.db.rows(
      "UPDATE forge.sessions SET active_branch_id=$3 WHERE user_id=$1 AND revoked_at IS NULL AND NOT (active_branch_id=ANY($2::text[]))",
      [target.id, branchIds, branchIds[0]],
    );
    await context.db.rows("UPDATE forge.users SET version=version+1 WHERE id=$1", [target.id]);
    await audit(context, "user.branches_updated", "user", target.id, { branches: branchIds.join(",") });
    etag(context, target.version + 1);
    return { id: target.id, version: target.version + 1, branchIds };
  });
}

async function revokeUserSessions(context: Context, userId: string, reason: string) {
  await context.db.rows(
    "UPDATE forge.sessions SET revoked_at=now(),revoke_reason=$2 WHERE user_id=$1 AND revoked_at IS NULL",
    [userId, reason],
  );
  await context.db.rows("UPDATE forge.mfa_challenges SET consumed_at=now() WHERE user_id=$1 AND consumed_at IS NULL", [
    userId,
  ]);
}

async function patchUser(context: Context) {
  const a = identify(context);
  const body = await json(context);
  return context.db.transaction(async () => {
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtext('forge-active-owners'))");
    const target = await account(context, true);
    matchVersion(context, target.version);
    const displayName = optional(body.displayName, "displayName") ?? target.displayName;
    const role = body.role == null ? target.role : choice(body.role, "role", roles);
    if (body.role != null && (a.userId === target.id || a.role !== "owner"))
      forbidden("Only Owners can change another user's role.");
    if (target.role !== role && target.role === "owner") await lastOwnerGuard(context, target);
    await context.db.rows(
      `
      UPDATE forge.users SET display_name=$2,role=$3,version=version+1,
        member_id=CASE WHEN $3='member' THEN member_id END,trainer_id=CASE WHEN $3='trainer' THEN trainer_id END,
        security_stamp=CASE WHEN role<>$3 THEN $4 ELSE security_stamp END WHERE id=$1
    `,
      [target.id, displayName, role, id("sec")],
    );
    if (target.role !== role) await revokeUserSessions(context, target.id, "role_changed");
    await audit(context, "user.updated", "user", target.id, { targetUserId: target.id, role });
    etag(context, target.version + 1);
    return { id: target.id, displayName, role, status: target.status, version: target.version + 1 };
  });
}

/** PUT /users/{id}/status { status: "active" | "disabled" } (replaces POST /enable and /disable). */
async function setStatus(context: Context) {
  const input = await json(context);
  const status = choice(input.status, "status", ["active", "disabled"] as const);
  return changeStatus(context, status === "active");
}

async function changeStatus(context: Context, enabled: boolean) {
  return context.db.transaction(async () => {
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtext('forge-active-owners'))");
    const target = await account(context, true);
    if (!enabled) await lastOwnerGuard(context, target);
    const status = enabled ? "active" : "disabled";
    await context.db.rows(
      `
      UPDATE forge.users SET status=$2,security_stamp=$3,version=version+1,
        failed_login_count=0,locked_until=NULL WHERE id=$1
    `,
      [target.id, status, id("sec")],
    );
    if (!enabled) await revokeUserSessions(context, target.id, "account_disabled");
    await audit(context, enabled ? "user.enabled" : "user.disabled", "user", target.id, { targetUserId: target.id });
    return { id: target.id, status };
  });
}

async function resetPassword(context: Context) {
  const actor = identify(context);
  await throttle(context, "admin-password-reset", actor.userId, 10, "global");
  const operation = id("pw");
  const target = await context.db.transaction(async () => {
    const locked = await account(context, true);
    if (!locked.authUserId) invalid("The account has no linked Supabase identity.");
    await context.db.rows(
      `
      UPDATE forge.users SET auth_change_pending=true,must_change_password=true,auth_self_change=NULL,
        security_stamp=$2,version=version+1 WHERE id=$1
    `,
      [locked.id, operation],
    );
    await revokeUserSessions(context, locked.id, "password_reset");
    return { id: locked.id, authUserId: locked.authUserId };
  });
  const temporaryPassword = `Tmp!${token().slice(0, 16)}`;
  const updated = await authAdmin().updateUserById(target.authUserId, {
    password: temporaryPassword,
    app_metadata: { forge_password_change: operation },
  });
  if (updated.error) throw new Problem(503, "auth-unavailable", "Password reset is pending. Retry from Accounts.");
  return context.db.transaction(async () => {
    const pending = await account(context, true);
    if (pending.authUserId !== target.authUserId) conflict("The linked identity changed. Retry from Accounts.");
    if (
      !(await context.db.one("SELECT 1 FROM forge.users WHERE id=$1 AND security_stamp=$2 AND auth_change_pending", [
        target.id,
        operation,
      ]))
    ) {
      conflict("Another password reset superseded this request.");
    }
    await context.db.rows(
      `
      UPDATE forge.users SET auth_change_pending=false,auth_password_version=$2,failed_login_count=0,locked_until=NULL WHERE id=$1
    `,
      [target.id, operation],
    );
    await audit(context, "user.password_reset", "user", target.id, { targetUserId: target.id });
    return { id: target.id, temporaryPassword, mustChangePassword: true };
  });
}

async function listSessions(context: Context) {
  const target = await account(context);
  const items = await context.db.rows(
    `
    SELECT left(id,8) AS id,id AS "sessionId",created_at AS "createdAt",last_seen_at AS "lastSeenAt",
      idle_expires_at AS "idleExpiresAt",absolute_expires_at AS "absoluteExpiresAt",client_summary AS "clientSummary"
    FROM forge.sessions WHERE user_id=$1 AND revoked_at IS NULL ORDER BY last_seen_at DESC
  `,
    [target.id],
  );
  return { items };
}

async function revokeSession(context: Context) {
  return context.db.transaction(async () => {
    const target = await account(context);
    const result = await context.db.one<{ id: string }>(
      `
      UPDATE forge.sessions SET revoked_at=coalesce(revoked_at,now()),revoke_reason='owner_revoked'
      WHERE id=$1 AND user_id=$2 RETURNING id
    `,
      [context.params.sessionId, target.id],
    );
    if (!result) missing("Session not found.");
    await audit(context, "session.revoked", "session", result.id.slice(0, 8), { targetUserId: target.id });
    return { revoked: true };
  });
}

async function listAudit(context: Context) {
  queryKeys(context, ["from", "to", "actor", "entity", "q", "cursor", "limit"]);
  const a = identify(context);
  const b = await branch(context);
  const fromParam = context.query.get("from")?.trim() || null;
  const toParam = context.query.get("to")?.trim() || null;
  const fromDay = fromParam ? day(fromParam, "from") : null;
  const toDay = toParam ? day(toParam, "to") : null;
  const actorFilter = context.query.get("actor") || null;
  const entityFilter = context.query.get("entity") || null;
  const q = ilikePattern(context.query.get("q"));
  const pageSize = limit(context);
  const filter = JSON.stringify(["audit", actorFilter, entityFilter, fromDay, toDay, q]);
  const cursor = decodeKeysetCursor<{ occurredAt: string; id: string }>(context, filter);
  const rows = await context.db.rows<{ occurredAt: string; id: string }>(
    `
    SELECT id,occurred_at AS "occurredAt",actor_user_id AS "actorUserId",actor_role AS "actorRole",
      action,entity_type AS "entityType",entity_id AS "entityId",metadata::text AS "metadataJson",request_id AS "requestId"
    FROM forge.audit_events WHERE branch_id=$1 AND ($2::text IS NULL OR actor_user_id=$2)
      AND ($3::text IS NULL OR entity_type=$3)
      AND ($4::date IS NULL OR (occurred_at AT TIME ZONE $6)::date >= $4)
      AND ($5::date IS NULL OR (occurred_at AT TIME ZONE $6)::date <= $5)
      AND ($7::text IS NULL OR (action||' '||entity_type||' '||entity_id) ILIKE $7)
      AND ($8::timestamptz IS NULL OR (occurred_at, id) < ($8::timestamptz, $9::text))
    ORDER BY occurred_at DESC,id DESC LIMIT $10
  `,
    [
      a.branchId,
      actorFilter,
      entityFilter,
      fromDay,
      toDay,
      b.timeZone,
      q,
      cursor?.occurredAt ?? null,
      cursor?.id ?? null,
      pageSize + 1,
    ],
  );
  return finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({ occurredAt: row.occurredAt, id: row.id }));
}

export const adminRoutes: Route[] = [
  { method: "GET", path: "/overview", access: desk, handler: overview },
  { method: "GET", path: "/branches", access: "session", handler: listBranches },
  { method: "POST", path: "/branches", access: owners, handler: createBranch },
  { method: "GET", path: "/settings", access: management, handler: settings },
  { method: "PATCH", path: "/settings", access: owners, handler: updateSettings },
  { method: "GET", path: "/preferences", access: "session", handler: (context) => getPreferences(context, false) },
  { method: "PUT", path: "/preferences", access: owners, handler: (context) => putPreferences(context, false) },
  { method: "GET", path: "/me/preferences", access: "session", handler: (context) => getPreferences(context, true) },
  { method: "PUT", path: "/me/preferences", access: "session", handler: (context) => putPreferences(context, true) },
  { method: "DELETE", path: "/me/preferences", access: "session", handler: resetPreferences },
  { method: "GET", path: "/users", access: management, handler: listUsers },
  { method: "POST", path: "/users", access: management, handler: createUser },
  { method: "PUT", path: "/users/{id}/branches", access: owners, handler: changeBranches },
  { method: "PATCH", path: "/users/{id}", access: management, handler: patchUser },
  { method: "PUT", path: "/users/{id}/status", access: management, handler: setStatus },
  { method: "POST", path: "/users/{id}/reset-password", access: management, handler: resetPassword },
  { method: "GET", path: "/users/{id}/sessions", access: owners, handler: listSessions },
  { method: "POST", path: "/users/{id}/sessions/{sessionId}/revoke", access: owners, handler: revokeSession },
  { method: "GET", path: "/audit", access: owners, handler: listAudit },
];
