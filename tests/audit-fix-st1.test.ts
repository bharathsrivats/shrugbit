// Audit 2026-11-19, ST-1: on a server, the sign-in and panic pages (served to anyone, with no session) carried the status line of the open
// vault: "Today: N reads by <app names>", what waits, and the seal. A stranger learned which apps read the vault today. Pages served without a
// session now say nothing about the vault; the owner, signed in, still sees the line. Made-up names in a temporary vault.
import { describe, it, expect, afterAll } from 'vitest';
import { appendAccess } from '../src/connect/ledger.js';
import { cleanup, hosted, req, signIn } from './helpers/fix-hosted.js';

afterAll(cleanup);

describe('ST-1: a stranger on a hosted vault\'s open pages', () => {
  it('learns nothing about which apps read the vault today; the signed-in owner still sees it', async () => {
    const { root, port } = await hosted('st1');
    const owner = await signIn(port);
    expect(owner.status).toBe(200);
    appendAccess({ grantId: null, vendor: 'Bright Fern Legal Assistant', surface: 'mcp-http', action: 'search', ids: [], bytes: 120, outcome: 'ok' }, root);
    for (const p of ['/login', '/panic', '/login?next=%2Fme', '/no-such-page.md']) {
      for (const cookie of [undefined, 'shrugbit_session=' + 'A'.repeat(43)]) {
        const r = await req(port, 'GET', p, { cookie, headers: { Accept: 'text/html' } });
        expect(r.text, `${p} ${cookie ? 'with a made-up session' : 'with no session'}`).not.toContain('Bright Fern');
        expect(r.text, p).not.toMatch(/Today: \d+ reads?|Nothing has left this device today|apps? ask for more|questions? waits? for you/);
      }
    }
    const me = await req(port, 'GET', '/me', { cookie: owner.cookie, headers: { Accept: 'text/html' } });
    expect(me.status).toBe(200);
    expect(me.text, 'the owner still sees the line').toContain('Bright Fern');
    const loginOwner = await req(port, 'GET', '/login', { cookie: owner.cookie, headers: { Accept: 'text/html' } });
    expect(loginOwner.text, 'the owner, signed in, sees it on the sign-in page too').toContain('Bright Fern');
  }, 60_000);
});
