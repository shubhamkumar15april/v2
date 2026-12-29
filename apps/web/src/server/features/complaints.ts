// WF-48 complaint management (docs/audit/WORKFLOWS.md, round 8). Desk staff log and work complaints; only
// management closes them. Every change is audited and guarded by ETag + If-Match.
import { desk } from "../domain/access";
import { need } from "../domain/permissions";
import { choice, json, limit, optional, queryKeys, string } from "../api/input";
import { decodeKeysetCursor, finalizeKeysetPage } from "../api/pagination";
import { audit } from "../services/audit";
import { conflict, invalid, missing } from "../domain/problem";
import { created, etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { member } from "../services/member-records";

const categories = ["facility", "equipment", "staff", "class", "billing", "other"] as const;
const priorities = ["low", "normal", "high"] as const;
const statuses = ["open", "in_progress", "resolved", "closed"] as const;
type Status = (typeof statuses)[number];

/** Allowed moves; a closed complaint is final and a resolved one can be reopened. */
const transitions: Record<Status, readonly Status[]> = {
  open: ["in_progress", "resolved", "closed"],
  in_progress: ["open", "resolved", "closed"],
  resolved: ["in_progress", "closed"],
  closed: [],
};

const fields = `c.id,c.member_id AS "memberId",
  CASE WHEN m.id IS NULL THEN NULL ELSE trim(m.first_name||' '||m.last_name) END AS "memberName",
  m.member_code AS "memberCode",
  c.category,c.priority,c.subject,c.details,c.status,c.assignee_user_id AS "assigneeUserId",
  u.display_name AS "assigneeName",c.resolution,c.created_by AS "createdBy",c.created_at AS "createdAt",
  c.updated_at AS "updatedAt",c.resolved_at AS "resolvedAt",c.version`;
const from = `FROM forge.complaints c
  LEFT JOIN forge.members m ON m.id=c.member_id AND m.branch_id=c.branch_id
  LEFT JOIN forge.users u ON u.id=c.assignee_user_id`;

async function assignee(context: Context, branchId: string, userId: string | null) {
  if (!userId) return null;
  const user = await context.db.one(
    `SELECT 1 FROM forge.users u JOIN forge.user_branches ub ON ub.user_id=u.id AND ub.branch_id=$2
     WHERE u.id=$1 AND u.status='active' AND u.role IN ('owner','manager','reception','trainer')`,
    [userId, branchId],
  );
  if (!user) invalid("assigneeUserId must be an active staff member of this branch.");
  return userId;
}

const listRank = "CASE c.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END";
const createdAt = "date_trunc('milliseconds',c.created_at)";

/** Open complaints first, then those in progress, then the rest; newest first within each. */
async function list(context: Context) {
  queryKeys(context, ["status", "cursor", "limit"]);
  const a = identify(context);
  const raw = context.query.get("status");
  const status = raw ? choice(raw, "status", statuses) : null;
  const pageSize = limit(context, 50, 200);
  const filter = JSON.stringify(["complaints", status]);
  const after = decodeKeysetCursor<{ rank: number; createdAt: string; id: string }>(context, filter);
  const rows = await context.db.rows<{ id: string; status: Status; createdAt: Date }>(
    `SELECT ${fields} ${from} WHERE c.branch_id=$1 AND ($2::text IS NULL OR c.status=$2)
       AND ($3::int IS NULL OR ${listRank} > $3::int OR (${listRank} = $3::int AND (${createdAt} < $4::timestamptz
         OR (${createdAt} = $4::timestamptz AND c.id > $5::text))))
     ORDER BY ${listRank},${createdAt} DESC,c.id LIMIT $6`,
    [a.branchId, status, after?.rank ?? null, after?.createdAt ?? null, after?.id ?? null, pageSize + 1],
  );
  return finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({
    rank: row.status === "open" ? 0 : row.status === "in_progress" ? 1 : 2,
    createdAt: row.createdAt.toISOString(),
    id: row.id,
  }));
}

