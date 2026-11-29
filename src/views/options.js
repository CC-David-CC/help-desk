/** Option lists for the select fields used across ticket screens. */
import { h } from '../ui/dom.js';
import { avatar, statusBadge } from '../ui/components.js';
import { STATUS_LABEL, SUBMIT_STATUSES, PRIORITIES, PRIORITY_LABEL, TYPES, TYPE_LABEL } from '../shared/model.js';
import { app } from '../app.js';

export function statusOptions(list = SUBMIT_STATUSES) {
  return list.map((s) => ({ value: s, label: STATUS_LABEL[s], icon: statusBadge(s, { compact: true }) }));
}

export function priorityOptions() {
  return [{ value: null, label: '-' }, ...PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABEL[p] }))];
}

export function typeOptions() {
  return [{ value: null, label: '-' }, ...TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] }))];
}

export function groupOptions() {
  return [{ value: null, label: '-' }, ...(app.replica.cfg.groups || []).map((g) => ({ value: g.id, label: g.name }))];
}

export function ticketLocationOptions(current = null) {
  const locations = (app.replica.cfg.groups || []).filter((location) => !location.archived || location.id === current);
  return [{ value: null, label: 'No location' }, ...locations.map((location) => ({
    value: location.id, label: location.name, desc: location.timeZone,
  }))];
}

export function ticketAssigneeOptions() {
  return [{ value: null, label: 'Unassigned' }, ...agentOptions()];
}

export function agentOptions() {
  return app.replica.agents().map((a) => ({ value: a.uuid, label: a.name, keywords: a.username, icon: avatar(a.name, { size: 'sm', agent: true }) }));
}

export function userOption(u) {
  return { value: u.id, label: u.name, desc: u.email || '', keywords: u.email || '', icon: avatar(u.name, { size: 'sm' }) };
}

export function fieldValueLabel(def, v) {
  if (v === undefined || v === null || v === '') return '';
  if (def.type === 'dropdown') return def.options?.find((o) => o.value === v)?.label || v;
  if (def.type === 'checkbox') return v ? 'Yes' : 'No';
  return String(v);
}

export { h };
