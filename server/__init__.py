"""Help Desk catalog and team projects use the WebOS Files gateway."""
import base64
import re
from uuid import UUID

from aiohttp import web
import psycopg

from webos_storage.policy import Denied, exact, integer, parts
from webos_storage.team_projects import TEAM_CATALOG_FIELDS, TEAM_FIELDS, dispatch_project


MAX_PROJECT_BYTES = 128 * 1024 * 1024
PROJECT_FIELDS = {
    'project-list': ('after',),
    'project-open': ('project', 'expectedRevision'),
    'project-save': ('project', 'title', 'expectedRevision', 'data'),
}
REPAIR_COMMANDS = {
    'repair-list': ('repair_list', 'lane', 'after'),
    'repair-units': ('repair_property_units', 'project', 'revision'),
    'repair-address': ('repair_address_create', 'business', 'resident', 'project', 'revision', 'book', 'unit'),
    'repair-file': ('repair_file', 'ticket', 'address', 'title', 'description'),
    'repair-work-order': ('repair_work_open', 'ticket', 'revision'),
    'repair-visit-options': ('repair_visit_options', 'ticket', 'project', 'revision'),
    'repair-assign': ('repair_visit_assign', 'ticket', 'project', 'revision', 'branch', 'job', 'visit', 'worker', 'minutes', 'requestId'),
    'repair-report': ('repair_visit_report', 'ticket', 'assignment', 'requestId', 'revision', 'summary'),
    'repair-accept': ('repair_accept', 'ticket', 'revision'),
}
RELIEF_FIELDS = {
    'relief-list': (), 'relief-open': ('operationId',), 'relief-worker': ('kind',),
    'relief-open-operation': ('target','business','title','instructions','currency'),
    'relief-file-request': ('target','operationId','kind','title','location','quantity','note'),
    'relief-assign': ('request','target','shift','note'),
    'relief-admit': ('request','target','location','quantity','note'),
    'relief-load-options': ('request','fleetProject','fleetRevision','stockProject','stockRevision'),
    'relief-plan-load': ('request','target','quantity','fleetProject','fleetRevision','depot','stop',
                         'stockProject','stockRevision','product','warehouse'),
    'relief-move': ('load','target','phase','note'),
    'relief-expense-add': ('operationId','target','title','amount','path','revision'),
    'relief-publish': ('operationId','target','outgoing','incoming','note'),
    'relief-receive': ('handover','folder'),
}
RELIEF_READS = ('relief-list','relief-open','relief-worker','relief-load-options')
RELIEF_TEXT = {'title':160,'instructions':1000,'location':200,'note':500}
RELIEF_ERRORS = {'ER403':web.HTTPForbidden,'ER409':web.HTTPConflict,'ER422':web.HTTPUnprocessableEntity}
INCIDENT_COMMANDS = {
    'incident-list': ('incident_list', ()),
    'incident-open': ('incident_open', ('incident',)),
    'incident-create': ('incident_create', ('target', 'business', 'scope', 'title', 'location', 'statement')),
    'incident-attach': ('incident_photo_add', ('incident', 'task', 'target', 'path', 'revision')),
    'incident-photo': ('incident_photo_open', ('incident', 'photo')),
    'incident-route': ('incident_route', ('incident', 'target', 'reviewer', 'note')),
    'incident-assign': ('incident_assign', ('incident', 'target', 'worker', 'instructions')),
    'incident-cancel': ('incident_cancel', ('incident', 'task', 'reason')),
    'incident-respond': ('incident_respond', ('incident', 'task', 'target', 'statement')),
    'incident-release': ('incident_release_summary', ('incident', 'target', 'client', 'title', 'summary')),
}
INCIDENT_READS = {'incident-list', 'incident-open', 'incident-photo'}
INCIDENT_TEXT_LIMITS = {'title': 120, 'location': 200, 'statement': 4000, 'summary': 4000,
                        'note': 2000, 'instructions': 2000, 'reason': 2000}


def identifier(value):
    if isinstance(value, str):
        try:
            if str(UUID(value)) == value:
                return value
        except ValueError:
            pass
    raise Denied('Expected an immutable identifier')


