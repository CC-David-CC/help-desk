"""Run Help Desk project and isolation checks as the non-owner Files database role."""
from contextlib import contextmanager
from copy import deepcopy
from hashlib import sha256
import base64
import json
import secrets
import time
from uuid import uuid4

import psycopg


def verify(database, start, reference, *, catalog=False):
    checks = []
    timings = {}
    if database != 'webos_qa_helpdesk_native01' and not database.startswith('webos_qa_helpdesk_catalog'):
        raise ValueError('Use the isolated Help Desk database')
    with psycopg.connect(dbname=database) as db:
        sql = db.execute
        sql("SET LOCAL statement_timeout='45s'")
        epochs = sql('SELECT t.epoch::text,a.epoch::text FROM webos_files.tree_authority t CROSS JOIN webos_files.admission_authority a').fetchone()

        def check(label, matched):
            assert matched, label
            checks.append(label)

        def account(preview):
            who, sid = 'user:'+str(uuid4()), str(uuid4())
            x, y = [secrets.token_urlsafe(32) for _ in range(2)]
            sql('INSERT INTO webos_identity.account(subject,username,password_hash,created) VALUES(%s,%s,%s,1)',
                (who,'qadesk'+uuid4().hex[:12],'unusable'))
            sql('INSERT INTO webos_identity.registered_session VALUES(%s,%s,%s,0,%s,%s,%s)',
                (secrets.token_urlsafe(32),sid,who,int(time.time())+900,x,y))
            sql('INSERT INTO webos_teams.enrolled VALUES(%s)',(who,))
            if preview:
                sql("INSERT INTO webos_files.app_preview VALUES('help-desk',%s)",(who,))
            return who,sid,x,y,*epochs

        @contextmanager
        def session(identity):
            with db.transaction():
                sql('SET LOCAL ROLE webos_live_files')
                assert sql('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user').fetchone()==(False,False)
                for name,value in zip(('subject','session','key_x','key_y','tree_epoch','admission_epoch'),identity,strict=True):
                    sql('SELECT set_config(%s,%s,true)',('webos_files.'+name,value))
                if sql('SELECT webos_files.open_home()').fetchone()==('pending',):
                    sql("SELECT webos_files.finish_tree_home(ARRAY['Documents'])")
                yield
                sql('RESET ROLE')

        projects = {}

        def save(name, project, prior=None):
            body = json.dumps(project,indent=2,ensure_ascii=False).encode()
            if catalog:
                if name not in projects:
                    projects[name] = uuid4()
                item = projects[name]
                saved, title, accepted, digest, size = sql('SELECT * FROM webos_helpdesk.save_project(%s,%s,%s,%s)',
                    (item,name,revision(prior) if prior else None,body)).fetchone()
                assert saved == item and title == name
                return saved, int(accepted.rsplit('.',1)[1]), digest, size, True
            row = sql('SELECT * FROM webos_files.accept_transfer(%s,%s,%s,%s,%s)',([name],prior[2] if prior else None,
                body,sha256(body).hexdigest(),revision(prior) if prior else None)).fetchone()
            assert row[4] is True
            return row

        def revision(row):
            return f'{row[0]}.{row[1]}'

        def opened(name, row):
            if catalog:
                body, = sql('SELECT body FROM webos_helpdesk.open_project(%s,%s)',(row[0],revision(row))).fetchone()
            else:
                body, = sql('SELECT webos_files.open_generated(%s,%s,%s)',([name],*row[:2])).fetchone()
            assert sha256(body).hexdigest()==row[2] and len(body)==row[3]
            return json.loads(body)

        def reject(label, code, act):
            try:
                with db.transaction():
                    act()
            except psycopg.Error as exc:
                assert exc.sqlstate == code,(label,exc.sqlstate,str(exc))
            else:
                raise AssertionError(label)
            checks.append(label)

        manager, worker, outsider = [account(preview) for preview in (True, True, False)]
        filename = 'North Ridge.helpdesk'
        prefix = 'hd:' + start['desk'] + ':'

        def value(project, local_key):
            return dict(project['records'])[prefix+local_key]['value']

        def append(project, local_key, data):
            project['records'].append([prefix+local_key, {'value':data,'expireAt':0}])

        ticket_key = 't:000000001'
        customer_key = 'u:000000001'
        file_key = next(k[len(prefix):] for k,v in reference['records'] if k.startswith(prefix+'f:'))
        comment_key = next(
            k[len(prefix):] for k,v in reference['records'] if k.startswith(prefix+'e:') and v['value'].get('attachments'))
        attachment_path, encoded = next(iter(reference['files'].items()))
        original = base64.b64decode(encoded)
        with session(manager):
            first = save(filename,start)
            check('ZIP starter reconstructs',opened(filename,first)==start)
            second = save(filename,reference,first)
            check('ZIP ticket, ordered events and original attachment reconstruct',opened(filename,second)==reference)

            subject_edit = deepcopy(reference)
            value(subject_edit,ticket_key)['subject']+=' / reviewed'
            third = save(filename,subject_edit,second)
            check('Editing the subject changes only the accepted document',opened(filename,third)==subject_edit and third[2]!=second[2])
            if catalog:
                check('Catalog lists the current receipt only',sql(
                    'SELECT id,title,revision,digest,size FROM webos_helpdesk.list_projects(NULL)').fetchall()==
                    [(third[0],filename,revision(third),third[2],third[3])])
                reject('Opening a stale expected revision fails','WF409',lambda:opened(filename,second))
                reject('Another app cannot replace the current desk','22023',
                       lambda:save(filename,{**subject_edit,'app':'crm'},third))
            reject('A stale save cannot replace the accepted edit','WF409',lambda:save(filename,reference,second))

            moved = deepcopy(subject_edit)
            append(moved,'o:000000001',{'id':1,'name':'North Ridge','domains':[]})
            value(moved,ticket_key)['org']=1
            value(moved,customer_key)['org']=1
            fourth = save(filename,moved,third)
            check('Ticket and requester can link independently to an organization',opened(filename,fourth)==moved)
            detached = deepcopy(moved)
            value(detached,ticket_key)['org']=None
            fifth = save(filename,detached,fourth)
            check('Removing current ticket organization preserves requester link and prior file',
                  opened(filename,fifth)==detached)
            sixth = save(filename,moved,fifth)
            check('Restoring a relationship preserves both historical revisions',
                  opened(filename,sixth)==moved)

            for label, alter in [
                ('Missing requester',lambda d:value(d,ticket_key).update(requester=220)),
                ('Missing ticket organization',lambda d:value(d,ticket_key).update(org=2)),
                ('Event pointing to another ticket',lambda d:value(d,comment_key).update(ticket=2)),
                ('Comment with missing attachment',lambda d:value(d,comment_key)['attachments'][0].update(id='missing')),
                ('Duplicate record key',lambda d:d['records'].append(deepcopy(d['records'][-1]))),
                ('A forged requester index',lambda d:append(d,'rt:000000002:000000001',1)),
                ('Solved index mismatching ticket status',lambda d:value(d,ticket_key).update(status='open')),
                ('Missing attachment bytes',lambda d:d['files'].pop(attachment_path)),
                ('Unreferenced attachment bytes',lambda d:d['files'].update({'unrelated.txt':encoded})),
                ('Invalid attachment encoding',lambda d:d['files'].update({attachment_path:'!'})),
                ('Attachment size mismatch',lambda d:value(d,file_key).update(size=2)),
                ('Unexpected fields in project envelope',lambda d:d.update(ownerBecame='stranger')),
                ('Project ID substitution',lambda d:d.update(projectId=str(uuid4()))),
            ]:
                invalid=deepcopy(moved)
                alter(invalid)
                reject(label,'22023',lambda:save(filename,invalid,sixth))
            check('Rejected writes preserve the current file',opened(filename,sixth)==moved)
            reject('Files runtime cannot read private Help Desk relations','42501',
                   lambda:sql('SELECT count(*) FROM webos_helpdesk.field_fact'))

            scale = deepcopy(start)
            append(scale,customer_key,deepcopy(value(reference,customer_key)))
            for number in range(1,301):
                padded = str(number).zfill(9)
                ticket = deepcopy(value(reference,ticket_key))
                ticket.update(id=number,subject=f'Warehouse request {number}',status='open',solvedAt=None)
                append(scale,'t:'+padded,ticket)
                append(scale,'rt:000000001:'+padded,1)
                for entry in range(3):
                    event_id = f'179647200000{entry}qascale'
                    append(scale,f'e:{padded}:{event_id}',dict(id=event_id,ticket=number,kind='comment',
                        at=1796472000000+entry,text=f'Note {entry}',attachments=[],public=False))
            value(scale,'seq').update(t=300,u=1)
            then = time.monotonic()
            large = save('North Ridge scale.helpdesk',scale)
            timings['scaleSaveSeconds'] = round(time.monotonic()-then,3)
            then = time.monotonic()
            check('300 tickets and 900 notes regenerate in their accepted order',opened('North Ridge scale.helpdesk',large)==scale)
            timings['scaleReopenSeconds'] = round(time.monotonic()-then,3)

        with session(worker):
            reject('Separate account cannot open the manager revision',
                   'WF404' if catalog else 'WF409',lambda:opened(filename,sixth))
            if catalog:
                check('Worker catalog does not list the manager desk',
                      sql('SELECT id FROM webos_helpdesk.list_projects(NULL)').fetchall()==[])
                projects.clear()
            own = save(filename,reference)
            check('Same filename and ticket ID are independent under another account',own[0]!=second[0])
        with session(outsider):
            reject('Accounts without preview cannot save a Help Desk project','42501',lambda:save(filename,start))
            if catalog:
                reject('Accounts without preview cannot list Help Desk projects','42501',
                       lambda:sql('SELECT * FROM webos_helpdesk.list_projects(NULL)'))

        check('A one-field edit stores exactly one fact and no unchanged positions',sql("""
            SELECT (SELECT count(*) FROM webos_helpdesk.field_fact WHERE subject=%s AND item=%s AND since=3),
                   (SELECT count(*) FROM webos_helpdesk.record_order WHERE subject=%s AND item=%s AND since=3)
            """,(manager[0],first[0],manager[0],first[0])).fetchone()==(1,0))
        check('The attachment has its original bytes under one digest across both accounts',
              sql('SELECT count(*),count(DISTINCT digest) FROM webos_helpdesk.file_path '
                  'WHERE until IS NULL AND digest=%s AND subject IN (%s,%s)',
                  (sha256(original).hexdigest(),manager[0],worker[0])).fetchone()==(2,1)
              and sql('SELECT bytes FROM webos_files.content WHERE digest=%s',(sha256(original).hexdigest(),)).fetchone()==(original,))
        check('No routine Help Desk revision stores serialized project bytes',sql("""
            SELECT count(*) FROM webos_files.revision r JOIN webos_files.content c USING(digest)
            WHERE r.codec='help-desk/1-json-1'
            """).fetchone()==(0,))
        check('Requester and solved lookup values are derived from source facts',sql("""
            SELECT count(*) FROM webos_helpdesk.field_fact WHERE split_part(native_key,':',1) IN ('rt','sv')
            """).fetchone()==(0,))
        for prior, document in [(fourth,moved),(fifth,detached)]:
            archived, = sql('SELECT webos_files.revision_bytes(%s,%s,%s)',(manager[0],*prior[:2])).fetchone()
            check(f'Historical edition {prior[1]} regenerates with its own relationships and digest',
                  json.loads(archived)==document and sha256(archived).hexdigest()==prior[2])
        check('The original generated edition still has its accepted digest',sha256(sql(
            'SELECT webos_files.revision_bytes(%s,%s,%s)',(manager[0],*first[:2])).fetchone()[0]).hexdigest()==first[2])
        sql('SET CONSTRAINTS ALL IMMEDIATE')
        db.rollback()
    return dict(checks=checks,timings=timings)
