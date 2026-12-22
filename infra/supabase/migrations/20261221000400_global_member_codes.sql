-- Member codes unique across all branches (round 11). Codes were numbered per branch (member_sequences
-- keyed by branch_id), so two branches could both have M-000001. New codes now come from one counter row,
-- branch_id = '*', shared by every branch: member create (BFF members.ts, .NET MembersStore) and CSV import
-- (this function and its C# port ImportStore) allocate from it, in ascending order and without gaps
-- (the row lock is held until commit; a rolled-back create gives its number back).
-- The counter starts above every existing code and every per-branch counter, so no new code repeats an
-- old one. Existing codes are not renumbered (they may be printed on cards); the per-branch unique index
-- stays. A global unique index on member_code is left until existing cross-branch duplicates, if any, are
-- resolved. Same signature and grants for the function; only the counter key changes (p_branch -> '*').
INSERT INTO forge.member_sequences (branch_id,last_number)
SELECT '*', greatest(
  coalesce((SELECT max(substring(member_code FROM '^M-([0-9]{1,9})$')::int) FROM forge.members), 0),
  coalesce((SELECT max(last_number) FROM forge.member_sequences WHERE branch_id <> '*'), 0))
ON CONFLICT (branch_id) DO UPDATE SET last_number = greatest(member_sequences.last_number, excluded.last_number);

CREATE OR REPLACE FUNCTION forge.apply_import_preview(p_branch text,p_preview text,p_expected int)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $apply$
DECLARE
  v_preview forge.import_previews%rowtype;
  v_phone text;
  v_count int;
  v_last int;
  v_created int;
BEGIN
  SELECT * INTO v_preview FROM forge.import_previews WHERE branch_id=p_branch AND id=p_preview FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('failure','not_found'); END IF;
  IF v_preview.expires_at<=now() THEN RETURN jsonb_build_object('failure','expired'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('import:'||p_branch||':'||v_preview.file_hash,0));
  IF v_preview.applied_at IS NOT NULL OR EXISTS (SELECT 1 FROM forge.import_previews
      WHERE branch_id=p_branch AND file_hash=v_preview.file_hash AND applied_at IS NOT NULL) THEN
    UPDATE forge.import_previews SET applied_at=coalesce(applied_at,now()) WHERE id=p_preview;
    RETURN jsonb_build_object('createdCount',0,'skippedCount',v_preview.valid_row_count,'duplicateFile',true);
  END IF;
  IF p_expected<>v_preview.valid_row_count THEN
    RETURN jsonb_build_object('failure','count_mismatch','expected',v_preview.valid_row_count);
  END IF;
  FOR v_phone IN SELECT DISTINCT (e.value->>'phone') AS phone FROM jsonb_array_elements(v_preview.parsed_rows) e
    WHERE e.value->>'phone' IS NOT NULL ORDER BY phone
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('phone:'||p_branch||':'||v_phone));
  END LOOP;
  SELECT jsonb_array_length(v_preview.parsed_rows) INTO v_count;
  IF v_count>0 THEN
    INSERT INTO forge.member_sequences (branch_id,last_number) VALUES ('*',v_count)
      ON CONFLICT (branch_id) DO UPDATE SET last_number=member_sequences.last_number+excluded.last_number
      RETURNING last_number INTO v_last;
    INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,phone,email,notes,legacy_reference,
      status,version,created_at,allow_duplicate_phone)
    SELECT 'mem_'||replace(gen_random_uuid()::text,'-',''),p_branch,
      'M-'||lpad((v_last-v_count+x.ordinal)::text,greatest(6,length((v_last-v_count+x.ordinal)::text)),'0'),
      x.value->>'firstName',x.value->>'lastName',x.value->>'phone',x.value->>'email',x.value->>'notes',
      x.value->>'legacyReference','active',1,now(),false
    FROM jsonb_array_elements(v_preview.parsed_rows) WITH ORDINALITY x(value,ordinal)
    WHERE NOT EXISTS (SELECT 1 FROM forge.members m WHERE m.branch_id=p_branch
      AND (m.phone=x.value->>'phone' OR lower(m.legacy_reference)=lower(x.value->>'legacyReference')))
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_created=ROW_COUNT;
  ELSE
    v_created := 0;
  END IF;
  UPDATE forge.import_previews SET applied_at=now() WHERE id=p_preview;
  RETURN jsonb_build_object('createdCount',v_created,'skippedCount',v_preview.valid_row_count-v_created,'duplicateFile',false);
END;
$apply$;
