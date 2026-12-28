// What an owner can do with a member's personal data: export it, anonymize it, or delete a record entered by mistake.
// MemberPrivacy in .NET.
import { csvDownload } from "../api/csv";
import { membershipRows } from "./members";
import { eraseMemberIdentities } from "../services/auth-erasure";
import { queueDoorRemovals, removeDoorUsers, syncMemberDoorAccess, type DoorUser } from "../services/door-access";
import { member } from "../services/member-records";
import { verifyOwnerStepUp } from "./identity/mfa";
import { throttle } from "./identity/credentials";
import { owners } from "../domain/access";
import { choice, limit, queryKeys, json, string } from "../api/input";
import { decodeKeysetCursor, finalizeKeysetPage } from "../api/pagination";
import { audit } from "../services/audit";
import { conflict, invalid, Problem } from "../domain/problem";
import { etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { clearPersonDetails, personDetails } from "../services/person-details";
import { columnReady } from "../services/table-ready";

async function exportMember(context: Context) {
  queryKeys(context, ["format"]);
  const m = await member(context);
  const format = choice((context.query.get("format") ?? "json").toLowerCase(), "format", ["json", "csv"]);
  await throttle(context, "member-export", identify(context).userId, 10, "global");
  const memberships = await membershipRows(context, m);
  const invoices = await context.db.rows<{
    id: string;
    number: string;
    status: string;
    totalMinor: number;
    currency: string;
    issueDate: string;
  }>(
    `
    SELECT id,number,status,total_minor::float8 AS "totalMinor",currency,issue_date AS "issueDate"
    FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 ORDER BY issue_date,id
  `,
    [m.branchId, m.id],
  );
  const attendance = await context.db.rows<{ id: string; gymDay: string; source: string }>(
    'SELECT id,gym_day AS "gymDay",source FROM forge.attendance WHERE branch_id=$1 AND member_id=$2 ORDER BY gym_day,id',
    [m.branchId, m.id],
  );
  await audit(context, "member.exported", "member", m.id, {
    format,
    rowCount: memberships.length + invoices.length + attendance.length,
  });
  if (format === "csv") {
    function* rows() {
      yield ["Category", "Id", "Detail", "Date"];
      yield ["Member", m.memberCode, `${m.firstName} ${m.lastName}`, m.createdAt];
      for (const item of memberships) yield ["Membership", item.id, item.status, `${item.startDate}..${item.endDate}`];
      for (const item of invoices)
        yield ["Invoice", item.number, `${item.totalMinor} ${item.currency} (${item.status})`, item.issueDate];
      for (const item of attendance) yield ["Attendance", item.id, item.source, item.gymDay];
    }
    return csvDownload(context, `member-${m.memberCode}.csv`, rows());
  }
  const { id: memberId, memberCode, firstName, lastName, phone, email, details, status } = m;
  return {
    exportedAt: new Date(),
    member: { id: memberId, memberCode, firstName, lastName, phone, email, details: personDetails(details), status },
    memberships,
    invoices: invoices.map(({ id, number, status, totalMinor, currency }) => ({
      id,
      number,
      status,
      totalMinor,
      currency,
    })),
    attendance,
  };
}

async function anonymize(context: Context) {
  const a = identify(context);
  const input = await json(context);
  string(input.reason, "reason", 500);
  await verifyOwnerStepUp(context, input, "member.anonymize");
  const result = await context.db.transaction(async () => {
    const m = await member(context, context.params.id, { lock: true });
    if (m.status === "anonymized") {
      const pending = await context.db.one("SELECT 1 FROM forge.auth_erasure_tasks WHERE member_id=$1", [m.id]);
      if (!pending) conflict("Member is already anonymized.");
      return m;
    }
    if (
      await context.db.one("SELECT 1 FROM forge.legal_holds WHERE branch_id=$1 AND member_id=$2 AND active LIMIT 1", [
        a.branchId,
        m.id,
      ])
    ) {
      conflict("Cannot anonymize a member with an active legal hold.", "legal-hold-active");
    }
    await context.db.rows(
      `
      UPDATE forge.members SET first_name='Anonymized',last_name='Member',phone=NULL,email=NULL,notes=NULL,
        legacy_reference=NULL,allow_duplicate_phone=false,duplicate_phone_reason=NULL,
        status='anonymized',anonymized_at=now(),version=version+1 WHERE id=$1
    `,
      [m.id],
    );
    await context.db.rows(
      `
      UPDATE forge.leads SET first_name='Anonymized',last_name='Lead',phone='',email=NULL,lost_reason=NULL
      WHERE branch_id=$1 AND converted_member_id=$2
    `,
      [a.branchId, m.id],
    );
    await clearPersonDetails(context, a.branchId, m.id);
    // The name an invoice was issued to is personal data as well; its number, dates and amounts stay.
    if (await columnReady(context, "forge.invoices", "billed_to_name"))
      await context.db.rows(
        "UPDATE forge.invoices SET billed_to_name='Anonymized Member' WHERE branch_id=$1 AND member_id=$2",
        [a.branchId, m.id],
      );
    const linked = await context.db.rows<{ id: string; auth_user_id: string | null }>(
      `
      UPDATE forge.users SET status='disabled',email='anonymized+'||id||'@anonymized.invalid',
        display_name='Anonymized Member',auth_change_pending=true,version=version+1 WHERE member_id=$1 RETURNING id,auth_user_id
    `,
      [m.id],
    );
    for (const account of linked) {
      await context.db.rows(
        "UPDATE forge.sessions SET revoked_at=now(),revoke_reason='member_anonymized' WHERE user_id=$1 AND revoked_at IS NULL",
        [account.id],
      );
      if (account.auth_user_id)
        await context.db.rows(
          `
        INSERT INTO forge.auth_erasure_tasks (auth_user_id,member_id) VALUES ($1,$2) ON CONFLICT DO NOTHING
      `,
          [account.auth_user_id, m.id],
        );
    }
    await context.db.rows(
      `
      UPDATE forge.deletion_requests SET status='approved',reviewed_by_user_id=$2,reviewed_at=now()
      WHERE member_id=$1 AND branch_id=$3 AND status='pending'
    `,
      [m.id, a.userId, a.branchId],
    );
    await context.db.rows(
      "UPDATE forge.export_artifacts SET snapshot=NULL,deleted_at=now() WHERE branch_id=$1 AND member_id=$2 AND deleted_at IS NULL",
      [a.branchId, m.id],
    );
    await insert(context.db, "privacy_action_tombstones", {
      id: id("pat"),
      branch_id: a.branchId,
      target_type: "member",
      target_id: m.id,
      action_type: "anonymize_member",
      effective_at: new Date(),
      reason_code: "owner_approved",
      created_by: a.userId,
      created_at: new Date(),
    });
    await audit(context, "member.anonymized", "member", m.id, { memberId: m.id });
    return m;
  });
  // The door first: a sign-in service that is down answers 503 below, and must not leave the door open too.
  await syncMemberDoorAccess(context, result.id);
  await eraseMemberIdentities(
    context,
    result.id,
    "The Forge record was anonymized. Retry to finish removing the Supabase identity.",
  );
  return { id: result.id, status: "anonymized", memberCode: result.memberCode };
}

type DeleteChecksRow = {
  hasLegalHold: boolean;
  activeMembershipCount: number;
  membershipCount: number;
  nonVoidInvoiceCount: number;
  invoiceCount: number;
  outstandingMinor: number;
  paymentCount: number;
  refundCount: number;
  attendanceCount: number;
  biometricMappingCount: number;
  hasLinkedPortalAccount: boolean;
  ownerMfaEnabled: boolean;
};

async function evaluateDeleteChecks(context: Context, branchId: string, memberId: string, actorUserId: string) {
  const checks = await context.db.one<DeleteChecksRow>(
    `
    SELECT
      EXISTS(SELECT 1 FROM forge.legal_holds WHERE branch_id=$1 AND member_id=$2 AND active) AS "hasLegalHold",
      (SELECT count(*)::int FROM forge.memberships WHERE branch_id=$1 AND member_id=$2 AND status IN ('active','frozen','scheduled')) AS "activeMembershipCount",
      (SELECT count(*)::int FROM forge.memberships WHERE branch_id=$1 AND member_id=$2) AS "membershipCount",
      (SELECT count(*)::int FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 AND status<>'void') AS "nonVoidInvoiceCount",
      (SELECT count(*)::int FROM forge.invoices WHERE branch_id=$1 AND member_id=$2) AS "invoiceCount",
      ((SELECT coalesce(sum(total_minor),0) FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 AND status<>'void')
        -(SELECT coalesce(sum(al.amount_minor),0) FROM forge.payment_allocations al JOIN forge.invoices i ON i.id=al.invoice_id
          WHERE i.branch_id=$1 AND i.member_id=$2 AND i.status<>'void'))::float8 AS "outstandingMinor",
      (SELECT count(*)::int FROM forge.payments WHERE branch_id=$1 AND member_id=$2) AS "paymentCount",
      (SELECT count(*)::int FROM forge.refunds r JOIN forge.payments p ON p.id=r.payment_id WHERE p.branch_id=$1 AND p.member_id=$2) AS "refundCount",
      (SELECT count(*)::int FROM forge.attendance WHERE branch_id=$1 AND member_id=$2) AS "attendanceCount",
      (SELECT count(*)::int FROM forge.biometric_member_mappings WHERE branch_id=$1 AND member_id=$2) AS "biometricMappingCount",
      EXISTS(SELECT 1 FROM forge.users WHERE member_id=$2) AS "hasLinkedPortalAccount",
      coalesce((SELECT mfa_enabled FROM forge.users WHERE id=$3), false) AS "ownerMfaEnabled"
  `,
    [branchId, memberId, actorUserId],
  );
  const summary: DeleteChecksRow = checks ?? {
    hasLegalHold: false,
    activeMembershipCount: 0,
    membershipCount: 0,
    nonVoidInvoiceCount: 0,
    invoiceCount: 0,
    outstandingMinor: 0,
    paymentCount: 0,
    refundCount: 0,
    attendanceCount: 0,
    biometricMappingCount: 0,
    hasLinkedPortalAccount: false,
    ownerMfaEnabled: false,
  };
  const blockers: string[] = [];
  if (summary.hasLegalHold) blockers.push("Active legal hold on member record.");
  if (summary.membershipCount > 0) {
    blockers.push(
      summary.activeMembershipCount > 0
        ? `Member has ${summary.activeMembershipCount} active/scheduled/frozen membership(s).`
        : `Member has ${summary.membershipCount} recorded membership(s) with immutable lifecycle events.`,
    );
  }
  if (summary.invoiceCount > 0) blockers.push(`Member has ${summary.invoiceCount} invoice record(s) on ledger.`);
  if (summary.paymentCount > 0 || summary.refundCount > 0) {
    blockers.push(`Member has ${summary.paymentCount} payment(s) and ${summary.refundCount} refund(s).`);
  }
  if (summary.attendanceCount > 0) blockers.push(`Member has ${summary.attendanceCount} attendance check-in(s).`);
  return { ...summary, blockers };
}

async function deleteCheck(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const m = await member(context, context.params.id);
  const checks = await evaluateDeleteChecks(context, a.branchId, m.id, a.userId);
  etag(context, m.version);
  return {
    id: m.id,
    memberCode: m.memberCode,
    status: m.status,
    version: m.version,
    ...checks,
    eligibleForHardDelete: checks.blockers.length === 0,
    eligibleForAnonymize: m.status !== "anonymized" && !checks.hasLegalHold,
  };
}

async function deleteMember(context: Context) {
  queryKeys(context, []);
  const a = identify(context);
  const input = await json(context);
  const reason = string(input.reason, "reason", 500);
  if (reason.length < 10) invalid("Deletion reason must be at least 10 characters.");
  const confirmationText = string(input.confirmationText, "confirmationText", 80);
  if (!context.request.headers.get("if-match")?.trim()) {
    throw new Problem(428, "precondition-required", "If-Match header is required.");
  }
  await verifyOwnerStepUp(context, input, "member.delete");

  const out = await context.db.transaction(async () => {
    const m = await member(context, context.params.id, { lock: true });
    matchVersion(context, m.version);
    if (confirmationText !== `DELETE ${m.memberCode}`) {
      invalid(`Confirmation text must match DELETE ${m.memberCode}.`);
    }
    const checks = await evaluateDeleteChecks(context, a.branchId, m.id, a.userId);
    if (checks.hasLegalHold) {
      conflict("Cannot delete a member with an active legal hold.", "legal-hold-active");
    }
    if (checks.blockers.length > 0) {
      conflict(
        "Member has financial, membership, or attendance ledger history and cannot be permanently deleted. Use Anonymize Member PII instead.",
        "member-has-ledger-history",
      );
    }

    const doorUsers = await context.db.rows<DoorUser>(
      `SELECT device_serial AS "deviceSerial", external_user_id AS "externalUserId"
       FROM forge.biometric_member_mappings WHERE branch_id=$1 AND member_id=$2`,
      [a.branchId, m.id],
    );
    await context.db.rows("DELETE FROM forge.trainer_assignments WHERE branch_id=$1 AND member_id=$2", [
      a.branchId,
      m.id,
    ]);
    await context.db.rows("DELETE FROM forge.bookings WHERE branch_id=$1 AND member_id=$2", [a.branchId, m.id]);
    await context.db.rows("DELETE FROM forge.consents WHERE branch_id=$1 AND member_id=$2", [a.branchId, m.id]);
    await context.db.rows("DELETE FROM forge.assessments WHERE branch_id=$1 AND member_id=$2", [a.branchId, m.id]);
    await context.db.rows(
      `DELETE FROM forge.workout_plan_versions
       WHERE plan_id IN (SELECT id FROM forge.workout_plans WHERE branch_id=$1 AND member_id=$2)`,
      [a.branchId, m.id],
    );
    await context.db.rows("DELETE FROM forge.workout_plans WHERE branch_id=$1 AND member_id=$2", [a.branchId, m.id]);
    await context.db.rows(
      "UPDATE forge.biometric_punch_events SET member_id=NULL WHERE branch_id=$1 AND member_id=$2",
      [a.branchId, m.id],
    );
    await queueDoorRemovals(context, a.branchId, doorUsers);
    await context.db.rows("DELETE FROM forge.biometric_member_mappings WHERE branch_id=$1 AND member_id=$2", [
      a.branchId,
      m.id,
    ]);
    await context.db.rows("DELETE FROM forge.messaging_consents WHERE branch_id=$1 AND member_id=$2", [
      a.branchId,
      m.id,
    ]);
    await context.db.rows("DELETE FROM forge.reminder_jobs WHERE branch_id=$1 AND member_id=$2", [a.branchId, m.id]);
    await context.db.rows("DELETE FROM forge.deletion_requests WHERE branch_id=$1 AND member_id=$2", [
      a.branchId,
      m.id,
    ]);
    await context.db.rows("DELETE FROM forge.export_artifacts WHERE branch_id=$1 AND member_id=$2", [a.branchId, m.id]);
    await context.db.rows("DELETE FROM forge.legal_holds WHERE branch_id=$1 AND member_id=$2 AND NOT active", [
      a.branchId,
      m.id,
    ]);
    await context.db.rows(
      "UPDATE forge.leads SET converted_member_id=NULL WHERE branch_id=$1 AND converted_member_id=$2",
      [a.branchId, m.id],
    );

    const linkedUsers = await context.db.rows<{ id: string; auth_user_id: string | null }>(
      "SELECT id, auth_user_id FROM forge.users WHERE member_id=$1 FOR UPDATE",
      [m.id],
    );
    for (const account of linkedUsers) {
      await context.db.rows("DELETE FROM forge.sessions WHERE user_id=$1", [account.id]);
      await context.db.rows("DELETE FROM forge.mfa_challenges WHERE user_id=$1", [account.id]);
      await context.db.rows("DELETE FROM forge.mfa_credentials WHERE user_id=$1", [account.id]);
      await context.db.rows("DELETE FROM forge.mfa_recovery_codes WHERE user_id=$1", [account.id]);
      await context.db.rows("DELETE FROM forge.user_branches WHERE user_id=$1", [account.id]);
      if (account.auth_user_id) {
        await context.db.rows(
          "INSERT INTO forge.auth_erasure_tasks (auth_user_id,member_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
          [account.auth_user_id, m.id],
        );
      }
      await context.db.rows("DELETE FROM forge.users WHERE id=$1", [account.id]);
    }

    await insert(context.db, "privacy_action_tombstones", {
      id: id("pat"),
      branch_id: a.branchId,
      target_type: "member",
      target_id: m.id,
      action_type: "delete_member",
      effective_at: new Date(),
      reason_code: "owner_verified_delete",
      created_by: a.userId,
      created_at: new Date(),
    });
    await audit(context, "member.deleted", "member", m.id, { memberCode: m.memberCode, reason });
    await context.db.rows("DELETE FROM forge.members WHERE id=$1 AND branch_id=$2", [m.id, a.branchId]);
    return { id: m.id, memberCode: m.memberCode, doorUsers };
  });

  await removeDoorUsers(context, out.doorUsers);
  await eraseMemberIdentities(
    context,
    out.id,
    "The member was deleted. Retry cleanup or remove the Supabase portal identity.",
  );
  return { id: out.id, memberCode: out.memberCode, deleted: true };
}

export const memberPrivacyRoutes: Route[] = [
  { method: "GET", path: "/members/{id}/delete-check", access: owners, handler: deleteCheck },
  { method: "DELETE", path: "/members/{id}", access: owners, handler: deleteMember },
  { method: "GET", path: "/members/{id}/export", access: owners, handler: exportMember },
  { method: "POST", path: "/members/{id}/anonymize", access: owners, handler: anonymize },
  {
    method: "GET",
    path: "/members/deletion-requests",
    access: owners,
    async handler(context) {
      queryKeys(context, ["cursor", "limit"]);
      const pageSize = limit(context, 100, 200);
      const filter = JSON.stringify(["deletion-requests"]);
      const after = decodeKeysetCursor<{ createdAt: string; id: string }>(context, filter);
      const rows = await context.db.rows<{ createdAt: Date; id: string }>(
        `
      SELECT id,member_id AS "memberId",status,reason,created_at AS "createdAt"
      FROM forge.deletion_requests WHERE branch_id=$1
        AND ($2::timestamptz IS NULL OR date_trunc('milliseconds',created_at) < $2::timestamptz
          OR (date_trunc('milliseconds',created_at) = $2::timestamptz AND id > $3::text))
      ORDER BY date_trunc('milliseconds',created_at) DESC,id LIMIT $4
    `,
        [identify(context).branchId, after?.createdAt ?? null, after?.id ?? null, pageSize + 1],
      );
      return finalizeKeysetPage(rows, pageSize, context, filter, (row) => ({
        createdAt: row.createdAt.toISOString(),
        id: row.id,
      }));
    },
  },
];
