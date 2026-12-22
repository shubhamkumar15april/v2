-- Branch grace period (audit finding F-19): policies.graceDays, already saved by the settings screen, now
-- extends access after end_date and delays expiry (spec 10.6/10.7: expire when end_date + grace_days < today,
-- effective end_date + grace_days + 1). Missing or negative values mean 0, the old behaviour (D-07).
-- Same signatures and grants; the C# ports (MemberAccess, MembershipLifecycle) change with them and
-- MembershipParityTests keeps both in step (ADR 0004). run_membership_lifecycle still selects members from
-- end_date < today, a superset, so members in their grace window get a no-op reconcile.
CREATE OR REPLACE FUNCTION forge.member_access_status(p_branch_id text, p_member_id text, p_day date)
RETURNS text
LANGUAGE sql STABLE
SET search_path = ''
AS $status$
  SELECT CASE
    WHEN m.status = 'anonymized' THEN 'anonymized'
    WHEN coalesce(bool_or(s.status = 'active' AND s.start_date <= p_day
      AND s.end_date + greatest(coalesce((SELECT (st.value->>'graceDays')::int FROM forge.settings st
        WHERE st.branch_id = p_branch_id AND st.key = 'policies'), 0), 0) >= p_day), false) THEN 'active'
    WHEN coalesce(bool_or(s.status = 'frozen'), false) THEN 'frozen'
    WHEN coalesce(bool_or(s.status = 'scheduled' AND s.start_date > p_day), false) THEN 'scheduled'
    WHEN count(s.id) > 0 THEN 'expired'
    ELSE 'none'
  END
  FROM forge.members m
  LEFT JOIN forge.memberships s ON s.branch_id = m.branch_id AND s.member_id = m.id
  WHERE m.branch_id = p_branch_id AND m.id = p_member_id
  GROUP BY m.status;
$status$;

CREATE OR REPLACE FUNCTION forge.reconcile_member(p_branch text, p_member text, p_today date, p_zone text)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $reconcile$
DECLARE
  v_count integer := 0;
  v_day date;
  v_row record;
  v_end date;
  v_grace integer;
BEGIN
  PERFORM id FROM forge.members WHERE id=p_member AND branch_id=p_branch FOR UPDATE;
  v_grace := greatest(coalesce((SELECT (value->>'graceDays')::int FROM forge.settings
    WHERE branch_id=p_branch AND key='policies'),0),0);
  LOOP
    SELECT min(due.day) INTO v_day FROM (
      SELECT cancel_effective_date AS day FROM forge.memberships
        WHERE branch_id=p_branch AND member_id=p_member AND status IN ('active','scheduled','frozen')
      UNION ALL
      SELECT start_date FROM forge.memberships WHERE branch_id=p_branch AND member_id=p_member AND status='scheduled'
      UNION ALL
      SELECT end_date+v_grace+1 FROM forge.memberships WHERE branch_id=p_branch AND member_id=p_member AND status='active'
      UNION ALL
      SELECT CASE WHEN f.status='scheduled' THEN f.start_date ELSE f.planned_resume_date END
      FROM forge.freezes f JOIN forge.memberships m ON m.id=f.membership_id
      WHERE m.member_id=p_member AND m.branch_id=p_branch AND f.branch_id=p_branch
        AND ((f.status='scheduled' AND m.status='active' AND f.start_date<=m.end_date)
          OR (f.status='active' AND m.status='frozen'))
    ) due WHERE due.day <= p_today;
    EXIT WHEN v_day IS NULL;

    FOR v_row IN SELECT id,cancel_effective_date FROM forge.memberships WHERE branch_id=p_branch AND member_id=p_member
      AND status IN ('active','scheduled','frozen') AND cancel_effective_date<=v_day
    LOOP
      PERFORM forge.cancel_membership(p_branch,v_row.id,v_row.cancel_effective_date,v_day::timestamp AT TIME ZONE p_zone,NULL);
      v_count := v_count+1;
    END LOOP;
    FOR v_row IN UPDATE forge.memberships SET status='active' WHERE branch_id=p_branch AND member_id=p_member
      AND status='scheduled' AND start_date<=v_day RETURNING id,start_date
    LOOP
      PERFORM forge.append_membership_event(p_branch,v_row.id,'activated',v_row.start_date,NULL);
      v_count := v_count+1;
    END LOOP;
    FOR v_row IN SELECT f.id,f.membership_id,f.start_date,m.end_date FROM forge.freezes f
      JOIN forge.memberships m ON m.id=f.membership_id
      WHERE f.branch_id=p_branch AND m.branch_id=p_branch AND m.member_id=p_member
        AND f.status='scheduled' AND m.status='active' AND f.start_date<=v_day AND f.start_date<=m.end_date
    LOOP
      UPDATE forge.freezes SET status='active',remaining_days=v_row.end_date-v_row.start_date+1 WHERE id=v_row.id;
      UPDATE forge.memberships SET status='frozen' WHERE id=v_row.membership_id;
      PERFORM forge.append_membership_event(p_branch,v_row.membership_id,'frozen',v_row.start_date,NULL);
      v_count := v_count+1;
    END LOOP;
    FOR v_row IN SELECT f.id,f.membership_id,f.planned_resume_date,f.remaining_days FROM forge.freezes f
      JOIN forge.memberships m ON m.id=f.membership_id
      WHERE f.branch_id=p_branch AND m.branch_id=p_branch AND m.member_id=p_member
        AND f.status='active' AND m.status='frozen' AND f.planned_resume_date<=v_day
    LOOP
      v_end := v_row.planned_resume_date+v_row.remaining_days-1;
      UPDATE forge.freezes SET status='resumed',resumed_on=v_row.planned_resume_date,new_end_date=v_end WHERE id=v_row.id;
      UPDATE forge.memberships SET status='active',end_date=v_end WHERE id=v_row.membership_id;
      PERFORM forge.append_membership_event(p_branch,v_row.membership_id,'resumed',v_row.planned_resume_date,NULL);
      v_count := v_count+1;
    END LOOP;
    FOR v_row IN UPDATE forge.memberships SET status='expired' WHERE branch_id=p_branch AND member_id=p_member
      AND status='active' AND end_date+v_grace<v_day RETURNING id,end_date
    LOOP
      PERFORM forge.append_membership_event(p_branch,v_row.id,'expired',v_row.end_date+v_grace+1,NULL);
      v_count := v_count+1;
    END LOOP;
  END LOOP;
  RETURN v_count;
END;
$reconcile$;
