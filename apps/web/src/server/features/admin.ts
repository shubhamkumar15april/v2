import { management, desk, owners, roles, type Role, type Session } from "../domain/access";
import { managesAssignments } from "../domain/permissions";
import { branchesWhere, needManage, needAssign, needAt, lastHeadGuard } from "../services/authority";
import {
  assignLikeAccount,
  assignmentsReady,
  mainOrganization,
  liveAssignments,
  type RoleChange,
} from "../services/assignments";
import { jsonObjectString, queryKeys, limit, choice, day, integer, json, object, optional, string } from "../api/input";
import { branch, branchProfile, sessionBranch } from "../services/branches";
import { branchAdminRoutes, confirmPayeeChange, saveBranchFields, writeSetting } from "./branch-admin";
import { ownerNeedsApproval } from "../services/approvals";
import { actorAt, audit } from "../services/audit";
import { outstandingSql, unpaidSql } from "../services/balance-rules";
import { renewalDueSql } from "../services/renewal-rules";
import { endSession, endUserSessions } from "../services/sessions";
import { conflict, forbidden, invalid, missing, Problem } from "../domain/problem";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { decodeKeysetCursor, finalizeKeysetPage, ilikePattern } from "../api/pagination";
import { gymDay } from "../domain/dates";
import { connectorStatus } from "@/shared/lib/connector-status";
import { id, signature, token } from "../platform/crypto";
import { authAdmin } from "../platform/supabase-auth";
import { invitationIdentity, normalizedEmail, provisionAccount, throttle } from "./identity/credentials";
import { verifyOwnerStepUp, verifyStepUp } from "./identity/mfa";
import { startTemporaryPassword, temporaryPasswordDeadline } from "./identity/temporary-password";
import { insertAccount } from "../services/accounts";

async function settings(context: Context) {
  queryKeys(context, []);
  const b = await branch(context, false, identify(context).branchId);
  const profile = await branchProfile(context, b.id);
  const [prefs, bio, providers] = await Promise.all([
    context.db.rows<{ key: string; value: string }>(
      "SELECT key,value::text FROM forge.settings WHERE branch_id=$1 AND key IN ('policies','workspace_preferences')",
      [b.id],
    ),
    context.db
      .one<{ enabled: boolean; last_error: string | null; last_tested_at: Date | null }>(
        "SELECT enabled, last_error, last_tested_at FROM forge.biometric_connectors WHERE branch_id=$1",
        [b.id],
      )
      .catch(() => undefined),
    context.db
      .rows<{ category: string; enabled: boolean; last_error: string | null; last_verified_at: Date | null }>(
        "SELECT category, enabled, last_error, last_verified_at FROM forge.provider_connectors WHERE branch_id=$1",
        [b.id],
      )
      .catch(() => []),
  ]);
  etag(context, b.version);
  const byCat = new Map(providers.map((p) => [p.category, p]));
  const payment = byCat.get("payment");
  const messaging = byCat.get("messaging");
  const onDay = (at: Date | null | undefined) => (at ? gymDay(b.timeZone, new Date(at)) : null);
  const status = (row: (typeof providers)[number] | undefined) =>
    connectorStatus(
      row && { enabled: row.enabled, verifiedOn: onDay(row.last_verified_at), lastError: row.last_error },
    );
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
      address: profile.address,
      upiVpa: profile.upiVpa,
      upiPayeeName: profile.upiPayeeName,
    },
    policiesJson: prefs.find((row) => row.key === "policies")?.value ?? "{}",
    preferencesJson: prefs.find((row) => row.key === "workspace_preferences")?.value ?? "{}",
    integrations: [
      {
        name: "Payment provider",
        status: status(payment),
        missing: payment?.enabled ? (payment.last_error ?? null) : "Provider credentials and webhook secret (M5)",
      },
      {
        name: "SMS / WhatsApp / email",
        status: status(messaging),
        missing: messaging?.enabled
          ? (messaging.last_error ?? null)
          : "Channel provider credentials and consent templates (M5)",
      },
      {
        name: "Biometric / door devices",
        // The gateway is tested by every device sync, so the same day dates a success and a failure.
        status: connectorStatus(
          bio && {
            enabled: bio.enabled,
            verifiedOn: onDay(bio.last_tested_at),
            lastError: bio.last_error,
            failedOn: onDay(bio.last_tested_at),
          },
        ),
        missing: bioConnected ? (bio?.last_error ?? null) : "TimeWatch iDMS gateway configuration (M5)",
      },
    ],
  };
}

