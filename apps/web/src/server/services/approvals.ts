// What one person may do alone, and the requests that wait for a second one. The Organization Head sets a limit for
// each kind and currency. Everything here is off until roles decide about accounts, and until a limit is set.
// In .NET: IApprovals (Forge.Application) and ApprovalDesk.
import { identify, type Context } from "../api/context";
import { can, managesAssignments, type AccessRole, type Permission } from "../domain/permissions";
import { conflict } from "../domain/problem";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { audit } from "./audit";
import { tableReady } from "./table-ready";

export const limitKinds = ["refund", "discount", "void", "expense"] as const;
export type LimitKind = (typeof limitKinds)[number];
/** Refunds wait with their payment (features/refunds.ts); the list shows them beside these. */
export type RequestKind = Exclude<LimitKind, "refund"> | "owner";
export type ApprovalKind = RequestKind | "refund";

/** Whoever may do it may approve it. */
const permissions: Record<LimitKind, Permission> = {
  refund: "payments.refund",
  discount: "memberships.discount",
  void: "invoices.void",
  expense: "expenses.manage",
};
export const approvalKinds = [...limitKinds, "owner"] as const satisfies readonly ApprovalKind[];

/** A new Owner is approved by somebody who sees the whole organization: an Organization Head or an Owner of all of it. */
export function mayApprove(context: Context, kind: ApprovalKind): boolean {
  const session = identify(context);
  return kind === "owner" ? (session.everywhere?.has("organization.read") ?? false) : can(session, permissions[kind]);
}

export const approvalsReady = async (context: Context): Promise<boolean> =>
  managesAssignments() &&
  Boolean(identify(context).organization) &&
  (await tableReady(context, "forge.approval_requests"));

/**
 * Whether this needs a second person: its own amount passes the limit, or passes it together with what the same person
 * did alone in the last 24 hours in any branch, so that one large amount cannot go out as several small ones. When it
 * does not, it is counted. Call it inside the transaction that does the work: it locks that person's count until the end.
 */
