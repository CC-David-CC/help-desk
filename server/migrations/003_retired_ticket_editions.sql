BEGIN;

-- Team and Exchange receipts pin exact Files editions. A privately solved
-- ticket follows the lifetime of its desk.
CREATE FUNCTION webos_helpdesk.purge_unreferenced_editions(who text,file_id uuid,kept bigint[])
RETURNS TABLE(ordinals bigint[],attachments text[],pending boolean)
LANGUAGE plpgsql SET search_path=pg_catalog SET jit=off AS $$
DECLARE prior_digests text[];
BEGIN
    SELECT array_agg(r.ordinal ORDER BY r.ordinal) INTO ordinals FROM webos_files.revision r
    WHERE (r.subject,r.id)=(who,file_id) AND NOT r.ordinal=ANY(kept);
    pending:=false;
    IF ordinals IS NULL THEN RETURN NEXT; RETURN; END IF;

    SELECT array_agg(DISTINCT p.digest) INTO prior_digests FROM webos_helpdesk.file_path p
    WHERE (p.subject,p.item)=(who,file_id);

    PERFORM webos_files.prune_temporal_periods('webos_helpdesk.desk_edition',who,file_id,kept);
    PERFORM webos_files.prune_temporal_periods('webos_helpdesk.record_order',who,file_id,kept);
    PERFORM webos_files.prune_temporal_periods('webos_helpdesk.field_fact',who,file_id,kept);
    PERFORM webos_files.prune_temporal_periods('webos_helpdesk.record_link',who,file_id,kept);
    PERFORM webos_files.prune_temporal_periods('webos_helpdesk.file_path',who,file_id,kept);

    DELETE FROM webos_helpdesk.record_key k WHERE (k.subject,k.item)=(who,file_id)
      AND NOT EXISTS(SELECT FROM webos_helpdesk.record_order o
          WHERE (o.subject,o.item,o.native_key)=(k.subject,k.item,k.native_key))
      AND NOT EXISTS(SELECT FROM webos_helpdesk.field_fact f
          WHERE (f.subject,f.item,f.native_key)=(k.subject,k.item,k.native_key))
      AND NOT EXISTS(SELECT FROM webos_helpdesk.record_link l
          WHERE (l.subject,l.item,l.native_key)=(k.subject,k.item,k.native_key))
      AND NOT EXISTS(SELECT FROM webos_helpdesk.record_link l
          WHERE (l.subject,l.item,l.target)=(k.subject,k.item,k.native_key));

    SELECT array_agg(digest) INTO attachments FROM unnest(prior_digests) AS b(digest)
    WHERE NOT EXISTS(SELECT FROM webos_helpdesk.file_path p WHERE (p.subject,p.item,p.digest)=(who,file_id,b.digest));
    RETURN NEXT;
END;
$$;

CREATE FUNCTION webos_helpdesk.purge_private_project(who text,file_id uuid) RETURNS text[]
LANGUAGE sql SET search_path=pg_catalog AS $$
    SELECT r.attachments FROM webos_helpdesk.purge_unreferenced_editions(who,file_id,'{}') r
$$;

REVOKE ALL ON FUNCTION webos_helpdesk.purge_private_project(text,uuid),
    webos_helpdesk.purge_unreferenced_editions(text,uuid,bigint[]) FROM PUBLIC;
INSERT INTO webos_files.private_project_cleanup(app,function_schema,function_name,edition_function,capture_full_project)
VALUES('help-desk','webos_helpdesk','purge_private_project','purge_unreferenced_editions',false);

COMMIT;
