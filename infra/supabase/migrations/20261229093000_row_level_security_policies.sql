-- The wall between tenants, below the application's own checks. These policies do nothing until row-level security is
-- switched on (infra/supabase/pending/enable_row_level_security.sql, after the application sends its scope:
-- FORGE_ROW_SECURITY=on). They ask one thing, whose data it is; what a person may do stays with the permissions.
--
-- The application names the scope for each transaction (never for the connection, which poolers share):
--   forge.purpose          'session', 'sign-in' (before anybody is known) or 'system' (scheduled work)
--   forge.organization_id  the organization of the signed-in person
--   forge.branch_ids       the branches that person may open, separated by commas
-- Without a scope no row is visible.
SET search_path TO forge, extensions, public;

-- Rows of one branch.
DO $policies$
DECLARE
  name text;
  system constant text := $q$(SELECT current_setting('forge.purpose', true)) = 'system'$q$;
  sign_in constant text := $q$(SELECT current_setting('forge.purpose', true)) = 'sign-in'$q$;
  scoped constant text := $q$(SELECT current_setting('forge.purpose', true)) IN ('session', 'sign-in', 'system')$q$;
  in_branch constant text :=
    $q$branch_id = ANY ((SELECT string_to_array(current_setting('forge.branch_ids', true), ','))::text[])$q$;
  in_organization constant text := $q$organization_id = (SELECT current_setting('forge.organization_id', true))$q$;
