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
import { createTag, tagsVersion, tagExamples, listTags, teachTag, learnFromTap, tapCounts } from '../src/context/tags.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { analyzeVault, type SpanView } from '../src/sentinel/analyze.js';
import { loadState, recordModel, recordTags, recordUser, recordWholeNote, spanKey } from '../src/sentinel/state.js';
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


const taughtFor = (tag: string) => tagExamples(root).filter(e => e.tag === tag && e.weight === 3).map(e => e.text);
const taps = async (tag: string) => ((await post('/api/tags/list', {})).json.tags as Array<{ id: string; taps?: { accepted: number; corrected: number } }>).find(t => t.id === tag)?.taps;

describe('taps teach', () => {
  it('(a) a tap on the suggestion files the line and teaches its tag', async () => {
    const t = 'Sowed the broad beans by the shed.';
    const a = V.note(t, { top: [V.garden, 'media'], pair: [V.garden, 'hobbies'] });
    expect(taughtFor(V.garden)).not.toContain(t);
    expect((await post('/api/review/decide', { fileId: a.id, key: a.span(t).key, tags: [V.garden] })).status).toBe(200);
    expect(Object.keys(loadState(root).state.user)).toEqual([a.span(t).key]);
    expect(taughtFor(V.garden)).toContain(t);
    // Tapping again does not duplicate it.
    await post('/api/review/decide', { fileId: a.id, key: a.span(t).key, tags: [V.garden] });
    expect(taughtFor(V.garden).filter(x => x === t)).toHaveLength(1);
  });
  it('(b) a correction (another tag than the suggestion) teaches the chosen tag, not the suggested one', async () => {
    const cook = createTag({ name: 'Cooking', description: 'Recipes and what I cook.', silo: 'interests', examples: ['Made a leek soup.'] }, root).id;
    const t = 'Sowed the broad beans by the shed.';
    const a = V.note(t, { top: [V.garden, 'media'], pair: [V.garden, 'hobbies'] });
    expect((await post('/api/review/decide', { fileId: a.id, key: a.span(t).key, tags: [cook] })).status).toBe(200);
    expect(taughtFor(cook)).toContain(t);
    expect(taughtFor(V.garden)).not.toContain(t);
  });
  it('(c) a line with a private sign is filed by the tap but never taught', async () => {
    const t = 'Dug the plot before the clinic.';
    const a = V.note(t, { top: [V.garden, 'medical'], pair: [V.garden, 'media'] });
    const r = await post('/api/review/decide', { fileId: a.id, key: a.span(t).key, tags: [V.garden] });
    expect(r.status).toBe(200);
    expect(Object.keys(loadState(root).state.user)).toEqual([a.span(t).key]);
    expect(taughtFor(V.garden)).not.toContain(t);
    const t2 = 'Physio said to rest it for a week.';
    const b = V.note(t2, { title: 'Clinic', silo: 'health', top: [V.knee, 'media'], pair: [V.knee, 'media'] });
    expect((await post('/api/review/decide', { fileId: b.id, key: b.span(t2).key, tags: [V.knee] })).status).toBe(200);
    expect(taughtFor(V.knee)).not.toContain(t2);
    expect(taughtFor(V.garden)).not.toContain(t);
    // Control: a plain line tapped the same way is taught, so the refusals above are the guard and not a dead path.
    const tc = 'Staked the peas along the fence.';
    const c = V.note(tc, { title: 'Plain', top: [V.garden, 'media'], pair: [V.garden, 'hobbies'] });
    expect((await post('/api/review/decide', { fileId: c.id, key: c.span(tc).key, tags: [V.garden] })).status).toBe(200);
    expect(taughtFor(V.garden)).toContain(tc);
  });
  it('(d) a Chest value is never taught (the lesson step refuses it without throwing)', async () => {
    const t = 'The shed code is turnip-4471-gate for the beans.';
    const a = V.note(t, { top: [V.garden, 'media'], pair: [V.garden, 'hobbies'] });
    encryptVault(root, { keychain: false, passphrase: 'taps teach test passphrase, long enough' });
    addChestItem({ label: 'Allotment gate code', kind: 'password', value: 'turnip-4471-gate' }, root);
    const r = await post('/api/review/decide', { fileId: a.id, key: a.span(t).key, tags: [V.garden] });
    // Today the review queue itself refuses a line holding a Chest value (409): nothing is filed, nothing is taught.
    expect([200, 409]).toContain(r.status);
    expect(taughtFor(V.garden).join('\n')).not.toContain('turnip-4471-gate');
    // The lesson step on its own: a Chest value is refused without throwing and without a count, and the next clean tap still files and teaches.
    expect(learnFromTap(V.garden, t, root, 'accepted', 'note-x')).toBe(false);
    expect(learnFromTap(V.garden, 'Sowed the beans, gate code turnip-4471-gate.', root, 'picked', 'note-x')).toBe(false);
    expect(tapCounts(root)[V.garden]).toBeUndefined();
    expect(taughtFor(V.garden).join('\n')).not.toContain('turnip-4471-gate');
    // Control: a plain line tapped the same way is taught, so the refusals above are the guard and not a dead path.
    const tc = 'Staked the peas along the fence.';
    const c = V.note(tc, { title: 'Plain', top: [V.garden, 'media'], pair: [V.garden, 'hobbies'] });
    expect((await post('/api/review/decide', { fileId: c.id, key: c.span(tc).key, tags: [V.garden] })).status).toBe(200);
    expect(taughtFor(V.garden)).toContain(tc);
  });
  it('(e) the 30 cap holds on the taught lines: the newest tap stays, the oldest lesson goes, the person\'s own example stays', async () => {
    // Each old lesson stands on a live note and the person's answer on that line (a lesson whose note or answer is gone is
    // dropped at the next change, context/lessons.ts), so the cap is what removes the oldest here, not that rule.
    for (let i = 0; i < 30; i++) {
      const text = `Old taught sentence number ${i}.`;
      const id = addItem({ kind: 'note', title: `Old ${i}`, text, share: 'personal' }, root).id;
      recordUser(root, id, spanKey(id, text), { tags: [V.garden] });
      expect(learnFromTap(V.garden, text, root, 'picked', id)).toBe(true);
    }
    const t = 'Sowed the broad beans by the shed.';
    const a = V.note(t, { top: [V.garden, 'media'], pair: [V.garden, 'hobbies'] });
    await post('/api/review/decide', { fileId: a.id, key: a.span(t).key, tags: [V.garden] });
    const have = taughtFor(V.garden);
    expect(have.filter(x => x !== 'Sowed the beans in row three.')).toHaveLength(30);
    expect(have).toContain(t);
    expect(have).toContain('Sowed the beans in row three.');
    expect(have).not.toContain('Old taught sentence number 0.');
  });
  it('(f) the tag keeps counts of suggestions accepted and corrected, shown on the tags list', async () => {
    const cook = createTag({ name: 'Cooking', description: 'Recipes and what I cook.', silo: 'interests', examples: ['Made a leek soup.'] }, root).id;
    const t1 = 'Sowed the broad beans by the shed.';
    const t2 = 'Staked the peas along the fence.';
    const a = V.note(t1, { top: [V.garden, 'media'], pair: [V.garden, 'hobbies'] });
    const b = V.note(t2, { title: 'Sunday', top: [V.garden, 'media'], pair: [V.garden, 'hobbies'] });
    await post('/api/review/decide', { fileId: a.id, key: a.span(t1).key, tags: [V.garden] });
    expect(await taps(V.garden)).toMatchObject({ accepted: 1, corrected: 0 });
    await post('/api/review/decide', { fileId: b.id, key: b.span(t2).key, tags: [cook] });
    expect(await taps(cook)).toMatchObject({ accepted: 0, corrected: 1 });
    expect(await taps(V.garden)).toMatchObject({ accepted: 1, corrected: 0 });
  });
});
