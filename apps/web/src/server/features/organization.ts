import { management, owners, type Role } from "../domain/access";
import { gymDay } from "../domain/dates";
import { managesAssignments, twoStepRoles, type AccessRole, type Permission } from "../domain/permissions";
import { conflict, forbidden, invalid, missing } from "../domain/problem";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import {
  choice,
  day,
  identifier,
  integer,
  json,
  limit,
  object,
  optional,
  queryKeys,
  string,
  type Data,
} from "../api/input";
import { decodeKeysetCursor, finalizeKeysetPage, ilikePattern } from "../api/pagination";
import {
  accountLikeAssignments,
  addAssignment,
  endAssignments,
  joinOrganization,
  leaveWhenDone,
  limitAssignment,
  liveAssignments,
} from "../services/assignments";
import {
  assignPermission,
  branchesWhere,
  hasHead,
  lastHeadGuard,
  needAssign,
  needAt,
  reachOf,
} from "../services/authority";
import { askApproval, limitKinds, ownerNeedsApproval, type LimitKind } from "../services/approvals";
import { accountActor, actorAt, audit, systemActor } from "../services/audit";
import { columnReady } from "../services/table-ready";
import { accessRole, grantsOf, isPermission } from "@/shared/lib/permissions";
import { verifyStepUp } from "./identity/mfa";
import { throttle } from "./identity/credentials";
import { emailCodesOn } from "./identity/email-codes";

/** Roles given here. Trainers and members sign in as a trainer or member record, so Accounts creates those logins. */
export const givenRoles = ["org_head", "owner", "manager", "reception"] as const;
export type GivenRole = (typeof givenRoles)[number];

export const organizationId = (context: Context) => identify(context).organization?.id ?? missing();

/** Roles stay as they are until the first Organization Head is named (scripts/organization-head.mjs). */
const rolesReady = async (context: Context) =>
  managesAssignments() && (await hasHead(context, organizationId(context)));

/** Until accounts follow assignments, a change here would be undone by the next change in Accounts. */
export async function needAssignments(context: Context): Promise<void> {
  if (!managesAssignments()) conflict("Roles and assignments are not switched on yet.", "assignments-off");
  if (!(await rolesReady(context)))
    conflict("Name the first Organization Head before changing roles.", "organization-head-missing");
}

const givenIn = (role: GivenRole, scope: "organization" | "branch") =>
  (accessRole(role).scopes as readonly string[]).includes(scope);

/** The place a role is for: a branch of this organization, or all of it (null). */
export async function placeOf(context: Context, role: GivenRole, raw: unknown): Promise<string | null> {
  const branchId = optional(raw, "branchId", 64);
  const place = accessRole(role);
  if (branchId === null) {
    if (!givenIn(role, "organization")) invalid(`Choose the branch this ${place.name} works in.`);
    return null;
  }
  if (!givenIn(role, "branch")) invalid(`The ${place.name} role is for the whole organization.`);
  const known = await context.db.one("SELECT 1 FROM forge.branches WHERE id=$1 AND organization_id=$2", [
    branchId,
    organizationId(context),
  ]);
  if (!known) missing("Branch not found.");
  return branchId;
}

interface ActionLimit {
  kind: LimitKind;
  currency: string;
  aboveMinor: number;
}
interface OrganizationRow {
  id: string;
  name: string;
  version: number;
  requireTwoStep: boolean;
  /** A new Owner or Organization Head needs a second person. */
  approveNewOwners: boolean;
  /** More than this needs a second person. A kind that is not listed has no limit. */
  limits: ActionLimit[];
}
const organizationSql = `SELECT o.id,o.name,o.version,o.require_two_step AS "requireTwoStep",
    o.approve_new_owners AS "approveNewOwners",
    coalesce((SELECT jsonb_agg(jsonb_build_object('kind',l.kind,'currency',l.currency,'aboveMinor',l.above_minor)
      ORDER BY l.kind,l.currency) FROM forge.organization_limits l WHERE l.organization_id=o.id),'[]') AS limits
  FROM forge.organizations o WHERE o.id=$1`;
