import { branch } from "./branches";
import { owners } from "../domain/access";
import { audit } from "../services/audit";
import { created, identify, type Context, type Route } from "../api/context";
import { gymDay } from "../domain/dates";
import { hash, id, token } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { conflict, invalid, missing } from "../api/problem";
import { json, string } from "../api/input";
import { csvDownload } from "../api/csv";
import { throttle } from "./identity/credentials";
import { verifyOwnerStepUp } from "./identity/mfa";
import { member } from "./members";

async function retain(context: Context) {
  const b = await branch(context);
  const a = identify(context);
  const input = await json(context);
  if (!Array.isArray(input.memberIds) || !input.memberIds.length || input.memberIds.length > 1000)
    invalid("Select between 1 and 1000 members.");
  const memberIds = [...new Set(input.memberIds.map((value) => string(value, "memberId", 64)))];
  await verifyOwnerStepUp(context, input, "retention.confirm_delete");
  return context.db.transaction(async () => {
    await context.db.rows(
      "SELECT id FROM forge.members WHERE branch_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR UPDATE",
      [b.id, memberIds],
    );
    const records = await context.db.rows<{ member_id: string; count: number }>(
      `
      WITH removed AS (
        UPDATE forge.assessments a SET measures='{}',notes=NULL,deleted_at=now()
        FROM forge.retention_candidates($1,$2) c
        WHERE NOT c.legal_hold AND c.member_id=ANY($3::text[]) AND a.branch_id=$1 AND a.member_id=c.member_id AND a.deleted_at IS NULL
        RETURNING a.member_id
      )
      SELECT member_id,count(*)::int AS count FROM removed GROUP BY member_id
    `,
      [b.id, gymDay(b.timeZone), memberIds],
    );
    for (const result of records) {
      await insert(context.db, "privacy_action_tombstones", {
        id: id("tmb"),
        branch_id: b.id,
        target_type: "member",
        target_id: result.member_id,
        action_type: "retention_wipe_assessments",
        effective_at: new Date(),
        reason_code: "retention_3y_policy",
        created_by: a.userId,
        created_at: new Date(),
      });
      await audit(context, "retention.assessments_deleted", "member", result.member_id, { wipedCount: result.count });
    }
    return { wipedAssessmentCount: records.reduce((sum, result) => sum + result.count, 0) };
  });
}

export const privacyRoutes: Route[] = [
  {
    method: "GET",
    path: "/retention/due",
    access: owners,
    async handler(context) {
      const b = await branch(context);
      const items = await context.db.rows(
        `
      SELECT member_id AS "memberId",member_code AS "memberCode",display_name AS "displayName",last_end AS "lastMembershipEndDate",
        assessment_count AS "assessmentCount",legal_hold AS "hasLegalHold" FROM forge.retention_candidates($1,$2) ORDER BY member_code,member_id LIMIT 500
    `,
        [b.id, gymDay(b.timeZone)],
      );
      return { items };
    },
  },
  {
    method: "POST",
    path: "/retention/legal-holds",
    access: owners,
    async handler(context) {
      const a = identify(context);
      const input = await json(context);
      const memberId = string(input.memberId, "memberId", 64);
      const reason = string(input.reason, "reason", 500);
      return context.db.transaction(async () => {
        await member(context, memberId, { lock: true });
        const result = { id: id("lh"), memberId, active: true };
        await insert(context.db, "legal_holds", {
          id: result.id,
          branch_id: a.branchId,
          member_id: memberId,
          reason,
          active: true,
          created_by: a.userId,
          created_at: new Date(),
        });
        await audit(context, "retention.legal_hold_created", "member", memberId);
        return created(context, "/retention/due", result);
      });
    },
  },
  { method: "POST", path: "/retention/confirm-delete", access: owners, handler: retain },
  {
    method: "POST",
    path: "/members/{id}/privacy-export",
    access: owners,
    async handler(context) {
      const actor = identify(context);
      await throttle(context, "privacy-export-create", actor.userId, 10, "global");
      return context.db.transaction(async () => {
        const m = await member(context, context.params.id, { lock: true });
        const raw = token();
        const exportId = id("expf");
        const expiresAt = new Date(Date.now() + 3600_000);
        await insert(context.db, "export_artifacts", {
          id: exportId,
          branch_id: m.branchId,
          member_id: m.id,
          token_hash: hash(raw),
          content_type: "text/csv",
          created_at: new Date(),
          expires_at: expiresAt,
          snapshot: JSON.stringify([m.memberCode, m.firstName, m.lastName, m.phone, m.email, m.status]),
        });
        await audit(context, "privacy.export_prepared", "member", m.id);
        return created(context, `/privacy-exports/${raw}`, { id: exportId, token: raw, expiresAt });
      });
    },
  },
  {
    method: "GET",
    path: "/privacy-exports/{token}",
    access: owners,
    async handler(context) {
      const a = identify(context);
      await throttle(context, "privacy-export-read", a.branchId, 10, "ip");
      const artifact = await context.db.one<{ member_id: string; snapshot: unknown[] }>(
        `
      SELECT member_id,snapshot FROM forge.export_artifacts WHERE branch_id=$1 AND token_hash=$2
        AND expires_at>now() AND deleted_at IS NULL AND snapshot IS NOT NULL
    `,
        [a.branchId, hash(context.params.token ?? "")],
      );
      if (!artifact) missing("Export link expired or unavailable.");
      return csvDownload(context, `forge-member-privacy-${artifact.member_id}.csv`, [
        ["member_code", "first_name", "last_name", "phone", "email", "status"],
        artifact.snapshot,
      ]);
    },
  },
  {
    method: "GET",
    path: "/admin/reconciliation-incidents",
    access: owners,
    async handler(context) {
      const items = await context.db.rows(
        `
      SELECT id,detected_at AS "detectedAt",category,entity_type AS "entityType",entity_id AS "entityId",
        details::text AS "detailsJson",status,resolution_note AS "resolutionNote"
      FROM forge.reconciliation_incidents WHERE branch_id=$1 ORDER BY detected_at DESC,id LIMIT 500
    `,
        [identify(context).branchId],
      );
      return { items };
    },
  },
  {
    method: "POST",
    path: "/admin/reconciliation-incidents/run",
    access: owners,
    async handler(context) {
      return context.db.one('SELECT forge.reconcile_ledgers($1) AS "detectedCount"', [identify(context).branchId]);
    },
  },
  {
    method: "POST",
    path: "/admin/reconciliation-incidents/{id}/resolve",
    access: owners,
    async handler(context) {
      const a = identify(context);
      const note = string((await json(context)).resolutionNote, "resolutionNote", 1000);
      return context.db.transaction(async () => {
        const result = await context.db.one<{ id: string }>(
          `
        UPDATE forge.reconciliation_incidents SET status='resolved',resolved_by=$3,resolved_at=now(),resolution_note=$4
        WHERE id=$1 AND branch_id=$2 AND status='open' RETURNING id,status,resolution_note AS "resolutionNote"
      `,
          [context.params.id, a.branchId, a.userId, note],
        );
        if (!result) {
          const exists = await context.db.one(
            "SELECT 1 FROM forge.reconciliation_incidents WHERE id=$1 AND branch_id=$2",
            [context.params.id, a.branchId],
          );
          if (!exists) missing("Incident not found.");
          conflict("Incident is already resolved.");
        }
        await audit(context, "reconciliation.incident_resolved", "reconciliation_incident", result.id);
        return result;
      });
    },
  },
];
