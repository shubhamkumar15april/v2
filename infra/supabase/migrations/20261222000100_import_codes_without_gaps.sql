-- F-17 (docs/audit/FINDINGS.md): CSV import reserved a member number for every parsed row, including rows skipped
-- because the phone or legacy reference already belongs to a member, which left gaps in member codes. The function
-- now counts and numbers only the rows it will create. Same signature and results otherwise; the C# port
-- (Forge.Modules.CsvImport ApplyImportPreview) changes with it and OperationsParityTests compares the two.
-- Replaces an existing function (no new database function, ADR 0004); nothing is dropped.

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
  -- F-17: count and number only the rows that will be created (no member has the phone or legacy reference yet), so
  -- skipped rows no longer leave gaps in member codes. The phone locks above keep the set stable until commit; the
  -- insert re-applies the same filter and never numbers past the reserved range.
  SELECT count(*) INTO v_count
  FROM jsonb_array_elements(v_preview.parsed_rows) x(value)
  WHERE NOT EXISTS (SELECT 1 FROM forge.members m WHERE m.branch_id=p_branch
    AND (m.phone=x.value->>'phone' OR lower(m.legacy_reference)=lower(x.value->>'legacyReference')));
  IF v_count>0 THEN
    INSERT INTO forge.member_sequences (branch_id,last_number) VALUES ('*',v_count)
      ON CONFLICT (branch_id) DO UPDATE SET last_number=member_sequences.last_number+excluded.last_number
      RETURNING last_number INTO v_last;
    INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,phone,email,notes,legacy_reference,
      status,version,created_at,allow_duplicate_phone)
    SELECT 'mem_'||replace(gen_random_uuid()::text,'-',''),p_branch,
      'M-'||lpad((v_last-v_count+f.n)::text,greatest(6,length((v_last-v_count+f.n)::text)),'0'),
      f.value->>'firstName',f.value->>'lastName',f.value->>'phone',f.value->>'email',f.value->>'notes',
      f.value->>'legacyReference','active',1,now(),false
    FROM (
      SELECT x.value,row_number() OVER (ORDER BY x.ordinal) AS n
      FROM jsonb_array_elements(v_preview.parsed_rows) WITH ORDINALITY x(value,ordinal)
      WHERE NOT EXISTS (SELECT 1 FROM forge.members m WHERE m.branch_id=p_branch
        AND (m.phone=x.value->>'phone' OR lower(m.legacy_reference)=lower(x.value->>'legacyReference')))
    ) f
    WHERE f.n<=v_count
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_created=ROW_COUNT;
  ELSE
    v_created := 0;
  END IF;
  UPDATE forge.import_previews SET applied_at=now() WHERE id=p_preview;
  RETURN jsonb_build_object('createdCount',v_created,'skippedCount',v_preview.valid_row_count-v_created,'duplicateFile',false);
END;
$apply$;
