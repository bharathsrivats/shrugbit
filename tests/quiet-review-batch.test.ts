// One tap for what one app looked for in one area. Lines from different notes that the same app looked for, with
// the same first choice and no sign of a private area, are asked once (at most 8 at a time). Every line is shown; nothing is
// chosen for the person; each can still be answered on its own; a line with any sign of a private area is never in a batch;
// and the server files only lines that, right now, sit together in one batch.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { createUiServer } from '../src/server.js';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, loadState } from '../src/sentinel/state.js';
import { spanGate } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { lookedFor, settleLooks } from '../src/review/wanted.js';
import { KINDS } from '../src/context/doc.js';
import { renderTags } from '../src/ui/tags.js';
import { freePort } from './helpers/ports.js';

let root = '';
let server: http.Server;
let origin = '';
let SHOP: Grant, FIT: Grant;
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-quiet-batch-'));
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  SHOP = createGrant({ vendor: 'ShopBot', kinds: [...KINDS], shares: ['personal'], silos: ['shopping', 'interests', 'style'] }, root).grant;
  FIT = createGrant({ vendor: 'FitApp', kinds: [...KINDS], shares: ['personal'], silos: ['interests', 'shopping', 'style'] }, root).grant;
});
afterEach(() => { settleLooks(root); server.close(); fs.rmSync(root, { recursive: true, force: true }); });

const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
type Batch = { id: string; apps: string[]; choice: { tag: string; name: string }; choices: Array<{ tag: string }>; lines: Array<{ fileId: string; key: string; title: string; text: string }> };
const review = async () => (await post('/api/review/list', {})).json as { items: Array<{ fileId: string; key: string; wanted?: unknown; kind: string; why?: string }>; batches: Batch[] };

/** A note of one or more lines the sorter filed by a small margin (each waits for an OK). */
function unsure(title: string, lines: string[], silo = 'shopping', sub = 'wishlist'): Array<{ fileId: string; key: string }> {
  const n = addItem({ kind: 'note', title, text: lines.join('\n'), share: 'personal' }, root);
  const spans = analyzeVault(root).find(a => a.file.id === n.id)!.spans.filter(s => s.unit !== 'heading');
  recordModel(root, n.id, spans.map(sp => ({ key: sp.key, silo: silo as never, sub, flag: 'ok' as const, margin: 0.001, alts: [`${silo}/${sub}`, 'interests/hobbies'] })), { model: 'embed:test', prompt: 'embed-v1' });
  return spans.map(sp => ({ fileId: n.id, key: sp.key }));
}
const reads = (g: Grant, at: { fileId: string; key: string }) => {
  const a = analyzeVault(root).find(x => x.file.id === at.fileId)!;
  return spanGate(loadGrants(root).find(x => x.id === g.id)!, a.byKey.get(at.key)!) === null;
};

