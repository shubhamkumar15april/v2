-- Background jobs say when they fail (services/job-health.ts reads this; the .NET ports are MembershipLifecycleTask and
-- LedgerReconciliationTask). No new functions: both keep their signature and grants, so the pg_cron schedule stays.
--
-- * run_membership_lifecycle: one member whose update fails no longer undoes the whole branch. The others are saved, the
--   run is recorded as 'partial' with the SQLSTATE and member id of the first five, and the checkpoint stays where it was,
--   so the next run tries the failed ones again.
-- * run_maintenance: a ledger check that fails is recorded in job_runs instead of being skipped without a trace, and
--   runs older than 30 days are removed.
CREATE OR REPLACE FUNCTION forge.run_membership_lifecycle() RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $run$
DECLARE
  v_branch record;
  v_member record;
  v_today date;
  v_start date;
  v_run text;
  v_processed integer;
  v_failed integer;
  v_errors text;
BEGIN
  FOR v_branch IN SELECT id,time_zone FROM forge.branches ORDER BY id LOOP
    IF NOT pg_try_advisory_xact_lock(hashtextextended('lifecycle:'||v_branch.id,0)) THEN CONTINUE; END IF;
    v_today := (now() AT TIME ZONE v_branch.time_zone)::date;
    SELECT effective_through_gym_day+1 INTO v_start FROM forge.job_checkpoints
      WHERE branch_id=v_branch.id AND job_type='membership_lifecycle';
    v_start := coalesce(v_start,v_today);
    IF v_start > v_today THEN CONTINUE; END IF;
    v_processed := 0;
    v_failed := 0;
    v_errors := NULL;
    v_run := 'jr_'||replace(gen_random_uuid()::text,'-','');
    BEGIN
      FOR v_member IN SELECT DISTINCT m.member_id FROM forge.memberships m
        WHERE m.branch_id=v_branch.id AND (
          (m.status IN ('active','scheduled','frozen') AND m.cancel_effective_date<=v_today)
          OR (m.status='scheduled' AND m.start_date<=v_today)
          OR (m.status='active' AND m.end_date<v_today)
          OR EXISTS (SELECT 1 FROM forge.freezes f WHERE f.membership_id=m.id AND f.branch_id=m.branch_id
            AND ((f.status='scheduled' AND f.start_date<=v_today AND m.status='active')
              OR (f.status='active' AND f.planned_resume_date<=v_today AND m.status='frozen')))
        ) ORDER BY m.member_id
      LOOP
        BEGIN
          v_processed := v_processed+forge.reconcile_member(v_branch.id,v_member.member_id,v_today,v_branch.time_zone);
        EXCEPTION WHEN OTHERS THEN
          v_failed := v_failed+1;
          IF v_failed <= 5 THEN v_errors := concat_ws(', ',v_errors,SQLSTATE||' '||v_member.member_id); END IF;
        END;
      END LOOP;
      IF v_failed = 0 THEN
        INSERT INTO forge.job_checkpoints (id,branch_id,job_type,effective_through_gym_day,updated_at,last_successful_run_id)
          VALUES ('jc_'||replace(gen_random_uuid()::text,'-',''),v_branch.id,'membership_lifecycle',v_today,now(),v_run)
          ON CONFLICT (branch_id,job_type) DO UPDATE SET effective_through_gym_day=excluded.effective_through_gym_day,
            updated_at=excluded.updated_at,last_successful_run_id=excluded.last_successful_run_id;
      END IF;
      INSERT INTO forge.job_runs (id,branch_id,job_type,started_at,completed_at,effective_from_gym_day,
        effective_through_gym_day,status,processed_count,failed_count,safe_error_summary)
        VALUES (v_run,v_branch.id,'membership_lifecycle',now(),clock_timestamp(),v_start,v_today,
          CASE WHEN v_failed=0 THEN 'completed' ELSE 'partial' END,v_processed,v_failed,left(v_errors,500));
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO forge.job_runs (id,branch_id,job_type,started_at,completed_at,effective_from_gym_day,
        effective_through_gym_day,status,processed_count,failed_count,safe_error_summary)
        VALUES (v_run,v_branch.id,'membership_lifecycle',now(),clock_timestamp(),v_start,v_today,'failed',0,1,SQLSTATE);
    END;
  END LOOP;
END;
$run$;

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
      -- Isolate per-branch reconciliation errors so other branches and cleanup still execute, but leave a record.
      INSERT INTO forge.job_runs (id, branch_id, job_type, started_at, completed_at, effective_from_gym_day,
        effective_through_gym_day, status, processed_count, failed_count, safe_error_summary)
      VALUES ('jr_' || replace(gen_random_uuid()::text, '-', ''), v_branch, 'ledger_reconciliation', now(),
        clock_timestamp(), current_date, current_date, 'failed', 0, 1, SQLSTATE);
    END;
  END LOOP;

  UPDATE forge.export_artifacts SET snapshot = NULL, deleted_at = now() WHERE expires_at <= now() AND deleted_at IS NULL;
  DELETE FROM forge.import_previews WHERE expires_at <= now() AND applied_at IS NULL;
  UPDATE forge.import_previews SET parsed_rows = '[]', errors = '[]'
    WHERE expires_at <= now() AND applied_at IS NOT NULL AND (parsed_rows <> '[]' OR errors <> '[]');
  DELETE FROM forge.auth_throttles WHERE minute < now() - interval '1 day';
  DELETE FROM forge.idempotency_records WHERE expires_at <= now();
  DELETE FROM forge.mfa_challenges WHERE expires_at <= now();
  DELETE FROM forge.job_runs WHERE started_at <= now() - interval '30 days';
  DELETE FROM forge.sessions
    WHERE absolute_expires_at <= now() - interval '1 day'
      OR (revoked_at IS NOT NULL AND revoked_at <= now() - interval '7 days');
END;
$jobs$;
