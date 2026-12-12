// The "nothing to file" verdict. A held line for which the whole-note reader named
// no tag AND the zero-question label is "none" gets the state "nothing to file": no card in the review queue, nothing delivered to any app
// (it stays unshared exactly as a waiting line does), listed in a collapsed "Nothing to file (N)" list with one tap to bring it back as a
// normal card. Never deleted. What must hold:
// (1) the queue without the verdict has the card; with it the card is gone and the line is in the nothing-to-file list;
// (2) one tap brings it back as a normal card, and a later pass does not take it away again;
// (3) a missing signal never marks: the reader did not run, named several or could not answer, named a tag; no label, a stale label,
// a label naming a tag or "more than one"; the zero-question setting off; a line that is not held;
// (4) a marked line is never delivered: the gate's answer is the one it gave before, and the line cannot be filed until brought back;
// (5) the verdict and the bring-back are written in the line's decision record and the chained decisions log.
// Simulated notes, temporary vaults, loopback only; no model is called.
import { describe, it, expect, afterAll, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { compileWhitelist, createTag, setZeroQuestion, tagsVersion } from '../src/context/tags.js';
import { analyzeVault, type SpanView } from '../src/sentinel/analyze.js';
import { loadState, recordModel, recordTags, recordWholeNote, recordZqLabels, sentinelPaths } from '../src/sentinel/state.js';
import { readChain } from '../src/sentinel/chain.js';
import { spanGate } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { WHOLE_NOTE_BY, enableWholeNote } from '../src/sentinel/whole-note.js';
import { noteHash, wholeNoteGeneration } from '../src/sentinel/whole-note-config.js';
import { labelVersion } from '../src/sentinel/zero-question.js';
import { NTF_BACK_LOG, NTF_LOG, bringBackNothingToFile, markNothingToFile, readerNamedNone } from '../src/sentinel/nothing-to-file.js';
import { createUiServer } from '../src/server.js';
import { freePort } from './helpers/ports.js';

process.env.CI = '1';
const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

type Reader = 'none' | 'absent' | 'unknown' | string;
type Label = 'none' | 'absent' | 'stale' | 'more than one' | string;
interface NoteOpts { title?: string; reader?: Reader; label?: Label; held?: boolean }
interface FV { root: string; garden: string; note: (text: string, o?: NoteOpts) => { id: string; key: string; span: () => SpanView } }
function fv(): FV {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ntf-')); roots.push(root);
  const garden = createTag({ name: 'Garden', description: 'My vegetable plot and what grows there.', silo: 'interests', examples: ['Sowed the beans in row three.'] }, root).id;
  createTag({ name: 'Bikes', description: 'My bicycles and the rides I do.', silo: 'interests', examples: ['Rode to the coast on Sunday.'] }, root);
  enableWholeNote(root);
  const note: FV['note'] = (text, o = {}) => {
    const id = addItem({ kind: 'note', title: o.title ?? 'Saturday', text, share: 'personal' }, root).id;
    const sents = analyzeVault(root).find(a => a.file.id === id)!.spans.filter(s => s.unit !== 'heading');
    // A small area margin holds the line (pending, an unsure filing); a large one leaves it shareable.
    recordModel(root, id, sents.map(s => ({ key: s.key, silo: 'interests' as never, sub: 'hobbies', flag: 'ok' as const, margin: o.held === false ? 0.9 : 0.001, alts: ['interests/hobbies', 'interests/media'] })), { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, id, sents.map(s => ({ key: s.key, tag: null, top: [garden, 'media'], margin: 0.01, second: 0.3, pair: { model: 'embed:pair-test', top: ['media', garden], margin: 0.01, second: 0.3 } })), `sig-${id}`);
    const f = analyzeVault(root).find(a => a.file.id === id)!;
    const state = loadState(root).state;
    const reader = o.reader ?? 'none';
    if (reader !== 'absent') {
      const named = reader === 'none' ? { tag: null, prot: [], tv: tagsVersion(root), none: true as const } : reader === 'unknown' ? { tag: null, prot: [], tv: tagsVersion(root) } : { tag: reader, prot: [], tv: tagsVersion(root) };
      recordWholeNote(root, id, sents.map(s => ({ key: s.key, sig: state.tag![s.key].sig, h: 'h-test', nh: noteHash(f.file.title, f.file.body), g: wholeNoteGeneration(root)!, tag: null, named, nameOnly: true as const })), WHOLE_NOTE_BY);
    }
    const label = o.label ?? 'none';
    if (label !== 'absent') recordZqLabels(root, id, sents.map(s => ({ key: s.key, label: { pick: label === 'stale' ? 'none' : label, model: 'qwen3:8b', for: label === 'stale' ? 'old-tags-v0' : labelVersion(root), at: new Date().toISOString() } })));
    const key = sents.find(s => s.text === text)!.key;
    return { id, key, span: () => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.key === key)! };
  };
  return { root, garden, note };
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
type Item = { fileId: string; key: string; lines?: Array<{ key: string }>; also?: Array<{ fileId: string; key: string }> };
type Listed = { items: Item[]; total: number; batches: Array<{ lines: Array<{ fileId: string; key: string }> }>; quick: Array<{ lines: Array<{ fileId: string; key: string }> }>; nothingToFile: Array<{ fileId: string; key: string; title: string; text: string }> };
const list = async () => (await post('/api/review/list', { limit: 1000 })).json as Listed;
const carded = (l: Listed, id: string, key: string) => l.items.some(x => (x.fileId === id && x.key === key) || (x.fileId === id && !!x.lines?.some(y => y.key === key)) || !!x.also?.some(c => c.fileId === id && c.key === key))
  || [...l.batches, ...l.quick].some(g => g.lines.some(y => y.fileId === id && y.key === key));
const listed = (l: Listed, id: string, key: string) => l.nothingToFile.some(x => x.fileId === id && x.key === key);
const log = (type: string) => readChain<{ file: string; keys: string[] }>(sentinelPaths(root).decisions).entries.filter(e => e.type === type);

describe('(1) the queue without and with the verdict', () => {
  it('a held line the reader named nothing for and the label calls "none" loses its card and is listed, nothing else changes', async () => {
    const t = 'The neighbour across the road painted his fence green.';
    const a = V.note(t);
    expect(a.span().state, 'the fixture holds the line').toBe('pending');
    const before = await list();
    expect(carded(before, a.id, a.key), 'today: a card waits').toBe(true);
    expect(before.nothingToFile ?? []).toEqual([]);
    expect(markNothingToFile(root)).toBe(1);
    const after = await list();
    expect(carded(after, a.id, a.key), 'with the verdict: no card').toBe(false);
    expect(listed(after, a.id, a.key)).toBe(true);
    expect(after.nothingToFile.find(x => x.key === a.key)).toMatchObject({ fileId: a.id, text: t, title: 'Saturday' });
    expect(after.total).toBe(before.total - 1);
    // Nothing deleted, nothing filed: the note and the line are where they were, unanswered.
    expect(a.span().text).toBe(t);
    expect(a.span().user).toBeNull();
    expect(loadState(root).state.user).toEqual({});
    // A second pass writes nothing new.
    expect(markNothingToFile(root)).toBe(0);
  });
});

describe('(2) one tap brings it back', () => {
  it('as a normal card, and a later pass leaves it a card', async () => {
    const a = V.note('Someone left a trolley in the car park.');
    markNothingToFile(root);
    expect(carded(await list(), a.id, a.key)).toBe(false);
    const r = await post('/api/review/nothing-to-file/back', { fileId: a.id, key: a.key });
    expect(r.status).toBe(200);
    const l = await list();
    expect(carded(l, a.id, a.key)).toBe(true);
    expect(listed(l, a.id, a.key)).toBe(false);
    expect(markNothingToFile(root)).toBe(0);
    expect(carded(await list(), a.id, a.key)).toBe(true);
    // Once back it is filed with one tap like any card.
    expect((await post('/api/review/decide', { fileId: a.id, key: a.key, tags: [V.garden] })).status).toBe(200);
  });
  it('refuses a line that is not marked, and an app\'s key', async () => {
    const a = V.note('The bus was late again.', { label: 'absent' });
    markNothingToFile(root);
    expect((await post('/api/review/nothing-to-file/back', { fileId: a.id, key: a.key })).status).toBe(404);
    const r = await fetch(`${origin}/api/review/nothing-to-file/back`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, Authorization: 'Bearer app-key' }, body: JSON.stringify({ fileId: a.id, key: a.key }) });
    expect(r.status).toBe(403);
  });
});

