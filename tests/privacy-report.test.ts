// The Privacy Report (ledger item Q6, 2026-11-21): a weekly page for the person. Per connected app: reads, sentences sent, refusals by
// fixed reason, the areas it asked for most, and a seven-day bar row; a headline made only from counts. Counts and area names only: never
// a sentence, a title, a value or the log's own words. The owner's rehearsal never counts as the app reading. Owner only.
// Every cell builds its own made-up vault (and server, where it needs one), so the order of the cells does not matter.
import { describe, it, expect, afterAll, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import vm from 'node:vm';
import type http from 'node:http';
import { createUiServer } from '../src/server.js';
import { addItem, updateItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { appendAccess, type AccessEntry } from '../src/connect/ledger.js';
import { appendEgress } from '../src/sentinel/policy.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { getPreset } from '../src/connect/presets.js';
import { SHEET_JS } from '../src/ui/share.js';
import { REHEARSAL_ACTION } from '../src/connect/owner-rehearsal.js';
import { dayBars, headline, refusalReason, renderReport, reportFor, reportFrom, REASONS } from '../src/ui/report.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

// Each cell starts its own server and vault: on a loaded machine that took over 30 seconds once (seed 99, 2026-11-21), so the limit is generous.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

const dirs: string[] = [];
let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
beforeAll(async () => { fake = await startFakeOllama(); process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
afterAll(async () => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
});

// Made-up words, planted to be searched for on the page.
const NOTE_TEXT = 'Choir practice is on Thursday evenings at the hall.';
const PLANTED_DETAIL = 'PLANTED-DETAIL-7731 the app wrote this';
const PLANTED = ['Choir practice', 'Thursday evenings', 'PLANTED-DETAIL', '7731', 'the app wrote this', 'withheld by the Iron Chest check', 'reached for a locked area'];

function vault(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-report-'));
  dirs.push(root);
  const f = addItem({ kind: 'about', text: NOTE_TEXT, share: 'personal' }, root);
  updateItem(f.id, { silo: 'interests' as never, siloBy: 'user' }, root);
  encryptVault(root, { keychain: false, passphrase: 'privacy report test passphrase' });
  return root;
}
async function freePort(): Promise<number> {
  return new Promise(resolve => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); }); });
}
type Post = (p: string, b: unknown, headers?: Record<string, string>) => Promise<{ status: number; text: string; json: any }>;
async function withServer<T>(fn: (s: { root: string; get: (p: string, h?: Record<string, string>) => Promise<{ status: number; text: string }>; post: Post }) => Promise<T>): Promise<T> {
  const root = vault();
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server: http.Server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  try {
    return await fn({
      root,
      get: async (p, h = {}) => { const r = await fetch(origin + p, { headers: h }); return { status: r.status, text: await r.text() }; },
      post: async (p, b, headers = {}) => {
        const r = await fetch(origin + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...headers }, body: JSON.stringify(b) });
        const text = await r.text();
        let json: any = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
        return { status: r.status, text, json };
      },
    });
  } finally { server.close(); }
}
const sheetPayload = (preset: string) => vm.runInNewContext(`${SHEET_JS}; sheetPayload`)(getPreset(preset), 'Example App');
async function connect(post: Post): Promise<string> {
  const r = await post('/api/grants/create', sheetPayload('assistant'));
  expect(r.status).toBe(200);
  return r.json.grant.id as string;
}
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const line = (grantId: string, e: Partial<AccessEntry>): Omit<AccessEntry, 'ts'> & { ts?: string } => ({ grantId, vendor: 'Example App', surface: 'mcp-http', action: 'fetch', ids: [], bytes: 0, outcome: 'ok', ...e });

