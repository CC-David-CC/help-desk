BEGIN;
CREATE SCHEMA webos_helpdesk;

CREATE TABLE webos_helpdesk.desk_edition (
    subject text, item uuid, since bigint, until bigint,
    desk text NOT NULL CHECK(desk ~ '^[A-Za-z0-9_-]{8,24}$'),
    project_id text CHECK(length(project_id)>0),
    PRIMARY KEY(subject,item,since),
    FOREIGN KEY(subject,item,since) REFERENCES webos_files.revision(subject,id,ordinal) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY(subject,item,until) REFERENCES webos_files.revision(subject,id,ordinal) DEFERRABLE INITIALLY DEFERRED,
    CHECK(until>since)
);
CREATE UNIQUE INDEX helpdesk_current_desk ON webos_helpdesk.desk_edition(subject,item) WHERE until IS NULL;

CREATE TABLE webos_helpdesk.record_key (
    subject text, item uuid, native_key text CHECK(octet_length(native_key) BETWEEN 1 AND 512),
    PRIMARY KEY(subject,item,native_key),
    FOREIGN KEY(subject,item) REFERENCES webos_files.item
);

CREATE TABLE webos_helpdesk.record_order (
    subject text, item uuid, native_key text, since bigint, until bigint,
    slot integer NOT NULL CHECK(slot>0),
    PRIMARY KEY(subject,item,native_key,since),
    FOREIGN KEY(subject,item,native_key) REFERENCES webos_helpdesk.record_key,
    FOREIGN KEY(subject,item,since) REFERENCES webos_files.revision(subject,id,ordinal) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY(subject,item,until) REFERENCES webos_files.revision(subject,id,ordinal) DEFERRABLE INITIALLY DEFERRED,
    CHECK(until>since)
);
CREATE UNIQUE INDEX helpdesk_current_order ON webos_helpdesk.record_order(subject,item,native_key) WHERE until IS NULL;

-- Record branches describe object/array boundaries without their contents.
-- Each member is addressed independently inside its own record.
CREATE TABLE webos_helpdesk.field_fact (
    subject text, item uuid, native_key text,
    path text[] CHECK(cardinality(path)<=24 AND octet_length(path::text)<=1050),
    since bigint, until bigint,
    kind text NOT NULL CHECK(kind IN ('object','array','scalar','link')),
    value jsonb,
    PRIMARY KEY(subject,item,native_key,path,since),
    FOREIGN KEY(subject,item,native_key) REFERENCES webos_helpdesk.record_key,
    FOREIGN KEY(subject,item,since) REFERENCES webos_files.revision(subject,id,ordinal) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY(subject,item,until) REFERENCES webos_files.revision(subject,id,ordinal) DEFERRABLE INITIALLY DEFERRED,
    CHECK(until>since),
    CHECK(CASE WHEN kind='scalar' THEN value IS NOT NULL AND jsonb_typeof(value) IN ('null','number','boolean','string') ELSE value IS NULL END)
);
CREATE UNIQUE INDEX helpdesk_current_field ON webos_helpdesk.field_fact(subject,item,native_key,path) WHERE until IS NULL;

-- A parent record and its referenced record must belong to the same desk
-- item. The generated representation of each link is derived at read time.
CREATE TABLE webos_helpdesk.record_link (
    subject text, item uuid, native_key text, path text[], since bigint, until bigint,
    target text NOT NULL, prefix text,
    PRIMARY KEY(subject,item,native_key,path,since),
    FOREIGN KEY(subject,item,native_key) REFERENCES webos_helpdesk.record_key,
    FOREIGN KEY(subject,item,target) REFERENCES webos_helpdesk.record_key,
    FOREIGN KEY(subject,item,since) REFERENCES webos_files.revision(subject,id,ordinal) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY(subject,item,until) REFERENCES webos_files.revision(subject,id,ordinal) DEFERRABLE INITIALLY DEFERRED,
    CHECK(until>since)
);
CREATE UNIQUE INDEX helpdesk_current_link ON webos_helpdesk.record_link(subject,item,native_key,path) WHERE until IS NULL;