async function overview(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const b = sessionBranch(context);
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
      (SELECT coalesce(sum(${outstandingSql()}),0)::float8 FROM forge.invoices i
        WHERE i.branch_id=$1 AND ${unpaidSql()}) AS "outstandingMinor",
      (SELECT count(*)::int FROM forge.invoices i WHERE i.branch_id=$1 AND ${unpaidSql()}) AS "openInvoicesCount",
      (SELECT count(*)::int FROM forge.memberships r
        WHERE r.branch_id=$1 AND ${renewalDueSql({ plan: "r", today: "$2::date" })}) AS "renewalsDueCount",
      (SELECT count(*)::int FROM forge.plans WHERE branch_id=$1 AND active=true) AS "plansCount",
      (SELECT count(*)::int FROM forge.maintenance_tasks WHERE branch_id=$1 AND status <> 'done' AND due_on < $2) AS "overdueMaintenanceCount",
      (SELECT count(*)::int FROM forge.leads WHERE branch_id=$1 AND follow_up_on <= $2 AND stage NOT IN ('won','lost')) AS "followUpsDueTodayCount",
      (SELECT count(*)::int FROM forge.branches b WHERE $4::bool OR EXISTS
        (SELECT 1 FROM forge.user_branches ub WHERE ub.branch_id=b.id AND ub.user_id=$5)) AS "totalBranches"
  `,
    [b.id, today, b.timeZone, a.role === "owner" && !managesAssignments(), a.userId],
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

async function updateSettings(context: Context) {
  const input = await json(context);
  const payeeConfirmed = await confirmPayeeChange(context, input);
  return context.db.transaction(async () => {
    const b = await branch(context, true);
    matchVersion(context, b.version);
    const changedFields = await saveBranchFields(context, b, input, payeeConfirmed);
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

async function getPreferences(context: Context) {
  queryKeys(context, []);
  const { branchId, userId } = identify(context);
  const userKey = preferenceKey(userId);
  const prefs = await context.db.rows<{ key: string; data: string }>(
    "SELECT key,value::text AS data FROM forge.settings WHERE branch_id=$1 AND key=ANY($2::text[])",
    [branchId, [workspaceKey, userKey]],
  );
  const branchPreferencesJson = prefs.find((row) => row.key === workspaceKey)?.data ?? "{}";
  const personal = prefs.find((row) => row.key === userKey)?.data;
  return {
    branchId,
    userId,
    hasPersonalOverride: personal !== undefined,
    branchPreferencesJson,
    preferencesJson: personal ?? branchPreferencesJson,
  };
}

/** PUT /me/preferences: saves this user's own layout; `preferencesJson: null` returns them to the branch defaults. */
async function putPreferences(context: Context) {
  const { userId } = identify(context);
  const { preferencesJson } = await json(context);
  if (preferencesJson === null) return resetPreferences(context);
  const value = jsonObjectString(preferencesJson, "preferencesJson");
  return context.db.transaction(async () => {
    await writeSetting(context, preferenceKey(userId), value);
    await audit(context, "preferences.user_updated", "user", userId);
    return getPreferences(context);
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
    return getPreferences(context);
  });
}

const userProjection = `${temporaryPasswordDeadline} AS "temporaryPasswordExpiresAt",u.id,u.email,u.display_name AS "displayName",u.role,u.status,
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

/** Until assignments decide, there is one organization. */
const organizationOf = (session: Session) => session.organization?.id ?? mainOrganization;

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
  await needManage(context, target.id);
  return target;
}