const readRow = (context: Context, id: string) => context.db.one<OrganizationRow>(organizationSql, [id]);
/** The people who could approve a new Owner: Heads, and Owners of the whole organization. */
const approversSql = `SELECT count(DISTINCT u.id)::int AS count FROM forge.role_assignments ra
  JOIN forge.users u ON u.id=ra.user_id AND u.status='active'
  WHERE ra.organization_id=$1 AND ra.revoked_at IS NULL AND ra.branch_id IS NULL AND ra.role_key IN ('org_head','owner')`;

function limitsOf(raw: unknown): ActionLimit[] {
  if (!Array.isArray(raw) || raw.length > 100) invalid("limits must be a list.");
  const limits = raw.map((item) => {
    const row = object(item);
    const currency = string(row.currency, "currency", 3).toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) invalid("currency must have three letters.");
    return {
      kind: choice(row.kind, "kind", limitKinds),
      currency,
      aboveMinor: integer(row.aboveMinor, "aboveMinor", 0),
    };
  });
  const keyOf = (row: ActionLimit) => `${row.kind} ${row.currency}`;
  if (new Set(limits.map(keyOf)).size !== limits.length) invalid("Set each limit once.");
  return limits.sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1));
}

async function readOrganization(context: Context) {
  queryKeys(context, []);
  const row = await context.db.one<OrganizationRow & { withoutTwoStep: number }>(
    `SELECT found.*,(SELECT count(DISTINCT u.id)::int FROM forge.role_assignments ra
       JOIN forge.users u ON u.id=ra.user_id AND u.status='active' AND NOT u.mfa_enabled
       WHERE ra.organization_id=$1 AND ra.revoked_at IS NULL AND ra.role_key=ANY($2::text[])) AS "withoutTwoStep"
     FROM (${organizationSql}) found`,
    [organizationId(context), [...twoStepRoles]],
  );
  if (!row) missing("Organization not found.");
  const [reach, places] = [
    await reachOf(context),
    await context.db.rows<{ id: string; name: string; currency: string }>(
      "SELECT id,name,currency FROM forge.branches WHERE organization_id=$1 ORDER BY is_default DESC,created_at,id",
      [row.id],
    ),
  ];
  const branches = places.map(({ id, name }) => ({ id, name }));
  etag(context, row.version);
  return {
    ...row,
    // Every limit needs an amount in each of these.
    currencies: [...new Set(places.map((place) => place.currency))].sort(),
    canRename: reach("organization.manage", null),
    rolesReady: await rolesReady(context),
    emailCodes: emailCodesOn(),
    branches: branches.filter((branch) => reach("roles.read", branch.id)),
    // What the signed-in person may give, and where. The server decides again on every change.
    assignable: givenRoles.flatMap((role) => {
      const { name } = accessRole(role);
      const permission = assignPermission(role);
      const everywhere = givenIn(role, "organization") && reach(permission, null);
      const branchIds = givenIn(role, "branch") ? branches.filter((b) => reach(permission, b.id)).map((b) => b.id) : [];
      return everywhere || branchIds.length ? [{ role, roleName: name, everywhere, branchIds }] : [];
    }),
  };
}

const limitText = (limits: readonly ActionLimit[]) =>
  limits.map((row) => `${row.kind} ${row.currency} ${row.aboveMinor}`).join(", ");

