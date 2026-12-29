// What waits for a second person (GET /approvals), and the answer of an action that has to wait. Several modules start
// such actions, so what they share is here; the page itself belongs to the organization module.
import type { components } from "@/generated/api-schema";
import { withWriteAttempt } from "@/shared/api/write-attempt";
import type { ApiFetch } from "@/shared/auth/session-context";
import type { OwnerStepUpInput } from "@/shared/ui/owner-step-up-fields";

type Schemas = components["schemas"];
export type Approval = Schemas["ApprovalDto"];
export type ApprovalKind = Approval["kind"];
export type ApprovalPage = Schemas["ApprovalPageDto"];
export type ApprovalRequested = Schemas["ApprovalRequestedDto"];
export type ApprovalDecided = Schemas["ApprovalDecidedDto"];
export type RefundRequest = Schemas["PaymentRefundRequestDto"];

/** Whether an action was only asked for: the server answers 202 with the request instead of what the action makes. */
export const isWaiting = (answer: object | null | undefined): answer is ApprovalRequested =>
  Boolean(answer && "approval" in answer);

const SUBJECTS: Record<ApprovalKind, string> = {
  refund: "This refund",
  discount: "This discount",
  void: "Voiding this invoice",
  expense: "This expense",
  owner: "This role",
};

/** What to tell somebody whose action has to wait. */
export const waitingText = ({ kind }: Pick<Approval, "kind">): string =>
  `${SUBJECTS[kind]} needs a second person. It waits under Approvals, and nothing changes until somebody else approves it.`;

export async function listApprovals(
  apiFetch: ApiFetch,
  status: "waiting" | "decided",
  cursor: string | null,
): Promise<ApprovalPage> {
  const query = new URLSearchParams({ status, limit: "50" });
  if (cursor) query.set("cursor", cursor);
  return (await apiFetch<ApprovalPage>(`/api/v1/approvals?${query}`)).data;
}

/** Approves what somebody else asked for, or declines it; one's own can only be taken back. */
export async function decideApproval(
  apiFetch: ApiFetch,
  id: string,
  decision: "approve" | "decline",
  stepUp: Partial<OwnerStepUpInput> = {},
): Promise<ApprovalDecided> {
  const { data } = await apiFetch<ApprovalDecided>(`/api/v1/approvals/${encodeURIComponent(id)}/decision`, {
    method: "POST",
    body: { decision, ...stepUp },
  });
  return data;
}

/** The same for a refund, which is decided with its payment. */
export async function decideRefund(
  apiFetch: ApiFetch,
  id: string,
  decision: "approve" | "decline",
  stepUp: Partial<OwnerStepUpInput> = {},
): Promise<RefundRequest> {
  const path = `/api/v1/refund-requests/${encodeURIComponent(id)}/decision`;
  const input = { decision, ...stepUp };
  const { data } = await withWriteAttempt(`POST ${path}`, input, (idempotencyKey) =>
    apiFetch<RefundRequest>(path, { method: "POST", idempotencyKey, body: input }),
  );
  return data;
}

/** What became of a refund that was approved. */
export const refundOutcome = ({ status, failureReason }: Pick<RefundRequest, "status" | "failureReason">): string =>
  status === "processed"
    ? "Approved. The refund is recorded."
    : status === "pending"
      ? "Approved. Razorpay has the refund; it is recorded once the money has gone back."
      : (failureReason ?? "The refund did not go through.");
