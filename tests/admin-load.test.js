/** A project settings section with an unavailable module. */
import { describe, it, expect, vi } from 'vitest';
import { app } from '../src/app.js';

vi.mock('../src/views/admin-rules.js', () => {
  throw new TypeError('Failed to fetch dynamically imported module');
});

describe('admin sections', () => {
  it('explains that Views could not be loaded and offers a return to Home', async () => {
    const r = new EventTarget();
    Object.assign(r, { meta: { name: 'Acme' }, members: {}, cfg: {}, me: { uuid: 'u1', role: 'owner' }, isAdmin: () => true });
    app.replica = r;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { mount } = await import('../src/views/admin.js');
    const main = document.createElement('main');
    document.body.append(main);
    mount(main, { sub: 'views', route: { path: ['admin', 'views'] } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(main.textContent).toContain('Views could not be loaded');
    expect(main.textContent).not.toContain('still being built');
    expect([...main.querySelectorAll('button')].some((b) => b.textContent === 'Back to Home')).toBe(true);
  });
});
