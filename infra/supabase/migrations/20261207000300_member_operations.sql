CREATE TABLE forge.auth_erasure_tasks (
  auth_user_id uuid PRIMARY KEY,
  member_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, DELETE ON forge.auth_erasure_tasks TO forge_runtime;

CREATE FUNCTION forge.member_access_status(p_branch_id text, p_member_id text, p_day date)
RETURNS text
LANGUAGE sql STABLE
SET search_path = ''
AS $status$
  SELECT CASE
    WHEN m.status = 'anonymized' THEN 'anonymized'
    WHEN coalesce(bool_or(s.status = 'active' AND s.start_date <= p_day AND s.end_date >= p_day), false) THEN 'active'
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
REVOKE ALL ON FUNCTION forge.member_access_status(text, text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION forge.member_access_status(text, text, date) TO forge_runtime;