async function create(context: Context) {
  const a = identify(context);
  const input = await json(context);
  const memberId = optional(input.memberId, "memberId", 64);
  const category = choice(input.category, "category", categories);
  const priority = input.priority == null ? "normal" : choice(input.priority, "priority", priorities);
  const subject = string(input.subject, "subject", 200);
  const details = string(input.details, "details", 2000);
  const assigneeUserId = optional(input.assigneeUserId, "assigneeUserId", 64);
  const row = await context.db.transaction(async () => {
    if (memberId) await member(context, memberId, { active: true });
    await assignee(context, a.branchId, assigneeUserId);
    const complaintId = id("cmp");
    const now = new Date();
    await insert(context.db, "complaints", {
      id: complaintId,
      branch_id: a.branchId,
      member_id: memberId,
      category,
      priority,
      subject,
      details,
      status: "open",
      assignee_user_id: assigneeUserId,
      created_by: a.userId,
      created_at: now,
      updated_at: now,
      version: 1,
    });
    await audit(context, "complaint.created", "complaint", complaintId, { category, priority, memberId });
    return context.db.one(`SELECT ${fields} ${from} WHERE c.id=$1`, [complaintId]);
  });
  return created(context, `/complaints/${(row as { id: string }).id}`, row);
}

async function update(context: Context) {
  const a = identify(context);
  const input = await json(context);
  const row = await context.db.transaction(async () => {
    const current = await context.db.one<{
      id: string;
      status: Status;
      priority: string;
      assignee_user_id: string | null;
      resolution: string | null;
      resolved_at: Date | null;
      version: number;
    }>(
      "SELECT id,status,priority,assignee_user_id,resolution,resolved_at,version FROM forge.complaints WHERE id=$1 AND branch_id=$2 FOR UPDATE",
      [context.params.id, a.branchId],
    );
    if (!current) missing("Complaint not found.");
    matchVersion(context, current.version);
    const status = input.status == null ? current.status : choice(input.status, "status", statuses);
    if (status !== current.status && !transitions[current.status].includes(status))
      conflict(`A ${current.status.replace("_", " ")} complaint cannot move to ${status.replace("_", " ")}.`);
    if (status === "closed" && status !== current.status)
      need(a, "complaints.close", "Only management can close complaints.");
    const priority = input.priority == null ? current.priority : choice(input.priority, "priority", priorities);
    const assigneeUserId =
      input.assigneeUserId === undefined
        ? current.assignee_user_id
        : await assignee(context, a.branchId, optional(input.assigneeUserId, "assigneeUserId", 64));
    const resolution =
      input.resolution === undefined ? current.resolution : optional(input.resolution, "resolution", 1000);
    if ((status === "resolved" || status === "closed") && !resolution)
      invalid("resolution is required to resolve or close a complaint.");
    const resolvedAt = status === "resolved" || status === "closed" ? (current.resolved_at ?? new Date()) : null;
    await context.db.rows(
      `UPDATE forge.complaints SET status=$2,priority=$3,assignee_user_id=$4,resolution=$5,resolved_at=$6,
         updated_at=now(),version=version+1 WHERE id=$1`,
      [current.id, status, priority, assigneeUserId, resolution, resolvedAt],
    );
    await audit(context, "complaint.updated", "complaint", current.id, {
      from: current.status,
      to: status,
      assigneeUserId,
    });
    return context.db.one<{ version: number }>(`SELECT ${fields} ${from} WHERE c.id=$1`, [current.id]);
  });
  if (row) etag(context, row.version);
  return row;
}

export const complaintRoutes: Route[] = [
  { method: "GET", path: "/complaints", access: desk, handler: list },
  { method: "POST", path: "/complaints", access: desk, handler: create },
  { method: "PATCH", path: "/complaints/{id}", access: desk, handler: update },
];