BEGIN
  FOREACH name IN ARRAY ARRAY[
    'analytics_daily', 'analytics_daily_payment_methods', 'analytics_hourly_checkins', 'analytics_rollup_state',
    'announcements', 'api_keys', 'assessments', 'assets', 'attendance', 'attendance_checkouts', 'audit_events',
    'biometric_connectors', 'biometric_devices', 'biometric_member_mappings', 'biometric_punch_events',
    'biometric_user_removals', 'bookings', 'cash_sessions', 'classes', 'complaints', 'consents', 'deletion_requests',
    'expenses', 'export_artifacts', 'freezes', 'idempotency_records', 'import_previews', 'inventory_items',
    'inventory_movements', 'invoice_sequences', 'invoices', 'job_checkpoints', 'job_runs', 'lead_activities', 'leads',
    'legal_holds', 'maintenance_tasks', 'media_libraries', 'media_videos', 'member_suspensions',
    'members', 'membership_events', 'memberships', 'messaging_consents', 'payment_allocations',
    'payment_refund_requests', 'payment_requests', 'payment_webhook_events', 'payments', 'plans',
    'privacy_action_tombstones', 'provider_connectors', 'reconciliation_incidents', 'refunds', 'reminder_jobs',
    'renewal_follow_ups', 'settings', 'staff_shifts', 'trainer_assignments', 'trainer_availability', 'trainers',
    'workout_plans']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant ON forge.%I', name);
    EXECUTE format('CREATE POLICY tenant ON forge.%I TO forge_runtime USING (%s OR %s)', name, system, in_branch);
  END LOOP;

  -- Rows of a record in another table. The inner read has its own policy, so a hidden record hides its parts.
  FOR name IN
    SELECT format('CREATE POLICY tenant ON forge.%I TO forge_runtime USING (EXISTS (SELECT 1 FROM forge.%I p WHERE p.id = %I))',
      part, whole, link)
    FROM (VALUES
      ('api_key_usage', 'api_keys', 'api_key_id'), ('invoice_lines', 'invoices', 'invoice_id'),
      ('plan_versions', 'plans', 'plan_id'), ('workout_plan_versions', 'workout_plans', 'plan_id'),
      ('assignment_permissions', 'role_assignments', 'assignment_id'), ('sessions', 'users', 'user_id'),
      ('mfa_credentials', 'users', 'user_id'), ('mfa_recovery_codes', 'users', 'user_id'),
      ('mfa_challenges', 'users', 'user_id')) AS parts (part, whole, link)
  LOOP
    EXECUTE regexp_replace(name, '^CREATE POLICY tenant ON (\S+) .*$', 'DROP POLICY IF EXISTS tenant ON \1');
    EXECUTE name;
  END LOOP;

  -- An invoice and its lines are written in one statement, where the line cannot see its invoice yet. The foreign key
  -- still demands one.
  EXECUTE format('ALTER POLICY tenant ON forge.invoice_lines WITH CHECK (%s)', scoped);

  -- People and what they may open belong to the organization. Sign-in reads them before it knows anybody.
  FOREACH name IN ARRAY ARRAY['organization_memberships', 'role_assignments', 'invitations'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant ON forge.%I', name);
    EXECUTE format('CREATE POLICY tenant ON forge.%I TO forge_runtime USING (%s OR %s OR %s)',
      name, system, sign_in, in_organization);
  END LOOP;
  DROP POLICY IF EXISTS tenant ON forge.organizations;
  EXECUTE format('CREATE POLICY tenant ON forge.organizations TO forge_runtime USING (%s OR %s OR %s)',
    system, sign_in, replace(in_organization, 'organization_id =', 'id ='));
  DROP POLICY IF EXISTS tenant ON forge.branches;
  EXECUTE format('CREATE POLICY tenant ON forge.branches TO forge_runtime USING (%s OR %s OR %s OR %s)',
    system, sign_in, in_organization, replace(in_branch, 'branch_id =', 'id ='));
  DROP POLICY IF EXISTS tenant ON forge.user_branches;
  CREATE POLICY tenant ON forge.user_branches TO forge_runtime
    USING (EXISTS (SELECT 1 FROM forge.branches p WHERE p.id = branch_id));
  -- An account is written before its membership, so the check on new rows is only that there is a scope.
  DROP POLICY IF EXISTS tenant ON forge.users;
  EXECUTE format(
    'CREATE POLICY tenant ON forge.users TO forge_runtime
       USING (%s OR %s OR EXISTS (SELECT 1 FROM forge.organization_memberships p WHERE p.user_id = users.id)) WITH CHECK (%s)',
    system, sign_in, scoped);

  -- Sign-in also finds an API key, sees whether a branch is closed, and records what happened.
  DROP POLICY IF EXISTS sign_in ON forge.api_keys;
  EXECUTE format('CREATE POLICY sign_in ON forge.api_keys FOR SELECT TO forge_runtime USING (%s)', sign_in);
  DROP POLICY IF EXISTS sign_in ON forge.settings;
  EXECUTE format('CREATE POLICY sign_in ON forge.settings FOR SELECT TO forge_runtime USING (key = ''closure'' AND %s)', sign_in);
  DROP POLICY IF EXISTS sign_in ON forge.audit_events;
  EXECUTE format('CREATE POLICY sign_in ON forge.audit_events FOR INSERT TO forge_runtime WITH CHECK (%s)', sign_in);

  -- Attempt counters, setup codes, erased sign-ins and the one member number counter belong to no branch.
  FOREACH name IN ARRAY ARRAY['auth_throttles', 'setup_tokens', 'auth_erasure_tasks', 'member_sequences'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant ON forge.%I', name);
    EXECUTE format('CREATE POLICY tenant ON forge.%I TO forge_runtime USING (%s)', name, scoped);
  END LOOP;
END
$policies$;

-- The reporting roles: the daily count reads its sources (only the columns it was granted) and writes its totals;
-- the reporting service reads the totals.
DO $reporting$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['attendance', 'bookings', 'branches', 'classes', 'expenses', 'members', 'memberships',
    'payments', 'refunds', 'settings']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS rollup_sources ON forge.%I', name);
    EXECUTE format('CREATE POLICY rollup_sources ON forge.%I FOR SELECT TO forge_rollup USING (true)', name);
  END LOOP;
  FOREACH name IN ARRAY ARRAY['analytics_daily', 'analytics_daily_payment_methods', 'analytics_hourly_checkins',
    'analytics_rollup_state']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS rollup_totals ON forge.%I', name);
    EXECUTE format('CREATE POLICY rollup_totals ON forge.%I TO forge_rollup USING (true)', name);
    EXECUTE format('DROP POLICY IF EXISTS analytics_reads ON forge.%I', name);
    EXECUTE format('CREATE POLICY analytics_reads ON forge.%I FOR SELECT TO forge_analytics USING (true)', name);
  END LOOP;
END
$reporting$;

COMMENT ON SCHEMA forge IS 'schema version 20261229093000';
