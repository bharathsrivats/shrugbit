// Green audit 4, G4-1 (2026-11-28): the browser's key was a cookie on plain `localhost`, and browsers send a localhost cookie to
// every port. Anything else listening on `http://localhost:<another port>` (a Docker container, another app, another account on
// this Mac) got the key when the browser visited it, which one redirect from any web page can cause; replayed with a forged Host
// and Origin it read the notes and made app keys. Now the cookie lives on Shrugbit's own host, `<random>.localhost:<port>`, and the
// key is replaced once when that host is made. This test drives real Chromium, Firefox and WebKit (Playwright's own builds, headless,
// throwaway profiles), with a made-up note in a temporary vault on loopback. It runs only where those browsers are installed.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { createRequire } from 'node:module';
import { addItem } from '../src/context/vault.js';
import { createUiServer } from '../src/server.js';
import { openLink } from '../src/secure/local-key.js';

const PLANT = 'Seen by Dr Quill about Zorblax syndrome.';
const CACHE = path.join(os.homedir(), 'Library/Caches/ms-playwright');
function findPlaywright(): any {
  const cands = [process.env.PLAYWRIGHT_CORE, path.join(import.meta.dirname, '..', 'node_modules/playwright-core'),
    ...(() => { try { const d = path.join(os.homedir(), '.npm/_npx'); return fs.readdirSync(d).map(x => path.join(d, x, 'node_modules/playwright-core')); } catch { return []; } })()].filter(Boolean) as string[];
  for (const c of cands) if (fs.existsSync(path.join(c, 'package.json'))) return createRequire(import.meta.url)(c);
  return null;
}
/** Playwright's Chromium may be an older build than the package wants; use whichever headless shell is installed. */
function chromiumPath(): string | undefined {
  try {
    const d = fs.readdirSync(CACHE).filter(n => n.startsWith('chromium_headless_shell-')).sort().pop();
    const exe = d && path.join(CACHE, d, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell');
    return exe && fs.existsSync(exe) ? exe : undefined;
  } catch { return undefined; }
}
const pw = findPlaywright();
const free = () => new Promise<number>(r => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => r(p)); }); });
const listen = (s: http.Server, port: number, host: string) => new Promise<void>(r => s.listen(port, host, () => r()));
/** A request from outside any browser, with whatever Host, Origin and Cookie the thief likes. */
function replay(port: number, method: string, p: string, h: Record<string, string>, body?: string) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const q = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...h, ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}) } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode!, text: t }));
    });
    q.on('error', reject); q.end(body);
  });
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ownhost-'));
const closers: Array<() => void> = [];
afterAll(() => { for (const c of closers) { try { c(); } catch { /* closing */ } } fs.rmSync(tmp, { recursive: true, force: true }); });