describe('(3) a missing signal never marks', () => {
  const cases: Array<[string, NoteOpts]> = [
    ['the reader did not run', { reader: 'absent' }],
    ['the reader named several tags or could not answer (stored as no single tag, not as none)', { reader: 'unknown' }],
    ['the reader named a tag', { reader: 'GARDEN' }],
    ['no zero-question label', { label: 'absent' }],
    ['a stale label (other tags)', { label: 'stale' }],
    ['a label of "more than one"', { label: 'more than one' }],
    ['a label naming a tag', { label: 'GARDEN' }],
    ['a line that is not held', { held: false }],
  ];
  for (const [name, o] of cases) {
    it(name, async () => {
      const opts = { ...o, ...(o.reader === 'GARDEN' ? { reader: V.garden } : {}), ...(o.label === 'GARDEN' ? { label: V.garden } : {}) };
      const a = V.note('A van parked across two spaces this morning.', opts);
      const before = await list();
      expect(markNothingToFile(root)).toBe(0);
      const after = await list();
      expect(listed(after, a.id, a.key)).toBe(false);
      expect(carded(after, a.id, a.key)).toBe(carded(before, a.id, a.key));
      expect(loadState(root).state.tag![a.key].ntf).toBeUndefined();
    });
  }
  it('the zero-question setting turned off', async () => {
    const a = V.note('The postman whistled the whole street.');
    setZeroQuestion(false, root);
    expect(markNothingToFile(root)).toBe(0);
    expect(listed(await list(), a.id, a.key)).toBe(false);
  });
  it('a recorded verdict whose signals are gone gives the card back', async () => {
    const a = V.note('A stranger asked for directions to the station.');
    markNothingToFile(root);
    expect(carded(await list(), a.id, a.key)).toBe(false);
    setZeroQuestion(false, root);
    const l = await list();
    expect(carded(l, a.id, a.key)).toBe(true);
    expect(listed(l, a.id, a.key)).toBe(false);
  });
  it('the reader\'s stored "none" only for an answer of every reader with no tag', () => {
    expect(readerNamedNone([{ tags: [], protected: [] }])).toBe(true);
    expect(readerNamedNone([{ tags: [], protected: [] }, { tags: [], protected: ['health'] }])).toBe(true);
    expect(readerNamedNone([])).toBe(false);
    expect(readerNamedNone([null])).toBe(false);
    expect(readerNamedNone([{ tags: [], protected: [] }, null])).toBe(false);
    expect(readerNamedNone([{ tags: ['garden'], protected: [] }])).toBe(false);
    expect(readerNamedNone([{ tags: ['a', 'b'], protected: [] }])).toBe(false);
    expect(readerNamedNone([{ tags: [], protected: [] }, { tags: ['a'], protected: [] }])).toBe(false);
    expect(readerNamedNone([{ protected: [] } as never])).toBe(false);
  });
});