def project_revision(project, value):
    if not isinstance(value, str) or not re.fullmatch(re.escape(project) + r'\.[1-9][0-9]{0,18}', value):
        raise Denied('Expected the accepted project revision')


def incident_value(operation, field, value):
    if field == 'task' and operation == 'incident-attach' and value is None:
        return None
    if field in ('target', 'incident', 'business', 'scope', 'task', 'photo'):
        return identifier(value)
    if field in ('reviewer', 'worker', 'client') and isinstance(value, str) and value.startswith('user:'):
        return 'user:' + identifier(value[5:])
    if field == 'revision' and isinstance(value, str):
        project_revision(identifier(value.partition('.')[0]), value)
        return value
    if field == 'path':
        names = list(parts(value))
        if names:
            return names
    if field in INCIDENT_TEXT_LIMITS and isinstance(value, str):
        controls = r'[\x00-\x1f\x7f]' if field in ('title', 'location') else r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]'
        if value.strip() and len(value) <= INCIDENT_TEXT_LIMITS[field] and not re.search(controls, value):
            return value
    raise Denied('Check the incident form')


def incident_request(store, principal, request):
    operation = request['operation']
    function, fields = INCIDENT_COMMANDS[operation]
    exact(request, ('resource', 'operation', *fields))
    arguments = [incident_value(operation, field, request[field]) for field in fields]
    placeholders = ','.join('%s' for _ in fields)
    transaction = store.tree if operation in INCIDENT_READS else store.mutation
    with transaction(principal) as db:
        return db.execute(f'SELECT webos_helpdesk.{function}({placeholders})', arguments).fetchone()[0]


def repair_value(field, value):
    if field in ('after', 'ticket', 'address', 'business', 'project', 'assignment', 'requestId'):
        return None if field == 'after' and value is None else identifier(value)
    if field in ('resident', 'worker') and isinstance(value, str) and value.startswith('user:'):
        return 'user:' + identifier(value[5:])
    if field == 'revision' and isinstance(value, str):
        project_revision(identifier(value.split('.')[0]), value)
        return value
    if field == 'minutes' and type(value) is int and 1 <= value <= 1440:
        return value
    if field == 'lane' and value in ('resident', 'property', 'field'):
        return value
    if field in ('book', 'unit', 'branch', 'job', 'visit') and isinstance(value, str):
        if field == 'branch' and value == '@primary' or re.fullmatch(r'[A-Za-z0-9_-]{1,128}', value):
            return value
    if field in ('title', 'description', 'summary') and isinstance(value, str):
        text = value.strip()
        if 1 <= len(text) <= (120 if field == 'title' else 4000) and not re.search(
                r'[\x00-\x1f\x7f]' if field == 'title' else r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]', text):
            return text
    raise Denied('Invalid repair ' + field)


def repair_request(store, principal, request):
    if principal.kind != 'registered':
        raise Denied('Sign in for resident repairs')
    command = request['operation']
    function, *fields = REPAIR_COMMANDS[command]
    exact(request, ('resource', 'operation', *fields))
    args = [repair_value(field, request[field]) for field in fields]
    slots = ','.join('%s' for _ in fields)
    with store.tree(principal) as db:
        result, = db.execute(f'SELECT webos_helpdesk.{function}({slots})', args).fetchone()
    if command == 'repair-list':
        tickets = result['tickets'] = result['tickets'][:50]
        result['next'] = tickets[-1]['id'] if result.pop('more') else None
        return result
    return {'result': str(result) if isinstance(result, UUID) else result}