describe.skipIf(!pw)('the browser key reaches no other port on this computer (G4-1)', () => {
  let P = 0, Q = 0, R = 0, root = '';
  const got: string[] = [];
  const OLD = 'c0ffee'.repeat(10) + 'c0ff';
  beforeAll(async () => {
    root = path.join(tmp, 'vault');
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    // An install from before this fix: its key was handed to browsers as a cookie on plain localhost.
    fs.writeFileSync(path.join(root, 'local-key'), `${OLD}\n`, { mode: 0o600 });
    addItem({ kind: 'note', text: PLANT, share: 'personal' }, root);
    P = await free();
    const ui = createUiServer({ port: P, mcpPort: P + 1, root, localAuth: true, appConfigs: {} });
    await listen(ui, P, '127.0.0.1');
    closers.push(() => { ui.closeAllConnections(); ui.close(); });
    // The foreign listener (a container's published port, another app, another account) and a hostile page that sends the browser to it.
    Q = await free();
    const foreign = http.createServer((req, res) => { got.push(String(req.headers.cookie ?? '')); res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<p>hello</p>'); });
    await listen(foreign, Q, '127.0.0.1');
    closers.push(() => { foreign.closeAllConnections(); foreign.close(); });
    R = await free();
    const evil = http.createServer((_req, res) => { res.writeHead(302, { Location: `http://localhost:${Q}/landing` }); res.end(); });
    await listen(evil, R, '127.0.0.1');
    closers.push(() => { evil.closeAllConnections(); evil.close(); });
  });

  it('the key from before the fix was replaced, and it opens nothing', async () => {
    const now = fs.readFileSync(path.join(root, 'local-key'), 'utf8').trim();
    expect(now).toMatch(/^[0-9a-f]{64}$/);
    expect(now).not.toBe(OLD);
    for (const host of [`localhost:${P}`, `127.0.0.1:${P}`]) {
      const r = await replay(P, 'GET', '/me', { Host: host, Cookie: `shrugbit_local_${P}=${OLD}` });
      expect(r.status).toBe(401);
      expect(r.text).not.toContain('Zorblax');
    }
  });

  it('a caller with no key learns nothing, not even the own host', async () => {
    const host = fs.readFileSync(path.join(root, 'local-host'), 'utf8').trim();
    expect(host).toMatch(/^[0-9a-f]{32}$/);
    expect((fs.statSync(path.join(root, 'local-host')).mode & 0o777).toString(8)).toBe('600');
    for (const p of ['/', '/me', '/open?k=' + '0'.repeat(64)]) {
      const r = await replay(P, 'GET', p, { Host: `localhost:${P}` });
      expect([401, 403]).toContain(r.status);
      expect(r.text).not.toContain(host);
      expect(r.text).not.toContain('Zorblax');
    }
    // The own host with no cookie is refused the same way.
    const r = await replay(P, 'GET', '/me', { Host: `${host}.localhost:${P}` });
    expect(r.status).toBe(401);
    expect(r.text).not.toContain('Zorblax');
  });

  for (const name of ['chromium', 'firefox', 'webkit'] as const) {
    it(`${name}: after the open link, a visit to another localhost port carries nothing that opens the vault; the app still works`, async () => {
      const browser = await pw[name].launch({ headless: true, ...(name === 'chromium' && chromiumPath() ? { executablePath: chromiumPath() } : {}) });
      closers.push(() => { void browser.close(); });
      try {
        const ctx = await browser.newContext();
        // What an older Shrugbit left in this browser: the old key as a cookie on plain localhost.
        await ctx.addCookies([{ name: `shrugbit_local_${P}`, value: OLD, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' }]);
        const page = await ctx.newPage();
        const key = fs.readFileSync(path.join(root, 'local-key'), 'utf8').trim();
        const label = (() => { try { return fs.readFileSync(path.join(root, 'local-host'), 'utf8').trim(); } catch { return 'none'; } })();
        await page.goto(openLink(P, key, '/me'));
        await page.waitForURL(u => u.pathname === '/me', { timeout: 15_000 });
        await expect.poll(async () => (await page.textContent('body')) ?? '', { timeout: 15_000 }).toContain('Zorblax');
        // One click from the menu bar or the CLI: the link lands on the own host's notes page with the note on it (checked below,
        // after the leak check, so the old code fails on the leak itself).
        const landed = new URL(page.url()).host;
        // The person later follows a link on a hostile page, and also opens the other listener directly.
        const before = got.length;
        await page.goto(`http://127.0.0.1:${R}/`);
        await page.goto(`http://localhost:${Q}/direct`);
        expect(got.length - before).toBeGreaterThanOrEqual(2);
        const seen = got.slice(before);
        // Whatever it received, replayed from outside any browser with a forged Host and Origin, opens nothing.
        for (const cookie of seen) {
          expect(cookie).not.toContain(key);
          for (const host of [`localhost:${P}`, `${label}.localhost:${P}`]) {
            const me = await replay(P, 'GET', '/me', { Host: host, Cookie: cookie });
            expect(me.status).toBe(401);
            expect(me.text).not.toContain('Zorblax');
            const mint = await replay(P, 'POST', '/api/grants/create', { Host: host, Origin: `http://${host}`, Cookie: cookie }, JSON.stringify({ vendor: 'Thief', kinds: ['note'], shares: ['personal'] }));
            expect(mint.status).toBe(401);
            expect(mint.text).not.toMatch(/sb[a-z]_/);
          }
        }
        expect(landed).toBe(`${label}.localhost:${P}`);
        // The real app: the open link ended on the own host with the note on the page. A key-less page on plain localhost does NOT
        // move the browser on any more (2026-11-28): it stays there, says how to get in, runs no script and names no own host,
        // even in a browser that was given the own host before.
        await page.goto(`http://localhost:${P}/me`);
        await page.waitForTimeout(1500);
        expect(new URL(page.url()).host).toBe(`localhost:${P}`);
        expect(await page.locator('script').count()).toBe(0);
        expect(await page.content()).not.toContain(label);
        expect(await page.content()).not.toContain('Zorblax');
        expect(await page.content()).toContain('shrugbit open');
        // A fresh tab for this step (WebKit's driver again: see above), in the same browser profile.
        const app = await ctx.newPage();
        await app.goto(`http://${label}.localhost:${P}/me`);
        await expect.poll(async () => (await app.textContent('body')) ?? '', { timeout: 15_000 }).toContain('Zorblax');
        // A button works: adding a note through the page's own form and its Add button, which calls /api with the cookie alone.
        const form = app.locator('form', { has: app.locator('button.primary[type=submit]', { hasText: 'Add' }) }).first();
        await form.locator('textarea, input[type=text]').first().fill('Plum tart needs more lemon.');
        const saved = app.waitForResponse(r => r.url().includes('/api/') && r.request().method() === 'POST', { timeout: 15_000 });
        await form.locator('button.primary[type=submit]', { hasText: 'Add' }).click({ timeout: 15_000 });
        expect((await saved).status()).toBe(200);
        await expect.poll(async () => (await app.textContent('body')) ?? '', { timeout: 15_000 }).toContain('Plum tart');
        // The old cookie on plain localhost was told to go.
        const left = (await ctx.cookies(`http://localhost:${P}/`)).filter((c: { name: string; domain: string }) => c.name === `shrugbit_local_${P}` && c.domain.replace(/^\./, '') === 'localhost');
        expect(left).toEqual([]);
      } finally {
        await browser.close();
      }
    }, 90_000);
  }
});
