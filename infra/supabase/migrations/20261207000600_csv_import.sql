DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='forge_importer') THEN
    CREATE ROLE forge_importer LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END;
$role$;

CREATE FUNCTION forge.import_country_code(p_branch text, p_actor text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $authorize$
  SELECT b.default_country_code
  FROM forge.branches b JOIN forge.user_branches ub ON ub.branch_id=b.id JOIN forge.users u ON u.id=ub.user_id
  WHERE b.id=p_branch AND u.id=p_actor AND u.status='active' AND NOT u.must_change_password
    AND NOT u.auth_change_pending AND u.role IN ('owner','manager');
$authorize$;

CREATE FUNCTION forge.create_import_preview(p_branch text,p_actor text,p_hash text,p_rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $preview$
DECLARE
  v_id text := 'imp_'||replace(gen_random_uuid()::text,'-','');
  v_expiry timestamptz := now()+interval '2 hours';
  v_error_count int;
  v_errors jsonb;
  v_valid_count int;
  v_valid jsonb;
  v_total int;
BEGIN
  IF forge.import_country_code(p_branch,p_actor) IS NULL OR p_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE insufficient_privilege;
  END IF;
  WITH input AS (
    SELECT r."rowNumber",r."firstName",r."lastName",r.phone,r.email,r.notes,r."legacyReference",r.reason,
      row_number() OVER (PARTITION BY r.phone ORDER BY r."rowNumber") AS phone_order,
      row_number() OVER (PARTITION BY lower(r."legacyReference") ORDER BY r."rowNumber") AS legacy_order
    FROM jsonb_to_recordset(p_rows) r("rowNumber" int,"firstName" text,"lastName" text,phone text,email text,notes text,
      "legacyReference" text,reason text)
  ), checked AS (
    SELECT i.*,nullif(concat_ws(' ',nullif(i.reason,''),
      CASE WHEN i.phone IS NOT NULL AND (i.phone_order>1 OR EXISTS (
        SELECT 1 FROM forge.members m WHERE m.branch_id=p_branch AND m.phone=i.phone)) THEN 'Duplicate phone.' END,
      CASE WHEN i."legacyReference" IS NOT NULL AND (i.legacy_order>1 OR EXISTS (
        SELECT 1 FROM forge.members m WHERE m.branch_id=p_branch AND lower(m.legacy_reference)=lower(i."legacyReference")))
        THEN 'Duplicate legacy_reference.' END),'') AS problem
    FROM input i
  )
  SELECT count(*)::int,count(*) FILTER (WHERE problem IS NULL)::int,count(*) FILTER (WHERE problem IS NOT NULL)::int,
    coalesce(jsonb_agg(to_jsonb(checked)-'reason'-'problem'-'phone_order'-'legacy_order' ORDER BY "rowNumber") FILTER (WHERE problem IS NULL),'[]'),
    coalesce(jsonb_agg(jsonb_build_object('rowNumber',"rowNumber",'reason',problem) ORDER BY "rowNumber") FILTER (WHERE problem IS NOT NULL),'[]')
  INTO v_total,v_valid_count,v_error_count,v_valid,v_errors FROM checked;

  INSERT INTO forge.import_previews (id,branch_id,created_by,file_hash,total_rows,valid_row_count,parsed_rows,errors,created_at,expires_at)
  VALUES (v_id,p_branch,p_actor,p_hash,v_total,v_valid_count,v_valid,v_errors,now(),v_expiry);
  RETURN jsonb_build_object('previewId',v_id,'totalRows',v_total,'validRowCount',v_valid_count,
    'errorCount',v_error_count,'errors',v_errors,'expiresAt',v_expiry);
END;
$preview$;

CREATE FUNCTION forge.apply_import_preview(p_branch text,p_preview text,p_expected int)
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
    INSERT INTO forge.member_sequences (branch_id,last_number) VALUES (p_branch,v_count)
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

REVOKE ALL ON FUNCTION forge.import_country_code(text,text),forge.create_import_preview(text,text,text,jsonb),
  forge.apply_import_preview(text,text,int) FROM PUBLIC;
GRANT USAGE ON SCHEMA forge TO forge_importer;
GRANT EXECUTE ON FUNCTION forge.import_country_code(text,text),forge.create_import_preview(text,text,text,jsonb) TO forge_importer;
GRANT EXECUTE ON FUNCTION forge.apply_import_preview(text,text,int) TO forge_runtime;
