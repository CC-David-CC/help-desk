import './admin.css';
import { h, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openMenu } from '../ui/popover.js';
import { emptyState, spinner } from '../ui/components.js';
import { go } from '../ui/router.js';
import { app } from '../app.js';

const SECTIONS = [
  { id: 'views', label: 'Views', icon: 'layout-list' },
  { id: 'locations', label: 'Locations', icon: 'building' },
  { id: 'macros', label: 'Macros', icon: 'zap' },
];

export function mount(main, ctx) {
  if (!app.isAdmin) {
    main.append(h('div.page', h('div.page-inner', emptyState({
      glyph: 'shield',
      title: 'Only administrators can change settings',
      text: 'Ask an administrator of this help desk if something needs to change.',
      action: h('button.btn', { type: 'button', onclick: () => go('/home') }, 'Back to Home'),
    }))));
    return null;
  }
  const current = SECTIONS.find((section) => section.id === ctx.sub) || SECTIONS[0];
  if (!ctx.sub) history.replaceState(null, '', `#/admin/${current.id}`);

  const nav = h('nav.side-nav.admin-nav', { 'aria-label': 'Desk settings' },
    h('div.side-nav-head', h('h2', 'Desk settings')),
    SECTIONS.map((s) => h('a.side-link', { href: `#/admin/${s.id}`, 'aria-current': s.id === current.id ? 'page' : undefined }, icon(s.icon, { size: 16 }), h('span.ellipsis', s.label))));

  const picker = h('button.select-btn.admin-picker', {
    type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': `Admin section: ${current.label}`,
    onclick: () => openMenu(picker, SECTIONS.map((s) => ({
      label: s.label, icon: s.icon, checked: s.id === current.id, run: () => go(`/admin/${s.id}`),
    })), { label: 'Desk settings' }),
  }, icon(current.icon, { size: 16 }), h('span.value', current.label), icon('chevron-down', { size: 16 }));

  const body = h('div.admin-body', { 'aria-labelledby': 'admin-title' });
  const scroller = h('section.admin-main', h('div.admin-mobile-bar', picker), body);
  main.append(h('div.split-page.admin', nav, scroller));
  document.title = `${current.label} - Desk settings - Help Desk`;

  let cleanup = null;
  let gone = false;
  body.append(h('div.admin-loading', spinner('Loading')));
  (async () => {
    try {
      const { renderSection } = await import('./admin-rules.js');
      if (gone) return;
      clear(body);
      cleanup = renderSection(body, { section: current.id, route: ctx.route }) || null;
    } catch (error) {
      if (gone) return;
      console.error(error);
      clear(body);
      body.append(emptyState({
        glyph: 'triangle-alert', title: `${current.label} could not be loaded`,
        action: h('button.btn', { type: 'button', onclick: () => go('/home') }, 'Back to Home'),
      }));
    }
  })();

  return () => {
    gone = true;
    document.title = 'Help Desk';
    if (typeof cleanup === 'function') cleanup();
  };
}
