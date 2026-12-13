-- Production scale indexes for 5,000+ user keyset pagination, overview rollups, MFA checks, and cron GC.

CREATE INDEX IF NOT EXISTS ix_forge_invoices_branch_issue_id
  ON forge.invoices (branch_id, issue_date DESC, id DESC);

CREATE INDEX IF NOT EXISTS ix_forge_invoices_branch_open_partial
  ON forge.invoices (branch_id) INCLUDE (total_minor)
  WHERE status IN ('open', 'partially_paid');

CREATE INDEX IF NOT EXISTS ix_forge_allocations_branch_invoice
  ON forge.payment_allocations (branch_id, invoice_id) INCLUDE (amount_minor);

CREATE INDEX IF NOT EXISTS ix_forge_payments_branch_received_id
  ON forge.payments (branch_id, received_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS ix_forge_refunds_branch_created
  ON forge.refunds (branch_id, created_at);

CREATE INDEX IF NOT EXISTS ix_forge_attendance_branch_checked_id
  ON forge.attendance (branch_id, checked_in_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS ix_forge_audit_branch_occurred_id
  ON forge.audit_events (branch_id, occurred_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS ix_forge_audit_entity_occurred
  ON forge.audit_events (entity_type, entity_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS ix_forge_leads_branch_created_id
  ON forge.leads (branch_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS ix_forge_leads_open_followup
  ON forge.leads (branch_id, follow_up_on)
  WHERE stage NOT IN ('won', 'lost');

CREATE INDEX IF NOT EXISTS ix_forge_users_search_trgm
  ON forge.users USING gin ((display_name || ' ' || email) extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS ix_forge_sessions_cleanup
  ON forge.sessions (absolute_expires_at, revoked_at);

CREATE OR REPLACE FUNCTION forge.run_maintenance() RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $jobs$
DECLARE
  v_branch text;
  v_dirty boolean;
  v_last_reconcile timestamptz;
BEGIN
  PERFORM forge.run_membership_lifecycle();

  FOR v_branch IN SELECT id FROM forge.branches ORDER BY id LOOP
    BEGIN
      SELECT updated_at INTO v_last_reconcile
      FROM forge.job_checkpoints
      WHERE branch_id = v_branch AND job_type = 'ledger_reconciliation';

      SELECT (
        v_last_reconcile IS NULL
        OR v_last_reconcile <= now() - interval '24 hours'
        OR EXISTS (SELECT 1 FROM forge.invoices WHERE branch_id = v_branch AND created_at >= coalesce(v_last_reconcile, now() - interval '15 minutes'))
        OR EXISTS (SELECT 1 FROM forge.payments WHERE branch_id = v_branch AND created_at >= coalesce(v_last_reconcile, now() - interval '15 minutes'))
        OR EXISTS (SELECT 1 FROM forge.refunds WHERE branch_id = v_branch AND created_at >= coalesce(v_last_reconcile, now() - interval '15 minutes'))
        OR EXISTS (SELECT 1 FROM forge.payment_allocations WHERE branch_id = v_branch AND created_at >= coalesce(v_last_reconcile, now() - interval '15 minutes'))
        OR EXISTS (SELECT 1 FROM forge.inventory_movements WHERE branch_id = v_branch AND created_at >= coalesce(v_last_reconcile, now() - interval '15 minutes'))
      ) INTO v_dirty;

      IF v_dirty THEN
        PERFORM forge.reconcile_ledgers(v_branch);
        INSERT INTO forge.job_checkpoints (id, branch_id, job_type, effective_through_gym_day, updated_at, last_successful_run_id)
        VALUES (
          'jc_' || replace(gen_random_uuid()::text, '-', ''),
          v_branch,
          'ledger_reconciliation',
          current_date,
          now(),
          'reconcile_' || to_char(now(), 'YYYYMMDDHH24MISS')
        )
        ON CONFLICT (branch_id, job_type) DO UPDATE SET
          effective_through_gym_day = excluded.effective_through_gym_day,
          updated_at = excluded.updated_at,
          last_successful_run_id = excluded.last_successful_run_id;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- Isolate per-branch reconciliation errors so other branches and cleanup still execute.
      CONTINUE;
    END;
  END LOOP;

  UPDATE forge.export_artifacts SET snapshot = NULL, deleted_at = now() WHERE expires_at <= now() AND deleted_at IS NULL;
  DELETE FROM forge.import_previews WHERE expires_at <= now() AND applied_at IS NULL;
  UPDATE forge.import_previews SET parsed_rows = '[]', errors = '[]'
    WHERE expires_at <= now() AND applied_at IS NOT NULL AND (parsed_rows <> '[]' OR errors <> '[]');
  DELETE FROM forge.auth_throttles WHERE minute < now() - interval '1 day';
  DELETE FROM forge.idempotency_records WHERE expires_at <= now();
  DELETE FROM forge.mfa_challenges WHERE expires_at <= now();
  DELETE FROM forge.sessions
    WHERE absolute_expires_at <= now() - interval '1 day'
      OR (revoked_at IS NOT NULL AND revoked_at <= now() - interval '7 days');
END;
$jobs$;
