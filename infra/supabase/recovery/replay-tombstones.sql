-- Applied on the isolated restore target before enabling app access.
-- The caller imports independently retained tombstones in the same transaction.
UPDATE forge.members m
SET first_name='Anonymized',last_name='Member',phone=NULL,email=NULL,notes=NULL,legacy_reference=NULL,
    allow_duplicate_phone=false,duplicate_phone_reason=NULL,status='anonymized',
    anonymized_at=t.effective_at,version=m.version+1
FROM (
  SELECT branch_id,target_id,min(effective_at) AS effective_at
  FROM forge.privacy_action_tombstones WHERE action_type='anonymize_member' GROUP BY branch_id,target_id
) t
WHERE m.branch_id=t.branch_id AND m.id=t.target_id AND m.status<>'anonymized';

DELETE FROM auth.users au USING forge.users u, forge.members m
WHERE au.id=u.auth_user_id AND u.member_id=m.id AND m.status='anonymized';

UPDATE forge.users u SET status='disabled',email='anonymized+'||u.id||'@anonymized.invalid',
  display_name='Anonymized Member',auth_change_pending=true,version=u.version+1
FROM forge.members m WHERE m.id=u.member_id AND m.status='anonymized'
  AND (u.email<>('anonymized+'||u.id||'@anonymized.invalid') OR u.status<>'disabled');

UPDATE forge.export_artifacts e SET snapshot=NULL,deleted_at=now()
FROM forge.members m WHERE m.id=e.member_id AND m.branch_id=e.branch_id AND m.status='anonymized' AND e.deleted_at IS NULL;

UPDATE forge.leads l SET first_name='Anonymized',last_name='Lead',phone='',email=NULL,lost_reason=NULL
FROM forge.members m WHERE m.id=l.converted_member_id AND m.branch_id=l.branch_id AND m.status='anonymized'
  AND (l.first_name<>'Anonymized' OR l.email IS NOT NULL OR l.phone<>'');

UPDATE forge.assessments a SET measures='{}',notes=NULL,deleted_at=t.effective_at
FROM (
  SELECT branch_id,target_id,max(effective_at) AS effective_at FROM forge.privacy_action_tombstones
  WHERE action_type='retention_wipe_assessments' GROUP BY branch_id,target_id
) t
WHERE a.member_id=t.target_id AND a.branch_id=t.branch_id AND a.created_at<=t.effective_at AND a.deleted_at IS NULL;

UPDATE forge.invoices i SET billed_to_name='Anonymized Member'
FROM forge.members m WHERE m.id=i.member_id AND m.branch_id=i.branch_id AND m.status='anonymized'
  AND i.billed_to_name IS DISTINCT FROM 'Anonymized Member';
