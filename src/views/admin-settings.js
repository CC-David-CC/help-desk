/** Admin sections: local desk settings. */
import { selectField } from '../ui/components.js';
import { timeZones } from '../ui/format.js';
import { go } from '../ui/router.js';
import { app } from '../app.js';
import { toast, toastError } from '../ui/toast.js';
import { h, uid, icon, sectionHead, panel, settingRow, toggle, saveBar, guardUnsaved, copyField, callout } from './admin-common.js';

/**
 * Shared form plumbing: `read()` returns the current values from the meta,
 * `draft` holds edits, `diff()` gives the patch to save.
 */
function form(container, { title, description, read, build, toPatch, validate }) {
  // `base` follows the saved settings, also when another administrator
  // changes them; `origin` is what this draft started from. Only the values
  // edited here are saved, over the latest ones.
  let base = read();
  let origin = base;
  let draft = structuredClone(base);
  const edited = () => {
    const out = { ...base };
    for (const k of Object.keys(draft)) if (JSON.stringify(draft[k]) !== JSON.stringify(origin[k])) out[k] = draft[k];
    return out;
  };
  const errorEl = h('p.field-error', { role: 'alert' });
  const fields = h('div.admin-form');
  const bar = saveBar({
    getPatch: () => {
      const next = edited();
      return JSON.stringify(next) === JSON.stringify(base) ? null : toPatch(next, base);
    },
    onSave: async (patch) => {
      const problem = validate?.(edited());
      if (problem) {
        errorEl.textContent = problem;
        throw new Error(problem);
      }
      errorEl.textContent = '';
      await app.saveMeta(patch);
      base = read();
      origin = base;
      draft = structuredClone(base);
      paint();
    },
    onDiscard: () => {
      origin = base;
      draft = structuredClone(base);
      errorEl.textContent = '';
      paint();
    },
  });
  const formEl = h('form.admin-form-wrap', {
    novalidate: true,
    onsubmit: (e) => {
      e.preventDefault();
      bar.submit();
    },
    oninput: () => bar.refresh(),
    onchange: () => bar.refresh(),
  }, fields, errorEl, bar.el);
  function paint() {
    fields.replaceChildren(...build(draft, () => bar.refresh(), paint));
    bar.refresh();
  }
  container.append(sectionHead(title, description), formEl);
  paint();
  const unguard = guardUnsaved(() => bar.refresh());
  // Another administrator may change these settings meanwhile.
  const onChange = (e) => {
    if (!e.detail?.kinds?.has('d')) return;
    const fresh = read();
    if (JSON.stringify(fresh) === JSON.stringify(base)) return;
    const clean = JSON.stringify(draft) === JSON.stringify(origin);
    base = fresh;
    if (clean) {
      origin = base;
      draft = structuredClone(base);
      paint();
    } else bar.refresh();
  };
  app.replica.addEventListener('change', onChange);
  return () => {
    unguard();
    app.replica.removeEventListener('change', onChange);
  };
}

/* ------------------------------------------------------------- General */

export function renderGeneral(container) {
  return form(container, {
    title: 'General',
    description: 'The basics of your help desk.',
    read: () => {
      const m = app.replica.meta || {};
      return { name: m.name || '', timezone: m.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone, autoCloseDays: m.autoCloseDays ?? 4, csat: !!m.csat?.enabled };
    },
    validate: (d) => (!d.name.trim() ? 'Give the help desk a name.' : null),
    toPatch: (d, b) => {
      const p = {};
      if (d.name !== b.name) p.name = d.name.trim();
      if (d.timezone !== b.timezone) p.timezone = d.timezone;
      if (d.autoCloseDays !== b.autoCloseDays) p.autoCloseDays = d.autoCloseDays;
      if (d.csat !== b.csat) p.csat = { enabled: d.csat };
      return p;
    },
    build: (d, refresh) => {
      const nameId = uid('name');
      const tzId = uid('tz');
      const daysId = uid('days');
      const zones = timeZones();
      const tz = selectField({
        id: tzId, value: d.timezone, label: 'Time zone',
        options: () => zones.map((z) => ({ value: z, label: z.replace(/_/g, ' ') })),
        onChange: (v) => { d.timezone = v; refresh(); },
      });
      const days = h(`input#${daysId}.input.input-narrow`, {
        type: 'number', min: 0, max: 28, step: 1, value: d.autoCloseDays, inputmode: 'numeric',
        oninput: (e) => {
          const n = Math.round(Number(e.target.value));
          d.autoCloseDays = Number.isFinite(n) ? Math.max(0, Math.min(28, n)) : 0;
        },
      });
      return [
        panel('Identity', null,
          settingRow({ id: nameId, label: 'Help desk name', description: 'Shown in this workspace.', control: h(`input#${nameId}.input`, { value: d.name, maxlength: 80, required: true, oninput: (e) => { d.name = e.target.value; } }) }),
          settingRow({ id: tzId, label: 'Time zone', description: 'Where your team works. Reports show days and hours in each viewer\'s own time zone.', control: tz })),
        panel('Tickets', null,
          settingRow({ id: daysId, label: 'Close solved tickets after', description: 'Solved tickets become closed and read-only after this many days. Customers who reply later start a follow-up. Use 0 to keep them solved.', control: h('div.inline-unit', days, h('span.muted', 'days')) }),
          settingRow({ label: 'Customer satisfaction', description: 'Ask requesters to rate solved tickets as good or bad in the help center.', control: toggle({ checked: d.csat, label: 'Customer satisfaction ratings', onChange: (v) => { d.csat = v; refresh(); } }) })),
      ];
    },
  });
}