CREATE TABLE webos_helpdesk.file_path (
    subject text, item uuid, path text CHECK(octet_length(path)<=420), since bigint, until bigint,
    digest text NOT NULL REFERENCES webos_files.content,
    PRIMARY KEY(subject,item,path,since),
    FOREIGN KEY(subject,item) REFERENCES webos_files.item,
    FOREIGN KEY(subject,item,since) REFERENCES webos_files.revision(subject,id,ordinal) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY(subject,item,until) REFERENCES webos_files.revision(subject,id,ordinal) DEFERRABLE INITIALLY DEFERRED,
    CHECK(until>since)
);
CREATE UNIQUE INDEX helpdesk_current_file_path ON webos_helpdesk.file_path(subject,item,path) WHERE until IS NULL;

ALTER TABLE webos_helpdesk.desk_edition ENABLE ROW LEVEL SECURITY;
ALTER TABLE webos_helpdesk.record_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE webos_helpdesk.record_order ENABLE ROW LEVEL SECURITY;
ALTER TABLE webos_helpdesk.field_fact ENABLE ROW LEVEL SECURITY;
ALTER TABLE webos_helpdesk.record_link ENABLE ROW LEVEL SECURITY;
ALTER TABLE webos_helpdesk.file_path ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION webos_helpdesk.padded_id(v jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE n numeric;
BEGIN
    IF jsonb_typeof(v) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'Expected a numeric desk identifier'; END IF;
    n:=(v#>>'{}')::numeric;
    IF n<1 OR n>9007199254740991 OR n<>trunc(n) THEN RAISE EXCEPTION 'Invalid desk identifier'; END IF;
    RETURN lpad(n::bigint::text,greatest(length(n::bigint::text),9),'0');
END;
$$;

CREATE FUNCTION webos_helpdesk.references(members jsonb)
RETURNS TABLE(native_key text,path text[],target text,prefix text)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
    WITH present AS (SELECT * FROM jsonb_to_recordset(members) m(native_key text,body jsonb))
    SELECT m.native_key,ARRAY['value',j.field],j.kind||':'||webos_helpdesk.padded_id(m.body#>ARRAY['value',j.field]),j.kind
    FROM present m JOIN (VALUES('t','requester','u'),('t','org','o'),('u','org','o'),('e','ticket','t')) j(source,field,kind)
       ON split_part(m.native_key,':',1)=j.source
    WHERE m.body#>ARRAY['value',j.field] IS NOT NULL AND m.body#>ARRAY['value',j.field]<>'null'
    UNION ALL
    SELECT m.native_key,ARRAY['value','attachments',(n-1)::text,'id'],'f:'||(a->>'id'),NULL
    FROM present m CROSS JOIN LATERAL jsonb_array_elements(m.body#>'{value,attachments}') WITH ORDINALITY v(a,n)
    WHERE split_part(m.native_key,':',1)='e'
$$;

CREATE FUNCTION webos_helpdesk.check_records(desk text,members jsonb) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE entity record; kind text; data jsonb; owner text; meta jsonb; agents jsonb; known jsonb;
BEGIN
    IF EXISTS(SELECT FROM jsonb_to_recordset(members) m(native_key text,body jsonb)
        GROUP BY m.native_key HAVING count(*)>1) THEN RAISE EXCEPTION 'Repeated desk entry'; END IF;
    SELECT jsonb_object_agg(m.native_key,m.body->'value') INTO known
        FROM jsonb_to_recordset(members) m(native_key text,body jsonb);
    meta:=known->'meta'; agents:=known->'members'; owner:=meta->>'owner';
    IF jsonb_typeof(meta) IS DISTINCT FROM 'object' OR meta->>'id' IS DISTINCT FROM desk
        OR jsonb_typeof(agents) IS DISTINCT FROM 'object' OR owner IS NULL
        OR (SELECT count(*) FROM jsonb_object_keys(agents))<>1
        OR agents#>>ARRAY[owner,'role'] IS DISTINCT FROM 'owner'
        OR agents#>>ARRAY[owner,'uuid'] IS DISTINCT FROM owner
        OR jsonb_typeof(known->'seq') IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Invalid desk header or owner';
    END IF;
    FOR entity IN SELECT * FROM jsonb_to_recordset(members) m(native_key text,body jsonb)
    LOOP
        kind:=split_part(entity.native_key,':',1);
        data:=entity.body->'value';
        IF entity.native_key !~ '^(meta|members|seq|rev|cfg:[A-Za-z0-9._-]+|[tuok]:[0-9]+|kb:[0-9]+|e:[0-9]+:[A-Za-z0-9_-]+|f:[A-Za-z0-9_-]+|rt:[0-9]+:[0-9]+|sv:[0-9]+|(ue|uu|od):.+)$'
           OR jsonb_typeof(entity.body) IS DISTINCT FROM 'object' OR entity.body-ARRAY['value','expireAt']<>'{}'
           OR data IS NULL OR data='null' OR jsonb_typeof(entity.body->'expireAt') IS DISTINCT FROM 'number'
           OR entity.body->>'expireAt'<>'0' THEN
            RAISE EXCEPTION 'Invalid or unsupported persistent desk record';
        END IF;
        IF kind IN ('t','u','o','k') AND entity.native_key IS DISTINCT FROM (kind||':'||webos_helpdesk.padded_id(data->'id')) THEN
            RAISE EXCEPTION 'Desk record key does not match its ID';
        END IF;
        IF kind='t' AND (jsonb_typeof(data->'subject') IS DISTINCT FROM 'string'
            OR data->>'status' IS NULL OR data->>'status' NOT IN ('new','open','pending','hold','solved','closed')) THEN
            RAISE EXCEPTION 'Invalid desk ticket subject or status';
        ELSIF kind='e' AND (data->>'kind' IS NULL OR data->>'kind' NOT IN ('comment','create','change','rating')
            OR jsonb_typeof(data->'at') IS DISTINCT FROM 'number' OR jsonb_typeof(data->'id') IS DISTINCT FROM 'string'
            OR entity.native_key IS DISTINCT FROM ('e:'||webos_helpdesk.padded_id(data->'ticket')||':'||(data->>'id'))) THEN
            RAISE EXCEPTION 'Invalid ticket event';
        ELSIF kind='f' AND (entity.native_key IS DISTINCT FROM ('f:'||(data->>'id'))
            OR data->>'name' IS NULL OR data->>'name'='' OR data->>'name' ~ '[/\\[:cntrl:]]'
            OR data->>'name' IN ('.','..') OR data->>'path' IS DISTINCT FROM ('help-desk/'||desk||'/files/'||(data->>'id')||'/'||(data->>'name'))
            OR jsonb_typeof(data->'size') IS DISTINCT FROM 'number') THEN
            RAISE EXCEPTION 'Invalid desk attachment metadata';
        END IF;

        IF kind='rt' AND (NOT (known ? ('u:'||split_part(entity.native_key,':',2)))
            OR NOT (known ? ('t:'||split_part(entity.native_key,':',3)))
            OR data IS DISTINCT FROM '1'::jsonb
            OR webos_helpdesk.padded_id(known#>ARRAY['t:'||split_part(entity.native_key,':',3),'requester'])
                IS DISTINCT FROM split_part(entity.native_key,':',2)) THEN
            RAISE EXCEPTION 'Desk requester index differs from its ticket';
        ELSIF kind='sv' AND (
            known#>ARRAY['t:'||split_part(entity.native_key,':',2),'solvedAt'] IS DISTINCT FROM data
            OR known#>>ARRAY['t:'||split_part(entity.native_key,':',2),'status'] IS DISTINCT FROM 'solved') THEN
            RAISE EXCEPTION 'Desk solved index differs from its ticket';
        END IF;
    END LOOP;
    IF EXISTS(SELECT FROM webos_helpdesk.references(members) r WHERE coalesce(known ? r.target,false)=false) THEN
        RAISE EXCEPTION 'Desk reference cannot leave its project or point to a missing record';
    END IF;
END;
$$;

CREATE FUNCTION webos_helpdesk.flatten(datum jsonb)
RETURNS TABLE(path text[],kind text,value jsonb) LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    WITH RECURSIVE tree(path,data) AS (
        SELECT ARRAY[]::text[],datum
        UNION ALL
        SELECT t.path||c.key,c.value FROM tree t
        CROSS JOIN LATERAL (
            SELECT * FROM jsonb_each(CASE WHEN jsonb_typeof(t.data)='object' THEN t.data ELSE '{}' END)
            UNION ALL SELECT (n-1)::text,v FROM jsonb_array_elements(
                CASE WHEN jsonb_typeof(t.data)='array' THEN t.data ELSE '[]' END) WITH ORDINALITY e(v,n)
        ) c
    )
    SELECT t.path,CASE WHEN jsonb_typeof(t.data) IN ('array','object') THEN jsonb_typeof(t.data) ELSE 'scalar' END,
        CASE WHEN jsonb_typeof(t.data) NOT IN ('array','object') THEN t.data END
    FROM tree t
$$;

CREATE FUNCTION webos_helpdesk.rebuild(nodes jsonb,max_depth integer) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE depth integer; layer jsonb:='{}';
BEGIN
    FOR depth IN REVERSE max_depth..0 LOOP
        WITH entries AS MATERIALIZED (SELECT * FROM jsonb_to_recordset(nodes) f(path text[],kind text,value jsonb)),
        child AS (
            SELECT f.path[1:depth] AS parent, f.path[depth+1] AS name, layer->f.path::text AS datum
            FROM entries f WHERE cardinality(f.path)=depth+1
        ), grouped AS (
            SELECT child.parent,
                jsonb_object_agg(child.name,child.datum) AS object_members,
                jsonb_agg(child.datum ORDER BY length(child.name),child.name COLLATE "C") AS array_members
            FROM child GROUP BY child.parent
        )
        SELECT coalesce(jsonb_object_agg(f.path::text,
            CASE f.kind
                WHEN 'scalar' THEN f.value
                WHEN 'object' THEN coalesce(g.object_members,'{}')
                WHEN 'array' THEN coalesce(g.array_members,'[]')
            END),'{}') INTO layer FROM entries f LEFT JOIN grouped g ON f.path=g.parent
        WHERE cardinality(f.path)=depth;
    END LOOP;
    RETURN layer->'{}';
END;
$$;

CREATE FUNCTION webos_helpdesk.apply_records(who text,file_id uuid,edition bigint,members jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE fields jsonb; links jsonb;
BEGIN
    SELECT coalesce(jsonb_agg(to_jsonb(l)),'[]') INTO links FROM webos_helpdesk.references(members) l;
    INSERT INTO webos_helpdesk.record_key
    SELECT who,file_id,m.native_key FROM jsonb_to_recordset(members) m(native_key text) ON CONFLICT DO NOTHING;

    UPDATE webos_helpdesk.record_order p SET until=edition
    WHERE (p.subject,p.item)=(who,file_id) AND p.until IS NULL AND NOT EXISTS(
        SELECT FROM jsonb_to_recordset(members) m(native_key text,slot integer)
        WHERE (p.native_key,p.slot)=(m.native_key,m.slot));
    INSERT INTO webos_helpdesk.record_order(subject,item,native_key,since,slot)
    SELECT who,file_id,m.native_key,edition,m.slot FROM jsonb_to_recordset(members) m(native_key text,slot integer)
    WHERE NOT EXISTS(SELECT FROM webos_helpdesk.record_order p
        WHERE (p.subject,p.item,p.native_key)=(who,file_id,m.native_key) AND p.until IS NULL);

    SELECT jsonb_agg(jsonb_build_object('native_key',m.native_key,'path',f.path,
        'kind',CASE WHEN l.target IS NULL THEN f.kind ELSE 'link' END,'value',CASE WHEN l.target IS NULL THEN f.value END)) INTO fields
    FROM jsonb_to_recordset(members) m(native_key text,body jsonb)
    CROSS JOIN LATERAL webos_helpdesk.flatten(m.body) f
    LEFT JOIN jsonb_to_recordset(links) l(native_key text,path text[],target text)
    ON (l.native_key,l.path)=(m.native_key,f.path)
    WHERE split_part(m.native_key,':',1) NOT IN ('rt','sv');

    UPDATE webos_helpdesk.field_fact f SET until=edition
    WHERE (f.subject,f.item)=(who,file_id) AND f.until IS NULL AND NOT EXISTS(
        SELECT FROM jsonb_to_recordset(fields) n(native_key text,path text[],kind text,value jsonb)
        WHERE (f.native_key,f.path,f.kind)=(n.native_key,n.path,n.kind)
            AND f.value IS NOT DISTINCT FROM CASE n.kind WHEN 'scalar' THEN coalesce(n.value,'null') END);
    INSERT INTO webos_helpdesk.field_fact(subject,item,native_key,path,since,kind,value)
    SELECT who,file_id,n.native_key,n.path,edition,n.kind,CASE n.kind WHEN 'scalar' THEN coalesce(n.value,'null') END
    FROM jsonb_to_recordset(fields) n(native_key text,path text[],kind text,value jsonb)
    WHERE NOT EXISTS(SELECT FROM webos_helpdesk.field_fact f
        WHERE (f.subject,f.item,f.native_key,f.path)=(who,file_id,n.native_key,n.path) AND f.until IS NULL);

    UPDATE webos_helpdesk.record_link r SET until=edition
    WHERE (r.subject,r.item)=(who,file_id) AND r.until IS NULL AND NOT EXISTS(
        SELECT FROM jsonb_to_recordset(links) l(native_key text,path text[],target text,prefix text)
        WHERE (r.native_key,r.path,r.target)=(l.native_key,l.path,l.target) AND r.prefix IS NOT DISTINCT FROM l.prefix);
    INSERT INTO webos_helpdesk.record_link(subject,item,native_key,path,since,target,prefix)
    SELECT who,file_id,l.native_key,l.path,edition,l.target,l.prefix
    FROM jsonb_to_recordset(links) l(native_key text,path text[],target text,prefix text)
    WHERE NOT EXISTS(SELECT FROM webos_helpdesk.record_link r
        WHERE (r.subject,r.item,r.native_key,r.path)=(who,file_id,l.native_key,l.path) AND r.until IS NULL);
END;
$$;

CREATE FUNCTION webos_helpdesk.apply_files(who text,file_id uuid,edition bigint,files jsonb,members jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE entry record; raw bytea; checksum text; digests jsonb:='{}';
BEGIN
    FOR entry IN
        WITH manifests AS (
            SELECT m.body#>>'{value,path}' AS path,m.body#>'{value,size}' AS size
            FROM jsonb_to_recordset(members) m(native_key text,body jsonb) WHERE starts_with(m.native_key,'f:'))
        SELECT key AS name,value AS encoded,m.path,m.size FROM jsonb_each(files) FULL JOIN manifests m ON m.path=key
    LOOP
        IF entry.name IS NULL OR entry.path IS NULL OR jsonb_typeof(entry.encoded) IS DISTINCT FROM 'string' THEN
            RAISE EXCEPTION 'Missing or unreferenced desk attachment';
        END IF;
        raw:=decode(entry.encoded#>>'{}','base64');
        IF octet_length(raw)>20971520 OR entry.size IS DISTINCT FROM to_jsonb(octet_length(raw))
            OR replace(encode(raw,'base64'),chr(10),'') IS DISTINCT FROM entry.encoded#>>'{}' THEN
            RAISE EXCEPTION 'Desk attachment size or encoding differs';
        END IF;
        checksum:=encode(sha256(raw),'hex');
        INSERT INTO webos_files.content(bytes) VALUES(raw) ON CONFLICT(digest) DO NOTHING;
        IF NOT EXISTS(SELECT FROM webos_files.content c WHERE c.digest=checksum AND c.bytes=raw) THEN
            RAISE EXCEPTION 'Desk attachment digest does not identify these bytes';
        END IF;
        digests:=jsonb_set(digests,ARRAY[entry.path],to_jsonb(checksum));
    END LOOP;
    UPDATE webos_helpdesk.file_path p SET until=edition
    WHERE (p.subject,p.item)=(who,file_id) AND p.until IS NULL AND p.digest IS DISTINCT FROM digests->>p.path;
    INSERT INTO webos_helpdesk.file_path(subject,item,path,since,digest)
    SELECT who,file_id,k,edition,v FROM jsonb_each_text(digests) f(k,v)
    WHERE NOT EXISTS(SELECT FROM webos_helpdesk.file_path p WHERE (p.subject,p.item,p.path)=(who,file_id,k) AND p.until IS NULL);
END;
$$;

CREATE FUNCTION webos_helpdesk.write_native(who text,file_id uuid,edition bigint,doc jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE desk_id text:=doc->>'desk'; project_id text:=doc->>'projectId'; last webos_helpdesk.desk_edition; members jsonb;
BEGIN
    IF jsonb_typeof(doc) IS DISTINCT FROM 'object' OR doc->>'app' IS DISTINCT FROM 'help-desk' OR doc->'version' IS DISTINCT FROM '1'::jsonb
        OR doc-ARRAY['app','version','projectId','desk','records','files']<>'{}'
        OR jsonb_typeof(doc->'desk') IS DISTINCT FROM 'string' OR desk_id !~ '^[A-Za-z0-9_-]{8,24}$'
        OR (doc ? 'projectId' AND (jsonb_typeof(doc->'projectId') IS DISTINCT FROM 'string' OR project_id=''))
        OR jsonb_typeof(doc->'records') IS DISTINCT FROM 'array' OR jsonb_typeof(doc->'files') IS DISTINCT FROM 'object'
        OR EXISTS(SELECT FROM jsonb_array_elements(doc->'records') e WHERE jsonb_typeof(e) IS DISTINCT FROM 'array'
            OR jsonb_array_length(e)<>2 OR jsonb_typeof(e->0) IS DISTINCT FROM 'string' OR NOT starts_with(e->>0,'hd:'||desk_id||':')) THEN
        RAISE EXCEPTION 'Invalid Help Desk project';
    END IF;
    SELECT * INTO last FROM webos_helpdesk.desk_edition d WHERE (d.subject,d.item)=(who,file_id) AND d.until IS NULL;
    IF FOUND AND (last.desk<>desk_id OR (last.project_id IS NOT NULL AND last.project_id IS DISTINCT FROM project_id)) THEN
        RAISE EXCEPTION 'Accepted desk identity cannot change';
    END IF;
    IF (last.subject IS NULL OR last.project_id IS DISTINCT FROM project_id) THEN
        UPDATE webos_helpdesk.desk_edition d SET until=edition WHERE (d.subject,d.item)=(who,file_id) AND d.until IS NULL;
        INSERT INTO webos_helpdesk.desk_edition(subject,item,since,desk,project_id) VALUES(who,file_id,edition,desk_id,project_id);
    END IF;
    SELECT jsonb_agg(jsonb_build_object('native_key',substring(e->>0 FROM length(desk_id)+5),'slot',n,'body',e->1))
    INTO members FROM jsonb_array_elements(doc->'records') WITH ORDINALITY a(e,n);
    PERFORM webos_helpdesk.check_records(desk_id,members);
    PERFORM webos_helpdesk.apply_records(who,file_id,edition,members);
    PERFORM webos_helpdesk.apply_files(who,file_id,edition,doc->'files',members);
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR raise_exception THEN
    RAISE EXCEPTION 'Invalid Help Desk project: %',SQLERRM USING ERRCODE='22023';
END;
$$;

CREATE FUNCTION webos_helpdesk.read_native(who text,file_id uuid,edition bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog SET jit=off AS $$
DECLARE desk_ref webos_helpdesk.desk_edition; records jsonb; files jsonb;
BEGIN
    SELECT * INTO STRICT desk_ref FROM webos_helpdesk.desk_edition d WHERE (d.subject,d.item)=(who,file_id)
        AND d.since<=edition AND (d.until IS NULL OR d.until>edition);
    WITH edition_links AS MATERIALIZED (
        SELECT * FROM webos_helpdesk.record_link l WHERE (l.subject,l.item)=(who,file_id)
            AND l.since<=edition AND (l.until IS NULL OR l.until>edition)
    ), fields AS MATERIALIZED (
        SELECT f.native_key,max(cardinality(f.path)) AS depth,
            jsonb_agg(jsonb_build_object('path',f.path,'kind',CASE WHEN f.kind='link' THEN 'scalar' ELSE f.kind END,
                'value',CASE WHEN f.kind<>'link' THEN f.value
                    WHEN l.prefix IS NULL THEN to_jsonb(split_part(l.target,':',2))
                    ELSE to_jsonb(split_part(l.target,':',2)::bigint) END)) AS nodes
        FROM webos_helpdesk.field_fact f LEFT JOIN edition_links l USING(native_key,path)
        WHERE (f.subject,f.item)=(who,file_id) AND f.since<=edition AND (f.until IS NULL OR f.until>edition)
        GROUP BY f.native_key
    )
    SELECT jsonb_agg(jsonb_build_array('hd:'||desk_ref.desk||':'||p.native_key,
        CASE split_part(p.native_key,':',1)
            WHEN 'rt' THEN '{"value":1,"expireAt":0}'::jsonb
            WHEN 'sv' THEN (
                SELECT jsonb_build_object('value',s.value,'expireAt',0)
                FROM webos_helpdesk.field_fact s WHERE (s.subject,s.item)=(who,file_id)
                    AND s.native_key='t:'||split_part(p.native_key,':',2)
                    AND s.path=ARRAY['value','solvedAt'] AND s.since<=edition AND (s.until IS NULL OR s.until>edition)
            )
            ELSE webos_helpdesk.rebuild(f.nodes,f.depth)
        END) ORDER BY p.slot) INTO records
    FROM webos_helpdesk.record_order p LEFT JOIN fields f USING(native_key)
    WHERE (p.subject,p.item)=(who,file_id) AND p.since<=edition AND (p.until IS NULL OR p.until>edition);
    SELECT coalesce(jsonb_object_agg(p.path,replace(encode(c.bytes,'base64'),chr(10),'')),'{}') INTO files
    FROM webos_helpdesk.file_path p JOIN webos_files.content c USING(digest)
    WHERE (p.subject,p.item)=(who,file_id) AND p.since<=edition AND (p.until IS NULL OR p.until>edition);
    RETURN jsonb_build_object('app','help-desk','version',1,'desk',desk_ref.desk,'records',records,'files',files)
        ||CASE WHEN desk_ref.project_id IS NULL THEN '{}' ELSE jsonb_build_object('projectId',desk_ref.project_id) END;
END;
$$;

CREATE VIEW webos_helpdesk.native_editions AS
    SELECT r.subject AS owner_subject,r.id AS item,r.ordinal,d.project_id AS document_key
    FROM webos_files.revision r JOIN webos_helpdesk.desk_edition d ON d.subject=r.subject AND d.item=r.id
      AND d.since<=r.ordinal AND (d.until IS NULL OR d.until>r.ordinal)
    WHERE r.codec='help-desk/1-json-1';

INSERT INTO webos_files.project_codec VALUES('help-desk/1-json-1','help-desk','webos_helpdesk','write_native','read_native');
INSERT INTO webos_files.project_extension VALUES('.helpdesk','help-desk/1-json-1');
INSERT INTO webos_teams.document_format VALUES('help-desk','.helpdesk','webos_helpdesk.native_editions'::regclass);
INSERT INTO webos_teams.command VALUES('help-desk','help-desk.read-project'),('help-desk','help-desk.edit-project');
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA webos_helpdesk FROM PUBLIC;
COMMIT;
