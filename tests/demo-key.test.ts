// `shrugbit demo` has a real door. The practice server used to start without the browser key, so the Check page
// ("Check Shrugbit yourself") showed a red FAIL, "Strangers are not let in", to the first person who tried it, and the FAIL was
// true: any program on this computer could open the practice pages. The check stays truthful; the demo now asks for the key and
// opens the browser through the key link. What must hold:
// 1. Without the key, the demo's page is refused (not served).
// 2. The key link sets the cookie and lands on the practice page; the page is then served.
// 3. With that cookie, the Check page's own strangers check reads PASS (every attempt refused), never merely "not tried".
import { describe, it, expect, afterAll } from 'vitest';
import { keepEnv, WALKTHROUGH_ENV } from './helpers/env.js';
import { startWalkthrough, type Walkthrough } from '../src/demo/walkthrough.js';
import { letBrowserInByLink } from './helpers/own-host-open.js';

let w: Walkthrough | undefined;
const restoreEnv = keepEnv(WALKTHROUGH_ENV); // startWalkthrough sets these on this process; put them back for the next file
afterAll(async () => { await w?.close(); restoreEnv(); });

describe('the demo asks for the browser key', () => {
  it('refuses a visitor without the key, opens with the key link, and the strangers check passes', async () => {
    w = await startWalkthrough();
    const bare = await fetch(w.url, { redirect: 'manual' });
    expect(bare.status, 'the page must not be served without the key').not.toBe(200);

    expect(w.openUrl).toContain('/open?k=');
    expect(w.url).not.toContain('k=');
    // The cookie is set on the demo's own host only; plain localhost, where the link starts, gets none.
    const { plain, own: opened, cookie } = await letBrowserInByLink(w.openUrl);
    const ownHost = /data-host="([0-9a-f]{32}\.localhost:\d+)"/.exec(plain.body)![1]; // the key is taken on the own host only
    const ownUrl = new URL(w.url); ownUrl.host = ownHost;
    expect(opened.status).toBe(200);
    expect(cookie.length).toBeGreaterThan(10);

    const page = await fetch(ownUrl, { headers: { Cookie: cookie } });
    expect(page.status).toBe(200);
    expect(await page.text()).toMatch(/Practice vault/);

    const origin = ownUrl.origin;
    const check = await fetch(`${origin}/api/selftest`, { method: 'POST', headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, body: '{}' });
    expect(check.status).toBe(200);
    const report = await check.json() as { results: Array<{ id: string; verdict: string; sentence: string }> };
    const strangers = report.results.find(c => c.id === 'strangers');
    expect(strangers?.verdict, strangers?.sentence).toBe('PASS');
  }, 120_000);
});

describe('the demo keeps one host, so the browser key cookie goes with every hop', () => {
  it('the practice page address and a shop\'s "prove it" redirect use the same host as the key link', async () => {
    const d = await startWalkthrough();
    try {
      // The key's cookie lives on the own host the key link ends on (taken only there), named by the plain link's page.
      const { plain } = await letBrowserInByLink(d.openUrl);
      const keyHost = /data-host="([0-9a-f]{32}\.localhost):\d+"/.exec(plain.body)![1];
      expect(new URL(d.url).hostname, 'the practice page address').toBe(keyHost);
      const shop = `http://127.0.0.1:${d.ports.shops[0]}`;
      const page = await (await fetch(`${shop}/`)).text();
      const i = /name="i" value="(\d+)"/.exec(page)?.[1] ?? '0';
      const r = await fetch(`${shop}/ask`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `i=${i}` });
      expect(r.status).toBe(303);
      expect(new URL(r.headers.get('location') ?? '').hostname, 'where the shop sends the person').toBe(keyHost);
    } finally { await d.close(); }
  }, 120_000);
});