describe('a batch across notes', () => {
  it('lines ShopBot looked for, in three notes, with the same first choice: one question, one answer files them all', async () => {
    const a = unsure('Kitchen', ['Buy the Kelvra kettle in steel.'])[0];
    const b = unsure('Runs', ['Order the Lomira trail shoes in size 42.'])[0];
    const c = unsure('Desk', ['Compare prices for the Tavisel desk lamp.'])[0];
    for (const q of ['Kelvra kettle', 'Lomira shoes', 'Tavisel lamp']) lookedFor(root, SHOP.id, q);
    const r = await review();
    expect(r.batches.length).toBe(1);
    const batch = r.batches[0];
    expect(batch.apps).toEqual(['ShopBot']);
    expect(batch.choice.tag).toBe('shopping');
    expect(batch.lines.map(l => l.key).sort()).toEqual([a.key, b.key, c.key].sort());
    // The single questions are still there (the page hides them while the batch stands).
    expect(r.items.filter(i => i.wanted).length).toBe(3);
    for (const x of [a, b, c]) expect(reads(SHOP, x)).toBe(false);
    const d = await post('/api/review/decide-batch', { lines: batch.lines.map(l => ({ fileId: l.fileId, key: l.key })), tags: ['shopping'] });
    expect(d.status).toBe(200);
    expect(d.json.filed).toBe(3);
    for (const x of [a, b, c]) { expect(reads(SHOP, x)).toBe(true); expect(loadState(root).state.user[x.key]?.tags).toEqual(['shopping']); }
    expect((await review()).items.filter(i => i.wanted).length).toBe(0);
  });
  it('"Keep all private" holds every line of the batch', async () => {
    const lines = [unsure('A', ['Buy the Kelvra kettle in steel.'])[0], unsure('B', ['Order the Lomira trail shoes.'])[0]];
    lookedFor(root, SHOP.id, 'Kelvra kettle'); lookedFor(root, SHOP.id, 'Lomira shoes');
    const batch = (await review()).batches[0];
    expect((await post('/api/review/decide-batch', { lines: batch.lines.map(l => ({ fileId: l.fileId, key: l.key })), hold: true })).status).toBe(200);
    for (const x of lines) { expect(loadState(root).state.user[x.key]?.hold).toBe(true); expect(reads(SHOP, x)).toBe(false); }
  });
  it('a line with any sign of a private area is never in a batch: a locked line in its note, or a private choice', async () => {
    const a = unsure('Kitchen', ['Buy the Kelvra kettle in steel.'])[0];
    // The same note as a locked line (a rule locks the medication): its waiting line is asked on its own. A paragraph of its own, so the
    // line does not lean on the medication (control 292 holds a line in the same paragraph; the next test).
    // More than six words, since a short line in the next paragraph now takes the medication's area too (follow-on.ts).
    const med = addItem({ kind: 'note', title: 'Errands', text: 'Pick up my sertraline refill.\n\nBuy the Lomira trail shoes for the spring hiking season.', share: 'personal' }, root);
    const spans = analyzeVault(root).find(x => x.file.id === med.id)!.spans.filter(s => s.unit !== 'heading');
    const shoes = spans.find(s => /Lomira/.test(s.text))!;
    recordModel(root, med.id, [{ key: shoes.key, silo: 'shopping' as never, sub: 'wishlist', flag: 'ok', margin: 0.001, alts: ['shopping/wishlist'] }], { model: 'embed:test', prompt: 'embed-v1' });
    // A line whose guesses include a private area (Medical): asked on its own.
    const c = addItem({ kind: 'note', title: 'Desk', text: 'Compare prices for the Tavisel desk lamp.', share: 'personal' }, root);
    const cs = analyzeVault(root).find(x => x.file.id === c.id)!.spans[0];
    recordModel(root, c.id, [{ key: cs.key, silo: 'shopping' as never, sub: 'wishlist', flag: 'ok', margin: 0.001, alts: ['shopping/wishlist', 'health/care'] }], { model: 'embed:test', prompt: 'embed-v1' });
    for (const q of ['Kelvra kettle', 'Lomira shoes', 'Tavisel lamp']) lookedFor(root, SHOP.id, q);
    const r = await review();
    const shoesItem = r.items.find(i => i.key === shoes.key)!;
    expect(shoesItem.wanted).toBeDefined();
    expect(shoesItem.why).toMatch(/Medical/);
    expect(r.batches.flatMap(b => b.lines.map(l => l.key))).not.toContain(shoes.key);
    expect(r.batches.flatMap(b => b.lines.map(l => l.key))).not.toContain(cs.key);
    expect(r.batches.length).toBe(0);
    void a;
  });
  it('a line in the same paragraph as a locked line, filed on a close call, takes the lock and waits: never in a batch, never readable (control 292)', async () => {
    unsure('Kitchen', ['Buy the Kelvra kettle in steel.']);
    const med = addItem({ kind: 'note', title: 'Errands', text: 'Pick up my sertraline refill.\nBuy the Lomira trail shoes.', share: 'personal' }, root);
    const spans = analyzeVault(root).find(x => x.file.id === med.id)!.spans.filter(s => s.unit !== 'heading');
    const shoes = spans.find(s => /Lomira/.test(s.text))!;
    recordModel(root, med.id, [{ key: shoes.key, silo: 'shopping' as never, sub: 'wishlist', flag: 'ok', margin: 0.001, alts: ['shopping/wishlist'] }], { model: 'embed:test', prompt: 'embed-v1' });
    const now = analyzeVault(root).find(x => x.file.id === med.id)!.byKey.get(shoes.key)!;
    expect(now.silo).toBe('health');
    expect(now.state).toBe('pending');
    for (const q of ['Kelvra kettle', 'Lomira shoes']) lookedFor(root, SHOP.id, q);
    const r = await review();
    expect(r.batches.flatMap(b => b.lines.map(l => l.key))).not.toContain(shoes.key);
    expect(r.batches.length).toBe(0);
    expect(reads(SHOP, { fileId: med.id, key: shoes.key })).toBe(false);
  });
  it('lines of the same area that no app looked for stay quiet: not added to the batch (measured: adding them doubled the questions)', async () => {
    const a = unsure('Kitchen', ['Buy the Kelvra kettle in steel.'])[0];
    const b = unsure('Runs', ['Order the Lomira trail shoes.'])[0];
    const quiet = unsure('Lamp', ['Compare prices for the Tavisel desk lamp.'])[0];
    lookedFor(root, SHOP.id, 'Kelvra kettle'); lookedFor(root, SHOP.id, 'Lomira shoes');
    const r = await review();
    expect(r.batches.length).toBe(1);
    expect(r.batches[0].lines.map(l => l.key).sort()).toEqual([a.key, b.key].sort());
    expect(r.batches[0].lines.map(l => l.key)).not.toContain(quiet.key);
  });
  it('a line taken out of a batch (unticked) is not filed with it, and waits to be asked on its own', async () => {
    const a = unsure('Kitchen', ['Buy the Kelvra kettle in steel.'])[0];
    const b = unsure('Runs', ['Order the Lomira trail shoes.'])[0];
    const c = unsure('Desk', ['Compare prices for the Tavisel desk lamp.'])[0];
    for (const q of ['Kelvra kettle', 'Lomira shoes', 'Tavisel lamp']) lookedFor(root, SHOP.id, q);
    expect((await review()).batches[0].lines.length).toBe(3);
    expect((await post('/api/review/decide-batch', { lines: [a, b], tags: ['shopping'] })).status).toBe(200);
    expect(loadState(root).state.user[c.key]).toBeUndefined();
    const r = await review();
    expect(r.items.filter(i => i.wanted).map(i => i.key)).toEqual([c.key]);
    expect(r.batches).toEqual([]);
  });
  it('lines looked for by different apps are not batched together', async () => {
    unsure('Kitchen', ['Buy the Kelvra kettle in steel.']);
    unsure('Runs', ['Order the Lomira trail shoes.']);
    lookedFor(root, SHOP.id, 'Kelvra kettle');
    lookedFor(root, FIT.id, 'Lomira shoes');
    expect((await review()).batches).toEqual([]);
  });
  it('at most 8 lines a batch; more come as further batches', async () => {
    const words = ['Kelvra', 'Lomira', 'Tavisel', 'Brodan', 'Quisel', 'Renvo', 'Pavlix', 'Zeltor', 'Jornus', 'Mepdan'];
    for (const w of words) unsure(w, [`Buy the ${w} kettle in steel.`]);
    for (const w of words) lookedFor(root, SHOP.id, w);
    const r = await review();
    expect(r.batches.map(b => b.lines.length).sort()).toEqual([2, 8]);
  });
  it('the server files only lines that sit together in one batch right now: anything else is refused and nothing is written', async () => {
    const a = unsure('Kitchen', ['Buy the Kelvra kettle in steel.'])[0];
    const b = unsure('Runs', ['Order the Lomira trail shoes.'])[0];
    // Waiting in another area (a hobby): never in a shopping batch.
    const quiet = unsure('Climb', ['Book the Tavisel climbing session.'], 'interests', 'hobbies')[0];
    lookedFor(root, SHOP.id, 'Kelvra kettle'); lookedFor(root, SHOP.id, 'Lomira shoes');
    await review();
    const before = JSON.stringify(loadState(root).state.user);
    const tries: unknown[] = [
      { lines: [a, quiet], tags: ['shopping'] },
      { lines: [a, { fileId: a.fileId, key: 'nope' }], tags: ['shopping'] },
      { lines: [a, b], tags: ['no-such-tag'] },
      { lines: [a, b] },
      { lines: [], tags: ['shopping'] },
      { lines: Array.from({ length: 9 }, () => a), tags: ['shopping'] },
      { lines: 'all', tags: ['shopping'] },
    ];
    for (const t of tries) expect((await post('/api/review/decide-batch', t)).status, JSON.stringify(t)).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(loadState(root).state.user)).toBe(before);
    // Answered on its own meanwhile: the batch is gone, and the old request is refused.
    expect((await post('/api/review/decide', { fileId: b.fileId, key: b.key, tags: ['shopping'] })).status).toBe(200);
    expect((await post('/api/review/decide-batch', { lines: [a, b], tags: ['shopping'] })).status).toBe(409);
  });
});