/** The name, and the safety rules, which take the Head's own password: a rule is only as strong as what turns it off. */
async function changeOrganization(context: Context) {
  await needAssignments(context);
  const body = await json(context);
  const id = organizationId(context);
  await needAt(context, "organization.manage", null);
  const before = await readRow(context, id);
  if (!before) missing("Organization not found.");
  const next = {
    name: body.name === undefined ? before.name : string(body.name, "name"),
    requireTwoStep: body.requireTwoStep ?? before.requireTwoStep,
    approveNewOwners: body.approveNewOwners ?? before.approveNewOwners,
    // The whole list at once: a kind that is left out has no limit any more.
    limits: body.limits === undefined ? before.limits : limitsOf(body.limits),
  };
  if (typeof next.requireTwoStep !== "boolean") invalid("requireTwoStep must be true or false.");
  if (typeof next.approveNewOwners !== "boolean") invalid("approveNewOwners must be true or false.");
  matchVersion(context, before.version);
  const rules = (["requireTwoStep", "approveNewOwners", "limits"] as const).filter((key) =>
    key === "limits" ? limitText(next.limits) !== limitText(before.limits) : next[key] !== before[key],
  );
  if (next.requireTwoStep && !before.requireTwoStep && !identify(context).mfaEnabled)
    conflict("Set up two-step sign-in on your own account first.", "two-step-first");
  if (next.approveNewOwners && !before.approveNewOwners) {
    const approvers = await context.db.one<{ count: number }>(approversSql, [id]);
    if ((approvers?.count ?? 0) < 2)
      conflict(
        "Nobody could approve yet. First give somebody else the Owner role for the whole organization.",
        "no-second-person",
      );
  }
  if (rules.length > 0) await verifyStepUp(context, body, "organization.safety");
  return context.db.transaction(async () => {
    const row = await context.db.one<{ version: number }>(
      "SELECT version FROM forge.organizations WHERE id=$1 FOR UPDATE",
      [id],
    );
    if (!row) missing("Organization not found.");
    // Every change moves the version on, so what was read above still holds.
    matchVersion(context, row.version);
    await context.db.rows(
      `UPDATE forge.organizations SET name=$2,require_two_step=$3,approve_new_owners=$4,version=version+1,
         updated_at=now() WHERE id=$1`,
      [id, next.name, next.requireTwoStep, next.approveNewOwners],
    );
    if (rules.includes("limits")) {
      await context.db.rows("DELETE FROM forge.organization_limits WHERE organization_id=$1", [id]);
      await context.db.rows(
        `INSERT INTO forge.organization_limits (organization_id,kind,currency,above_minor)
         SELECT $1,k,c,a FROM unnest($2::text[],$3::text[],$4::bigint[]) AS t(k,c,a)`,
        [
          id,
          next.limits.map((row) => row.kind),
          next.limits.map((row) => row.currency),
          next.limits.map((row) => row.aboveMinor),
        ],
      );
    }
    if (next.name !== before.name)
      await audit(context, "organization.renamed", "organization", id, { from: before.name, to: next.name });
    for (const rule of rules)
      await audit(context, "organization.rule_changed", "organization", id, {
        rule,
        from: rule === "limits" ? limitText(before.limits) : before[rule],
        to: rule === "limits" ? limitText(next.limits) : next[rule],
      });
    etag(context, row.version + 1);
    return { id, ...next, version: row.version + 1 };
  });
}

interface AssignmentRow {
  id: string;
  userId: string;
  displayName: string;
  email: string;
  status: string;
  role: AccessRole;
  branchId: string | null;
  branchName: string | null;
  permissions: Partial<Record<Permission, boolean>>;
  version: number;
  createdAt: string;
  createdByName: string | null;
  twoStep: boolean;
  lastLoginAt: string | null;
  expiresAt: string | null;
  reviewedAt: string | null;
}

/** An assignment nobody has looked at for this long is due for a review. */
const reviewDays = 90;

const assignmentSql = `SELECT ra.id,ra.user_id AS "userId",u.display_name AS "displayName",u.email,u.status,
    ra.role_key AS role,ra.branch_id AS "branchId",b.name AS "branchName",ra.version,ra.created_at AS "createdAt",
    u.mfa_enabled AS "twoStep",u.last_login_at AS "lastLoginAt",ra.expires_at AS "expiresAt",ra.reviewed_at AS "reviewedAt",
    c.display_name AS "createdByName",coalesce((SELECT json_object_agg(ap.permission_key,ap.allowed ORDER BY ap.permission_key)
      FROM forge.assignment_permissions ap WHERE ap.assignment_id=ra.id),'{}'::json) AS permissions
  FROM forge.role_assignments ra JOIN forge.users u ON u.id=ra.user_id
  LEFT JOIN forge.branches b ON b.id=ra.branch_id LEFT JOIN forge.users c ON c.id=ra.created_by
  WHERE ra.organization_id=$1 AND ra.revoked_at IS NULL`;

type Reach = Awaited<ReturnType<typeof reachOf>>;