async function lastOwnerGuard(context: Context, target: Account, remaining: string[] = []) {
  // Named once, the Organization Head stays until they hand the role over, whether or not roles are switched on.
  if (!remaining.length && (await assignmentsReady(context)))
    await lastHeadGuard(context, organizationOf(identify(context)), target.id);
  if (managesAssignments()) return;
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
  if (managesAssignments()) for (const branchId of branchIds) await needAt(context, "accounts.manage", branchId);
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

/** This branch's log has the account's own entry; the other branches where somebody got or lost a role get theirs. */
async function auditElsewhere(context: Context, userId: string, changes: readonly RoleChange[]) {
  if (!managesAssignments()) return;
  for (const { action, role, branchId } of changes)
    if (branchId !== null && branchId !== identify(context).branchId)
      await audit(
        context,
        action,
        "user",
        userId,
        { targetUserId: userId, role, branchId },
        actorAt(context, branchId),
      );
}

/** A new Owner who needs a second person is asked for in Roles & assignments, where the request can wait. */
async function needNoApproval(context: Context, role: Role) {
  if (role === "owner" && (await ownerNeedsApproval(context, role)))
    conflict("A new Owner needs a second person. Ask for it in Settings, Roles & assignments.", "approval-required");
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
  await verifyStepUp(context, body, "user.create");
  const temporaryPassword = `Tmp!${token().slice(0, 16)}`;
  const branchIds = await selectedBranches(context, body.branchIds);
  if (managesAssignments()) await needAssign(context, role, branchIds);
  await needNoApproval(context, role);
  await validateProfileLink(context, role, memberId, trainerId, branchIds);
  if (await context.db.one("SELECT 1 FROM forge.users WHERE lower(email)=$1", [email]))
    conflict("A user with this email already exists.");
  const authUserId = await provisionAccount(
    context,
    email,
    temporaryPassword,
    signature(`create-account:${actor.userId}:${email}`),
    // Somebody invited who never finished joining can still be given a login here.
    { orOf: invitationIdentity(email) },
  );
  return context.db.transaction(async () => {
    const validBranches = await selectedBranches(context, branchIds, false);
    await validateProfileLink(context, role, memberId, trainerId, validBranches);
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtext($1))", [`account:${email}`]);
    if (await context.db.one("SELECT 1 FROM forge.users WHERE lower(email)=$1", [email]))
      conflict("A user with this email already exists.");
    const userId = id("usr");
    await insertAccount(context, {
      id: userId,
      authUserId,
      email,
      displayName,
      role,
      mustChangePassword: true,
      memberId,
      trainerId,
    });
    await context.db.rows("INSERT INTO forge.user_branches (user_id,branch_id) SELECT $1,unnest($2::text[])", [
      userId,
      validBranches,
    ]);
    const changes = await assignLikeAccount(context, {
      organizationId: organizationOf(actor),
      userId,
      role,
      branchIds: validBranches,
      by: actor.userId,
    });
    await auditElsewhere(context, userId, changes);
    const temporaryPasswordExpiresAt = await startTemporaryPassword(context, userId);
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
      temporaryPasswordExpiresAt,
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
  // An Owner's list used to hold everybody; with assignments in force it holds the branches whose accounts they may see.
  const readable = scopeAll && managesAssignments() ? await branchesWhere(context, "accounts.read") : [];
  const inScope = managesAssignments()
    ? "(ub.branch_id=$2 OR ($1::bool AND ub.branch_id=ANY($7::text[])))"
    : "($1::bool OR ub.branch_id=$2)";
  const listed = `EXISTS (SELECT 1 FROM forge.user_branches ub WHERE ub.user_id=u.id AND ${inScope})`;
  const rows = await context.db.rows<{ createdAt: string; id: string }>(
    `
    SELECT ${userProjection},u.created_at AS "createdAt",
      ARRAY(SELECT ub.branch_id FROM forge.user_branches ub WHERE ub.user_id=u.id
        AND ${inScope} ORDER BY ub.branch_id) AS "branchIds"
    FROM forge.users u WHERE ${managesAssignments() ? listed : `($1::bool OR ${listed})`}
      AND ($3::text IS NULL OR (u.display_name||' '||u.email) ILIKE $3)
      AND ($4::timestamptz IS NULL OR (u.created_at, u.id) > ($4::timestamptz, $5::text))
    ORDER BY u.created_at,u.id LIMIT $6
  `,
    [
      scopeAll,
      a.branchId,
      q,
      cursor?.createdAt ?? null,
      cursor?.id ?? null,
      pageSize + 1,
      ...(managesAssignments() ? [readable] : []),
    ],
  );
  return finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({ createdAt: row.createdAt, id: row.id }));
}

/** Choosing branches is for people whose role is per branch, and never for oneself. */
async function placedByBranch(context: Context, target: Account) {
  const a = identify(context);
  if (target.id === a.userId) forbidden("You cannot change your own access.");
  const held = await liveAssignments(context, organizationOf(a), target.id);
  if (held.some((assignment) => assignment.branchId === null))
    conflict("This person's role covers the whole organization. Change it in Roles & Assignments.");
}

async function changeBranches(context: Context) {
  const body = await json(context);
  await verifyOwnerStepUp(context, body, "user.branches");
  return context.db.transaction(async () => {
    const branchIds = await selectedBranches(context, body.branchIds, false);
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtext('forge-active-owners'))");
    const target = await account(context, true, true);
    matchVersion(context, target.version);
    if (managesAssignments()) await placedByBranch(context, target);
    else await lastOwnerGuard(context, target, branchIds);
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
    const actor = identify(context);
    const changes = await assignLikeAccount(context, {
      organizationId: organizationOf(actor),
      userId: target.id,
      role: target.role,
      branchIds,
      by: actor.userId,
    });
    await auditElsewhere(context, target.id, changes);
    await context.db.rows("UPDATE forge.users SET version=version+1 WHERE id=$1", [target.id]);
    await audit(context, "user.branches_updated", "user", target.id, { branches: branchIds.join(",") });
    etag(context, target.version + 1);
    return { id: target.id, version: target.version + 1, branchIds };
  });
}