describe('the Review page draws a batch', () => {
  /** The page's own script, run with a stand-in page (as tests/review-ask-at-need.test.ts does). */
  function element(): any {
    const store: Record<string, unknown> = { textContent: '', innerHTML: '', value: '', dataset: {}, style: {}, hidden: false, checked: false };
    return new Proxy(store, { get: (t, k: string) => (k in t ? t[k] : k === 'classList' ? { add() {}, remove() {}, toggle() {}, contains: () => false } : k === 'querySelectorAll' ? () => [] : () => element()), set: (t, k: string, v) => { t[k] = v; return true; } });
  }
  it('once, listing every line with its note, with one row of answers; the lines are not asked again below', async () => {
    const a = unsure('Kitchen', ['Buy the Kelvra kettle in steel.'])[0];
    const b = unsure('Runs', ['Order the Lomira trail shoes.'])[0];
    lookedFor(root, SHOP.id, 'Kelvra kettle'); lookedFor(root, SHOP.id, 'Lomira shoes');
    const list = (await post('/api/review/list', {})).json;
    const tagList = (await post('/api/tags/list', {})).json;
    const html = renderTags('n');
    const script = [...html.matchAll(/<script nonce="n">([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
    const els = new Map<string, any>();
    const el = (id: string) => { if (!els.has(id)) els.set(id, element()); return els.get(id); };
    const ctx: Record<string, unknown> = {
      document: { getElementById: el, querySelector: () => element(), querySelectorAll: () => [], addEventListener: () => {}, createElement: () => element(), body: element(), documentElement: element() },
      window: {}, localStorage: { getItem: () => null, setItem: () => {} }, location: { hash: '', search: '', pathname: '/tags', reload: () => {} },
      fetch: async (p: string) => ({ ok: true, status: 200, json: async () => (p === '/api/review/list' ? list : tagList) }),
      setTimeout, clearTimeout, console, Promise, JSON, URLSearchParams, navigator: { clipboard: { writeText: async () => {} } }, matchMedia: () => ({ matches: false, addEventListener() {} }),
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(script, ctx);
    await new Promise(r => setTimeout(r, 50));
    const out = el('review').innerHTML as string;
    expect(el('toast').textContent).toBe('');
    expect(out).toMatch(/ShopBot looked for these 2 lines/);
    expect(out).toMatch(/Buy the Kelvra kettle in steel\..*\(Kitchen; looked for\)/);
    expect(out).toMatch(/Order the Lomira trail shoes\..*\(Runs; looked for\)/);
    expect(out.match(/type="checkbox" data-batch-line="b_[0-9a-f]{12}" value="\d" checked/g)!.length).toBe(2);
    expect(out).toMatch(/answer them one by one/);
    expect(out.match(/data-action="decide-batch"/g)!.length).toBeGreaterThanOrEqual(3);
    // Not asked twice: no single question for either line below the batch.
    expect(out).not.toContain(`data-action="decide" data-file="${a.fileId}" data-key="${a.key}"`);
    expect(out).not.toContain(`data-action="decide" data-file="${b.fileId}" data-key="${b.key}"`);
  });
});