/** A made-up week for one app: 3 reads (5 sentences sent), 4 refusals of four kinds, a request for an area, and lines that must not count. */
function plantWeek(root: string, g: string): void {
  const keys = analyzeVault(root).flatMap(a => a.spans.filter(s => s.unit !== 'heading').map(s => s.key));
  expect(keys.length).toBeGreaterThan(0);
  for (let i = 0; i < 3; i++) appendAccess(line(g, { action: 'fetch', ids: ['n_x'], ts: ago(i * 60_000 + 1000) }), root);
  appendEgress(root, { grant: g, vendor: 'Example App', tool: 'fetch', delivered: [keys[0], keys[0], keys[0], keys[0], keys[0]], tokens: { delivered: 5, withheld: {}, total: 5, sent: 5 }, sha256: 'x' });
  appendAccess(line(g, { action: 'fetch', outcome: 'denied', detail: 'withheld by the Iron Chest check' }), root);
  appendAccess(line(g, { action: 'request_access', outcome: 'denied', detail: 'reached for a locked area: health' }), root);
  appendAccess(line(g, { action: 'fetch', outcome: 'not_found' }), root);
  appendAccess(line(g, { action: 'search', outcome: 'rate_limited' }), root);
  appendAccess(line(g, { action: 'request_proof', outcome: 'ok', detail: PLANTED_DETAIL }), root);
  // Must not count: the owner's rehearsal of this connection, Guard, a line from eight days ago, the person's own download.
  for (let i = 0; i < 10; i++) appendAccess(line(g, { surface: 'owner-rehearsal', action: `${REHEARSAL_ACTION}fetch`, ids: ['n_x'] }), root);
  appendAccess(line(g, { surface: 'guard', action: 'guard', outcome: 'denied' }), root);
  appendAccess(line(g, { action: 'fetch', ids: ['n_x'], ts: ago(8 * 86_400_000) }), root);
  appendAccess({ grantId: null, vendor: 'you', surface: 'export', action: 'export', ids: ['n_x'], bytes: 10, outcome: 'ok' }, root);
}

describe('the week, counted', () => {
  it('reads, sentences, refusals by reason and areas, with the owner\'s rehearsal, Guard and old lines left out', async () => {
    await withServer(async s => {
      const g = await connect(s.post);
      plantWeek(s.root, g);
      const d = reportFor(s.root);
      expect(d.apps).toHaveLength(1);
      const a = d.apps[0];
      expect([a.app, a.reads, a.sentences, a.refused]).toEqual(['Example App', 3, 5, 4]);
      expect(a.reasons.map(r => [r.reason, r.count]).sort()).toEqual([[REASONS.lockedArea, 1], [REASONS.chest, 1], [REASONS.notShared, 1], [REASONS.tooOften, 1]].sort());
      expect(a.areas).toEqual([{ area: 'Interests', count: 5 }, { area: 'Health', count: 1 }]);
      expect(a.readsByDay.reduce((n, x) => n + x, 0)).toBe(3);
      expect(d.totals).toEqual({ apps: 1, reads: 3, sentences: 5, refused: 4 });
      const page = await s.get('/report');
      expect(page.status).toBe(200);
      expect(page.text).toContain('This week: 1 app read 5 lines. 4 requests were refused.');
      for (const r of a.reasons) expect(page.text).toContain(r.reason);
    });
  });
  it('the page holds counts and area names only: no sentence, title, value or words from the log', async () => {
    await withServer(async s => {
      const g = await connect(s.post);
      plantWeek(s.root, g);
      const page = (await s.get('/report')).text;
      for (const v of PLANTED) expect(page, v).not.toContain(v);
    });
  });
  it('a new vault shows the empty state and a headline that says nothing was read', async () => {
    await withServer(async s => {
      const page = (await s.get('/report')).text;
      expect(page).toContain('This week: no app read anything.');
      expect(page).toContain('No app is connected yet');
    });
  });
  it('a connected app with a quiet week is listed with "Nothing this week."', async () => {
    await withServer(async s => {
      await connect(s.post);
      const page = (await s.get('/report')).text;
      expect(page).toContain('Example App');
      expect(page).toContain('Nothing this week.');
      expect(page).toContain('This week: no app read anything.');
    });
  });
});