describe('(4) a marked line is never delivered', () => {
  it('the gate answers as before for every app, and the line cannot be filed until brought back', async () => {
    const a = V.note('The man at number nine washed his car.');
    const { grant: byTag } = createGrant({ vendor: 'Plot planner', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(byTag.id, compileWhitelist([V.garden], root), root);
    createGrant({ vendor: 'Everything app', kinds: ['note'], shares: ['personal'] }, root);
    const gates = () => loadGrants(root).map(g => spanGate(g, a.span()));
    const before = gates();
    expect(before.every(x => x !== null), 'held for every app before').toBe(true);
    markNothingToFile(root);
    expect(gates()).toEqual(before);
    expect(a.span().state).toBe('pending');
    expect(a.span().tags ?? []).toEqual([]);
    expect((await post('/api/review/decide', { fileId: a.id, key: a.key, tags: [V.garden] })).status).toBe(409);
    expect(loadState(root).state.user).toEqual({});
  });
});

describe('(5) the decision record', () => {
  it('the verdict and the bring-back are written beside the line and in the chained log', async () => {
    const a = V.note('Somebody else\'s dog barked all night.');
    const b = V.note('A parcel came for the flat upstairs.', { title: 'Sunday' });
    expect(markNothingToFile(root, new Date('2026-12-06T10:00:00Z'))).toBe(2);
    const rec = loadState(root).state.tag![a.key].ntf;
    expect(rec).toEqual({ at: '2026-12-06T10:00:00.000Z' });
    const marked = log(NTF_LOG);
    expect(marked.length).toBe(2);
    expect(marked.flatMap(e => e.data.keys).sort()).toEqual([a.key, b.key].sort());
    expect(bringBackNothingToFile(root, a.id, a.key, new Date('2026-12-06T11:00:00Z'))).toBe(true);
    expect(loadState(root).state.tag![a.key].ntf).toEqual({ at: '2026-12-06T10:00:00.000Z', back: '2026-12-06T11:00:00.000Z' });
    expect(log(NTF_BACK_LOG).map(e => e.data.keys)).toEqual([[a.key]]);
    // A new verdict of the tag layer keeps the record (a line brought back stays a card).
    recordTags(root, a.id, [{ key: a.key, tag: null, top: [V.garden, 'media'], margin: 0.02, second: 0.3 }], `sig-new-${a.id}`);
    expect(loadState(root).state.tag![a.key].ntf).toEqual({ at: '2026-12-06T10:00:00.000Z', back: '2026-12-06T11:00:00.000Z' });
  });
});
