-- Gives everybody who had an account before organizations the same access as an assignment:
--   * Owners become Owners of the whole organization. None of them becomes the Organization Head: whoever sets Forge up
--     names that person (apps/web/scripts/organization-head.mjs), and roles cannot be changed until then
--   * everybody else gets their role in each branch they already had
-- It only touches people who are in no organization yet, so it can run again and never changes a later decision. The
-- statements behind docs/architecture/organizations-and-roles.md ("Check the backfill") prove that nobody is missing.
SET search_path TO forge, extensions, public;

CREATE TEMPORARY TABLE moving AS
SELECT u.id, u.role, u.created_at FROM users u
WHERE NOT EXISTS (SELECT 1 FROM organization_memberships m WHERE m.user_id = u.id);

INSERT INTO organization_memberships (organization_id, user_id, created_at)
SELECT 'org_main', id, created_at FROM moving;

INSERT INTO role_assignments (id, organization_id, user_id, role_key, branch_id, created_at)
SELECT 'ras_' || md5('owner:' || m.id), 'org_main', m.id, 'owner', NULL, now()
FROM moving m
WHERE m.role = 'owner'
  AND NOT EXISTS (SELECT 1 FROM role_assignments a WHERE a.user_id = m.id AND a.revoked_at IS NULL);

INSERT INTO role_assignments (id, organization_id, user_id, role_key, branch_id, created_at)
SELECT 'ras_' || md5(m.role || ':' || m.id || ':' || ub.branch_id), 'org_main', m.id, m.role, ub.branch_id, now()
FROM moving m JOIN user_branches ub ON ub.user_id = m.id
WHERE m.role <> 'owner';

-- An Owner could already open every branch; the row used to be added the first time they did.
INSERT INTO user_branches (user_id, branch_id)
SELECT m.id, b.id FROM moving m CROSS JOIN branches b WHERE m.role = 'owner'
ON CONFLICT DO NOTHING;

DROP TABLE moving;
RESET search_path;
COMMENT ON SCHEMA forge IS 'schema version 20261229091000';
