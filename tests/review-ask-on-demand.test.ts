// Ask on demand: a sentence the sorter is unsure of becomes a question only after a connected app's read came back without it for
// that reason. What must hold: no read, no question; a read that went out without one unsure sentence asks exactly that one; a private
// note and a sentence in a locked area are never asked this way; what is stored is keys and days only, bounded in number and age; a
// record that cannot be read changes nothing an app receives and makes the review list every waiting sentence. Every test builds its
// own vault and server.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem, updateItem } from '../src/context/vault.js';
import { compileWhitelist } from '../src/context/tags.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordTags, sentinelPaths } from '../src/sentinel/state.js';
import { createGrant, loadGrants, updateGrantScope, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { createUiServer } from '../src/server.js';
import { renderTags } from '../src/ui/tags.js';
import { encryptVault, lock, unlock } from '../src/secure/vault-fs.js';
import { MAX_AGE_DAYS, MAX_PER_GRANT, flushRefused, noteRefused, readRefused, refusedFile } from '../src/review/refused.js';
import { freePort } from './helpers/ports.js';
import { strictOff } from './helpers/strict-off.js';

type Item = { fileId: string; key: string; kind: string; text: string; lines?: Array<{ key: string }>; also?: Array<{ key: string }>; refused?: { apps: string[] }; wanted?: unknown };
type List = { items: Item[]; total: number; askedTotal: number; fallback: boolean };

let root = '';
let server: http.Server;
let origin = '';
let APP: Grant;
beforeEach(async () => {
  resetRateLimits();
  root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ask-demand-')));
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  APP = createGrant({ vendor: 'Hobby app', kinds: ['note'], shares: ['personal'] }, root).grant;
  updateGrantScope(APP.id, compileWhitelist(['hobbies'], root), root);
});
afterEach(() => { flushRefused(root); server.close(); fs.rmSync(root, { recursive: true, force: true }); });

const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
const review = async () => (await post('/api/review/list', { limit: 1000 })).json as List;
const keysOf = (it: Item) => [it.key, ...(it.lines ?? []).map(l => l.key), ...(it.also ?? []).map(a => a.key)];
const asked = (l: List) => l.items.filter(it => it.refused || it.wanted).flatMap(keysOf);
const grant = (g: Grant = APP) => loadGrants(root).find(x => x.id === g.id)!;
const call = async (name: string, args: Record<string, unknown> = {}, g: Grant = APP) => handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: grant(g), surface: 'mcp-http' }) as Promise<any>;
const spanOf = (id: string, text: string) => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.text.includes(text))!;

/** A sentence the area sorter filed by a small margin and the tag layer is unsure of, with `top` as its two best tag guesses. */
function unsureLine(fileId: string, text: string, top: string[], area: [string, string] = ['interests', 'hobbies']) {
  const sp = spanOf(fileId, text);
  recordModel(root, fileId, [{ key: sp.key, silo: area[0] as never, sub: area[1], flag: 'ok', margin: 0.004, alts: [`${area[0]}/${area[1]}`, 'shopping/groceries'] }], { model: 'embed:test', prompt: 'embed-v1' });
  recordTags(root, fileId, [{ key: sp.key, tag: null, top, margin: 0.01, second: 0.3 }], `sig-${Math.random()}`);
  return sp.key;
}
/** A sentence the sorter is sure of: filed clearly and tagged `tag` (it reaches an app that holds that tag). */
function sureLine(fileId: string, text: string, tag: string) {
  const sp = spanOf(fileId, text);
  recordModel(root, fileId, [{ key: sp.key, silo: 'interests' as never, sub: 'hobbies', flag: 'ok', margin: 0.5, alts: ['interests/hobbies'] }], { model: 'embed:test', prompt: 'embed-v1' });
  recordTags(root, fileId, [{ key: sp.key, tag, top: [tag, 'media'], margin: 0.4, second: 0.05 }], `sig-${Math.random()}`);
  return sp.key;
}
function note(title: string, text: string, share: 'personal' | 'private' = 'personal') { return addItem({ kind: 'note', title, text, share }, root); }

