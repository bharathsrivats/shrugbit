// Start's live strip (ledger item Q1, 2026-11-21, src/ui/live-strip.ts): each app read shows on Start as it happens, with the
// app's name, what it asked for in the Apps page's words, and the outcome. Graded on what the person and a stranger would do:
// the route answers only the owner's own page (browser key, own Origin), a read and a refusal both appear within one poll
// interval, a locked-area refusal and an Iron Chest refusal show as refusals with nothing of the note or the value in them,
// the phone's public entry does not serve the route, and Start carries the strip.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { SUBS } from '../src/context/silo.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { appendAccess } from '../src/connect/ledger.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { Codes } from '../src/connect/oauth.js';
import { Sessions, TrustedDevices } from '../src/secure/session.js';
import { ConnectionWindow } from '../src/phone/window.js';
import { createPublicEntry } from '../src/phone/public-entry.js';
import { createUiServer } from '../src/server.js';
import { readLocalKey, localCookieName } from '../src/secure/local-key.js';
import { LIVE_STRIP_POLL_MS } from '../src/ui/live-strip.js';

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
// Every test builds its own vault and its own server (below), so no test depends on a log another one left behind.
let root = '';
const PAINT = 'I paint watercolour harbours on weekends near Quillhaven.';
const KNEE = 'My physiotherapist Dr Brindlemoss suggested stretching for my knee.';
const CHEST_VALUE = 'ZX-4471-QUOLL';
let ui: http.Server;
let port = 0;
let origin = '';
let cookie = '';
let servers: http.Server[] = [];

const post = (p: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const owner = (p: string, body: unknown) => post(p, body, { Origin: origin, Cookie: cookie });

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-live-strip-'));
  servers = [];
  resetRateLimits();
  addItem({ kind: 'note', text: PAINT, title: 'Weekend painting', share: 'personal' }, root);
  addItem({ kind: 'note', text: KNEE, share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) {
    if (s.text === PAINT) recordUser(root, a.file.id, s.key, { silo: 'interests', sub: SUBS.interests[0] });
    if (s.text === KNEE) recordUser(root, a.file.id, s.key, { silo: 'health', sub: SUBS.health[0] });
  }
  port = await freePort();
  ui = createUiServer({ port, mcpPort: await freePort(), root, localAuth: true });
  servers.push(ui);
  await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
  origin = `http://localhost:${port}`;
  cookie = `${localCookieName(port)}=${readLocalKey(root)}`;
});
afterEach(() => { for (const s of servers) s.close(); fs.rmSync(root, { recursive: true, force: true }); });

const planner = () => {
  const g = loadGrants(root).find(x => x.vendor === 'Planner' && !x.revoked) ?? createGrant({ vendor: 'Planner', kinds: ['note', 'about'], shares: ['personal'], silos: ['interests', 'style'], days: 30 }, root).grant;
  return loadGrants(root).find(x => x.id === g.id)!;
};
const call = (name: string, args: Record<string, unknown>) =>
  handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { grant: planner(), root, surface: 'mcp-http' });

describe('the live strip route answers the owner only', () => {
  it('refuses a caller without the browser key, even with the right Origin', async () => {
    const r = await post('/api/live/apps', {}, { Origin: origin });
    expect(r.status).toBe(401);
    expect(await r.text()).not.toContain('Planner');
  });
  it('refuses another site, and a request with no Origin, even with the key', async () => {
    expect((await post('/api/live/apps', {}, { Origin: 'https://evil.example', Cookie: cookie })).status).toBe(403);
    expect((await post('/api/live/apps', {}, { Cookie: cookie })).status).toBe(403);
  });
  it('is not a GET address (no link or image can ask it)', async () => {
    const r = await fetch(`${origin}/api/live/apps`, { headers: { Cookie: cookie } });
    expect(r.status).not.toBe(200);
  });
});

describe('a read and a refusal reach the strip within one poll interval', () => {
  it('shows the allowed read and the refused reach, newest first, in the Apps page words', async () => {
    const before = await owner('/api/live/apps', {});
    expect(before.status).toBe(200);
    const b = await before.json();
    expect(b.events).toEqual([]);

    await call('search', { query: 'watercolour' });
    await call('request_access', { areas: ['health'], reason: 'plan your week' });
    // The strip's part: from the refused call being logged to the route answering with it. (The app's own calls are not
    // timed here: a cold first search builds the index and takes seconds on a busy machine. The browser run times the whole way.)
    const t0 = performance.now();
    const r = await owner('/api/live/apps', { v: b.v });
    const j = await r.json();
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(LIVE_STRIP_POLL_MS);
    expect(j.events.length).toBe(2);
    const [refusal, read] = j.events;
    expect(read).toMatchObject({ app: 'Planner', ok: true, refused: false, result: 'Allowed' });
    expect(read.sentence).toContain('Weekend painting');
    expect(refusal).toMatchObject({ app: 'Planner', ok: false, refused: true, result: 'Refused' });
    expect(refusal.sentence).toBe('Planner asked for an area that only you can open. Refused.');
    // A note's title, as /me shows it, but never a word of its text.
    expect(JSON.stringify(j)).not.toContain('Quillhaven');
    expect(JSON.stringify(j)).not.toContain('Brindlemoss');

    // Nothing new: the answer is only "same", with nothing in it.
    const again = await (await owner('/api/live/apps', { v: j.v })).json();
    expect(again).toEqual({ same: true });
  });
});