/** What a person sees of an assignment, with what they may do about it. */
function presentAssignment(context: Context, reach: Reach, row: AssignmentRow) {
  const own = row.userId === identify(context).userId;
  const canEnd = managesAssignments() && !own && reach(assignPermission(row.role), row.branchId);
  return {
    ...row,
    roleName: accessRole(row.role).name,
    own,
    canEnd,
    canChangePermissions: canEnd && reach("roles.permissions", row.branchId),
  };
}

async function listAssignments(context: Context) {
  queryKeys(context, ["q", "role", "branchId", "review", "limit", "cursor"]);
  const reach = await reachOf(context);
  const q = ilikePattern(context.query.get("q"));
  const role = context.query.get("role") || null;
  const branchId = context.query.get("branchId") || null;
  const reviewDue = choice(context.query.get("review") ?? "all", "review", ["all", "due"]) === "due";
  const pageSize = limit(context);
  const filter = JSON.stringify(["role-assignments", q, role, branchId, reviewDue]);
  const cursor = decodeKeysetCursor<{ createdAt: string; id: string }>(context, filter);
  const rows = await context.db.rows<AssignmentRow>(
    `${assignmentSql} AND (ra.branch_id IS NULL OR ra.branch_id=ANY($2::text[]))
       AND ($3::text IS NULL OR (u.display_name||' '||u.email) ILIKE $3)
       AND ($4::text IS NULL OR ra.role_key=$4) AND ($5::text IS NULL OR ra.branch_id=$5)
       AND (NOT $6::bool OR coalesce(ra.reviewed_at,ra.created_at) < now()-make_interval(days=>$7::int))
       AND ($8::timestamptz IS NULL OR (ra.created_at,ra.id) < ($8::timestamptz,$9::text))
     ORDER BY ra.created_at DESC,ra.id DESC LIMIT $10`,
    [
      organizationId(context),
      await branchesWhere(context, "roles.read", reach),
      q,
      role,
      branchId,
      reviewDue,
      reviewDays,
      cursor?.createdAt ?? null,
      cursor?.id ?? null,
      pageSize + 1,
    ],
  );
  const page = finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({ createdAt: row.createdAt, id: row.id }));
  return { ...page, items: page.items.map((row) => presentAssignment(context, reach, row)) };
}

/** The assignment in the path, locked. Somebody else's organization, or a branch out of reach, is simply not there. */
async function assignment(context: Context): Promise<{ row: AssignmentRow; reach: Reach }> {
  await context.db.rows(
    "SELECT 1 FROM forge.role_assignments WHERE id=$1 AND organization_id=$2 AND revoked_at IS NULL FOR UPDATE",
    [context.params.id, organizationId(context)],
  );
  const row = await context.db.one<AssignmentRow>(`${assignmentSql} AND ra.id=$2`, [
    organizationId(context),
    context.params.id,
  ]);
  const reach = await reachOf(context);
  if (!row || (row.branchId !== null && !reach("roles.read", row.branchId))) missing("Role assignment not found.");
  if (row.userId === identify(context).userId) forbidden("You cannot change your own access.");
  await needAssign(context, row.role, [row.branchId]);
  return { row, reach };
}

async function oneAssignment(context: Context, id: string) {
  const row = await context.db.one<AssignmentRow>(`${assignmentSql} AND ra.id=$2`, [organizationId(context), id]);
  if (!row) missing("Role assignment not found.");
  return presentAssignment(context, await reachOf(context), row);
}

/** Whether somebody already has this role there, or in the whole organization. */
export const holdsRoleSql = `SELECT 1 FROM forge.role_assignments ra WHERE ra.organization_id=$1 AND ra.user_id=$2
  AND ra.role_key=$3 AND ra.revoked_at IS NULL AND (ra.branch_id IS NULL OR ra.branch_id=$4)`;

/** `lastDay` of a request: a day of the branch the caller works in, today or later. Undefined when it was not sent. */
function untilOf(context: Context, role: AccessRole, raw: unknown) {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const lastDay = day(raw, "lastDay");
  const timeZone = identify(context).branchTimeZone;
  if (role === "org_head") invalid("The Organization Head role has no last day. Hand it over instead.");
  if (lastDay < gymDay(timeZone)) invalid("lastDay cannot be in the past.");
  return { lastDay, timeZone };
}