async function patchUser(context: Context) {
  const a = identify(context);
  const body = await json(context);
  // A role decides what the account can do. Renaming and disabling stay quick (disabling is an emergency action).
  if (body.role != null && a.role === "owner") await verifyOwnerStepUp(context, body, "user.role_change");
  return context.db.transaction(async () => {
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtext('forge-active-owners'))");
    const target = await account(context, true);
    matchVersion(context, target.version);
    const displayName = optional(body.displayName, "displayName") ?? target.displayName;
    const role = body.role == null ? target.role : choice(body.role, "role", roles);
    if (body.role != null && (a.userId === target.id || a.role !== "owner"))
      forbidden("Only Owners can change another user's role.");
    if (managesAssignments() && role !== target.role) {
      const held = await liveAssignments(context, organizationOf(a), target.id);
      await needAssign(
        context,
        role,
        held.map((assignment) => assignment.branchId),
      );
      await needNoApproval(context, role);
    }
    const statusGiven = body.status != null;
    const status = statusGiven ? choice(body.status, "status", ["active", "disabled"] as const) : target.status;
    const disabling = statusGiven && status === "disabled";
    if ((target.role !== role && target.role === "owner") || disabling) await lastOwnerGuard(context, target);
    // Setting a status (even the same one) also clears a sign-in lock, as enabling an account always has.
    await context.db.rows(
      `
      UPDATE forge.users SET display_name=$2,role=$3::text,status=$5::text,version=version+1,
        member_id=CASE WHEN $3::text='member' THEN member_id END,trainer_id=CASE WHEN $3::text='trainer' THEN trainer_id END,
        security_stamp=CASE WHEN role<>$3::text OR $6::bool THEN $4::text ELSE security_stamp END,
        failed_login_count=CASE WHEN $6::bool THEN 0 ELSE failed_login_count END,
        locked_until=CASE WHEN $6::bool THEN NULL ELSE locked_until END WHERE id=$1
    `,
      [target.id, displayName, role, id("sec"), status, statusGiven],
    );
    if (target.role !== role) {
      const branches = await context.db.rows<{ branch_id: string }>(
        "SELECT branch_id FROM forge.user_branches WHERE user_id=$1 ORDER BY branch_id",
        [target.id],
      );
      const changes = await assignLikeAccount(context, {
        organizationId: organizationOf(a),
        userId: target.id,
        role,
        branchIds: branches.map((row) => row.branch_id),
        by: a.userId,
      });
      await auditElsewhere(context, target.id, changes);
    }
    if (target.role !== role || disabling)
      await endUserSessions(context, target.id, disabling ? "account_disabled" : "role_changed");
    if (!statusGiven || body.displayName != null || body.role != null)
      await audit(context, "user.updated", "user", target.id, { targetUserId: target.id, role });
    // WF-38/45: a trainer whose login is switched off can no longer be assigned members or classes, and the reverse.
    if (statusGiven && role === "trainer" && target.trainerId)
      await context.db.rows("UPDATE forge.trainers SET status=$2,version=version+1 WHERE id=$1 AND status<>$2", [
        target.trainerId,
        disabling ? "inactive" : "active",
      ]);
    if (statusGiven)
      await audit(context, disabling ? "user.disabled" : "user.enabled", "user", target.id, {
        targetUserId: target.id,
      });
    etag(context, target.version + 1);
    return { id: target.id, displayName, role, status, version: target.version + 1 };
  });
}