def relief_value(request, field):
    value = request[field]
    if field in ('target','business','operationId','request','shift','fleetProject','stockProject','load','outgoing','incoming','handover'):
        return UUID(identifier(value))
    if field in ('revision','fleetRevision','stockRevision') and isinstance(value,str):
        item = identifier(value.partition('.')[0])
        project = request['fleetProject'] if field == 'fleetRevision' else request['stockProject'] if field == 'stockRevision' else item
        if project != item:
            raise Denied('The revision must identify the selected project')
        project_revision(item,value)
        return value
    if (field == 'kind' and value in ('shelter','supplies')) or (field == 'phase' and value in ('departed','delivered','returned')):
        return value
    if field == 'currency' and isinstance(value,str) and re.fullmatch('[A-Z]{3}',value):
        return value
    if field in ('quantity','amount'):
        return integer(value,1,10_000 if field == 'quantity' else 9_007_199_254_740_991)
    if field in ('path','folder'):
        names = list(parts(value))
        if names or field == 'folder':
            return names
    if field == 'depot' and isinstance(value,str) and len(value)<=400 and '\x00' not in value:
        return value
    if field == 'stop' and isinstance(value,list) and len(value)==4 and all(
            isinstance(part,str) and 0<len(part)<=400 and '\x00' not in part for part in value):
        return value
    if field in ('product','warehouse') and isinstance(value,str) and re.fullmatch(r'[A-Za-z0-9_-]{1,128}',value):
        return value
    if field in RELIEF_TEXT and isinstance(value,str) and 0<len(value.strip())<=RELIEF_TEXT[field] and '\x00' not in value:
        return value.strip()
    raise Denied('Check the relief form')


def relief_request(store, principal, request):
    operation = request['operation']
    fields = RELIEF_FIELDS[operation]
    exact(request, ('resource','operation',*fields))
    args = tuple(relief_value(request,field) for field in fields)
    command = operation.replace('-', '_')
    placeholders = ','.join('%s' for _ in fields)
    transaction = store.tree if operation in RELIEF_READS else store.mutation
    try:
        with transaction(principal) as db:
            result, = db.execute(f'SELECT webos_helpdesk.{command}({placeholders})',args).fetchone()
    except psycopg.Error as error:
        response = RELIEF_ERRORS.get(error.sqlstate)
        if response is None:
            raise
        raise response(text=error.diag.message_primary) from error
    return result


def receipt(row):
    item, title, revision, digest, size = row[:5]
    return {'id':str(item), 'title':title, 'acceptedRevision':revision, 'sha256':digest, 'bytes':size}


def project_request(store, principal, request):
    operation = request['operation']
    exact(request, ('resource', 'operation', *PROJECT_FIELDS[operation]))
    if operation == 'project-list':
        after = request['after']
        with store.tree(principal) as db:
            rows = db.execute('SELECT * FROM webos_helpdesk.list_projects(%s)',
                              (None if after is None else identifier(after),)).fetchall()
        return {'projects':[receipt(row) for row in rows[:64]], 'next':str(rows[63][0]) if len(rows)>64 else None}
    project = identifier(request['project'])
    expected = request['expectedRevision']
    if expected is not None:
        project_revision(project, expected)
    if operation == 'project-open':
        with store.tree(principal) as db:
            row = db.execute('SELECT * FROM webos_helpdesk.open_project(%s,%s)', (project,expected)).fetchone()
        return {**receipt(row), 'data':base64.b64encode(row[5]).decode('ascii')}

    title, encoded = request['title'], request['data']
    if not isinstance(title,str) or title != title.strip() or not 1 <= len(title) <= 120:
        raise Denied('Expected a Help Desk project name')
    if not isinstance(encoded,str) or not 0 < len(encoded) <= 4*((MAX_PROJECT_BYTES+2)//3):
        raise Denied('Expected a bounded Help Desk project')
    try:
        data = base64.b64decode(encoded, validate=True)
    except ValueError:
        raise Denied('Invalid Help Desk project encoding') from None
    with store.mutation(principal) as db:
        row = db.execute('SELECT * FROM webos_helpdesk.save_project(%s,%s,%s,%s)',(project,title,expected,data)).fetchone()
    return receipt(row)


def dispatch(store, principal, request):
    operation = request.get('operation')
    if request.get('resource') != 'help-desk' or not isinstance(operation, str):
        raise Denied('Expected a Help Desk command')
    if operation in PROJECT_FIELDS:
        return project_request(store, principal, request)
    if operation in REPAIR_COMMANDS:
        return repair_request(store, principal, request)
    if operation in RELIEF_FIELDS:
        return relief_request(store, principal, request)
    if operation in INCIDENT_COMMANDS:
        return incident_request(store, principal, request)
    if operation in TEAM_FIELDS or operation in TEAM_CATALOG_FIELDS:
        return dispatch_project(store, principal, request, app='help-desk', catalog_projects=True)
    raise Denied('Unknown Help Desk command')