async function assign(context: Context) {
  await needAssignments(context);
  const session = identify(context);
  await throttle(context, "role-assign", session.userId, 10, "global");
  const body = await json(context);
  const userId = identifier(body.userId, "userId");
  const role = choice(body.role, "role", givenRoles);
  const branchId = await placeOf(context, role, body.branchId);
  const handOver = body.handOver ?? false;
  if (typeof handOver !== "boolean") invalid("handOver must be true or false.");
  if (handOver && role !== "org_head") invalid("Only the Organization Head role is handed over.");
  const lastDay = untilOf(context, role, body.lastDay)?.lastDay ?? null;
  if (userId === session.userId) forbidden("You cannot change your own access.");
  await needAssign(context, role, [branchId]);
  await verifyStepUp(context, body, "role.assign");
  const asked: AskedRole = { userId, role, branchId, lastDay, handOver };
  return context.db.transaction(async () => {
    await lockRoles(context);
    // Again under the lock: the right to give this role may have ended meanwhile.
    await needAssign(context, role, [branchId]);
    if (await ownerNeedsApproval(context, role)) {
      await needGivable(context, asked);
      const approval = await askApproval(context, {
        kind: "owner",
        branchId: null,
        subjectId: userId,
        about: handOver ? "Organization Head, handed over" : accessRole(role).name,
        payload: { ...asked },
      });
      return context.respond({ approval }, 202);
    }
    const id = await writeRole(context, asked, session.userId);
    return created(context, `/role-assignments/${id}`, await oneAssignment(context, id));
  });
}

interface AskedRole {
  userId: string;
  role: GivenRole;
  branchId: string | null;
  lastDay: string | null;
  handOver: boolean;
}

const lockRoles = (context: Context) =>
  context.db.rows("SELECT pg_advisory_xact_lock(hashtext('forge-active-owners'))");

/** Refuses a person who is not (or no longer) here, or has the role already. Locks their account. */
async function needGivable(context: Context, { userId, role, branchId }: AskedRole) {
  const organization = organizationId(context);
  const person = await context.db.one(
    `SELECT 1 FROM forge.organization_memberships om JOIN forge.users u ON u.id=om.user_id
     WHERE om.organization_id=$1 AND om.user_id=$2 AND om.status='active' AND u.status='active' FOR UPDATE OF u`,
    [organization, userId],
  );
  if (!person) missing("Account not found.");
  if (await context.db.one(holdsRoleSql, [organization, userId, role, branchId]))
    conflict("This person already has that role there.", "already-assigned");
}

/** Gives the role in the name of `by`, who is the signed-in person unless somebody else approved it. */
async function writeRole(context: Context, asked: AskedRole, by: string): Promise<string> {
  const { userId, role, branchId, lastDay, handOver } = asked;
  const organization = organizationId(context);
  await needGivable(context, asked);
  const until = untilOf(context, role, lastDay ?? undefined);
  const id = await addAssignment(context, { organizationId: organization, userId, role, branchId, by, until });
  await accountLikeAssignments(context, userId);
  if (handOver) await stepDown(context, organization, by);
  const about = { targetUserId: userId, role, branchId, handOver, ...(until ? { lastDay: until.lastDay } : {}) };
  await audit(context, "role.assigned", "user", userId, about, actorAt(context, branchId));
  return id;
}

/** Refuses what somebody asked for once they may no longer give that role, or have left. */
export async function needAskerMay(context: Context, askerId: string, role: GivenRole, branchId: string | null) {
  const asker = await context.db.one<{ role: Role }>("SELECT role FROM forge.users WHERE id=$1 AND status='active'", [
    askerId,
  ]);
  const organization = organizationId(context);
  const reach = asker && (await reachOf(context, { userId: askerId, role: asker.role, organizationId: organization }));
  if (!reach?.(assignPermission(role), branchId))
    conflict("The person who asked may no longer give this role. Decline it.", "approval-outdated");
}

