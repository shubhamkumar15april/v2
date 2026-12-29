import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { branchesWhere, needAt, mayAt } from "../services/authority";
import { assignmentsReady, mainOrganization } from "../services/assignments";
import { can, managesAssignments, usesAssignments } from "../domain/permissions";
import { choice, integer, json, limit, queryKeys, string, type Data } from "../api/input";
import { decodeKeysetCursor, finalizeKeysetPage } from "../api/pagination";
import { conflict, invalid, Problem, missing } from "../domain/problem";
import { owners } from "../domain/access";
import { gymDay } from "../domain/dates";
import { id } from "../platform/crypto";
import { limitTo, sessionScope } from "../platform/data-scope";
import { insert } from "../platform/postgres";
import { audit } from "../services/audit";
import { tableReady } from "../services/table-ready";
import {
  branch,
  branchClosedAt,
  branchProfile,
  branchProfileProjection,
  branchProjection,
  closedAtProjection,
  defaultPolicies,
  onlinePaymentsProjection,
  requireBranchProfile,
  type Branch,
  type BranchProfile,
} from "../services/branches";
import { verifyOwnerStepUp } from "./identity/mfa";
import { endingSoonSql, renewalWindowSql } from "../services/renewal-rules";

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

/** A UPI ID (VPA): a handle, then @ and the payment app's bank handle. */
export const UPI_VPA_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}@[A-Za-z][A-Za-z0-9.-]{1,49}$/;

/** One invoice-profile field: absent or null keeps the saved value; a blank string clears it. */
function profileField(body: Data, key: keyof BranchProfile, fallback: string | null, limit: number): string | null {
  const value = body[key];
  if (value == null) return fallback;
  if (typeof value === "string" && !value.trim()) return null;
  return string(value, key, limit);
}

/** The branch invoice profile (address, UPI ID, payee name) of a PATCH /settings body, read after the branch fields. */
export function branchProfileInput(body: Data, fallback: BranchProfile): BranchProfile {
  const address = profileField(body, "address", fallback.address, 500);
  const upiVpa = profileField(body, "upiVpa", fallback.upiVpa, 255);
  if (upiVpa !== null && !UPI_VPA_PATTERN.test(upiVpa)) invalid("Invalid UPI ID.");
  const upiPayeeName = profileField(body, "upiPayeeName", fallback.upiPayeeName, 100);
  return { address, upiVpa, upiPayeeName };
}

async function listBranches(context: Context) {
  const a = identify(context);
  // The shell reads this list on every page load, so the counts are left out unless asked for (`counts=true`), and
  // they are for the desk only.
  const counts =
    !can(a, "desk.view") || context.query.get("counts") !== "true"
      ? ""
      : `,
      (SELECT count(*)::int FROM forge.members m WHERE m.branch_id=b.id AND m.status='active') AS "activeMembers",
      (SELECT count(*)::int FROM forge.user_branches ub WHERE ub.branch_id=b.id) AS "staffCount"`;
  const items = await context.db.rows(
    `
    SELECT ${branchProjection}, ${branchProfileProjection}, ${closedAtProjection}, (b.id=$1) AS "isCurrent",
      ${onlinePaymentsProjection}${counts}
    FROM forge.branches b WHERE $2::bool OR EXISTS
      (SELECT 1 FROM forge.user_branches ub WHERE ub.branch_id=b.id AND ub.user_id=$3)
    ORDER BY b.is_default DESC,b.created_at,b.id
  `,
    [a.branchId, a.role === "owner" && !managesAssignments(), a.userId],
  );
  return { currentBranchId: a.branchId, items };
}

/** Writes one setting of a branch (the session's own unless `branchId` says otherwise). */
export async function writeSetting(context: Context, key: string, value: string, branchId?: string) {
  const a = identify(context);
  await context.db.rows(
    `
    INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at)
    VALUES ($1,$2,$3::jsonb,1,$4,now())
    ON CONFLICT (branch_id,key) DO UPDATE SET value=excluded.value,version=settings.version+1,
      updated_by=excluded.updated_by,updated_at=excluded.updated_at
  `,
    [branchId ?? a.branchId, key, value, a.userId],
  );
}

