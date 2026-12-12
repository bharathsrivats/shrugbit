// Card fill: a line the whole-note reader named no tag for, with no held filing and no other
// suggestion, is offered the tag both sorting models guess first, when they agree on one of the person's own tags. What must hold:
// (1) the agreed tag is named on a one-tap card, one line per tap (never in bulk, a batch or a quick start card), and nothing is filed
// or delivered before the tap;
// (2) no fill when the two models disagree, or the guess is a built-in tag;
// (3) an everyday tag is never offered by the fill on a line with a private sign (it would be pre-selected);
// (4) a locked-area tag is offered only for a line whose own area is that tag's area, with no other locked area among its areas or
// detections and no protected subject of another or unknown area named for it;
// (5) the cards that exist today (the reader's own tag) are unchanged.
// Simulated notes, temporary vaults, loopback only; no model is called.
import { describe, it, expect, afterAll, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { compileWhitelist, createTag, tagsVersion } from '../src/context/tags.js';
import { analyzeVault, type SpanView } from '../src/sentinel/analyze.js';
import { loadState, recordModel, recordTags, recordWholeNote } from '../src/sentinel/state.js';
import { spanGate } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { WHOLE_NOTE_BY, enableWholeNote } from '../src/sentinel/whole-note.js';
import { noteHash, wholeNoteGeneration } from '../src/sentinel/whole-note-config.js';
import { createUiServer } from '../src/server.js';
import { freePort } from './helpers/ports.js';

process.env.CI = '1';
const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

interface NoteOpts { title?: string; top: string[]; pair?: string[]; silo?: 'interests' | 'health'; margin?: number }
interface FV { root: string; garden: string; knee: string; note: (text: string, o: NoteOpts) => { id: string; span: (t: string) => SpanView } }
function fv(): FV {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-cardfill-')); roots.push(root);
  const garden = createTag({ name: 'Garden', description: 'My vegetable plot and what grows there.', silo: 'interests', examples: ['Sowed the beans in row three.'] }, root).id;
  const knee = createTag({ name: 'My knee', description: 'My knee injury, physio and the surgeon.', silo: 'health', examples: ['Physio twice a week for the knee.'] }, root).id;
  enableWholeNote(root);
  const note: FV['note'] = (text, o) => {
    const id = addItem({ kind: 'note', title: o.title ?? 'Saturday', text, share: 'personal' }, root).id;
    const span = (t: string) => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.text === t)!;
    const sents = analyzeVault(root).find(a => a.file.id === id)!.spans.filter(s => s.unit !== 'heading');
    const health = o.silo === 'health';
    recordModel(root, id, sents.map(s => ({ key: s.key, silo: (o.silo ?? 'interests') as never, sub: health ? 'condition' : 'hobbies', flag: 'ok' as const, margin: o.margin ?? 0.9, alts: [health ? 'health/condition' : 'interests/hobbies', 'interests/media'] })), { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, id, sents.map(s => ({ key: s.key, tag: null, top: o.top, margin: 0.01, second: 0.3, ...(o.pair ? { pair: { model: 'embed:pair-test', top: o.pair, margin: 0.01, second: 0.3 } } : {}) })), `sig-${id}`);
    // The reader read the note and named no tag for the line (stored as the sweep stores it).
    const f = analyzeVault(root).find(a => a.file.id === id)!;
    const state = loadState(root).state;
    recordWholeNote(root, id, sents.map(s => ({ key: s.key, sig: state.tag![s.key].sig, h: 'h-test', nh: noteHash(f.file.title, f.file.body), g: wholeNoteGeneration(root)!, tag: null, named: { tag: null, prot: [], tv: tagsVersion(root) }, nameOnly: true as const })), WHOLE_NOTE_BY);
    return { id, span };
  };
  return { root, garden, knee, note };
}

let root = '';
let server: http.Server;
let origin = '';
let V: FV;
beforeEach(async () => {
  V = fv(); root = V.root;
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterEach(() => { server.close(); });
const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
type Item = { fileId: string; key: string; kind: string; lines?: Array<{ key: string }>; also?: Array<{ fileId: string; key: string }>; choices: Array<{ tag: string }>; oneLine?: true; suggest?: { tag: string; reader?: true; agree?: true; noBulk?: true; warn?: unknown } };
const list = async () => (await post('/api/review/list', { limit: 1000 })).json as { items: Item[]; batches: Array<{ lines: Array<{ fileId: string; key: string }> }>; quick: Array<{ lines: Array<{ fileId: string; key: string }> }> };
const cardOf = (items: Item[], id: string, key: string) => items.find(x => (x.fileId === id && x.key === key) || (x.fileId === id && x.lines?.some(l => l.key === key)) || x.also?.some(c => c.fileId === id && c.key === key));

describe('(1) the fill: both sorting models agree, the reader named nothing, nothing is held', () => {
  it('names the agreed everyday tag on a one-tap card, one line per tap, and files nothing before the tap', async () => {
    const t = 'Sowed the broad beans by the shed.';
    const a = V.note(t, { top: [V.garden, 'media'], pair: [V.garden, 'hobbies'] });
    const { grant } = createGrant({ vendor: 'Plot planner', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, compileWhitelist([V.garden], root), root);
    const { items, batches, quick } = await list();
    const c = cardOf(items, a.id, a.span(t).key);
    expect(c, 'a card for the line').toBeTruthy();
    expect(c!.suggest).toMatchObject({ tag: V.garden, agree: true, noBulk: true });
    expect(c!.suggest!.reader).toBeUndefined();
    expect(c!.choices[0].tag).toBe(V.garden);
    for (const g of [...batches, ...quick]) expect(g.lines).not.toContainEqual({ fileId: a.id, key: a.span(t).key });
    expect(spanGate(loadGrants(root).find(g => g.id === grant.id)!, a.span(t))).not.toBeNull();
    expect(loadState(root).state.user).toEqual({});
    // One tap files it.
    expect((await post('/api/review/decide', { fileId: a.id, key: a.span(t).key, tags: [V.garden] })).status).toBe(200);
    expect(Object.keys(loadState(root).state.user)).toEqual([a.span(t).key]);
  });
  it('names a locked-area tag only for a line whose own area is that tag\'s area', async () => {
    const t = 'Physio said to rest it for a week.';
    const a = V.note(t, { silo: 'health', top: [V.knee, 'media'], pair: [V.knee, 'media'] });
    const c = cardOf((await list()).items, a.id, a.span(t).key);
    expect(c, 'a card for the line').toBeTruthy();
    expect(c!.suggest).toMatchObject({ tag: V.knee, agree: true, noBulk: true });
  });
});

describe('(2) to (4) no fill', () => {
  it('when the two models disagree, or the agreed guess is a built-in tag', async () => {
    const t1 = 'Sowed the leeks in row two.';
    const a = V.note(t1, { top: [V.garden, 'media'], pair: ['media', V.garden] });
    const t2 = 'Watched the gardening show.';
    const b = V.note(t2, { title: 'Show', top: ['media', V.garden], pair: ['media', V.garden] });
    const { items } = await list();
    // Today's card for an everyday-area line (strict filing's built-in area tag) stays as it is; the fill adds nothing.
    const ca = cardOf(items, a.id, a.span(t1).key), cb = cardOf(items, b.id, b.span(t2).key);
    expect(ca?.suggest?.agree).toBeUndefined();
    expect(ca?.suggest?.tag).not.toBe(V.garden);
    expect(cb?.suggest?.agree).toBeUndefined();
    expect(cb?.suggest?.tag).not.toBe('media');
  });
  it('for an everyday tag on a line with a private sign (a locked tag among the guesses)', async () => {
    const t = 'Dug the plot before the clinic.';
    const a = V.note(t, { top: [V.garden, 'medical'], pair: [V.garden, 'media'] });
    const c = cardOf((await list()).items, a.id, a.span(t).key);
    expect(c?.suggest?.agree).toBeUndefined();
    expect(c?.suggest?.tag).not.toBe(V.garden);
    // The card that exists today keeps its warning.
    if (c?.suggest) expect(c.suggest.warn).toBeTruthy();
  });
  it('for a locked-area tag on a line outside its area', async () => {
    const t = 'Walked round the allotments.';
    const a = V.note(t, { top: [V.knee, 'media'], pair: [V.knee, 'media'] });
    const c = cardOf((await list()).items, a.id, a.span(t).key);
    expect(c?.suggest?.agree).toBeUndefined();
    expect(c?.suggest?.tag).not.toBe(V.knee);
  });
});

describe('(5) today\'s cards are unchanged', () => {
  it('the reader\'s own tag still leads its card, whatever the two models agree on', async () => {
    const t = 'Sowed the onions in row four.';
    const a = V.note(t, { top: ['media', 'hobbies'], pair: ['media', 'hobbies'] });
    const f = analyzeVault(root).find(x => x.file.id === a.id)!;
    const state = loadState(root).state;
    const s = f.spans.find(x => x.text === t)!;
    recordWholeNote(root, a.id, [{ key: s.key, sig: state.tag![s.key].sig, h: 'h-test', nh: noteHash(f.file.title, f.file.body), g: wholeNoteGeneration(root)!, tag: null, named: { tag: V.garden, prot: [], tv: tagsVersion(root) }, nameOnly: true as const }], WHOLE_NOTE_BY);
    const c = cardOf((await list()).items, a.id, a.span(t).key);
    expect(c!.suggest).toMatchObject({ tag: V.garden, reader: true });
    expect(c!.suggest!.agree).toBeUndefined();
  });
});
