ALTER TABLE forge.export_artifacts DROP COLUMN file_path, ADD COLUMN snapshot jsonb;

CREATE INDEX ix_forge_exports_expiry ON forge.export_artifacts (expires_at) WHERE deleted_at IS NULL;
CREATE INDEX ix_forge_import_expiry ON forge.import_previews (expires_at);
CREATE INDEX ix_forge_auth_throttle_minute ON forge.auth_throttles (minute);

CREATE FUNCTION forge.retention_candidates(p_branch text, p_today date)
RETURNS TABLE (member_id text, member_code text, display_name text, last_end date, assessment_count integer, legal_hold boolean)
LANGUAGE sql STABLE
SET search_path = ''
AS $retention$
  SELECT m.id,m.member_code::text,m.first_name||' '||m.last_name,membership.last_end,assessments.total,
    EXISTS (SELECT 1 FROM forge.legal_holds h WHERE h.branch_id=p_branch AND h.member_id=m.id AND h.active)
  FROM forge.members m
  CROSS JOIN LATERAL (
    SELECT max(s.end_date) AS last_end, coalesce(bool_or(s.status IN ('active','frozen','scheduled')),false) AS current
    FROM forge.memberships s WHERE s.branch_id=p_branch AND s.member_id=m.id
  ) membership
  JOIN (SELECT a.member_id,count(*)::int AS total FROM forge.assessments a
    WHERE a.branch_id=p_branch AND a.deleted_at IS NULL GROUP BY a.member_id) assessments ON assessments.member_id=m.id
  WHERE m.branch_id=p_branch AND NOT membership.current
    AND (membership.last_end IS NULL OR membership.last_end <= (p_today-interval '3 years')::date)
$retention$;

CREATE UNIQUE INDEX ix_forge_open_reconciliation ON forge.reconciliation_incidents (branch_id,category,entity_type,entity_id) WHERE status='open';

CREATE FUNCTION forge.reconcile_ledgers(p_branch text) RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $ledgers$
DECLARE
  v_count integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('reconciliation:'||p_branch,0));
  WITH invoice_allocations AS (
    SELECT invoice_id,sum(amount_minor) AS net FROM forge.payment_allocations
    WHERE branch_id=p_branch GROUP BY invoice_id
  ), payment_allocations AS (
    SELECT payment_id,sum(amount_minor) AS net FROM forge.payment_allocations
    WHERE branch_id=p_branch GROUP BY payment_id
  ), refund_totals AS (
    SELECT payment_id,sum(amount_minor) AS total FROM forge.refunds WHERE branch_id=p_branch GROUP BY payment_id
  ), mismatches AS (
    SELECT 'invoice_allocation_mismatch' AS category,'invoice' AS entity_type,i.id AS entity_id,
      jsonb_build_object('status',i.status,'totalMinor',i.total_minor,'netAllocatedMinor',coalesce(a.net,0)) AS details
    FROM forge.invoices i LEFT JOIN invoice_allocations a ON a.invoice_id=i.id
    WHERE i.branch_id=p_branch AND (a.net<0 OR a.net>i.total_minor OR (i.status='void' AND a.net<>0))
    UNION ALL
    SELECT 'payment_ledger_mismatch','payment',p.id,
      jsonb_build_object('amountMinor',p.amount_minor,'netAllocatedMinor',coalesce(a.net,0),'refundedMinor',coalesce(r.total,0),
        'unallocatedMinor',p.amount_minor-coalesce(a.net,0)-coalesce(r.total,0))
    FROM forge.payments p LEFT JOIN payment_allocations a ON a.payment_id=p.id LEFT JOIN refund_totals r ON r.payment_id=p.id
    WHERE p.branch_id=p_branch AND (a.net<0 OR r.total<0 OR p.amount_minor-coalesce(a.net,0)-coalesce(r.total,0)<0)
    UNION ALL
    SELECT 'negative_inventory','inventory_item',item_id,jsonb_build_object('onHand',sum(delta))
    FROM forge.inventory_movements WHERE branch_id=p_branch GROUP BY item_id HAVING sum(delta)<0
  ), opened AS (
    INSERT INTO forge.reconciliation_incidents (id,branch_id,detected_at,category,entity_type,entity_id,details,status)
    SELECT 'rec_'||replace(gen_random_uuid()::text,'-',''),p_branch,now(),category,entity_type,entity_id,details,'open'
    FROM mismatches ON CONFLICT (branch_id,category,entity_type,entity_id) WHERE status='open' DO NOTHING
    RETURNING category,entity_type,entity_id
  )
  INSERT INTO forge.audit_events (id,occurred_at,actor_role,action,entity_type,entity_id,branch_id,metadata,request_id)
  SELECT 'aud_'||replace(gen_random_uuid()::text,'-',''),now(),'system','reconciliation.incident_detected',
    entity_type,entity_id,p_branch,jsonb_build_object('category',category),'reconciliation-job' FROM opened;
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count;
END;
$ledgers$;

CREATE FUNCTION forge.run_maintenance() RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $jobs$
DECLARE v_branch text;
BEGIN
  PERFORM forge.run_membership_lifecycle();
  FOR v_branch IN SELECT id FROM forge.branches ORDER BY id LOOP
    PERFORM forge.reconcile_ledgers(v_branch);
  END LOOP;
  UPDATE forge.export_artifacts SET snapshot=NULL,deleted_at=now() WHERE expires_at<=now() AND deleted_at IS NULL;
  DELETE FROM forge.import_previews WHERE expires_at<=now() AND applied_at IS NULL;
  UPDATE forge.import_previews SET parsed_rows='[]',errors='[]'
    WHERE expires_at<=now() AND applied_at IS NOT NULL AND (parsed_rows<>'[]' OR errors<>'[]');
  DELETE FROM forge.auth_throttles WHERE minute<now()-interval '1 day';
  DELETE FROM forge.idempotency_records WHERE expires_at<=now();
  DELETE FROM forge.mfa_challenges WHERE expires_at<=now();
END;
$jobs$;

REVOKE ALL ON FUNCTION forge.retention_candidates(text,date),forge.reconcile_ledgers(text),forge.run_maintenance() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION forge.retention_candidates(text,date),forge.reconcile_ledgers(text) TO forge_runtime;