/** An approved role (features/approvals.ts), given in the name of the person who asked. */
export async function roleApproved(context: Context, payload: Data, askedBy: string) {
  const asked = payload as unknown as AskedRole;
  await lockRoles(context);
  await needAskerMay(context, askedBy, asked.role, asked.branchId);
  await writeRole(context, asked, askedBy);
}

/** The Head who handed the role over stays on as an Owner. The only change to one's own access, and only ever down. */
async function stepDown(context: Context, organization: string, userId: string): Promise<void> {
  const held = await liveAssignments(context, organization, userId, true);
  const headships = held.filter((have) => have.role === "org_head");
  await endAssignments(
    context,
    headships.map((have) => have.id),
    userId,
  );
  if (!held.some((have) => have.role === "owner" && have.branchId === null))
    await addAssignment(context, { organizationId: organization, userId, role: "owner", branchId: null, by: userId });
  await accountLikeAssignments(context, userId);
  await audit(context, "role.revoked", "user", userId, { targetUserId: userId, role: "org_head", branchId: null });
}

/**
 * PATCH /role-assignments/{id}: `permissions`, `lastDay` (null: no end), or `reviewed: true`, which says that somebody
 * looked at it and the person should keep the role.
 */
async function changeAssignment(context: Context) {
  await needAssignments(context);
  const body = await json(context);
  if (body.permissions !== undefined) return changePermissions(context, body);
  if (body.reviewed !== undefined && body.reviewed !== true) invalid("reviewed must be true.");
  if (body.lastDay === undefined && !body.reviewed) invalid("Choose at least one permission to change.");
  if (body.lastDay !== undefined) await verifyStepUp(context, body, "role.last_day");
  return context.db.transaction(async () => {
    const { row } = await assignment(context);
    matchVersion(context, row.version);
    const until = untilOf(context, row.role, body.lastDay);
    if (until !== undefined) await limitAssignment(context, row.id, until);
    // A new last day is a decision about the role as well.
    await context.db.rows(
      "UPDATE forge.role_assignments SET reviewed_at=now(),reviewed_by=$2,version=version+1 WHERE id=$1",
      [row.id, identify(context).userId],
    );
    const about = { targetUserId: row.userId, role: row.role, branchId: row.branchId };
    const [action, details] =
      until === undefined
        ? ["role.reviewed", about]
        : ["role.last_day_changed", { ...about, lastDay: until?.lastDay ?? null }];
    await audit(context, action as string, "user", row.userId, details as typeof about, actorAt(context, row.branchId));
    etag(context, row.version + 1);
    return oneAssignment(context, row.id);
  });
}

async function changePermissions(context: Context, body: Data) {
  const wanted = Object.entries(object(body.permissions));
  if (wanted.length === 0 || wanted.length > 100) invalid("Choose at least one permission to change.");
  for (const [key, value] of wanted) {
    if (!isPermission(key)) invalid("Unknown permission.");
    if (value !== null && typeof value !== "boolean") invalid("permissions must be true, false or null.");
  }
  await verifyStepUp(context, body, "role.permissions");
  return context.db.transaction(async () => {
    const { row, reach } = await assignment(context);
    if (!reach("roles.permissions", row.branchId)) forbidden("You cannot change what this role allows here.");
    matchVersion(context, row.version);
    const grants = grantsOf(row.role);
    const changes: Record<string, boolean | null> = {};
    for (const [key, raw] of wanted as [Permission, boolean | null][]) {
      const grant = grants.get(key);
      if (grant !== "on" && grant !== "off")
        invalid(`The ${accessRole(row.role).name} role does not let this permission be changed.`);
      // Nobody hands on what they do not have there themselves, not by restoring the role's own setting either.
      if ((raw ?? grant === "on") && !reach(key, row.branchId))
        forbidden("You cannot give a permission you do not have.");
      changes[key] = raw === (grant === "on") ? null : raw;
    }
    const entries = Object.entries(changes);
    await context.db.rows(
      "DELETE FROM forge.assignment_permissions WHERE assignment_id=$1 AND permission_key=ANY($2::text[])",
      [row.id, entries.map(([key]) => key)],
    );
    const kept = entries.filter(([, value]) => value !== null);
    await context.db.rows(
      `INSERT INTO forge.assignment_permissions (assignment_id,permission_key,allowed)
       SELECT $1,k,a FROM unnest($2::text[],$3::bool[]) AS t(k,a)`,
      [row.id, kept.map(([key]) => key), kept.map(([, value]) => value)],
    );
    await context.db.rows("UPDATE forge.role_assignments SET version=version+1 WHERE id=$1", [row.id]);
    const about = {
      targetUserId: row.userId,
      role: row.role,
      branchId: row.branchId,
      permissions: Object.fromEntries(wanted),
    };
    await audit(context, "role.permissions_changed", "user", row.userId, about, actorAt(context, row.branchId));
    etag(context, row.version + 1);
    return oneAssignment(context, row.id);
  });
}

