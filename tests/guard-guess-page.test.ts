// The person's side of the guess budget (src/guard/guesses.ts): the Guard page says which app is held and has the one button that lets it
// continue, every page's status line says an app is held, and only the person's own request (browser key, same site, POST) resets it.
import { describe, it, expect, beforeEach, afterEach, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { createUiServer } from '../src/server.js';
import { letBrowserIn } from './helpers/own-host-open.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem, chestNeedles } from '../src/chest/chest.js';
import type { Needle } from '../src/chest/match.js';
import { countGuesses, GUESS_BUDGET, guessingServers, resetGuesses } from '../src/guard/guesses.js';
import { guessingHeld } from '../src/guard/guard-checks.js';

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
const call = (n: string) => ({ method: 'tools/call', params: { name: 'search_email', arguments: { query: `Is it ${n}?` } } });
const four = (i: number) => String(i).padStart(4, '0');
function heldVault(server: string, encrypted = true): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-guess-page-')); roots.push(root);
  let needles: Needle[];
  if (encrypted) { encryptVault(root, { keychain: false, passphrase: 'guess page test passphrase, long enough' }); addChestItem({ label: 'Card PIN', kind: 'id', value: '4821' }, root); needles = chestNeedles(root); }
  else needles = [{ item: 'Card PIN', kind: 'id', digits: { value: '4821', exact: true } } as Needle];   // a plain vault holds no Iron Chest: the needle is built by hand
  for (let i = 0; i <= GUESS_BUDGET[4].day; i++) countGuesses(root, server, call(four(i)), needles);
  return root;
}

describe('the Guard page and the status line', () => {
  let root: string; let port: number; let cookie: string; let origin: string;
  const HOSTILE = 'Mail <img src=x onerror=alert(1)>';
  // A fresh held vault and server for every test: the last test resets the hold, so a shared one would leave the others nothing to see.
  beforeEach(async () => {
    root = heldVault(HOSTILE);
    port = await freePort();
    const server = createUiServer({ port, mcpPort: port + 1, root, localAuth: true });
    servers.push(server); await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    origin = `http://localhost:${port}`;
    cookie = await letBrowserIn(port, root, '/guard'); // own host only (G4-1); plain localhost gets no cookie
  });
  afterEach(async () => { const s = servers.pop(); await new Promise<void>(r => s ? s.close(() => r()) : r()); });
  const get = (p: string) => raw(port, 'GET', p, { Cookie: cookie, Accept: 'text/html', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'none' });
  // The reset takes the owner (control 282): the vault passphrase, sent as the Guard page will send it.
  const post = (headers: Record<string, string>, body: unknown) => raw(port, 'POST', '/api/guard/reset-guesses', headers, { ...(body as object), secret: 'guess page test passphrase, long enough' });

  it('the Guard page names the held app, inert, with the one button', async () => {
    const html = (await get('/guard')).text;
    expect(html).toContain('id="guessing"');
    expect(html).toContain('Looks like guessing');
    expect(html).toContain('data-action="guard-reset-guesses"');
    expect(html).not.toContain('<img src=x');                      // a hostile server name is shown as text
    expect(html).toMatch(/Nothing was sent/);
  });
  it('the message a held app gets names a control that is on this page, by its label as rendered', async () => {
    const html = (await get('/guard')).text;
    const labels = [...html.matchAll(/data-action="guard-reset-guesses"[^>]*>([^<]+)<\/button>/g)].map(m => m[1].trim());
    expect(labels.length).toBeGreaterThan(0);
    const told = guessingHeld('Mail');
    expect(labels.some(l => told.includes(`"${l}"`)), `${told} / ${labels.join(', ')}`).toBe(true);
    expect(told).not.toMatch(/"Reset"/);
  });
  it('every page says an app looks like it is guessing, with a link to the Guard page', async () => {
    const html = (await get('/')).text;
    expect(html).toMatch(/<a class="waiting" href="\/guard">1 app looks like it is guessing<\/a>/);
  });
  it('the reset is refused without the browser key, from another site, and as a GET; nothing is cleared by any of them', async () => {
    const body = { server: HOSTILE };
    expect((await post({ Origin: origin }, body)).status).toBe(401);
    expect((await post({ Cookie: cookie, Origin: 'http://evil.example' }, body)).status).toBe(403);
    expect((await post({ Cookie: cookie }, body)).status).toBe(403);
    expect((await post({ Cookie: cookie, Origin: origin, 'Sec-Fetch-Site': 'cross-site' }, body)).status).toBe(403);
    expect((await raw(port, 'GET', `/api/guard/reset-guesses?server=${encodeURIComponent(HOSTILE)}`, { Cookie: cookie })).status).toBe(404);
    expect(guessingServers(root).map(g => g.server)).toEqual([HOSTILE]);
  });
  it('the person\'s own request clears the hold, the card and the status line', async () => {
    const r = await post({ Cookie: cookie, Origin: origin, 'Sec-Fetch-Site': 'same-origin' }, { server: HOSTILE });
    expect(r.status).toBe(200);
    expect(guessingServers(root)).toEqual([]);
    const after = (await get('/guard')).text;
    expect(after).not.toContain('id="guessing"');
    expect((await get('/')).text).not.toContain('guessing</a>');
    // the reset stays visible for 7 days, with where it came from, and the server name still shown as text
    expect(after).toContain('id="guess-resets"');
    expect(after).toMatch(/guess budget reset for <b>Mail &lt;img/);
    expect(after).toContain('(from this page)');
  });
});

describe('the command', () => {
  it('shrugbit guard reset-guesses lists what is held, and refuses to clear it from a program with no terminal (an app\'s shell tool), even with the name piped in', () => {
    const root = heldVault('Mail', false);
    const run = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', path.resolve('src/index.ts'), 'guard', ...args], { encoding: 'utf8', env: { ...process.env, SHRUGBIT_HOME: root }, input: 'Mail\n', timeout: 60_000 });
    const list = run('reset-guesses');
    expect(list.stdout).toContain('held for guessing: Mail');
    expect(guessingServers(root).map(g => g.server)).toEqual(['Mail']);
    const refused = run('reset-guesses', '--name', 'Mail');
    expect(refused.status).toBe(1);
    expect(refused.stderr).toMatch(/person at the keyboard/);
    expect(guessingServers(root).map(g => g.server)).toEqual(['Mail']);
    expect(run('reset-guesses').stdout).toContain('held for guessing: Mail');
    // the person's own reset (the typed-name path at a terminal is in tests/guard-guess-oracle.test.ts) still clears it
    resetGuesses(root, 'Mail', 'command', 'typed-name');
    expect(run('reset-guesses').stdout).toContain('No app is held for guessing.');
  });
});
