import type { Database } from "../platform/postgres";

/**
 * Whether the two daily jobs did their work (forge.run_membership_lifecycle and the ledger check in
 * forge.run_maintenance; MembershipLifecycleTask and LedgerReconciliationTask in .NET). Each moves its checkpoint at
 * least once a day, so one older than a day and two hours means the schedule stopped or the job keeps failing.
 */
export type JobState = "ok" | "failing" | "late";

export interface JobHealth {
  job: "membership_lifecycle" | "ledger_reconciliation";
  state: JobState;
  lastSucceededAt: string | null;
  /** SQLSTATE codes and record ids of the newest failure since the last success; null when there is none. */
  lastError: string | null;
}

/** One row per branch and job. The same statement is in AlertStore.cs and JobHealthTask.cs. */
export const jobHealthSql = `SELECT b.id AS "branchId",j.job,c.updated_at AS "lastSucceededAt",f.error AS "lastError",
    CASE WHEN coalesce(c.updated_at,b.created_at) < now()-interval '26 hours' THEN 'late'
      WHEN f.error IS NOT NULL THEN 'failing' ELSE 'ok' END AS state
  FROM forge.branches b
  CROSS JOIN (VALUES (1,'membership_lifecycle'),(2,'ledger_reconciliation')) j(place,job)
  LEFT JOIN forge.job_checkpoints c ON c.branch_id=b.id AND c.job_type=j.job
  LEFT JOIN LATERAL (SELECT coalesce(r.safe_error_summary,r.status) AS error FROM forge.job_runs r
    WHERE r.branch_id=b.id AND r.job_type=j.job AND r.status<>'completed'
      AND (c.updated_at IS NULL OR r.started_at>c.updated_at) ORDER BY r.started_at DESC LIMIT 1) f ON true`;

/** The jobs of every branch that need somebody to look. */
export function troubledJobs(db: Pick<Database, "rows">) {
  return db.rows<JobHealth & { branchId: string }>(
    `SELECT * FROM (${jobHealthSql}) h WHERE h.state<>'ok' ORDER BY h."branchId",h.job`,
  );
}
