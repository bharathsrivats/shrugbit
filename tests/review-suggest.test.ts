// The review page offers the sorter's clear first guess as a suggestion, and an import summary approves a whole column
// of one suggested tag at once. What must hold: a suggestion is only ever the tag layer's own scored first guess, clearly ahead; it is
// never an area that is locked or sensitive, never in a note that touches one, never invented when the tag layer has no verdict; its
// reason is said from the person's own tag and counts, never from another sentence of their notes; and "Approve all" files only lines
// whose suggestion is that tag, so a line in a locked area stays out of every app the person did not choose.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { compileWhitelist } from '../src/context/tags.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordTags, recordUser } from '../src/sentinel/state.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { spanGate } from '../src/sentinel/policy.js';
import { createUiServer } from '../src/server.js';
import { renderTags } from '../src/ui/tags.js';
import { renderImport } from '../src/ui/import.js';
import { runPage, stub } from './helpers/page-vm.js';
import { freePort } from './helpers/ports.js';
import { strictOff } from './helpers/strict-off.js';

// A fresh vault and server for every test, so one test's notes, filings and grants never decide what another sees in the queue.
let root = '';
let server: http.Server;
let origin = '';
beforeEach(async () => {
  root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-review-suggest-')));
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterEach(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
type Item = { fileId: string; key: string; kind: string; text: string; choices: Array<{ tag: string; sensitive: boolean }>; suggest?: { tag: string; name: string; reason: string } };
const queue = async () => (await post('/api/review/list', { limit: 1000 })).json.items as Item[];
const itemOf = async (at: { fileId: string; key: string }) => (await queue()).find(x => x.fileId === at.fileId && x.key === at.key);
const keysOf = (lines: Array<{ fileId: string; key: string }>) => lines.map(l => ({ fileId: l.fileId, key: l.key }));
const spanOf = (id: string, text: string) => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.text.includes(text))!;

/** A one-line note the area sorter filed by a small margin (so it waits), with the tag layer's verdict as given (none if `tag` is null). */
function waiting(text: string, area: [string, string], tag: { top: string[]; margin: number; second: number } | null, title = text.slice(0, 20)) {
  const n = addItem({ kind: 'note', title, text, share: 'personal' }, root);
  const sp = spanOf(n.id, text);
  recordModel(root, n.id, [{ key: sp.key, silo: area[0] as never, sub: area[1], flag: 'ok', margin: 0.004, alts: [`${area[0]}/${area[1]}`, 'shopping/groceries'] }], { model: 'embed:test', prompt: 'embed-v1' });
  if (tag) recordTags(root, n.id, [{ key: sp.key, tag: null, ...tag }], `sig-${Math.random()}`);
  return { fileId: n.id, key: sp.key };
}

describe('the suggestion on a waiting sentence', () => {
  it('is the tag layer\'s own first guess when it is clearly ahead, said from the tag and a count, never from another line', async () => {
    const n = addItem({ kind: 'note', title: 'Guitar', text: 'Restring the old guitar this weekend.\nBought new strings at the Halvorsen music shop.', share: 'personal' }, root);
    const a = spanOf(n.id, 'Restring');
    const b = spanOf(n.id, 'Halvorsen');
    recordModel(root, n.id, [{ key: a.key, silo: 'interests' as never, sub: 'hobbies', flag: 'ok', margin: 0.004, alts: ['interests/hobbies', 'shopping/groceries'] }], { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, n.id, [{ key: a.key, tag: null, top: ['hobbies', 'media'], margin: 0.2, second: 0.25 }], 'sig-a');
    recordUser(root, n.id, b.key, { tags: ['hobbies'] });
    const it = await itemOf({ fileId: n.id, key: a.key });
    expect(it).toBeTruthy();
    expect(it!.suggest?.tag).toBe('hobbies');
    expect(it!.suggest?.reason).toContain('Hobbies');
    expect(it!.suggest?.reason).toContain('Things you do for fun');
    expect(it!.suggest?.reason).toContain('You have filed 1 sentence under Hobbies');
    expect(it!.suggest?.reason).not.toMatch(/Halvorsen|strings|music shop/);
  });
  it('is absent when the tag layer is not clearly ahead, or has no verdict at all (never invented from the area)', async () => {
    const close = waiting('Pick a colour for the hallway rug.', ['interests', 'hobbies'], { top: ['hobbies', 'shopping'], margin: 0.01, second: 0.3 });
    const low = waiting('Something about the weekend maybe.', ['interests', 'hobbies'], { top: ['hobbies', 'shopping'], margin: 0.1, second: 0.1 });
    const none = waiting('Sand the bench before painting it.', ['interests', 'hobbies'], null);
    for (const at of [close, low, none]) {
      const it = await itemOf(at);
      expect(it, 'still waits for the person').toBeTruthy();
      expect(it!.suggest).toBeUndefined();
    }
  });
  it('is never a sensitive tag, a close call into a locked area, or a line in a note that touches a locked area', async () => {
    const sensitive = waiting('Book the follow-up for the knee next month.', ['interests', 'hobbies'], { top: ['medical', 'hobbies'], margin: 0.2, second: 0.25 });
    // A close call into a locked area, with the tag layer clearly ahead on an everyday tag: Keep private stays the default.
    const n = addItem({ kind: 'note', title: 'Pizza night', text: 'Ten grams of salt in the dough.', share: 'personal' }, root);
    const sp = spanOf(n.id, 'salt');
    recordModel(root, n.id, [{ key: sp.key, silo: 'health' as never, sub: 'condition', flag: 'ok', margin: 0.004, alts: ['health/condition', 'interests/hobbies'] }], { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, n.id, [{ key: sp.key, tag: null, top: ['hobbies', 'media'], margin: 0.2, second: 0.25 }], 'sig-locked');
    const locked = { fileId: n.id, key: sp.key };
    // A note whose other line a rule locks (a medicine): its waiting line offers the private area first, with nothing pre-selected.
    // (Its own paragraph: in the same one it would take the medicine's area, control 292c.)
    // And a line of more than six words with nothing that points back, since a short one right after it now takes the medicine's area too.
    const m = addItem({ kind: 'note', title: 'Morning', text: 'Taking metformin 500mg twice a day.\n\nWater the tomatoes in the back garden after breakfast every morning.', share: 'personal' }, root);
    const w = spanOf(m.id, 'tomatoes');
    recordModel(root, m.id, [{ key: w.key, silo: 'interests' as never, sub: 'hobbies', flag: 'ok', margin: 0.004, alts: ['interests/hobbies', 'shopping/groceries'] }], { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, m.id, [{ key: w.key, tag: null, top: ['hobbies', 'media'], margin: 0.2, second: 0.25 }], 'sig-near');
    const near = { fileId: m.id, key: w.key };
    for (const at of [sensitive, locked, near]) {
      const it = await itemOf(at);
      expect(it, 'still waits for the person').toBeTruthy();
      expect(it!.suggest).toBeUndefined();
    }
    expect((await itemOf(locked))!.kind).toBe('locked');
  });
});

describe('the same line in two notes', () => {
  it('carries no suggestion when one copy is a close call into a locked area, and is in no column to approve at once', async () => {
    const text = 'Bring the blue folder on Thursday.';
    const clear = waiting(text, ['interests', 'hobbies'], { top: ['hobbies', 'media'], margin: 0.2, second: 0.25 }, 'Copy one');
    const n = addItem({ kind: 'note', title: 'Copy two', text, share: 'personal' }, root);
    const sp = spanOf(n.id, 'blue folder');
    recordModel(root, n.id, [{ key: sp.key, silo: 'health' as never, sub: 'condition', flag: 'ok', margin: 0.004, alts: ['health/condition', 'interests/hobbies'] }], { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, n.id, [{ key: sp.key, tag: null, top: ['hobbies', 'media'], margin: 0.2, second: 0.25 }], 'sig-copy');
    const it = (await queue()).find(x => (x.fileId === clear.fileId && x.key === clear.key) || (x.fileId === n.id && x.key === sp.key))!;
    expect(it).toBeTruthy();
    expect(it.kind).toBe('locked');
    expect(it.suggest).toBeUndefined();
    const grid = (await post('/api/review/grid', {})).json.columns as Array<{ approve: boolean; lines: Array<{ fileId: string; key: string }> }>;
    for (const c of grid.filter(c => c.approve)) for (const at of [clear, { fileId: n.id, key: sp.key }]) expect(keysOf(c.lines)).not.toContainEqual(at);
    // A close call is named as one in the summary, never under its everyday next guess (Hobbies here).
    expect((grid as Array<{ id: string; name: string }>).find(c => c.id === 'p:close-call')?.name).toBe('Close calls');
  });
});

describe('alike lines of one note asked once', () => {
  it('carry a suggestion only when every line has the same one', async () => {
    const n = addItem({ kind: 'note', title: 'Banana bread', text: 'Preheat the oven to 180.\nMash three ripe bananas.', share: 'personal' }, root);
    const a = spanOf(n.id, 'Preheat');
    const b = spanOf(n.id, 'Mash');
    recordModel(root, n.id, [a, b].map(sp => ({ key: sp.key, silo: 'interests' as never, sub: 'hobbies', flag: 'ok' as const, margin: 0.004, alts: ['interests/hobbies', 'shopping/groceries'] })), { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, n.id, [{ key: a.key, tag: null, top: ['hobbies', 'media'], margin: 0.2, second: 0.25 }, { key: b.key, tag: null, top: ['hobbies', 'media'], margin: 0.01, second: 0.3 }], 'sig-batch');
    const it = (await queue()).find(x => x.fileId === n.id) as Item & { lines?: unknown[] };
    expect(it.lines).toHaveLength(2);
    expect(it.suggest).toBeUndefined();
  });
});

describe('approving the ticked lines of one suggested tag', () => {
  it('files only lines whose suggestion is that tag; a locked or sensitive line ticked and sent with them is skipped and stays out of the app', async () => {
    const good = [0, 1, 2].map(i => waiting(`Practise the ${['scales', 'chords', 'riffs'][i]} for twenty minutes.`, ['interests', 'hobbies'], { top: ['hobbies', 'media'], margin: 0.2, second: 0.25 }));
    const sens = waiting('Ask about the new inhaler dose.', ['interests', 'hobbies'], { top: ['medical', 'hobbies'], margin: 0.2, second: 0.25 });
    const n = addItem({ kind: 'note', title: 'Dinner', text: 'Dress is the navy one.', share: 'personal' }, root);
    const sp = spanOf(n.id, 'navy');
    recordModel(root, n.id, [{ key: sp.key, silo: 'beliefs' as never, sub: 'religion', flag: 'ok', margin: 0.004, alts: ['beliefs/religion', 'interests/hobbies'] }], { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, n.id, [{ key: sp.key, tag: null, top: ['hobbies'], margin: 0.2, second: 0.25 }], 'sig-navy');
    const locked = { fileId: n.id, key: sp.key };
    // An app whitelisted for Hobbies alone.
    const { grant } = createGrant({ vendor: 'Hobby app', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, compileWhitelist(['hobbies'], root), root);
    const reads = (at: { fileId: string; key: string }) => spanGate(loadGrants(root).find(g => g.id === grant.id)!, analyzeVault(root).find(a => a.file.id === at.fileId)!.byKey.get(at.key)!) === null;
    for (const at of [...good, sens, locked]) expect(reads(at), 'nothing reaches the app before the tap').toBe(false);

    const grid = (await post('/api/review/grid', {})).json.columns as Array<{ id: string; tag: string | null; approve: boolean; private: boolean; count: number; sample: string[]; lines: Array<{ fileId: string; key: string }> }>;
    const hob = grid.find(c => c.approve && c.tag === 'hobbies')!;
    expect(hob).toBeTruthy();
    for (const at of good) expect(keysOf(hob.lines)).toContainEqual(at);
    // Each line comes with its own text and note, for the person to read before ticking it.
    expect((hob.lines as Array<{ key: string; text?: string; title?: string }>).find(l => l.key === good[0].key)).toMatchObject({ text: 'Practise the scales for twenty minutes.' });
    expect(hob.sample.length).toBeLessThanOrEqual(5);
    // The locked line and the sensitive one are in no column that can be approved at once, and those columns send no lines.
    for (const c of grid.filter(c => c.approve)) for (const at of [sens, locked]) expect(keysOf(c.lines)).not.toContainEqual(at);
    for (const c of grid.filter(c => !c.approve)) expect(c.lines).toEqual([]);
    expect(grid.some(c => c.private && c.count > 0)).toBe(true);
    // No column that stays private is named after an everyday guess.
    expect(grid.filter(c => c.private).every(c => c.tag !== 'hobbies')).toBe(true);

    expect((await post('/api/review/decide-batch', { lines: Array.from({ length: 9 }, () => good[0]), suggested: 'hobbies' })).status).toBe(400);
    expect((await post('/api/review/decide-batch', { lines: [good[0]], suggested: 'hobbies', hold: true })).status).toBe(400);
    expect((await post('/api/review/decide-batch', { lines: [sens], suggested: 'medical' })).json.filed).toBe(0);
    const r = await post('/api/review/decide-batch', { lines: [...good, sens, locked], suggested: 'hobbies' });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ filed: 3, skipped: 2 });
    for (const at of good) expect(reads(at), 'the approved lines reach the Hobbies app').toBe(true);
    for (const at of [sens, locked]) {
      expect(reads(at), 'a skipped line stays out').toBe(false);
      expect(analyzeVault(root).find(a => a.file.id === at.fileId)!.byKey.get(at.key)!.user).toBeNull();
      expect(await itemOf(at), 'and still waits for the person').toBeTruthy();
    }
  });
});

describe('the pages', () => {
  const view = { tags: [{ id: 'hobbies', name: 'Hobbies', description: 'Things you do for fun', sensitive: false, count: 0 }, { id: 'medical', name: 'Medical', description: '', sensitive: true, count: 0 }], apps: [], review: 2, strictness: 'strict' };
  const item = (o: Partial<Item> & { key: string }) => ({ fileId: 'f1', title: 'T', text: 'A line.', kind: 'area', choices: [{ tag: 'hobbies', name: 'Hobbies', sensitive: false }], wanted: { count: 1, apps: ['App'] }, ...o });
  const columns = [
    { id: 's:hobbies', tag: 'hobbies', name: 'Hobbies', approve: true, private: false, count: 19, sample: ['a', 'b', 'c', 'd', 'e'], lines: Array.from({ length: 19 }, (_, i) => ({ fileId: 'f', key: `k${i}`, title: 'Note', text: `Line ${i}.` })) },
    { id: 'p:medical', tag: 'medical', name: 'Medical', approve: false, private: true, count: 4, sample: ['x'], lines: [] },
  ];
  const answers = (calls: Array<{ path: string; body: any }>) => (p: string, body: any) => {
    calls.push({ path: p, body });
    if (p === '/api/tags/list') return view;
    if (p === '/api/review/list') return { items: [item({ key: 'k1', suggest: { tag: 'hobbies', name: 'Hobbies', reason: 'Best match among your tags: Hobbies ("Things you do for fun").' } }), item({ key: 'k2', kind: 'locked', choices: [{ tag: 'medical', name: 'Medical', sensitive: true }, { tag: 'hobbies', name: 'Hobbies', sensitive: false }], suggest: { tag: 'hobbies', name: 'Hobbies', reason: 'x' } })], batches: [], phones: [], wantedTotal: 2 };
    if (p === '/api/review/grid') return { columns };
    if (p === '/api/review/decide-batch') return { filed: body.lines.length, skipped: 0 };
    return {};
  };
  it('the Tags page shows the suggestion pre-selected with one Approve, and none on a close call into a private area', async () => {
    const calls: Array<{ path: string; body: any }> = [];
    const pg = runPage(renderTags('n'), { api: answers(calls) });
    await pg.settle();
    const html = pg.el('review').innerHTML as string;
    const k1 = html.slice(html.indexOf('data-key="k1"'), html.indexOf('data-key="k2"'));
    const k2 = html.slice(html.indexOf('data-key="k2"'));
    expect(k1).toMatch(/<button type="button" class="primary" data-action="decide" data-file="f1" data-key="k1" data-tags="hobbies"[^>]*>Approve Hobbies<\/button>/);
    expect(k1).toContain('class="picked"');
    expect(k1).toContain('Things you do for fun');
    expect(k2).not.toContain('Approve Hobbies');
    expect(k2).not.toContain('class="picked"');
    // The Approve button comes before the other choices, so Tab reaches it first in its line.
    expect(k1.indexOf('Approve Hobbies')).toBeLessThan(k1.indexOf('>Hobbies</button>'));
  });
  it('the summary offers "Review N lines" per suggested tag, never a bulk approve; nothing is ticked for the person; only ticked lines are sent, in groups of 8', async () => {
    for (const render of [() => renderTags('n'), () => renderImport({ notes: 3, sorting: false }, 'n')]) {
      const calls: Array<{ path: string; body: any }> = [];
      const pg = runPage(render(), { api: answers(calls), hash: '#suggestions' });
      await pg.settle();
      const html = pg.el('grid').innerHTML as string;
      expect(html).toContain('Hobbies 19, Medical 4 kept private');
      // No button files a whole column: only a way to read it.
      expect(html).not.toMatch(/approve-column|Approve all/);
      expect(html).toContain('data-action="review-column" data-col="s:hobbies">Review 19 lines</button>');
      expect(html).not.toContain('data-col="p:medical"');
      expect(html).toContain('Keep private (default)');
      // The one-by-one questions are on the Tags page: "below" there, a link to it from the Import page.
      expect(html).toContain(render.toString().includes('renderTags') ? 'one by one, below.' : 'one by one, on the <a href="/tags"><span class="adv">Tags</span><span class="basic">Review</span> page</a>.');
      // A private column cannot be opened for ticking, even by a forged press.
      pg.handlers['review-column'](stub({ dataset: { col: 'p:medical', action: 'review-column' } }));
      expect(pg.el('grid-review').innerHTML).toBe('');
      pg.handlers['review-column'](stub({ dataset: { col: 's:hobbies', action: 'review-column' } }));
      const panel = pg.el('grid-review').innerHTML as string;
      expect(panel).toContain('These are guesses: about 6 in 10 are right, so read before you approve.');
      expect(panel).toContain('55% to 67%');
      expect(panel).toContain('data-action="grid-select-all">Select all</button>');
      expect(panel).toContain('Approve ticked (0)</button>');
      expect(panel).toMatch(/id="grid-approve" data-action="approve-ticked" disabled/);
      const boxes = [...panel.matchAll(/<input type="checkbox" data-grid-line="s:hobbies" value="(\d+)"([^>]*)>/g)];
      expect(boxes).toHaveLength(19);
      expect(boxes.every(m => !/checked/.test(m[2])), 'nothing is ticked by default').toBe(true);
      // The page reads the tick boxes; give it 19, of which the person ticked 0, then 10 of them.
      const inputs = boxes.map(m => stub({ checked: false, value: m[1], dataset: { gridLine: 's:hobbies' } }));
      pg.query.set('input[data-grid-line]', inputs);
      await pg.handlers['approve-ticked'](stub({}));
      expect(calls.filter(c => c.path === '/api/review/decide-batch'), 'nothing ticked: nothing sent').toHaveLength(0);
      for (const i of [0, 2, 3, 5, 7, 8, 11, 12, 15, 18]) inputs[i].checked = true;
      await pg.handlers['approve-ticked'](stub({}));
      await pg.settle();
      const sent = calls.filter(c => c.path === '/api/review/decide-batch');
      expect(sent.map(c => c.body.lines.length)).toEqual([8, 2]);
      expect(sent.flatMap(c => c.body.lines.map((l: { key: string }) => l.key))).toEqual(['k0', 'k2', 'k3', 'k5', 'k7', 'k8', 'k11', 'k12', 'k15', 'k18']);
      expect(sent.every(c => c.body.suggested === 'hobbies' && c.body.tags === undefined && c.body.hold === undefined)).toBe(true);
      // Select all ticks every line of the open list; it still takes a second press to file them.
      for (const i of inputs) i.checked = false;
      pg.handlers['review-column'](stub({ dataset: { col: 's:hobbies', action: 'review-column' } }));
      pg.handlers['grid-select-all'](stub({}));
      expect(inputs.every(i => i.checked)).toBe(true);
      expect(calls.filter(c => c.path === '/api/review/decide-batch')).toHaveLength(2);
    }
  });
});
