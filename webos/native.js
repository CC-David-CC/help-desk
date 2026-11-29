import '../src/styles/tokens.css';
import '../src/styles/base.css';
import '../src/styles/app.css';
import { MemoryKV } from '../src/server/memory-kv.js';
import { validateConfig } from '../src/server/config.js';
import { deskKeys } from '../src/shared/keys.js';
import { app } from '../src/app.js';
import { mountShell } from '../src/views/shell.js';
import { initTheme } from '../src/ui/theme.js';
import { installShortcuts } from '../src/ui/shortcuts.js';

function attachments(records, desk) {
  return records.filter(([key]) => key.startsWith(deskKeys(desk).prefix+'f:')).map(([,entry]) => {
    const f = entry.value;
    if (!f?.id || !f.name || f.path !== 'help-desk/'+desk+'/files/'+f.id+'/'+f.name) throw Error('Invalid desk attachment.');
    return f;
  });
}

function restore(doc, kv) {
  const desk = doc.desk;
  if (!/^[a-zA-Z0-9_-]{8,24}$/.test(desk) || !Array.isArray(doc.records)) throw Error('Invalid Help Desk workspace.');
  const keys = deskKeys(desk), seen = new Set();
  for (const [key, entry] of doc.records) {
    if (typeof key !== 'string' || !key.startsWith(keys.prefix) || seen.has(key) || !entry || entry.value == null) throw Error('Invalid desk record.');
    const suffix=key.slice(keys.prefix.length);
    if (!/^(meta|members|seq|rev|cfg:.+|[tueokf]:.+|kb:.+|ue:.+|uu:.+|rt:.+|od:.+|sv:.+)$/.test(suffix)) throw Error('Unknown desk record.');
    if (suffix.startsWith('t:') && (!Number.isInteger(entry.value.id) || typeof entry.value.subject!=='string' || key!==keys.ticket(entry.value.id))) throw Error('Invalid ticket.');
    if (suffix.startsWith('e:') && typeof entry.value.kind!=='string') throw Error('Invalid ticket event.');
    seen.add(key);
  }
  kv.load(doc.records);
}

window.prepareWebOSProject = async (doc, identity, codec) => {
  const kv=new MemoryKV(), registry=new MemoryKV();
  const actor={uuid:identity.owner, username:identity.displayName};
  if (doc) restore(doc,kv);
  const blobs=doc ? codec.unpack(attachments(doc.records,doc.desk),doc.files) : new Map();
  const fs={
    async write(path,blob){blobs.set(path,blob);return {path};},
    async read(path){if(!blobs.has(path))throw Error('Missing attachment.');return blobs.get(path);},
    async delete(path){blobs.delete(path);}
  };
  const project=window.deskWorkspace={kv,registry,fs,actor,desk:doc?.desk};
  app.user=actor;
  await app.loadDoc();
  const desk=doc?.desk || await app.createDesk({name:'Help Desk',agentName:actor.username});
  project.desk=desk;
  const keys=deskKeys(desk), meta=await kv.get(keys.meta), members=await kv.get(keys.members);
  if(meta?.id!==desk || !Object.hasOwn(members||{},meta.owner) || members[meta.owner].role!=='owner' || Object.keys(members).length!==1) throw Error('Invalid desk owner.');
  const member=members[meta.owner];
  await kv.set(keys.members,{[actor.uuid]:{...member,uuid:actor.uuid,username:actor.username,name:actor.username}});
  await kv.set(keys.meta,{...meta,owner:actor.uuid,appUrl:null,server:null,email:{enabled:false},portal:{...meta.portal,enabled:false},csat:{enabled:false}});
  const groups = await kv.get(keys.cfg('groups'));
  await kv.set(keys.cfg('groups'), validateConfig('groups', groups));
  const macros = await kv.get(keys.cfg('macros'));
  if (Array.isArray(macros)) {
    await kv.set(keys.cfg('macros'), macros.map((macro) => ({
      ...macro,
      actions: (Array.isArray(macro?.actions) ? macro.actions : []).filter((action) =>
        action && !['notify_requester', 'notify_email'].includes(action.field)),
      comment: macro?.comment ? { ...macro.comment, public: false } : null,
    })));
  }
  await app.openDesk('local',desk);
  return {
    activate(change){
      project.change=change;
      document.documentElement.dataset.webos='';
      initTheme();installShortcuts();
      history.replaceState(null,'',location.pathname+'#/home');
      mountShell(document.getElementById('app'));
    },
    async snapshot(){
      const records=structuredClone(kv.dump().filter(([key])=>!['ch:','pr:','rl:'].some(prefix=>key.startsWith(keys.prefix+prefix))));
      return {desk,records,files:await codec.pack(attachments(records,desk),p=>fs.read(p))};
    },
    dispose(){app.replica?.close();}
  };
};