export async function overLimit(
  context: Context,
  kind: LimitKind,
  amountMinor: number,
  currency: string,
): Promise<boolean> {
  if (amountMinor <= 0 || !(await approvalsReady(context))) return false;
  const { branchId, userId, organization } = identify(context);
  const limits = await context.db.rows<{ currency: string; above: string }>(
    "SELECT currency,above_minor AS above FROM forge.organization_limits WHERE organization_id=$1 AND kind=$2",
    [organization!.id, kind],
  );
  if (limits.length === 0) return false;
  const limit = limits.find((row) => row.currency === currency);
  // Limited, but nobody said how much in this currency.
  if (!limit || BigInt(amountMinor) > BigInt(limit.above)) return true;
  await context.db.rows("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`limit:${kind}:${userId}`]);
  const alone = await context.db.one<{ total: string }>(
    `SELECT coalesce(sum(amount_minor),0) AS total FROM forge.limit_uses
     WHERE organization_id=$1 AND user_id=$2 AND kind=$3 AND currency=$4 AND created_at>now()-interval '24 hours'`,
    [organization!.id, userId, kind, currency],
  );
  if (BigInt(alone?.total ?? 0) + BigInt(amountMinor) > BigInt(limit.above)) return true;
  await insert(context.db, "limit_uses", {
    id: id("use"),
    organization_id: organization!.id,
    branch_id: branchId,
    user_id: userId,
    kind,
    currency,
    amount_minor: amountMinor,
  });
  return false;
}

/** Whether the organization wants a second person for this role. */
export async function ownerNeedsApproval(context: Context, role: AccessRole): Promise<boolean> {
  if ((role !== "owner" && role !== "org_head") || !(await approvalsReady(context))) return false;
  const row = await context.db.one<{ wanted: boolean }>(
    "SELECT approve_new_owners AS wanted FROM forge.organizations WHERE id=$1",
    [identify(context).organization!.id],
  );
  return row?.wanted === true;
}

export interface Approval {
  id: string;
  kind: ApprovalKind;
  status: "waiting" | "approved" | "declined";
  about: string;
  /** The member or person it concerns. */
  personName: string | null;
  reason: string | null;
  amountMinor: number | null;
  currency: string | null;
  branchName: string | null;
  memberId: string | null;
  invoiceId: string | null;
  paymentId: string | null;
  createdAt: string;
  requestedByName: string | null;
  requestedByMe: boolean;
  decidedAt: string | null;
  decidedByName: string | null;
  /** Whether the reader may approve it. */
  canApprove: boolean;
}

/**
 * Every request of a branch, and those of the whole organization, that the reader may decide about or asked for.
 * $1 organization, $2 branch, $3 reader, $4 the kinds the reader may approve.
 */
export const approvalsSql = `SELECT a.*,(a.status='waiting' AND NOT a."requestedByMe" AND a.kind=ANY($4::text[])
    AND a.subject IS DISTINCT FROM $3) AS "canApprove"
  FROM (
    SELECT r.id,r.kind::text,r.status::text,r.about::text,
      CASE r.kind WHEN 'owner' THEN coalesce(p.display_name,r.payload->>'displayName')
        ELSE trim(m.first_name||' '||m.last_name) END AS "personName",
      r.reason::text,r.amount_minor::float8 AS "amountMinor",r.currency::text,b.name::text AS "branchName",
      m.id AS "memberId",i.id AS "invoiceId",NULL::text AS "paymentId",r.created_at AS "createdAt",
      asked.display_name::text AS "requestedByName",r.requested_by=$3 AS "requestedByMe",r.decided_at AS "decidedAt",
      decided.display_name::text AS "decidedByName",r.subject_id AS subject
    FROM forge.approval_requests r
      LEFT JOIN forge.branches b ON b.id=r.branch_id
      LEFT JOIN forge.invoices i ON r.kind='void' AND i.id=r.subject_id
      LEFT JOIN forge.members m ON m.id=CASE r.kind WHEN 'discount' THEN r.subject_id ELSE i.member_id END
      LEFT JOIN forge.users p ON r.kind='owner' AND p.id=r.subject_id
      LEFT JOIN forge.users asked ON asked.id=r.requested_by
      LEFT JOIN forge.users decided ON decided.id=r.decided_by
    WHERE r.organization_id=$1 AND (r.branch_id IS NULL OR r.branch_id=$2)
    UNION ALL
    SELECT r.id,'refund',CASE WHEN r.status='awaiting_approval' THEN 'waiting' WHEN r.status='declined' THEN 'declined'
        ELSE 'approved' END,'Refund',trim(m.first_name||' '||m.last_name),r.reason,r.amount_minor::float8,r.currency,b.name,
      m.id,NULL,r.payment_id,r.created_at,asked.display_name,r.created_by=$3,r.decided_at,decided.display_name,NULL
    FROM forge.payment_refund_requests r
      JOIN forge.payments pay ON pay.id=r.payment_id
      JOIN forge.branches b ON b.id=r.branch_id
      LEFT JOIN forge.members m ON m.id=pay.member_id
      LEFT JOIN forge.users asked ON asked.id=r.created_by
      LEFT JOIN forge.users decided ON decided.id=r.decided_by
    WHERE r.branch_id=$2 AND (r.status='awaiting_approval' OR r.decided_by IS NOT NULL)
  ) a
  WHERE a."requestedByMe" OR a.kind=ANY($4::text[])`;

/** The values of approvalsSql for the signed-in person. */
export function approvalsReader(context: Context) {
  const { organization, branchId, userId } = identify(context);
  return [organization?.id ?? "", branchId, userId, approvalKinds.filter((kind) => mayApprove(context, kind))];
}

const shown = ({ subject: _, ...approval }: Approval & { subject: string | null }): Approval => approval;
export const presentApprovals = (rows: (Approval & { subject: string | null })[]) => rows.map(shown);

export async function readApproval(context: Context, approvalId: string): Promise<Approval | undefined> {
  const row = await context.db.one<Approval & { subject: string | null }>(
    `SELECT * FROM (${approvalsSql}) found WHERE found.id=$5`,
    [...approvalsReader(context), approvalId],
  );
  return row && shown(row);
}

export interface NewRequest {
  kind: RequestKind;
  /** Null when it concerns the whole organization. */
  branchId: string | null;
  subjectId?: string | null;
  about: string;
  reason?: string | null;
  amountMinor?: number;
  currency?: string;
  /** What to do once approved (features/approvals.ts). */
  payload: Record<string, unknown>;
}

/** Stores what is asked for, inside the caller's transaction. The answer is a 202 with the waiting request. */
export async function askApproval(context: Context, asked: NewRequest): Promise<Approval> {
  const { organization, userId } = identify(context);
  const subjectId = asked.subjectId ?? null;
  if (subjectId) {
    await context.db.rows("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      `approval:${asked.kind}:${subjectId}`,
    ]);
    const same = await context.db.one(
      `SELECT 1 FROM forge.approval_requests
       WHERE organization_id=$1 AND kind=$2 AND subject_id=$3 AND status='waiting'`,
      [organization!.id, asked.kind, subjectId],
    );
    if (same) conflict("This is already waiting for approval.", "approval-waiting");
  }
  const requestId = id("apr");
  await insert(context.db, "approval_requests", {
    id: requestId,
    organization_id: organization!.id,
    branch_id: asked.branchId,
    kind: asked.kind,
    subject_id: subjectId,
    about: asked.about.slice(0, 300),
    reason: asked.reason ?? null,
    amount_minor: asked.amountMinor ?? null,
    currency: asked.currency ?? null,
    payload: JSON.stringify(asked.payload),
    requested_by: userId,
    created_at: new Date(),
  });
  await audit(context, "approval.requested", "approval_request", requestId, {
    kind: asked.kind,
    ...(subjectId ? { subjectId } : {}),
    ...(asked.amountMinor === undefined ? {} : { amountMinor: asked.amountMinor }),
  });
  return (await readApproval(context, requestId))!;
}