describe('the owner only', () => {
  it('an app key is refused (403) and the page is never drawn for it; it is a page, not a write', async () => {
    await withServer(async s => {
      const g = await connect(s.post);
      plantWeek(s.root, g);
      const r = await s.get('/report', { Authorization: 'Bearer shb_made_up_app_key' });
      expect(r.status).toBe(403);
      expect(r.text).not.toContain('Example App');
      expect((await s.post('/report', {})).status).toBe(405);
    });
  });
});

describe('pure parts', () => {
  const now = new Date(2026, 10, 21, 15, 0, 0).getTime();
  const at = (daysBack: number, h = 10) => new Date(2026, 10, 21 - daysBack, h, 0, 0).toISOString();
  const base = { egress: [] as Array<{ ts: string; grant: string; delivered: string[] }>, areaOf: () => null, active: [{ id: 'g1', vendor: 'Example App' }], now };
  it('reads and refusals land on their own day, oldest first, and the bar row says them in words', () => {
    const access = [line('g1', { ts: at(0) }), line('g1', { ts: at(0) }), line('g1', { ts: at(6) }), line('g1', { ts: at(3), outcome: 'denied' }), line('g1', { ts: at(7) })] as AccessEntry[];
    const d = reportFrom({ ...base, access });
    expect(d.days).toHaveLength(7);
    expect(d.apps[0].readsByDay).toEqual([1, 0, 0, 0, 0, 0, 2]);
    expect(d.apps[0].refusedByDay).toEqual([0, 0, 0, 1, 0, 0, 0]);
    const svg = dayBars(d.apps[0], d.days, 2);
    expect(svg).toMatch(/^<svg class="rp-bars"[^>]* role="img" aria-label="Last 7 days\. /);
    expect(svg).toContain(`${d.days[6]}: 2 reads`);
    expect(svg).toContain(`${d.days[3]}: 0 reads, 1 refused`);
    expect((svg.match(/class="rp-read"/g) ?? []).length).toBe(2);
    expect((svg.match(/class="rp-bad"/g) ?? []).length).toBe(1);
    expect(svg).not.toMatch(/https?:|<script|href=/);
  });
  it('an unreadable egress chain is said to be unknown, never 0', () => {
    const d = reportFrom({ ...base, egress: null, access: [line('g1', { ts: at(0) })] as AccessEntry[] });
    expect(d.totals.sentences).toBeNull();
    expect(headline(d.totals)).toBe('This week: 1 app made 1 read. Nothing was refused.');
    expect(renderReport(d, 'n')).toContain('Could not be counted');
  });
  it('every refusal is told by one fixed reason, and unknown words become "Another refusal"', () => {
    expect(refusalReason({ outcome: 'denied', action: 'fetch', detail: 'this connection is paused, revoked or ended' })).toBe(REASONS.ended);
    expect(refusalReason({ outcome: 'denied', action: 'auth', detail: 'bad token' })).toBe(REASONS.badKey);
    expect(refusalReason({ outcome: 'denied', action: 'ask', detail: 'held: the same question with many different numbers' })).toBe(REASONS.sameQuestion);
    expect(refusalReason({ outcome: 'denied', action: 'resources/read', detail: 'answers-only connection' })).toBe(REASONS.answersOnly);
    expect(refusalReason({ outcome: 'denied', action: 'fetch', detail: 'locked' })).toBe(REASONS.vaultLocked);
    expect(refusalReason({ outcome: 'denied', action: 'slice_write', detail: PLANTED_DETAIL })).toBe(REASONS.other);
  });
  it('the sidebar has one entry for the page, under Advanced', () => {
    const html = renderReport(reportFrom({ ...base, access: [] }), 'n');
    expect(html).toMatch(/<a class="tab adv active" href="\/report" aria-current="page">.*?<span>Privacy report<\/span><\/a>/);
  });
});
