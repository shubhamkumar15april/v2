// Everything that waits for a second person, in one list, and the decision about it. Approving does what was asked for,
// after checking it again. A refund is decided with its payment (POST /refund-requests/{id}/decision).
import { management } from "../domain/access";
import { conflict, forbidden, missing } from "../domain/problem";
import { identify, type Context, type Route } from "../api/context";
import { choice, json, limit, object, queryKeys, type Data } from "../api/input";
import { decodeKeysetCursor, finalizeKeysetPage } from "../api/pagination";
import {
  approvalsReader,
  approvalsReady,
  approvalsSql,
  mayApprove,
  presentApprovals,
  readApproval,
  type Approval,
  type RequestKind,
} from "../services/approvals";
import { audit } from "../services/audit";
import { voidApproved } from "./billing";
import { verifyStepUp } from "./identity/mfa";
import { invitationApproved } from "./invitations";
import { discountApproved } from "./memberships";
import { expenseApproved } from "./operations";
import { roleApproved } from "./organization";

/** Runs inside the decision's transaction. What it returns runs once that is saved: emails, doors and payment links. */
type Carry = (context: Context, payload: Data, askedBy: string) => Promise<(() => Promise<unknown>) | void>;
const carryOut: Record<RequestKind, Carry> = {
  discount: discountApproved,
  void: voidApproved,
  expense: expenseApproved,
  owner: (context, payload, askedBy) =>
    (payload.email === undefined ? roleApproved : invitationApproved)(context, payload, askedBy),
};

async function listApprovals(context: Context) {
  queryKeys(context, ["status", "limit", "cursor"]);
  const status = choice(context.query.get("status") ?? "waiting", "status", ["waiting", "decided"]);
  if (!(await approvalsReady(context))) return { items: [], nextCursor: null };
  const pageSize = limit(context);
  const filter = JSON.stringify(["approvals", status]);
  const cursor = decodeKeysetCursor<{ createdAt: string; id: string }>(context, filter);
  const rows = await context.db.rows<Approval & { subject: string | null }>(
    `SELECT * FROM (${approvalsSql}) found WHERE (found.status='waiting')=$5
       AND ($6::timestamptz IS NULL OR (found."createdAt",found.id) < ($6::timestamptz,$7::text))
     ORDER BY found."createdAt" DESC,found.id DESC LIMIT $8`,
    [...approvalsReader(context), status === "waiting", cursor?.createdAt ?? null, cursor?.id ?? null, pageSize + 1],
  );
  const page = finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({ createdAt: row.createdAt, id: row.id }));
  return { ...page, items: presentApprovals(page.items) };
}

/** The person who asked can only take it back. Whoever approves gives their own password, because they do it now. */
async function decide(context: Context) {
  const body = await json(context);
  const approve = choice(body.decision, "decision", ["approve", "decline"]) === "approve";
  const requestId = context.params.id!;
  const waiting = (await approvalsReady(context)) ? await readApproval(context, requestId) : undefined;
  if (!waiting || waiting.kind === "refund") missing("Request not found.");
  if (approve && waiting.requestedByMe) forbidden("Somebody else has to approve what you asked for.");
  if (!waiting.requestedByMe && !mayApprove(context, waiting.kind)) forbidden();
  if (waiting.status !== "waiting") decided();
  if (approve && !waiting.canApprove) forbidden("You cannot approve a role for yourself.");
  if (approve) await verifyStepUp(context, body, "approval.approve");
  const { userId } = identify(context);
  const after = await context.db.transaction(async () => {
    const row = await context.db.one<{ status: string; kind: RequestKind; payload: unknown; requested_by: string }>(
      "SELECT status,kind,payload,requested_by FROM forge.approval_requests WHERE id=$1 FOR UPDATE",
      [requestId],
    );
    if (!row || row.status !== "waiting") return decided();
    const then = approve ? await carryOut[row.kind](context, object(row.payload), row.requested_by) : undefined;
    await context.db.rows(
      `UPDATE forge.approval_requests SET status=$2,payload=NULL,decided_by=$3,decided_at=now() WHERE id=$1`,
      [requestId, approve ? "approved" : "declined", userId],
    );
    await audit(context, approve ? "approval.approved" : "approval.declined", "approval_request", requestId, {
      kind: row.kind,
      requestedBy: row.requested_by,
      ...(waiting.amountMinor === null ? {} : { amountMinor: waiting.amountMinor }),
    });
    return then;
  });
  const done = await after?.();
  const approval = (await readApproval(context, requestId))!;
  const isInvitation = typeof done === "object" && done !== null && "token" in done;
  return { approval, invitation: isInvitation ? done : null };
}

const decided = (): never => conflict("This has been decided already.", "approval-decided");

export const approvalRoutes: Route[] = [
  { method: "GET", path: "/approvals", access: management, handler: listApprovals },
  { method: "POST", path: "/approvals/{id}/decision", access: management, handler: decide },
];
