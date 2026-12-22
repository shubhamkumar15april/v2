-- Cancelling a membership closes only the member's open bookings that no other live membership covers.
-- Before, every booking from the cut-off on was cancelled, including classes on days covered by a scheduled
-- renewal (audit finding F-03). Same signature and grants; the C# port (MembershipLifecycleStore) changes with it
-- and MembershipParityTests keeps both in step (ADR 0004).
CREATE OR REPLACE FUNCTION forge.cancel_membership(p_branch text, p_membership text, p_effective date, p_cutoff timestamptz, p_actor text)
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
    FROM forge.classes c JOIN forge.branches br ON br.id=c.branch_id
    WHERE c.id=b.class_id AND c.branch_id=p_branch AND b.branch_id=p_branch
      AND b.member_id=v_member AND b.status IN ('booked','waitlisted') AND c.starts_at>=p_cutoff
      AND NOT EXISTS (
        SELECT 1 FROM forge.memberships o
        WHERE o.branch_id=p_branch AND o.member_id=v_member AND o.id<>p_membership
          AND o.status IN ('active','scheduled','frozen')
          AND (c.starts_at AT TIME ZONE br.time_zone)::date BETWEEN o.start_date AND o.end_date);
  PERFORM forge.append_membership_event(p_branch,p_membership,'cancelled',p_effective,p_actor);
  RETURN v_end;
END;
$cancel$;
