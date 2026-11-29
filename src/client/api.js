import { currentUser } from './workspace.js';

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.message || `Request failed (${status})`);
    this.status = status;
    this.code = body?.error || 'error';
    this.field = body?.field;
    this.current = body?.current;
  }
}

/**
 * Whether an error says this person can no longer use the desk: it was
 * deleted, or they were removed. Other 403s and 404s (a worker that is being
 * redeployed, a proxy page) are passing trouble, not a reason to forget it.
 */
export function accessRevoked(e) {
  return (e?.status === 404 && e.code === 'no_desk') || (e?.status === 403 && e.code === 'not_member');
}

export const LOCAL = 'local';

let localBackend = null;
/** The backend code is only needed in local mode, so it loads on demand. */
async function local() {
  if (!localBackend) {
    const { createBackend } = await import('../server/backend.js');
    const project = window.deskWorkspace;
    localBackend = createBackend({
      kv: project.kv,
      fs: project.fs,
      email: null,
      ownerUuid: async () => (await currentUser()).uuid,
      log: (e) => console.error(e),
    });
  }
  return localBackend;
}

/** For tests and the offline demo. */
export function resetLocalBackend() {
  localBackend = null;
}

async function callLocal(method, path, { body = null, raw = null, headers = {} } = {}) {
  const [p, q] = path.split('?');
  const res = await (await local()).handle({
    method,
    path: p,
    query: Object.fromEntries(new URLSearchParams(q || '')),
    body: body === null ? null : structuredClone(body),
    raw,
    headers,
    who: async () => {
      const u = await currentUser();
      return { uuid: u.uuid, username: u.username };
    },
  });
  if (res.response) return res.response;
  if (res.status >= 400) throw new ApiError(res.status, res.body);
  return res.body;
}

/** Dispatch one browser-local request, within the currently open project. */
export async function request(server, method, path, { body = null, raw = null, headers = {} } = {}) {
  const project = window.deskWorkspace;
  const route = path.split('?')[0];
  const create = !project.desk && route === '/api/desks' && method === 'POST';
  const prefix = '/api/d/' + project.desk + '/';
  const operation = route.slice(prefix.length);
  const localConfig = method === 'PUT' && ['cfg/views', 'cfg/macros', 'cfg/groups'].includes(operation);
  const available = route.startsWith(prefix) && !route.endsWith('/presence')
    && (localConfig || /^(bootstrap|sync|records|tickets|tickets-bulk|files|users|users-import|orgs|articles|export|cfg\/fields)(?:\/|$)/.test(operation));
  const externalMacro = operation === 'cfg/macros' && Array.isArray(body?.value)
    && body.value.some((macro) => (macro?.comment && macro.comment.public !== false)
      || (Array.isArray(macro?.actions) && macro.actions.some((action) => ['notify_requester', 'notify_email'].includes(action?.field))));
  if (server !== LOCAL || (!create && !available) || body?.comment?.public || body?.public || externalMacro) {
    throw new ApiError(403, { message: 'Only local desk editing is available.' });
  }
  const result = await callLocal(method, path, { body, raw, headers });
  if (create) project.desk = result.desk;
  if (method !== 'GET') project.change?.();
  return result;
}

/** A client bound to one desk. */
export class DeskApi {
  constructor(server, desk) {
    this.server = server;
    this.desk = desk;
    this.base = `/api/d/${desk}`;
  }

  get isLocal() {
    return this.server === LOCAL;
  }

  get(path, opts) { return request(this.server, 'GET', `${this.base}${path}`, opts); }
  post(path, body, opts) { return request(this.server, 'POST', `${this.base}${path}`, { ...opts, body: body ?? {} }); }
  put(path, body, opts) { return request(this.server, 'PUT', `${this.base}${path}`, { ...opts, body: body ?? {} }); }
  del(path, opts) { return request(this.server, 'DELETE', `${this.base}${path}`, opts); }

  upload(file) {
    return request(this.server, 'POST', `${this.base}/files`, {
      raw: file,
      headers: { 'x-file-name': encodeURIComponent(file.name || 'file'), 'content-type': file.type || 'application/octet-stream' },
    });
  }

  /** An attachment as a Blob (the worker needs the session, so no plain URL). */
  async fileBlob(id) {
    const res = await request(this.server, 'GET', `${this.base}/files/${id}`, { asResponse: true });
    return res.blob();
  }
}

/** Calls that are not bound to a desk. */
export const serverApi = {
  createDesk: (server, body) => request(server, 'POST', '/api/desks', { body }),
};