describe('locked-area and Iron Chest refusals carry no content', () => {
  it('a reach for health and a chest-withheld read show as refusals, with nothing of the note or the value', async () => {
    await call('request_access', { areas: ['health'], reason: `I want ${KNEE}` });
    // The line exactly as the MCP gate writes it when the Iron Chest check withholds a reply (src/connect/mcp.ts).
    const g = planner();
    appendAccess({ grantId: g.id, vendor: g.vendor, surface: 'mcp-http', action: 'get_context', ids: [], bytes: 0, outcome: 'denied', detail: `withheld by the Iron Chest check ${CHEST_VALUE}` }, root);
    const j = await (await owner('/api/live/apps', {})).json();
    const [chest, locked] = j.events;
    expect(chest).toMatchObject({ refused: true, result: 'Refused', sentence: 'Planner tried to read what it is allowed to read. Refused.' });
    expect(locked).toMatchObject({ refused: true, result: 'Refused', sentence: 'Planner asked for an area that only you can open. Refused.' });
    const all = JSON.stringify(j);
    expect(all).not.toContain(CHEST_VALUE);
    expect(all).not.toContain('Brindlemoss');
    expect(all).not.toContain('detail');
  });
  it('holds at most five lines, and never your own downloads or Guard lines', async () => {
    appendAccess({ grantId: null, vendor: 'you', surface: 'export', action: 'export', ids: [], bytes: 10, outcome: 'ok' }, root);
    appendAccess({ grantId: null, vendor: 'Guard', surface: 'guard', action: 'send', ids: [], bytes: 0, outcome: 'denied' }, root);
    for (let i = 0; i < 6; i++) await call('search', { query: 'watercolour' });
    const j = await (await owner('/api/live/apps', {})).json();
    expect(j.events.length).toBe(5);
    expect(j.events.every((e: { app: string }) => e.app === 'Planner')).toBe(true);
  });
});

describe('an ask that waits for the person is never shown as allowed (2026-11-21 review)', () => {
  it('a request for an area the person may open reads "Waiting for you", amber, not Allowed', async () => {
    await call('request_access', { areas: ['work'], reason: 'plan your meetings', days: 30 });
    const j = await (await owner('/api/live/apps', {})).json();
    expect(j.events[0]).toMatchObject({ app: 'Planner', ok: false, waiting: true, refused: false, result: 'Waiting for you', sentence: 'Planner asked to see more of your notes. You decide.' });
    expect(j.events.some((x: { result: string; sentence: string }) => x.result === 'Allowed' && /You decide/.test(x.sentence))).toBe(false);
  });
  it('a title taken from a note\'s first sentence ends the line once', async () => {
    const g = planner();
    const f = analyzeVault(root).find(a => a.file.title !== 'Weekend painting')!;
    appendAccess({ grantId: g.id, vendor: g.vendor, surface: 'mcp-http', action: 'search', ids: [f.file.id], bytes: 1, outcome: 'ok' }, root);
    const j = await (await owner('/api/live/apps', {})).json();
    expect(j.events[0].sentence).toMatch(/^Planner searched your notes and saw the title of 1 note: .+[.!?]$/);
    expect(j.events[0].sentence).not.toMatch(/\.\.$/);
  });
});

describe('the phone public entry does not serve the route', () => {
  it('answers 404 with an empty body, with or without a key', async () => {
    const mcp = createMcpHttpServer({ port: 0, root, publicUrl: 'https://shrugbit-x.tail1.ts.net' });
    const entry = createPublicEntry({ root, publicUrl: 'https://shrugbit-x.tail1.ts.net', window: new ConnectionWindow(Date.now), mcp, limiter: new Sessions(), devices: new TrustedDevices(`${root}.live-devices.json`), codes: new Codes(), probe: () => null });
    servers.push(entry);
    await new Promise<void>(r => entry.listen(0, '127.0.0.1', () => r()));
    const p = (entry.address() as net.AddressInfo).port;
    for (const method of ['GET', 'POST']) {
      const r = await new Promise<{ status: number; text: string }>((resolve, reject) => {
        const q = http.request({ host: '127.0.0.1', port: p, method, path: '/api/live/apps', headers: { Host: 'shrugbit-x.tail1.ts.net', 'Content-Type': 'application/json', Origin: 'https://shrugbit-x.tail1.ts.net', Cookie: cookie } }, res => {
          let t = ''; res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
        });
        q.on('error', reject); q.end(method === 'POST' ? '{}' : undefined);
      });
      expect(r.status, method).toBe(404);
      expect(r.text, method).toBe('');
    }
    fs.rmSync(`${root}.live-devices.json`, { force: true });
  });
});

describe('Start carries the strip', () => {
  it('draws it hidden until the first answer, with its script inside the page\'s one script, under the page nonce', async () => {
    const r = await fetch(`${origin}/`, { headers: { Cookie: cookie } });
    const html = await r.text();
    expect(html).toContain('id="live-strip"');
    expect(html).toContain("fetch('/api/live/apps'");
    const nonce = /script-src 'nonce-([^']+)'/.exec(r.headers.get('content-security-policy') ?? '')?.[1];
    expect(nonce).toBeTruthy();
    const scripts = [...html.matchAll(/<script nonce="([^"]+)">([\s\S]*?)<\/script>/g)];
    expect(scripts.length).toBe(1);
    expect(scripts[0][1]).toBe(nonce);
    expect(scripts[0][2]).toContain("var box = document.getElementById('live-strip')");
  });
});
