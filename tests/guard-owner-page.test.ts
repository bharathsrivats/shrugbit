// The Guard page's six loosening buttons take the owner (control 282, c982d73): on an encrypted vault without Touch ID the server wants the
// vault passphrase with the call. This file proves the page asks for it (once, per click, kept nowhere) and that the real server refuses a
// cookie alone and a wrong passphrase, for every one of the six routes. The browser cell clicks each real button in headless Chromium; it
// runs when SHRUGBIT_PLAYWRIGHT_CORE names a playwright-core directory (this repo does not depend on Playwright), otherwise it is skipped
// and says so.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { createUiServer } from '../src/server.js';
import { readLocalKey } from '../src/secure/local-key.js';
import { letBrowserIn } from './helpers/own-host-open.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem, chestNeedles } from '../src/chest/chest.js';
import { countGuesses, GUESS_BUDGET, guessingServers } from '../src/guard/guesses.js';
import { allowOnce, approvedEverywhere, approvedFor, guardPerTool, openPasses, recordHold } from '../src/guard/destinations.js';
import { createGrant } from '../src/connect/grants.js';
import { countRead, PROBE_K, probeHolds } from '../src/connect/probe.js';
import { KINDS } from '../src/context/doc.js';
import { SILOS } from '../src/context/silo.js';

const PASS = 'owner page test passphrase, long enough';
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const roots: string[] = []; const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
function raw(port: number, method: string, p: string, headers: Record<string, string>, body?: unknown): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { Host: `localhost:${port}`, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(data)) } : {}), ...headers } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
// Approvals cover every tool until the person keeps them per tool (the settings route, below), so a page approval lands on either list.
const approvedAnywhere = (root: string, v: string) => approvedFor(root, 'Mail owner').destinations.includes(v) || approvedEverywhere(root).destinations.includes(v);
const four = (i: number) => String(i).padStart(4, '0');
const call = (n: string) => ({ method: 'tools/call', params: { name: 'search_email', arguments: { query: `Is it ${n}?` } } });

/** An encrypted vault (no Touch ID: a test has no Secure Enclave) with every kind of hold the six buttons act on. */
function heldVault() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-owner-page-')); roots.push(root);
  encryptVault(root, { keychain: false, passphrase: PASS });
  addChestItem({ label: 'Card PIN', kind: 'id', value: '4821' }, root);
  const needles = chestNeedles(root);
  for (let i = 0; i <= GUESS_BUDGET[4].day; i++) countGuesses(root, 'Guess app', call(four(i)), needles);
  recordHold(root, { at: new Date().toISOString(), server: 'Mail owner', tool: 'send_email', destinations: ['first@example.org'] });
  recordHold(root, { at: new Date().toISOString(), server: 'Mail owner', tool: 'send_email', destinations: ['second@example.net'] });
  recordHold(root, { at: new Date().toISOString(), server: 'Mail owner', tool: 'send_email', destinations: ['third@example.com'] });
  const grants = ['Prober A', 'Prober B'].map(vendor => createGrant({ vendor, kinds: [...KINDS], shares: ['personal'], silos: [...SILOS], allowAnswers: true }, root).grant);
  for (const g of grants) for (let i = 0; i <= PROBE_K; i++) countRead(root, g.id, `Is my PIN ${four(i)}?`);
  return { root, grants };
}
async function serve(root: string) {
  const port = await freePort();
  const server = createUiServer({ port, mcpPort: port + 1, root, localAuth: true });
  servers.push(server); await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  const origin = `http://localhost:${port}`;
  const key = readLocalKey(root);
  const cookie = await letBrowserIn(port, root, '/guard'); // own host only (G4-1); plain localhost gets no cookie
  const post = (p: string, body: unknown) => raw(port, 'POST', p, { Cookie: cookie, Origin: origin, 'Sec-Fetch-Site': 'same-origin' }, body);
  return { port, origin, key, cookie, post, page: () => raw(port, 'GET', '/guard', { Cookie: cookie, Accept: 'text/html', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'none' }) };
}