async function createBranch(context: Context) {
  const a = identify(context);
  const body = await json(context);
  string(body.name, "name", 200);
  const data = branchInput(body, await branch(context));
  await needAt(
    context,
    "branches.create",
    null,
    "Only somebody with a role in the whole organization can add a branch.",
  );
  return context.db.transaction(async () => {
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtext('forge-branch-names'))");
    if (await context.db.one("SELECT 1 FROM forge.branches WHERE lower(name)=lower($1)", [data.name]))
      conflict("A branch with this name already exists.");
    const branchId = id("br");
    const ready = await assignmentsReady(context);
    const organizationId = a.organization?.id ?? a.reach?.organizationId ?? mainOrganization;
    await limitTo(context.db, sessionScope(a, branchId));
    await insert(context.db, "branches", {
      id: branchId,
      ...(ready ? { organization_id: organizationId } : {}),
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
      SELECT $1,u.id FROM forge.users u WHERE u.status='active' AND ${
        ready
          ? `(EXISTS (SELECT 1 FROM forge.role_assignments ra WHERE ra.user_id=u.id AND ra.organization_id=$2
              AND ra.branch_id IS NULL AND ra.revoked_at IS NULL)${managesAssignments() ? "" : " OR u.role='owner'"})`
          : "u.role='owner'"
      } RETURNING user_id
    `,
      ready ? [branchId, organizationId] : [branchId],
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

const payeeChanged = (from: BranchProfile, to: BranchProfile) =>
  from.upiVpa !== to.upiVpa || from.upiPayeeName !== to.upiPayeeName;

const stepUpRequired = () =>
  new Problem(403, "step-up-required", "Enter your current Owner password to authorize this sensitive action.");

/** Whether saving `input` would change who the desk's QR payments go to. Makes the same checks as the save, in order. */
async function changesPayee(context: Context, b: Branch, input: Data): Promise<boolean> {
  if (input.upiVpa == null && input.upiPayeeName == null) return false;
  branchInput(input, b);
  const profile = await branchProfile(context, b.id);
  return payeeChanged(profile, branchProfileInput(input, profile));
}

/**
 * The UPI ID and payee name decide who receives the desk's QR payments, so changing them takes the Owner's own
 * password. Runs before the save's transaction, after the same checks in the same order; true when confirmed.
 */
export async function confirmPayeeChange(context: Context, input: Data): Promise<boolean> {
  if (input.upiVpa == null && input.upiPayeeName == null) return false;
  const b = await branch(context, false, identify(context).branchId);
  matchVersion(context, b.version);
  if (!(await changesPayee(context, b, input))) return false;
  await verifyOwnerStepUp(context, input, "branch.payment_payee");
  return true;
}

/**
 * Saves the branch fields and invoice profile of `input` on the locked row `b` and moves its version on by one.
 * Returns the names of the fields that changed. Shared by PATCH /settings and PATCH /branches/{id}.
 */
export async function saveBranchFields(
  context: Context,
  b: Branch,
  input: Data,
  payeeConfirmed: boolean,
): Promise<string[]> {
  const next = branchInput(input, b);
  const profile = await branchProfile(context, b.id);
  const nextProfile = branchProfileInput(input, profile);
  // The saved payee moved between the password check and this lock: ask again rather than save unconfirmed.
  if (!payeeConfirmed && payeeChanged(profile, nextProfile)) throw stepUpRequired();
  if (next.name !== b.name) {
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtext('forge-branch-names'))");
    if (await context.db.one("SELECT 1 FROM forge.branches WHERE lower(name)=lower($1) AND id<>$2", [next.name, b.id]))
      conflict("A branch with this name already exists.");
  }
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
  for (const key of ["address", "upiVpa", "upiPayeeName"] as const) {
    if (nextProfile[key] !== profile[key]) changedFields.push(key);
  }
  // The profile columns are written only when they change (see branchProfileProjection).
  const profileChanged = (Object.keys(nextProfile) as (keyof BranchProfile)[]).some(
    (key) => nextProfile[key] !== profile[key],
  );
  if (profileChanged) await requireBranchProfile(context, b.id);
  await context.db.rows(
    `
    UPDATE forge.branches SET name=$2,time_zone=$3,currency=$4,default_country_code=$5,
      financial_year_start_month=$6${profileChanged ? ",address=$7,upi_vpa=$8,upi_payee_name=$9" : ""},version=version+1
    WHERE id=$1
  `,
    [
      b.id,
      next.name,
      next.timeZone,
      next.currency,
      next.defaultCountryCode,
      next.financialYearStartMonth,
      ...(profileChanged ? [nextProfile.address, nextProfile.upiVpa, nextProfile.upiPayeeName] : []),
    ],
  );
  return changedFields;
}

/**
 * PATCH /branches/{id} (owners, If-Match): the fields of any branch, and closing or reopening it. A closed branch keeps
 * its records and its staff but takes no new business (`api/closed-branch.ts`). Closing, reopening and a new UPI payee
 * take the Owner's own password.
 */
async function changeBranch(context: Context) {
  const a = identify(context);
  const branchId = context.params.id!;
  const input = await json(context);
  if (input.closed != null && typeof input.closed !== "boolean") invalid("closed must be true or false.");
  const closing = (input.closed ?? null) as boolean | null;
  const before = await branch(context, false, branchId);
  if (!(await mayAt(context, "branches.manage", branchId))) missing("Branch not found.");
  matchVersion(context, before.version);
  const wasClosed = (await branchClosedAt(context, branchId)) !== null;
  const closureChanges = closing !== null && closing !== wasClosed;
  const reason = closureChanges && closing ? string(input.closeReason, "closeReason", 300) : null;
  const payeeConfirmed = await changesPayee(context, before, input);
  if (closureChanges) await verifyOwnerStepUp(context, input, closing ? "branch.close" : "branch.reopen");
  else if (payeeConfirmed) await verifyOwnerStepUp(context, input, "branch.payment_payee");
  return context.db.transaction(async () => {
    // One closure at a time, so two Owners cannot close the last two open branches together.
    if (closureChanges) await context.db.rows("SELECT pg_advisory_xact_lock(hashtext('forge-branch-closure'))");
    const b = await branch(context, true, branchId);
    // Every closure moves the version on, so the state read above still holds when this passes.
    matchVersion(context, b.version);
    const changedFields = await saveBranchFields(context, b, input, payeeConfirmed);
    const actor = { ...a, branchId };
    if (changedFields.length > 0)
      await audit(context, "settings.updated", "branch", branchId, { changedFields }, actor);
    if (closureChanges && closing) {
      const another = await context.db.one(
        `SELECT 1 FROM forge.branches b WHERE b.id<>$1 AND NOT EXISTS
          (SELECT 1 FROM forge.settings c WHERE c.branch_id=b.id AND c.key='closure') LIMIT 1`,
        [branchId],
      );
      if (!another) conflict("At least one branch must stay open.", "last-open-branch");
      const closure = JSON.stringify({ closedAt: new Date().toISOString(), reason });
      await writeSetting(context, "closure", closure, branchId);
      await audit(context, "branch.closed", "branch", branchId, { reason }, actor);
    } else if (closureChanges) {
      await context.db.rows("DELETE FROM forge.settings WHERE branch_id=$1 AND key='closure'", [branchId]);
      await audit(context, "branch.reopened", "branch", branchId, {}, actor);
    }
    const saved = await context.db.one(
      `SELECT ${branchProjection}, ${branchProfileProjection}, ${closedAtProjection}, (b.id=$1) AS "isCurrent",
         ${onlinePaymentsProjection}
       FROM forge.branches b WHERE b.id=$2`,
      [a.branchId, branchId],
    );
    etag(context, b.version + 1);
    return saved;
  });
}

/** The audit actions that changed a branch or its set-up. Routine work recorded against a branch is not among them. */
const branchChangeActions = [
  "setup.completed",
  "branch.created",
  "branch.closed",
  "branch.reopened",
  "settings.updated",
  "integration.provider_updated",
  "biometric.connector_updated",
];

/** GET /branches/{id}/history (owners): who changed a branch and when, newest first. */
async function branchHistory(context: Context) {
  queryKeys(context, ["cursor", "limit"]);
  const { id: branchId } = await branch(context, false, context.params.id!);
  if (!(await mayAt(context, "branches.manage", branchId))) missing("Branch not found.");
  const pageSize = limit(context);
  const filter = JSON.stringify(["branch-history", branchId]);
  const cursor = decodeKeysetCursor<{ occurredAt: string; id: string }>(context, filter);
  const rows = await context.db.rows<{ occurredAt: string; id: string }>(
    `
    SELECT e.id,e.occurred_at AS "occurredAt",e.action,u.display_name AS "actorName",e.actor_role AS "actorRole",
      e.metadata::text AS "metadataJson"
    FROM forge.audit_events e LEFT JOIN forge.users u ON u.id=e.actor_user_id
    WHERE e.entity_type='branch' AND e.entity_id=$1 AND e.action=ANY($2::text[])
      AND ($3::timestamptz IS NULL OR (e.occurred_at,e.id) < ($3::timestamptz,$4::text))
    ORDER BY e.occurred_at DESC,e.id DESC LIMIT $5
  `,
    [branchId, branchChangeActions, cursor?.occurredAt ?? null, cursor?.id ?? null, pageSize + 1],
  );
  return finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({ occurredAt: row.occurredAt, id: row.id }));
}

/**
 * The all-branches comparison. The one read that crosses branches (docs/architecture/all-branches-view.md): Owners only,
 * the branch list comes from the database and never from the request, and only counts and sums leave it. Days are each
 * branch's own. What happened in the period comes from the daily rollups while they are fresh, else from the records
 * themselves, each over a (branch_id, day or time) range. How things stand now is always read live.
 */
const liveFigures = `
    SELECT (SELECT count(*)::int FROM forge.attendance a WHERE a.branch_id=r.id
        AND a.gym_day BETWEEN r.from_day AND r.to_day) AS check_ins,
      coalesce((SELECT sum(y.amount_minor) FROM forge.payments y WHERE y.branch_id=r.id
        AND y.received_at>=r.lo AND y.received_at<r.hi),0)::float8 AS payments,
      coalesce((SELECT sum(f.amount_minor) FROM forge.refunds f WHERE f.branch_id=r.id
        AND f.created_at>=r.lo AND f.created_at<r.hi),0)::float8 AS refunds,
      coalesce((SELECT sum(e.amount_minor) FROM forge.expenses e WHERE e.branch_id=r.id
        AND e.expense_date BETWEEN r.from_day AND r.to_day),0)::float8 AS expenses,
      (SELECT count(*)::int FROM forge.members m WHERE m.branch_id=r.id
        AND m.created_at>=r.lo AND m.created_at<r.hi) AS new_members,
      (SELECT count(*)::int FROM forge.memberships m WHERE m.branch_id=r.id AND m.previous_membership_id IS NOT NULL
        AND m.created_at>=r.lo AND m.created_at<r.hi) AS renewals,
      coalesce(sum((SELECT count(*) FROM forge.bookings g WHERE g.class_id=c.id
        AND g.status IN ('booked','attended','no_show'))),0)::int AS booked,
      coalesce(sum(c.capacity),0)::int AS capacity
    FROM forge.classes c WHERE c.branch_id=r.id AND c.status<>'cancelled' AND c.starts_at>=r.lo AND c.starts_at<r.hi`;
const rollupFigures = `
    SELECT coalesce(sum(d.check_ins),0)::int AS check_ins, coalesce(sum(d.gross_payments_minor),0)::float8 AS payments,
      coalesce(sum(d.refunds_minor),0)::float8 AS refunds, coalesce(sum(d.expenses_minor),0)::float8 AS expenses,
      coalesce(sum(d.new_members),0)::int AS new_members, coalesce(sum(d.renewals),0)::int AS renewals,
      coalesce(sum(d.class_booked),0)::int AS booked, coalesce(sum(d.class_capacity),0)::int AS capacity
    FROM forge.analytics_daily d WHERE d.branch_id=r.id AND d.day BETWEEN r.from_day AND r.to_day`;
/** $4 lists the branches to compare; null is every branch. */
const overviewSql = (figures: string) => `
  WITH b AS (
    SELECT b.*, ($1::timestamptz AT TIME ZONE b.time_zone)::date AS today FROM forge.branches b
    WHERE $4::text[] IS NULL OR b.id=ANY($4::text[])
  ), p AS (
    SELECT b.*,
      CASE $2::text WHEN 'last-30-days' THEN today-29
        WHEN 'last-month' THEN (date_trunc('month',today::timestamp)-interval '1 month')::date
        ELSE date_trunc('month',today::timestamp)::date END AS from_day,
      CASE $2::text WHEN 'last-month' THEN date_trunc('month',today::timestamp)::date-1 ELSE today END AS to_day,
      ${renewalWindowSql("b.id")} AS window_days
    FROM b
  ), r AS (
    SELECT p.*, from_day::timestamp AT TIME ZONE time_zone AS lo, (to_day+1)::timestamp AT TIME ZONE time_zone AS hi FROM p
  )
  SELECT r.id AS "branchId",r.name,r.currency,(r.id=$3) AS "isCurrent",
    (SELECT c.value->>'closedAt' FROM forge.settings c WHERE c.branch_id=r.id AND c.key='closure') AS "closedAt",
    r.from_day::text AS "fromDay",r.to_day::text AS "toDay",
    (SELECT count(DISTINCT m.member_id)::int FROM forge.memberships m WHERE m.branch_id=r.id AND m.status='active'
      AND m.start_date<=r.today AND m.end_date>=r.today) AS "activeMembers",
    k.check_ins AS "checkIns",k.payments AS "paymentsMinor",k.refunds AS "refundsMinor",k.expenses AS "expensesMinor",
    k.new_members AS "newMembers",k.renewals,
    (SELECT count(*)::int FROM forge.memberships m WHERE m.branch_id=r.id
      AND ${endingSoonSql({ plan: "m", today: "r.today", days: "r.window_days" })}) AS "expiringSoon",
    k.booked AS "classBooked",k.capacity AS "classCapacity",
    (SELECT count(*)::int FROM forge.reconciliation_incidents i WHERE i.branch_id=r.id AND i.status='open') AS "openIncidents"
  FROM r CROSS JOIN LATERAL (${figures}
  ) k
  ORDER BY r.is_default DESC,r.created_at,r.id
`;

/** Until when the daily rollups are complete for every branch; null when one is missing or over 90 minutes old (an hourly rollup, and some slack). */
async function rollupsAsOf(context: Context, now: Date) {
  if (!(await tableReady(context, "forge.analytics_rollup_state"))) return null;
  const row = await context.db.one<{ asOf: Date | null }>(
    `SELECT CASE WHEN bool_and(s.last_run_at IS NOT NULL AND s.last_run_at>=$1::timestamptz-interval '90 minutes')
       THEN min(s.watermark) END AS "asOf"
     FROM forge.branches b LEFT JOIN forge.analytics_rollup_state s ON s.branch_id=b.id`,
    [now],
  );
  return row?.asOf ?? null;
}

const overviewFigures = [
  "activeMembers",
  "checkIns",
  "paymentsMinor",
  "refundsMinor",
  "expensesMinor",
  "newMembers",
  "renewals",
  "expiringSoon",
  "classBooked",
  "classCapacity",
  "openIncidents",
] as const;
type OverviewItem = Record<(typeof overviewFigures)[number], number> & { currency: string };

/** One total for each currency, in the order the branches come. Money is never added up across currencies. */
function totalsByCurrency(items: readonly OverviewItem[]) {
  const currencies = [...new Set(items.map((item) => item.currency))];
  return currencies.map((currency) => {
    const same = items.filter((item) => item.currency === currency);
    const sums = overviewFigures.map((key) => [key, same.reduce((sum, item) => sum + item[key], 0)] as const);
    return { currency, branches: same.length, ...Object.fromEntries(sums) };
  });
}

/** GET /branches/overview (owners): every branch side by side for a period, and a total for each currency. */
async function branchOverview(context: Context) {
  queryKeys(context, ["period"]);
  const a = identify(context);
  const period = choice(context.query.get("period") || "this-month", "period", [
    "this-month",
    "last-month",
    "last-30-days",
  ]);
  const now = new Date();
  const rolledUp = await rollupsAsOf(context, now);
  // With assignments in force somebody can be an Owner here and a Receptionist there: each branch has to allow it.
  const allowed = usesAssignments() && a.organization ? await branchesWhere(context, "branches.compare") : null;
  const items = await context.db.rows<OverviewItem>(overviewSql(rolledUp ? rollupFigures : liveFigures), [
    now,
    period,
    a.branchId,
    allowed,
  ]);
  return {
    period,
    generatedAt: now,
    source: rolledUp ? "rollup" : "live",
    asOf: rolledUp ?? now,
    items,
    totals: totalsByCurrency(items),
  };
}

export const branchAdminRoutes: Route[] = [
  { method: "GET", path: "/branches", access: "session", handler: listBranches },
  { method: "POST", path: "/branches", access: owners, handler: createBranch },
  { method: "GET", path: "/branches/overview", access: owners, handler: branchOverview },
  { method: "PATCH", path: "/branches/{id}", access: owners, handler: changeBranch },
  { method: "GET", path: "/branches/{id}/history", access: owners, handler: branchHistory },
];
