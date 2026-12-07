// Quick start on the Review page: once the person has a tag of their own, waiting lines are offered as cards grouped by the
// sorter's first guess (at most 8 lines a card, biggest groups first). The batch rules hold unchanged and no line with any sign
// of a private area joins; nothing is filed except by the person's tap; the server files only a card that is, right now, one of
// the quick start cards, under that card's own tag or as kept private. Sample notes, a scratch vault, loopback only.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { compileWhitelist, createTag } from '../src/context/tags.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { loadState, recordModel, recordTags } from '../src/sentinel/state.js';
import { createGrant, updateGrantScope } from '../src/connect/grants.js';
import { createUiServer } from '../src/server.js';
import { renderTags } from '../src/ui/tags.js';
import { runPage, stub } from './helpers/page-vm.js';
import { keepEnv } from './helpers/env.js';
import { freePort } from './helpers/ports.js';
import { strictOff } from './helpers/strict-off.js';

const restoreEnv = keepEnv(['SHRUGBIT_OLLAMA_URL']);
let root = '';
let server: http.Server;
let origin = '';
let T: { garden: string; choir: string; debts: string };

beforeAll(() => { process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:9'; });
afterAll(() => restoreEnv());
beforeEach(async () => {
  root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-quick-start-')));
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterEach(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });

/** The person's own tags, and an app that holds all three, so each line the tag layer is unsure of waits for a tap. */
function ownTags() {
  T = {
    garden: createTag({ name: 'Allotment', description: 'my vegetable plot', silo: 'interests', examples: ['Sowed the broad beans.'] }, root).id,
    choir: createTag({ name: 'Choir', description: 'rehearsals of the choir', silo: 'interests', examples: ['Rehearsal moved to Thursday.'] }, root).id,
    debts: createTag({ name: 'Debts', description: 'what I owe', silo: 'money', examples: ['Owe Halvard two hundred.'] }, root).id,
  };
  const app = createGrant({ vendor: 'Plot planner', kinds: ['note'], shares: ['personal'] }, root).grant;
  updateGrantScope(app.id, compileWhitelist([T.garden, T.choir, T.debts], root), root);
}

const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
type Card = { id: string; choice: { tag: string; name: string; sensitive: boolean }; choices: Array<{ tag: string; sensitive: boolean }>; lines: Array<{ fileId: string; key: string; text: string }> };
const list = async () => (await post('/api/review/list', { limit: 1000 })).json as { items: Array<{ key: string; kind: string; why?: string; also?: unknown[]; lines?: Array<{ key: string }> }>; quick: Card[]; selfFiled: number; sorting: boolean };
const at = (l: { fileId: string; key: string }) => ({ fileId: l.fileId, key: l.key });

/** A note filed clearly in an everyday area whose tag the tag layer is not sure of: first guess `top[0]`. */
function note(text: string, top: string[], opts: { area?: [string, string]; margin?: number; alts?: string[]; title?: string } = {}) {
  const n = addItem({ kind: 'note', title: opts.title ?? text.slice(0, 20), text, share: 'personal' }, root);
  const sp = analyzeVault(root).find(a => a.file.id === n.id)!.spans.filter(s => s.unit !== 'heading')[0];
  const [silo, sub] = opts.area ?? ['interests', 'hobbies'];
  recordModel(root, n.id, [{ key: sp.key, silo: silo as never, sub, flag: 'ok', margin: opts.margin ?? 0.5, alts: opts.alts ?? [`${silo}/${sub}`, 'interests/media'] }], { model: 'embed:test', prompt: 'embed-v1' });
  recordTags(root, n.id, [{ key: sp.key, tag: null, top, margin: 0.01, second: 0.3 }], `sig-${n.id}`);
  return { fileId: n.id, key: sp.key };
}
const WORDS = ['Kelvra', 'Lomira', 'Tavisel', 'Brodan', 'Quisel', 'Renvo', 'Pavlix', 'Zeltor', 'Jornus', 'Mepdan'];
const garden = (n: number) => WORDS.slice(0, n).map(w => note(`Water the ${w} bed this week.`, [T.garden, 'hobbies']));
const choir = (n: number) => WORDS.slice(0, n).map(w => note(`Rehearse the ${w} song on Friday.`, [T.choir, 'hobbies']));
const keysOf = (cards: Card[]) => cards.flatMap(c => c.lines.map(l => l.key));

describe('the quick start cards', () => {
  it('group waiting lines by the first guess, at most 8 a card, biggest group first', async () => {
    ownTags();
    const c = choir(3);
    const g = garden(10);
    const r = await list();
    expect(r.quick.map(x => [x.choice.tag, x.lines.length])).toEqual([[T.garden, 8], [T.garden, 2], [T.choir, 3]]);
    expect(keysOf(r.quick).sort()).toEqual([...c, ...g].map(x => x.key).sort());
    expect(r.quick.every(x => x.choices.length === 1 && x.choices[0].tag === x.choice.tag && !x.choice.sensitive)).toBe(true);
  });

  it('are not offered while the person has no tag of their own', async () => {
    const app = createGrant({ vendor: 'ShopBot', kinds: ['note'], shares: ['personal'] }, root).grant;
    updateGrantScope(app.id, compileWhitelist(['hobbies'], root), root);
    note('Water the Kelvra bed.', ['hobbies', 'media']);
    note('Water the Lomira bed.', ['hobbies', 'media']);
    const r = await list();
    expect(r.items.length).toBe(2);
    expect(r.quick).toEqual([]);
  });

  it('never hold a line with any sign of a private area, a copy, or a card for a sensitive tag', async () => {
    ownTags();
    const good = garden(2);
    const bad = {
      sensitiveChoice: note('Water the Nettle bed.', [T.garden, T.debts]),
      sensitiveGuess: note('Pay Halvard for the seeds.', [T.debts, T.garden]),
      sensitiveGuess2: note('Pay Ottilie for the compost.', [T.debts, T.garden]),
      closeCall: note('Water the Sorrel bed.', [T.garden, 'hobbies'], { area: ['health', 'care'], margin: 0.001 }),
      lockedNearby: note('Water the Mallow bed.', [T.garden, 'hobbies'], { area: ['interests', 'hobbies'], margin: 0.001, alts: ['interests/hobbies', 'health/care'] }),
      copyA: note('Water the Yarrow bed.', [T.garden, 'hobbies'], { title: 'Copy one' }),
      copyB: note('Water the Yarrow bed.', [T.garden, 'hobbies'], { title: 'Copy two' }),
    };
    // A line in a note whose other line a rule locks (a medicine).
    const med = addItem({ kind: 'note', title: 'Errands', text: 'Taking metformin 500mg twice a day.\n\nWater the Comfrey bed.', share: 'personal' }, root);
    const spans = analyzeVault(root).find(a => a.file.id === med.id)!.spans;
    const comfrey = spans.find(s => /Comfrey/.test(s.text))!;
    recordModel(root, med.id, [{ key: comfrey.key, silo: 'interests' as never, sub: 'hobbies', flag: 'ok', margin: 0.5, alts: ['interests/hobbies'] }], { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, med.id, [{ key: comfrey.key, tag: null, top: [T.garden, 'hobbies'], margin: 0.01, second: 0.3 }], 'sig-med');
    const r = await list();
    // The excluded lines do wait: they are asked one by one, so the card rules are what keeps them out.
    const waiting = new Set(r.items.flatMap(i => [i.key, ...(i.lines?.map(l => l.key) ?? [])]));
    for (const k of [bad.sensitiveChoice.key, bad.sensitiveGuess.key, bad.lockedNearby.key, comfrey.key]) expect(waiting.has(k), k).toBe(true);
    expect(r.quick.map(x => x.lines.length)).toEqual([2]);
    expect(keysOf(r.quick).sort()).toEqual(good.map(x => x.key).sort());
    expect(r.quick.some(x => x.choice.tag === T.debts || x.choice.sensitive)).toBe(false);
  });
});

describe('answering a quick start card', () => {
  it('files the ticked lines under the card tag; an unticked line is not filed and keeps waiting', async () => {
    ownTags();
    garden(3);
    const card = (await list()).quick[0];
    const [a, b, c] = card.lines;
    const r = await post('/api/review/decide-batch', { quick: card.id, lines: [a, b].map(at), tags: [T.garden] });
    expect(r.status).toBe(200);
    expect(r.json.filed).toBe(2);
    const user = loadState(root).state.user;
    expect(user[a.key]?.tags).toEqual([T.garden]);
    expect(user[b.key]?.tags).toEqual([T.garden]);
    expect(user[c.key]).toBeUndefined();
    const after = await list();
    expect(after.items.map(i => i.key)).toContain(c.key);
  });

  it('"Keep these private" holds the lines sent', async () => {
    ownTags();
    garden(2);
    const card = (await list()).quick[0];
    expect((await post('/api/review/decide-batch', { quick: card.id, lines: card.lines.map(at), hold: true })).status).toBe(200);
    for (const l of card.lines) expect(loadState(root).state.user[l.key]?.hold).toBe(true);
  });

  it('refuses a forged, mixed, stale or retagged request, and writes nothing', async () => {
    ownTags();
    const g = garden(3);
    choir(2);
    const outside = note('Pay Halvard for the seeds.', [T.debts, T.garden]);
    const [gc, cc] = (await list()).quick;
    const before = JSON.stringify(loadState(root).state.user);
    const tries: Array<[number, unknown]> = [
      // A card that never existed, or the id of another card.
      [409, { quick: 'q_000000000000', lines: gc.lines.map(at), tags: [T.garden] }],
      [409, { quick: cc.id, lines: gc.lines.map(at), tags: [T.choir] }],
      // Lines of two cards together, or a line that is on no card.
      [409, { quick: gc.id, lines: [at(gc.lines[0]), at(cc.lines[0])], tags: [T.garden] }],
      [409, { quick: gc.id, lines: [at(gc.lines[0]), outside], tags: [T.garden] }],
      // Without the card id these lines are no batch an app looked for.
      [409, { lines: gc.lines.map(at), tags: [T.garden] }],
      // Any tag but the card's own, a sensitive one, two answers at once.
      [400, { quick: gc.id, lines: gc.lines.map(at), tags: [T.choir] }],
      [400, { quick: gc.id, lines: gc.lines.map(at), tags: [T.debts] }],
      [400, { quick: gc.id, lines: gc.lines.map(at), tags: [T.garden, T.debts] }],
      [400, { quick: gc.id, lines: gc.lines.map(at) }],
      [400, { quick: gc.id, lines: gc.lines.map(at), tags: [T.garden], hold: true }],
      [400, { quick: gc.id, lines: gc.lines.map(at), suggested: T.garden }],
    ];
    for (const [status, body] of tries) expect((await post('/api/review/decide-batch', body)).status, JSON.stringify(body)).toBe(status);
    expect(JSON.stringify(loadState(root).state.user)).toBe(before);
    // The card changes (one of its lines is answered on its own): the old id is refused, even for the lines that are still on it.
    expect((await post('/api/review/decide', { fileId: g[0].fileId, key: g[0].key, hold: true })).status).toBe(200);
    const left = gc.lines.filter(l => l.key !== g[0].key);
    expect((await post('/api/review/decide-batch', { quick: gc.id, lines: left.map(at), tags: [T.garden] })).status).toBe(409);
    for (const l of left) expect(loadState(root).state.user[l.key]).toBeUndefined();
  });

  it('the review list counts the sentences the tag layer files by itself, never the ones you answered', async () => {
    ownTags();
    garden(3);
    const later = note('Prune the Hazel by the gate.', [T.choir, 'hobbies']);
    const start = await list();
    expect(start.selfFiled).toBe(0);
    expect(typeof start.sorting).toBe('boolean');
    const card = start.quick[0];
    expect((await post('/api/review/decide-batch', { quick: card.id, lines: card.lines.map(at), tags: [card.choice.tag] })).status).toBe(200);
    expect((await list()).selfFiled).toBe(0);
    // What a later sort does when it becomes sure: the verdict names the tag.
    recordTags(root, later.fileId, [{ key: later.key, tag: T.choir, top: [T.choir], margin: 0.5 }], 'sig-later');
    expect((await list()).selfFiled).toBe(1);
  });
});

describe('the Review page', () => {
  it('offers quick start, draws the same batch card with its own heading, and shows the progress after an answer', async () => {
    ownTags();
    garden(3);
    const sent: Array<Record<string, unknown>> = [];
    let answered = false;
    const first = await list();
    const tagList = (await post('/api/tags/list', {})).json;
    const api = async (p: string, body?: unknown) => {
      if (p === '/api/tags/list') return tagList;
      if (p === '/api/review/list') return answered ? { ...first, quick: [], selfFiled: first.selfFiled + 4, sorting: false } : first;
      if (p === '/api/review/grid') return { columns: [] };
      if (p === '/api/review/decide-batch') { sent.push(body as Record<string, unknown>); answered = true; return { filed: 3 }; }
      return {};
    };
    const pg = runPage(renderTags('n'), { api });
    await pg.settle();
    expect(pg.el('quickstart').innerHTML).toMatch(/Quick start/);
    expect(pg.el('quickstart').innerHTML).toMatch(/data-action="quick-start"/);
    expect(pg.el('quickstart').innerHTML).not.toContain('data-batch-line');
    pg.handlers['quick-start']({ dataset: {} });
    await pg.settle();
    const card = first.quick[0];
    const drawn = pg.el('quickstart').innerHTML as string;
    expect(drawn).toContain('3 lines that look like Allotment');
    expect(drawn).toContain(`data-batch="${card.id}"`);
    expect(drawn.match(/type="checkbox" data-batch-line="q_[0-9a-f]{12}" value="\d" checked/g)!.length).toBe(3);
    expect(drawn).toContain('Keep these private');
    expect(drawn).not.toContain('looked for');
    expect(drawn).not.toContain('Everything else (everyday)');
    expect(pg.el('review').hidden).toBe(true);
    // The third box unticked, then one tap: only the two ticked lines are sent, with the card's id and tag.
    pg.query.set(`input[data-batch-line="${card.id}"]`, [0, 1, 2].map(i => Object.assign(stub(), { value: String(i), checked: i !== 2 })));
    void pg.handlers['decide-batch']({ dataset: { batch: card.id, tags: card.choice.tag } });
    await pg.settle();
    expect(sent).toEqual([{ lines: card.lines.slice(0, 2).map(at), quick: card.id, tags: [card.choice.tag] }]);
    expect(pg.el('quickstart').innerHTML).toContain('4 more sentences now file themselves.');
  });
});