describe('the Guard page asks for the passphrase and the server holds to it', () => {
  it('the page script sends the passphrase for all six routes (and the keep-blocked, cancel and remove buttons stay as they were)', async () => {
    const { root } = heldVault(); const s = await serve(root);
    const html = (await s.page()).text;
    expect(html).toContain('async function ownerApi(');
    for (const r of ['approve', 'allow-once', 'reset-guesses', 'settings', 'release-probe', 'allow-probe']) {
      expect(html, r).toContain(`ownerApi('/api/guard/${r}'`);
      expect(html, r).not.toMatch(new RegExp(`[^r]api\\('/api/guard/${r}'`));
    }
    for (const r of ['keep-blocked', 'cancel-once', 'remove']) expect(html, r).toContain(`api('/api/guard/${r}'`);
    // Nothing keeps it: the helper has no storage call and the field is a native prompt, not a page element.
    const fn = html.slice(html.indexOf('async function ownerApi('), html.indexOf('handlers[\'guard-approve\']'));
    expect(fn).not.toMatch(/localStorage|sessionStorage|document\.cookie|window\./);
    expect(fn).toContain("secret = ''");
  }, 120_000);

  it('each of the six routes: a cookie alone is refused, a wrong passphrase is refused, the right one acts; nothing changes until then', async () => {
    const { root, grants } = heldVault(); const s = await serve(root);
    const code = (g: string) => probeHolds(root).find(p => p.grant === g)!.code;
    const cases: Array<{ route: string; body: Record<string, unknown>; changed: () => boolean }> = [
      { route: '/api/guard/approve', body: { server: 'Mail owner', value: 'first@example.org' }, changed: () => approvedAnywhere(root, 'email:first@example.org') },
      { route: '/api/guard/approve', body: { server: 'Mail owner', value: 'second@example.net', everywhere: true }, changed: () => approvedAnywhere(root, 'email:second@example.net') },
      { route: '/api/guard/allow-once', body: { server: 'Mail owner', tool: 'send_email', value: 'third@example.com' }, changed: () => openPasses(root).length > 0 },
      { route: '/api/guard/reset-guesses', body: { server: 'Guess app' }, changed: () => guessingServers(root).length === 0 },
      { route: '/api/guard/settings', body: { perTool: true }, changed: () => guardPerTool(root) === true },
      { route: '/api/guard/release-probe', body: { grant: grants[0].id, code: code(grants[0].id) }, changed: () => !probeHolds(root).some(p => p.grant === grants[0].id) },
      { route: '/api/guard/allow-probe', body: { grant: grants[1].id, code: code(grants[1].id) }, changed: () => !probeHolds(root).some(p => p.grant === grants[1].id) },
    ];
    expect(guardPerTool(root)).toBe(false);
    for (const c of cases) {
      expect(c.changed(), `${c.route} before`).toBe(false);
      const none = await s.post(c.route, c.body);
      expect(none.status, `${c.route} cookie only`).toBe(400); expect(none.text).toMatch(/passphrase must be text/);
      const bad = await s.post(c.route, { ...c.body, secret: 'not the passphrase at all, wrong' });
      expect(bad.status, `${c.route} wrong`).toBe(401); expect(bad.text).toMatch(/does not open this vault/);
      expect(c.changed(), `${c.route} after refusals`).toBe(false);
      const ok = await s.post(c.route, { ...c.body, secret: PASS });
      expect(ok.status, `${c.route} right: ${ok.text}`).toBe(200);
      expect(c.changed(), `${c.route} after the right one`).toBe(true);
    }
  }, 300_000);
});