describe('ask on demand', () => {
  it('(a) unsure sentences and no app request: no questions, every one still waits', async () => {
    const a = note('Guitar', 'Restring the old guitar this weekend.');
    const b = note('Kites', 'Patch the red kite before the beach trip.');
    const ka = unsureLine(a.id, 'Restring', ['hobbies', 'media']);
    const kb = unsureLine(b.id, 'Patch the red kite', ['hobbies', 'places']);
    const l = await review();
    expect(l.items.flatMap(keysOf)).toEqual(expect.arrayContaining([ka, kb]));
    expect(l.askedTotal).toBe(0);
    expect(asked(l)).toEqual([]);
    expect(l.fallback).toBe(false);
  });

  it('(b) after a read that came back without one unsure sentence, exactly that one is asked', async () => {
    const a = note('Guitar', 'Bought new strings at the music shop.\nRestring the old guitar this weekend.');
    sureLine(a.id, 'Bought new strings', 'hobbies');
    const ka = unsureLine(a.id, 'Restring', ['hobbies', 'media']);
    const b = note('Kites', 'Patch the red kite before the beach trip.');
    const kb = unsureLine(b.id, 'Patch the red kite', ['hobbies', 'places']);
    // The app lists what it may read, then reads the guitar note. The kite note has nothing it may read, so it is never fetched.
    const listed = JSON.parse((await call('search', { query: '' })).result.content[0].text).results as Array<{ id: string; title: string }>;
    expect(listed.length).toBe(1);
    const got = (await call('fetch', { id: listed[0].id })).result.content[0].text as string;
    expect(got).toContain('Bought new strings');
    expect(got).not.toContain('Restring');
    const l = await review();
    expect(asked(l)).toEqual([ka]);
    expect(l.askedTotal).toBe(1);
    expect(l.items.find(it => it.key === ka)!.refused).toEqual({ apps: ['Hobby app'] });
    // The other unsure sentence still waits, unasked.
    expect(l.items.flatMap(keysOf)).toContain(kb);
    // The answer is still the only way it becomes readable: asking released nothing.
    expect((await call('fetch', { id: listed[0].id })).result.content[0].text).not.toContain('Restring');
  });

  it('(b) a whole-context read records every unsure sentence it went out without, and only those the app could get on an answer', async () => {
    const a = note('Guitar', 'Restring the old guitar this weekend.');
    const ka = unsureLine(a.id, 'Restring', ['hobbies', 'media']);
    const b = note('Films', 'Watch the new documentary about volcanoes.');
    const kb = unsureLine(b.id, 'Watch the new documentary', ['media', 'topics']);
    const r = await call('get_context');
    expect(r.result.content[0].text).not.toMatch(/Restring|documentary/);
    const l = await review();
    // The film line is not about the app's tag by either of the sorter's two best guesses: an answer would not give it to this app.
    expect(asked(l)).toEqual([ka]);
    // Control 292k: with only an app given tags, an unsure filing none of whose asked guesses is the app's tag is not listed at all.
    expect(l.items.flatMap(keysOf)).not.toContain(kb);
  });

  it('(c) a private note never asks, even when it was refused before it was made private', async () => {
    const p = note('Diary', 'Restring the old guitar this weekend.', 'private');
    const kp = unsureLine(p.id, 'Restring', ['hobbies', 'media']);
    await call('get_context');
    flushRefused(root);
    expect([...(readRefused(root) ?? new Map()).keys()]).not.toContain(kp);
    expect(asked(await review())).toEqual([]);
    const q = note('Kites', 'Patch the red kite before the beach trip.');
    const kq = unsureLine(q.id, 'Patch the red kite', ['hobbies', 'places']);
    await call('get_context');
    expect(asked(await review())).toEqual([kq]);
    updateItem(q.id, { share: 'private' }, root);
    const l = await review();
    expect(l.items.flatMap(keysOf)).not.toContain(kq);
    expect(asked(l)).toEqual([]);
  });

  it('(d) a sentence in a locked area is never offered as an everyday question, even to an app that holds a sensitive tag', async () => {
    const MED = createGrant({ vendor: 'Clinic app', kinds: ['note'], shares: ['personal'] }, root).grant;
    updateGrantScope(MED.id, compileWhitelist(['medical', 'hobbies'], root), root);
    const n = note('Knee', 'The physio said the knee needs six more weeks.');
    const kn = unsureLine(n.id, 'The physio', ['medical', 'hobbies'], ['health', 'conditions']);
    for (const g of [APP, MED]) expect((await call('get_context', {}, g)).result.content[0].text).not.toContain('physio');
    flushRefused(root);
    expect([...(readRefused(root) ?? new Map()).keys()]).not.toContain(kn);
    const l = await review();
    expect(asked(l)).not.toContain(kn);
    expect(l.items.filter(it => keysOf(it).includes(kn) && (it.refused || it.wanted))).toEqual([]);
  });

  it('(f) the record holds keys and days only: a planted sentence\'s words are not in the stored bytes', async () => {
    const planted = 'Zanzibar quokka 7731 oils the tandem chain on Sundays.';
    const n = note('Bike', planted);
    const k = unsureLine(n.id, 'Zanzibar', ['hobbies', 'media']);
    await call('get_context');
    expect(asked(await review())).toEqual([k]);
    const bytes = fs.readFileSync(refusedFile(root));
    const raw = bytes.toString('utf8');
    for (const w of ['Zanzibar', 'quokka', '7731', 'tandem', 'Bike']) expect(bytes.includes(Buffer.from(w)), w).toBe(false);
    const j = JSON.parse(raw);
    expect(Object.keys(j)).toEqual(['v', 'grants']);
    expect(j.grants).toEqual({ [APP.id]: { [k]: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) } });
    // Nothing else in the sentinel folder that this change writes carries the words either.
    expect(fs.readdirSync(sentinelPaths(root).dir).filter(f => f.includes('refused'))).toEqual(['refused-unsure.json']);
  });

  it('(f) in an encrypted vault the record is encrypted with it; a locked vault makes the review list everything', () => {
    const v = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ask-demand-enc-')));
    try {
      const recovery = encryptVault(v, { keychain: false }).recoveryKey;
      const key = 'abcdef0123456789abcdef01';
      noteRefused(v, 'g_enc', [key]);
      flushRefused(v);
      expect([...readRefused(v)!.keys()]).toEqual([key]);
      const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
      for (const f of walk(v)) expect(fs.readFileSync(f).includes(Buffer.from(key)), f).toBe(false);
      lock(v);
      expect(readRefused(v)).toBeNull();
      expect(unlock(v, recovery)).toBe(true);
      expect([...readRefused(v)!.keys()]).toEqual([key]);
    } finally { try { lock(v); } catch { /* already locked */ } fs.rmSync(v, { recursive: true, force: true }); }
  });

  it('(g) bounded: at most MAX_PER_GRANT keys per connection, the newest kept, and a key not refused again in MAX_AGE_DAYS is forgotten', () => {
    const hex = (i: number) => i.toString(16).padStart(24, '0');
    const t0 = new Date('2026-11-01T12:00:00Z');
    noteRefused(root, 'g_old', [hex(999_999)]);
    flushRefused(root, t0);
    const t1 = new Date('2026-11-02T12:00:00Z');
    noteRefused(root, 'g_a', Array.from({ length: MAX_PER_GRANT + 500 }, (_, i) => hex(i)));
    flushRefused(root, t1);
    const j = JSON.parse(fs.readFileSync(refusedFile(root), 'utf8'));
    expect(Object.keys(j.grants.g_a).length).toBe(MAX_PER_GRANT);
    expect(Object.keys(j.grants.g_old)).toEqual([hex(999_999)]);
    // Text that is not a key is never stored.
    noteRefused(root, 'g_a', ['Restring the old guitar', 'x'.repeat(24)]);
    flushRefused(root, t1);
    expect(fs.readFileSync(refusedFile(root), 'utf8')).not.toMatch(/Restring|xxxx/);
    // One day past the limit for the first key, not yet for the others.
    const late = new Date(t0.getTime() + (MAX_AGE_DAYS + 1) * 86_400_000);
    expect(readRefused(root, late)!.has(hex(999_999))).toBe(false);
    expect(readRefused(root, late)!.size).toBe(MAX_PER_GRANT);
    noteRefused(root, 'g_b', [hex(5_000_000)]);
    flushRefused(root, late);
    const after = JSON.parse(fs.readFileSync(refusedFile(root), 'utf8'));
    expect(after.grants.g_old).toBeUndefined();
    expect(Object.keys(after.grants.g_a).length).toBe(MAX_PER_GRANT);
    const later = new Date(t1.getTime() + (MAX_AGE_DAYS + 1) * 86_400_000);
    expect([...readRefused(root, later)!.keys()]).toEqual([hex(5_000_000)]);
  });

  it('(h) a record that cannot be read: what the app receives is unchanged, and the review lists every waiting sentence', async () => {
    const a = note('Guitar', 'Bought new strings at the music shop.\nRestring the old guitar this weekend.');
    sureLine(a.id, 'Bought new strings', 'hobbies');
    const ka = unsureLine(a.id, 'Restring', ['hobbies', 'media']);
    const b = note('Kites', 'Patch the red kite before the beach trip.');
    const kb = unsureLine(b.id, 'Patch the red kite', ['hobbies', 'places']);
    const before = (await call('get_context')).result.content[0].text as string;
    expect(asked(await review()).sort()).toEqual([ka, kb].sort());
    fs.writeFileSync(refusedFile(root), '{"v":1,"grants":');
    expect(readRefused(root)).toBeNull();
    const after = (await call('get_context')).result.content[0].text as string;
    expect(after).toBe(before);
    expect(after).not.toMatch(/Restring|red kite/);
    const l = await review();
    expect(l.fallback).toBe(true);
    expect(l.items.flatMap(keysOf)).toEqual(expect.arrayContaining([ka, kb]));
    // The page, told the record cannot be read, lists both waiting lines without a click.
    const page = run({ items: l.items, total: l.total, askedTotal: l.askedTotal, wantedTotal: 0, fallback: true }, l.total);
    await new Promise(r => setTimeout(r, 50));
    expect(page.el('review').innerHTML).toMatch(/Restring the old guitar/);
    expect(page.el('review').innerHTML).toMatch(/Patch the red kite/);
    expect(page.el('review').innerHTML).toMatch(/could not read which lines your apps were refused/);
    expect(page.el('review').innerHTML).not.toMatch(/No app has asked/);
  });

  it('the review page asks only what an app was refused, and keeps one plain control to show everything that is waiting', async () => {
    const a = note('Guitar', 'Restring the old guitar this weekend.');
    unsureLine(a.id, 'Restring', ['hobbies', 'media']);
    const b = note('Kites', 'Patch the red kite before the beach trip.');
    // Not about the app's tag by its two best guesses: a whole-context read goes out without it, but an answer would not give it to this app.
    unsureLine(b.id, 'Patch the red kite', ['places', 'media']);
    // An app given the Interests area: unsure filings there are listed (control 292k), quietly, until an app is refused them.
    updateGrantScope(createGrant({ vendor: 'Notes app', kinds: ['note'], shares: ['personal'] }, root).grant.id, { silos: ['interests'] }, root);
    const none = await review();
    let page = run({ ...none, wantedTotal: 0 }, none.total);
    await new Promise(r => setTimeout(r, 50));
    expect(page.el('review-count').textContent).toBe('0');
    expect(page.el('review').innerHTML).not.toMatch(/Restring|red kite/);
    expect(page.el('review').innerHTML).toMatch(/Show everything that is waiting/);
    await call('get_context');
    const one = await review();
    page = run({ ...one, wantedTotal: 0 }, one.total);
    await new Promise(r => setTimeout(r, 50));
    expect(page.el('review-count').textContent).toBe('1');
    expect(page.el('review').innerHTML).toMatch(/Restring the old guitar/);
    expect(page.el('review').innerHTML).toMatch(/Hobby app read this note without this line/);
    expect(page.el('review').innerHTML).not.toMatch(/red kite/);
    expect(page.el('review').innerHTML).toMatch(/class="link" data-action="show-quiet">Show everything that is waiting/);
  });
});