async function resetPassword(context: Context) {
  const actor = identify(context);
  await throttle(context, "admin-password-reset", actor.userId, 10, "global");
  // The answer holds a working password for someone else's account.
  await verifyStepUp(context, await json(context), "user.password_reset");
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
    await endUserSessions(context, locked.id, "password_reset");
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
    const temporaryPasswordExpiresAt = await startTemporaryPassword(context, target.id);
    await audit(context, "user.password_reset", "user", target.id, { targetUserId: target.id });
    return { id: target.id, temporaryPassword, temporaryPasswordExpiresAt, mustChangePassword: true };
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
    const sessionId = context.params.sessionId ?? "";
    if (!(await endSession(context, sessionId, target.id, "owner_revoked"))) missing("Session not found.");
    await audit(context, "session.revoked", "session", sessionId.slice(0, 8), { targetUserId: target.id });
    return { revoked: true };
  });
}

async function listAudit(context: Context) {
  queryKeys(context, ["from", "to", "actor", "entity", "q", "scope", "cursor", "limit"]);
  const a = identify(context);
  const b = sessionBranch(context);
  const fromParam = context.query.get("from")?.trim() || null;
  const toParam = context.query.get("to")?.trim() || null;
  const fromDay = fromParam ? day(fromParam, "from") : null;
  const toDay = toParam ? day(toParam, "to") : null;
  const actorFilter = context.query.get("actor") || null;
  const entityFilter = context.query.get("entity") || null;
  const q = ilikePattern(context.query.get("q"));
  const pageSize = limit(context);
  const everywhere = choice(context.query.get("scope") ?? "branch", "scope", ["branch", "organization"]) !== "branch";
  // Each branch where the person may read its log, never one they only work in.
  const branchIds = everywhere ? await branchesWhere(context, "audit.read") : [a.branchId];
  const filter = JSON.stringify(["audit", actorFilter, entityFilter, fromDay, toDay, q, everywhere]);
  const cursor = decodeKeysetCursor<{ occurredAt: string; id: string }>(context, filter);
  const rows = await context.db.rows<{ occurredAt: string; id: string }>(
    `
    SELECT e.id,occurred_at AS "occurredAt",actor_user_id AS "actorUserId",u.display_name AS "actorName",
      actor_role AS "actorRole",action,entity_type AS "entityType",entity_id AS "entityId",
      metadata::text AS "metadataJson",request_id AS "requestId",ip_address AS "ipAddress",
      e.branch_id AS "branchId",b.name AS "branchName"
    FROM forge.audit_events e LEFT JOIN forge.users u ON u.id=e.actor_user_id JOIN forge.branches b ON b.id=e.branch_id
    WHERE e.branch_id=ANY($1::text[]) AND ($2::text IS NULL OR actor_user_id=$2)
      AND ($3::text IS NULL OR entity_type=$3)
      AND ($4::date IS NULL OR (occurred_at AT TIME ZONE $6)::date >= $4)
      AND ($5::date IS NULL OR (occurred_at AT TIME ZONE $6)::date <= $5)
      AND ($7::text IS NULL OR (action||' '||entity_type||' '||entity_id) ILIKE $7)
      AND ($8::timestamptz IS NULL OR (occurred_at, e.id) < ($8::timestamptz, $9::text))
    ORDER BY occurred_at DESC,e.id DESC LIMIT $10
  `,
    [
      branchIds,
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
  ...branchAdminRoutes,
  { method: "GET", path: "/overview", access: desk, handler: overview },
  { method: "GET", path: "/settings", access: management, handler: settings },
  { method: "PATCH", path: "/settings", access: owners, handler: updateSettings },
  { method: "GET", path: "/me/preferences", access: "session", handler: getPreferences },
  { method: "PUT", path: "/me/preferences", access: "session", handler: putPreferences },
  { method: "GET", path: "/users", access: management, handler: listUsers },
  { method: "POST", path: "/users", access: management, handler: createUser },
  { method: "PUT", path: "/users/{id}/branches", access: owners, handler: changeBranches },
  { method: "PATCH", path: "/users/{id}", access: management, handler: patchUser },
  { method: "POST", path: "/users/{id}/reset-password", access: management, handler: resetPassword },
  { method: "GET", path: "/users/{id}/sessions", access: owners, handler: listSessions },
  { method: "POST", path: "/users/{id}/sessions/{sessionId}/revoke", access: owners, handler: revokeSession },
  { method: "GET", path: "/audit", access: owners, handler: listAudit },
];