const PW = process.env.SHRUGBIT_PLAYWRIGHT_CORE;
describe.skipIf(!PW)('the Guard page in headless Chromium: every button, clicked for real (set SHRUGBIT_PLAYWRIGHT_CORE)', () => {
  it('right passphrase acts, wrong one is refused with the page unchanged, cancel changes nothing, and nothing is stored', async () => {
    const { chromium } = createRequire(import.meta.url)(PW!);
    const { root, grants } = heldVault(); const s = await serve(root);
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await (await browser.newContext()).newPage();
      let answer: string | null = PASS; const asked: string[] = [];
      page.on('dialog', async (d: { type(): string; message(): string; accept(t?: string): Promise<void>; dismiss(): Promise<void> }) => { asked.push(d.type() + ':' + d.message()); if (d.type() === 'prompt' && answer !== null) await d.accept(answer); else await d.dismiss(); });
      await page.goto(`${s.origin}/open?k=${s.key}&next=%2Fguard`);
      const back = async () => { await page.goto(`${s.origin}/guard`); };
      const click = async (sel: string, ans: string | null) => { answer = ans; asked.length = 0;
        // A button the simple view folds away is clicked in the advanced view, where a person who wants it finds it.
        const el = page.locator(sel).first();
        if (!await el.isVisible()) await page.evaluate(() => document.documentElement.classList.toggle('adv'));
        await el.click(); await page.waitForTimeout(1500); };
      const stored = async () => page.evaluate(() => JSON.stringify([localStorage, sessionStorage, document.cookie]));
      const code = (g: string) => probeHolds(root).find(p => p.grant === g)!.code;
      // Approve this address: wrong, then cancelled, then right.
      const approve = 'button[data-action="guard-approve"][data-value="first%40example.org"]';
      await back(); await click(approve, 'wrong passphrase of enough length'); expect(asked.length).toBe(1); expect(asked[0]).toMatch(/^prompt:Your vault passphrase/);
      expect(approvedAnywhere(root, 'email:first@example.org')).toBe(false);
      await back(); await click(approve, null); expect(approvedAnywhere(root, 'email:first@example.org')).toBe(false);
      await back(); await click(approve, PASS); expect(approvedAnywhere(root, 'email:first@example.org')).toBe(true);
      // Always allow this address (approve everywhere).
      await back(); await click('button[data-action="guard-approve-everywhere"][data-value="second%40example.net"]', PASS);
      expect(approvedAnywhere(root, 'email:second@example.net')).toBe(true);
      // Allow once.
      await back(); await click('button[data-action="guard-allow-once"][data-value="third%40example.com"]', 'wrong passphrase of enough length'); expect(openPasses(root).length).toBe(0);
      await back(); await click('button[data-action="guard-allow-once"][data-value="third%40example.com"]', PASS); expect(openPasses(root).length).toBe(1);
      // Reset guesses.
      await back(); await click('button[data-action="guard-reset-guesses"]', 'wrong passphrase of enough length'); expect(guessingServers(root).length).toBe(1);
      await back(); await click('button[data-action="guard-reset-guesses"]', PASS); expect(guessingServers(root).length).toBe(0);
      // The settings checkbox.
      await back(); await click('[data-guard-per-tool]', PASS); expect(guardPerTool(root)).toBe(true);
      // Release and allow a held question.
      await back(); await click(`button[data-action="guard-release-probe"][data-grant="${grants[0].id}"]`, 'wrong passphrase of enough length'); expect(probeHolds(root).some(p => p.grant === grants[0].id)).toBe(true);
      await back(); await click(`button[data-action="guard-release-probe"][data-grant="${grants[0].id}"]`, PASS); expect(probeHolds(root).some(p => p.grant === grants[0].id)).toBe(false);
      expect(code(grants[1].id)).toBeTruthy();
      await back(); await click(`button[data-action="guard-allow-probe"][data-grant="${grants[1].id}"]`, PASS); expect(probeHolds(root).some(p => p.grant === grants[1].id)).toBe(false);
      await back(); expect(await stored()).not.toContain(PASS); expect(await page.content()).not.toContain(PASS);
    } finally { await browser.close(); }
  }, 300_000);
});
