CREATE FUNCTION forge.append_membership_event(
  p_branch text, p_membership text, p_type text, p_day date, p_user text, p_payload jsonb DEFAULT '{}'
) RETURNS void
LANGUAGE sql
SET search_path = ''
AS $event$
  INSERT INTO forge.membership_events (id,branch_id,membership_id,event_key,type,occurred_on,actor_user_id,payload,created_at)
  VALUES ('me_'||replace(gen_random_uuid()::text,'-',''),p_branch,p_membership,
    p_membership||':'||p_type||':'||p_day::text,p_type,p_day,p_user,p_payload,now())
  ON CONFLICT (event_key) DO NOTHING;
$event$;

CREATE FUNCTION forge.cancel_membership(p_branch text, p_membership text, p_effective date, p_cutoff timestamptz, p_actor text)
RETURNS date
LANGUAGE plpgsql
SET search_path = ''
AS $cancel$
DECLARE
  v_member text;
  v_end date;
BEGIN
  UPDATE forge.memberships SET status = 'cancelled', end_date = greatest(start_date,least(end_date,p_effective))
    WHERE id=p_membership AND branch_id=p_branch AND status IN ('active','scheduled','frozen')
    RETURNING member_id,end_date INTO v_member,v_end;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE forge.freezes SET status='cancelled' WHERE branch_id=p_branch AND membership_id=p_membership
    AND status IN ('scheduled','active');
  UPDATE forge.bookings b SET status='cancelled',cancelled_at=now()
    FROM forge.classes c WHERE c.id=b.class_id AND c.branch_id=p_branch AND b.branch_id=p_branch
      AND b.member_id=v_member AND b.status IN ('booked','waitlisted') AND c.starts_at>=p_cutoff;
  PERFORM forge.append_membership_event(p_branch,p_membership,'cancelled',p_effective,p_actor);
  RETURN v_end;
END;
$cancel$;

CREATE FUNCTION forge.reconcile_member(p_branch text, p_member text, p_today date, p_zone text)
RETURNS integer
LANGUAGE plpgsql
SET search_path = ''
AS $reconcile$
DECLARE
  v_count integer := 0;
  v_day date;
  v_row record;
  v_end date;
BEGIN
  PERFORM id FROM forge.members WHERE id=p_member AND branch_id=p_branch FOR UPDATE;
  LOOP
    SELECT min(due.day) INTO v_day FROM (
      SELECT cancel_effective_date AS day FROM forge.memberships
        WHERE branch_id=p_branch AND member_id=p_member AND status IN ('active','scheduled','frozen')
      UNION ALL
      SELECT start_date FROM forge.memberships WHERE branch_id=p_branch AND member_id=p_member AND status='scheduled'
      UNION ALL
      SELECT end_date+1 FROM forge.memberships WHERE branch_id=p_branch AND member_id=p_member AND status='active'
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
      AND status='active' AND end_date<v_day RETURNING id,end_date
    LOOP
      PERFORM forge.append_membership_event(p_branch,v_row.id,'expired',v_row.end_date+1,NULL);
      v_count := v_count+1;
    END LOOP;
  END LOOP;
  RETURN v_count;
END;
$reconcile$;

CREATE FUNCTION forge.run_membership_lifecycle() RETURNS void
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
BEGIN
  FOR v_branch IN SELECT id,time_zone FROM forge.branches ORDER BY id LOOP
    IF NOT pg_try_advisory_xact_lock(hashtextextended('lifecycle:'||v_branch.id,0)) THEN CONTINUE; END IF;
    v_today := (now() AT TIME ZONE v_branch.time_zone)::date;
    SELECT effective_through_gym_day+1 INTO v_start FROM forge.job_checkpoints
      WHERE branch_id=v_branch.id AND job_type='membership_lifecycle';
    v_start := coalesce(v_start,v_today);
    IF v_start > v_today THEN CONTINUE; END IF;
    v_processed := 0;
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
        v_processed := v_processed+forge.reconcile_member(v_branch.id,v_member.member_id,v_today,v_branch.time_zone);
      END LOOP;
      INSERT INTO forge.job_checkpoints (id,branch_id,job_type,effective_through_gym_day,updated_at,last_successful_run_id)
        VALUES ('jc_'||replace(gen_random_uuid()::text,'-',''),v_branch.id,'membership_lifecycle',v_today,now(),v_run)
        ON CONFLICT (branch_id,job_type) DO UPDATE SET effective_through_gym_day=excluded.effective_through_gym_day,
          updated_at=excluded.updated_at,last_successful_run_id=excluded.last_successful_run_id;
      INSERT INTO forge.job_runs (id,branch_id,job_type,started_at,completed_at,effective_from_gym_day,
        effective_through_gym_day,status,processed_count,failed_count)
        VALUES (v_run,v_branch.id,'membership_lifecycle',now(),clock_timestamp(),v_start,v_today,'completed',v_processed,0);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO forge.job_runs (id,branch_id,job_type,started_at,completed_at,effective_from_gym_day,
        effective_through_gym_day,status,processed_count,failed_count,safe_error_summary)
        VALUES (v_run,v_branch.id,'membership_lifecycle',now(),clock_timestamp(),v_start,v_today,'failed',0,1,SQLSTATE);
    END;
  END LOOP;
END;
$run$;

REVOKE ALL ON FUNCTION forge.append_membership_event(text,text,text,date,text,jsonb),
  forge.cancel_membership(text,text,date,timestamptz,text),forge.reconcile_member(text,text,date,text),
  forge.run_membership_lifecycle() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION forge.append_membership_event(text,text,text,date,text,jsonb),
  forge.cancel_membership(text,text,date,timestamptz,text),forge.reconcile_member(text,text,date,text) TO forge_runtime;