/** The Review page's own script against a stand-in page, as tests/review-ask-at-need.test.ts runs it. */
function element(): any {
  const store: Record<string, unknown> = { textContent: '', innerHTML: '', value: '', dataset: {}, style: {}, hidden: false, checked: false };
  const fn = () => element();
  return new Proxy(store, { get: (t, k: string) => (k in t ? t[k] : k === 'classList' ? { add() {}, remove() {}, toggle() {}, contains: () => false } : k === 'querySelectorAll' ? () => [] : fn), set: (t, k: string, v) => { t[k] = v; return true; } });
}
function run(reviewList: Record<string, unknown>, waiting: number) {
  const html = renderTags('n');
  const script = [...html.matchAll(/<script nonce="n">([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
  const els = new Map<string, any>();
  const el = (id: string) => { if (!els.has(id)) els.set(id, element()); return els.get(id); };
  const tagList = { tags: [{ id: 'hobbies', name: 'Hobbies', description: '', sensitive: false, count: 0 }], apps: [], review: waiting, strictness: 'strict' };
  const ctx: Record<string, unknown> = {
    document: { getElementById: el, querySelector: () => element(), querySelectorAll: () => [], addEventListener: () => {}, createElement: () => element(), body: element(), documentElement: element() },
    window: {}, localStorage: { getItem: () => null, setItem: () => {} }, location: { hash: '', search: '', pathname: '/tags', reload: () => {} },
    fetch: async (p: string) => ({ ok: true, status: 200, json: async () => (p === '/api/review/list' ? { batches: [], phones: [], ...reviewList } : p === '/api/review/grid' ? { columns: [] } : p === '/api/tags/sorting' ? {} : tagList) }),
    setTimeout, clearTimeout, console, Promise, JSON, URLSearchParams, navigator: { clipboard: { writeText: async () => {} } }, matchMedia: () => ({ matches: false, addEventListener() {} }),
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(script, ctx);
  return { el };
}