async function endAssignment(context: Context) {
  await needAssignments(context);
  const body = await json(context);
  await verifyStepUp(context, body, "role.revoke");
  const session = identify(context);
  return context.db.transaction(async () => {
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtext('forge-active-owners'))");
    const { row } = await assignment(context);
    if (row.role === "org_head") await lastHeadGuard(context, organizationId(context), row.userId);
    await endAssignments(context, [row.id], session.userId);
    await leaveWhenDone(context, organizationId(context), row.userId);
    const about = { targetUserId: row.userId, role: row.role, branchId: row.branchId };
    await audit(context, "role.revoked", "user", row.userId, about, actorAt(context, row.branchId));
    return { revoked: true };
  });
}

/**
 * Ends the roles whose last day is over (the five-minute job). They stopped counting at that moment already
 * (notExpiredSql); this makes the account, its branches and its sessions follow.
 */
export async function endExpiredRoles(context: Context): Promise<number> {
  if (!managesAssignments() || !(await columnReady(context, "forge.role_assignments", "expires_at"))) return 0;
  const expired = await context.db.rows<{ id: string }>(
    "SELECT id FROM forge.role_assignments WHERE revoked_at IS NULL AND expires_at<=now() ORDER BY expires_at LIMIT 50",
  );
  let ended = 0;
  for (const { id } of expired)
    await context.db.transaction(async () => {
      await context.db.rows("SELECT pg_advisory_xact_lock(hashtext('forge-active-owners'))");
      const row = await context.db.one<{
        userId: string;
        role: AccessRole;
        branchId: string | null;
        organizationId: string;
      }>(
        `SELECT user_id AS "userId",role_key AS role,branch_id AS "branchId",organization_id AS "organizationId"
         FROM forge.role_assignments WHERE id=$1 AND revoked_at IS NULL AND expires_at<=now() FOR UPDATE`,
        [id],
      );
      if (!row) return;
      const home = await accountActor(context, row.userId);
      await endAssignments(context, [id], null);
      await leaveWhenDone(context, row.organizationId, row.userId);
      const branchId = row.branchId ?? home?.branchId;
      const about = { targetUserId: row.userId, role: row.role, branchId: row.branchId };
      if (branchId) await audit(context, "role.expired", "user", row.userId, about, systemActor(branchId));
      ended += 1;
    });
  return ended;
}

/** An invitation or an acceptance gives a role in the same way as `POST /role-assignments`. */
export async function giveRole(
  context: Context,
  given: { organizationId: string; userId: string; role: GivenRole; branchId: string | null; by: string },
): Promise<void> {
  await joinOrganization(context, given.organizationId, given.userId);
  const held = await context.db.one(holdsRoleSql, [given.organizationId, given.userId, given.role, given.branchId]);
  if (!held) await addAssignment(context, given);
  await accountLikeAssignments(context, given.userId);
}

export const organizationRoutes: Route[] = [
  { method: "GET", path: "/organization", access: management, handler: readOrganization },
  { method: "PATCH", path: "/organization", access: owners, handler: changeOrganization },
  { method: "GET", path: "/role-assignments", access: management, handler: listAssignments },
  { method: "POST", path: "/role-assignments", access: management, handler: assign },
  { method: "PATCH", path: "/role-assignments/{id}", access: owners, handler: changeAssignment },
  { method: "POST", path: "/role-assignments/{id}/revoke", access: management, handler: endAssignment },
];
