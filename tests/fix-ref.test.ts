// The four findings of the review's read of 4cd8fa2 (F1 to F4). Each cell fails on that build.
// F1 a tap teaches only a line that would pass the hint hold (a sorter record that holds no locked area, no reader-named locked tag).
// F2 a tap naming any locked-area tag teaches nothing for the line.
// F3 when the vault cannot be written, turning automatic filing off answers with an error that does not claim success, and the reader reads as off.
// F4 taught lines live apart from the person's own examples (cap 30), and trashing their note removes them.
// Simulated notes, temporary vaults, loopback only; no model is called.
import { describe, it, expect, afterAll, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { addItem, trashItem, restoreItem, listTrash } from '../src/context/vault.js';
import { createTag, tagsVersion, tagExamples, listTags, customExamples, getWholeNoteRaw, learnFromTap } from '../src/context/tags.js';
import { analyzeVault, type SpanView } from '../src/sentinel/analyze.js';
import { loadState, recordAreaAdjudication, recordModel, recordTags, recordWholeNote } from '../src/sentinel/state.js';
import { WHOLE_NOTE_BY, enableWholeNote } from '../src/sentinel/whole-note.js';
import { noteHash, wholeNoteGeneration } from '../src/sentinel/whole-note-config.js';
import { turnOnAutomaticFiling, automaticFilingView } from '../src/sentinel/automatic-filing.js';
import { homePaths } from '../src/home.js';
import { createUiServer } from '../src/server.js';
import { freePort } from './helpers/ports.js';

process.env.CI = '1';
const roots: string[] = [];
afterAll(() => { for (const r of roots) { try { fs.chmodSync(homePaths(r).root, 0o700); } catch { /* gone */ } fs.rmSync(r, { recursive: true, force: true }); } });

interface NoteOpts { title?: string; top: string[]; pair?: string[]; silo?: 'interests' | 'health'; readerNames?: string; was?: string[] }
function fv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-fixref-')); roots.push(root);
  const garden = createTag({ name: 'Garden', description: 'My vegetable plot and what grows there.', silo: 'interests', examples: ['Sowed the beans in row three.'] }, root).id;
  const knee = createTag({ name: 'My knee', description: 'My knee injury, physio and the surgeon.', silo: 'health', examples: ['Physio twice a week for the knee.'] }, root).id;
  enableWholeNote(root);
  const note = (text: string, o: NoteOpts) => {
    const id = addItem({ kind: 'note', title: o.title ?? 'Saturday', text, share: 'personal' }, root).id;
    const span = (t: string) => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.text === t)!;
    const sents = analyzeVault(root).find(a => a.file.id === id)!.spans.filter(s => s.unit !== 'heading');
    const health = o.silo === 'health';
    recordModel(root, id, sents.map(s => ({ key: s.key, silo: (o.silo ?? 'interests') as never, sub: health ? 'condition' : 'hobbies', flag: 'ok' as const, margin: 0.9, alts: [health ? 'health/condition' : 'interests/hobbies', 'interests/media'] })), { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, id, sents.map(s => ({ key: s.key, tag: null, top: o.top, margin: 0.01, second: 0.3, ...(o.pair ? { pair: { model: 'embed:pair-test', top: o.pair, margin: 0.01, second: 0.3 } } : {}) })), `sig-${id}`);
    const f = analyzeVault(root).find(a => a.file.id === id)!;
    const state = loadState(root).state;
    recordWholeNote(root, id, sents.map(s => ({ key: s.key, sig: state.tag![s.key].sig, h: 'h-test', nh: noteHash(f.file.title, f.file.body), g: wholeNoteGeneration(root)!, tag: null, named: o.readerNames ? { tag: o.readerNames, prot: [], tv: tagsVersion(root) } : { tag: null, prot: [], tv: tagsVersion(root) }, nameOnly: true as const })), WHOLE_NOTE_BY);
    return { id, span: span as (t: string) => SpanView };
  };
  return { root, garden, knee, note };
}

let root = ''; let server: http.Server; let origin = ''; let V: ReturnType<typeof fv>;
beforeEach(async () => {
  V = fv(); root = V.root;
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterEach(() => { server.close(); });
const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
const taughtFor = (tag: string) => tagExamples(root).filter(e => e.tag === tag && e.weight === 3).map(e => e.text);
const tap = (a: { id: string; span: (t: string) => SpanView }, t: string, tags: string[]) => post('/api/review/decide', { fileId: a.id, key: a.span(t).key, tags });

describe('A tap teaches only a line that would pass the hint hold', () => {
  it('a line the area adjudicator once judged locked (model.was), with no other sign, is filed by the tap and not taught', async () => {
    const t = 'Sowed the broad beans by the shed.';
    const a = V.note(t, { top: [V.garden, 'media'], pair: [V.garden, 'hobbies'] });
    const key = a.span(t).key;
    const judge = (silo: 'health' | 'interests') => { const m = loadState(root).state.model[key]; recordAreaAdjudication(root, a.id, [{ key, silo, judged: { silo: m.silo, at: m.at } }], 'adj:test'); };
    judge('health'); judge('interests');
    const m = loadState(root).state.model[key] as { was?: string[]; adj?: { silo: string } };
    expect(m.was?.[0]).toMatch(/^health\//); expect(m.adj?.silo).toBe('interests');
    expect((await tap(a, t, [V.garden])).status).toBe(200);
    expect(Object.keys(loadState(root).state.user)).toEqual([key]);
    expect(taughtFor(V.garden)).not.toContain(t);
  });
  it('a line the reader named a locked tag for, with no other sign, is filed by the tap and not taught', async () => {
    const t = 'Dug the plot while the knee rested.';
    const a = V.note(t, { top: [V.garden, 'media'], pair: [V.garden, 'hobbies'], readerNames: V.knee });
    expect(a.span(t).readerTag?.tag).toBe(V.knee);
    expect((await tap(a, t, [V.garden])).status).toBe(200);
    expect(Object.keys(loadState(root).state.user)).toEqual([a.span(t).key]);
    expect(taughtFor(V.garden)).not.toContain(t);
  });
  it('control: a line with a full clean record is taught, so the refusals above are the guard', async () => {
    const t = 'Staked the peas along the fence.';
    const a = V.note(t, { top: [V.garden, 'media'], pair: [V.garden, 'hobbies'] });
    expect((await tap(a, t, [V.garden])).status).toBe(200);
    expect(taughtFor(V.garden)).toContain(t);
  });
});

describe('A tap that names a locked-area tag teaches nothing', () => {
  it('a tap naming a locked tag and an everyday tag together files but teaches neither', async () => {
    const t = 'Staked the peas along the fence.';
    const a = V.note(t, { top: [V.garden, 'media'], pair: [V.garden, 'hobbies'] });
    expect((await tap(a, t, [V.knee, V.garden])).status).toBe(200);
    expect(Object.keys(loadState(root).state.user)).toEqual([a.span(t).key]);
    expect(taughtFor(V.garden)).not.toContain(t);
    expect(taughtFor(V.knee)).not.toContain(t);
    // control: the everyday tag alone teaches
    const t2 = 'Sowed the broad beans by the shed.';
    const b = V.note(t2, { title: 'Sunday', top: [V.garden, 'media'], pair: [V.garden, 'hobbies'] });
    await tap(b, t2, [V.garden]);
    expect(taughtFor(V.garden)).toContain(t2);
  });
});

describe('Automatic filing off when the vault cannot be written', () => {
  it.skipIf(process.getuid?.() === 0)('answers with an error that does not claim success, and the reader reads as off', async () => {
    turnOnAutomaticFiling(root);
    expect(automaticFilingView(root).state).toBe('on');
    const dir = homePaths(root).root;
    fs.chmodSync(dir, 0o500);
    let r: { status: number; json: any };
    try { r = await post('/api/tags/automatic-filing', { on: false }); } finally { fs.chmodSync(dir, 0o700); }
    expect(r.status).toBe(503);
    expect(String(r.json.error)).not.toMatch(/turned automatic filing off/);
    expect(String(r.json.error)).toMatch(/could not save/);
    expect(getWholeNoteRaw(root)).toBeNull();
    expect(automaticFilingView(root).state).not.toBe('on');
    // Once the folder can be written again, turning it off saves, and turning it on again works.
    expect((await post('/api/tags/automatic-filing', { on: false })).status).toBe(200);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'tags.json'), 'utf8')).wholeNote).toBeUndefined();
    turnOnAutomaticFiling(root);
    expect(automaticFilingView(root).state).toBe('on');
  });
});

describe('Taught lines are kept apart, capped, and leave with their note', () => {
  it('35 taps do not push out the person\'s own examples; lessons cap at 30 at weight 3', () => {
    const own = 'Sowed the beans in row three.';
    for (let i = 0; i < 35; i++) expect(learnFromTap(V.garden, `Taught sentence number ${i}.`, root, 'picked', `note-${i}`)).toBe(true);
    expect(listTags(root).find(x => x.id === V.garden)!.examples).toEqual([own]);
    const w3 = taughtFor(V.garden);
    expect(w3).toContain(own);
    expect(w3.filter(x => x.startsWith('Taught'))).toHaveLength(30);
    expect(w3).toContain('Taught sentence number 34.');
    expect(w3).not.toContain('Taught sentence number 4.');
    expect(customExamples(root).filter(e => e.weight === 3 && e.text.startsWith('Taught'))).toHaveLength(30);
  });
  it('a lesson needs its note id: without one nothing is taught', () => {
    expect(learnFromTap(V.garden, 'No source line.', root, 'picked')).toBe(false);
    expect(taughtFor(V.garden)).not.toContain('No source line.');
  });
  it('trashing the note removes the lines it taught and no other; restoring does not bring them back', async () => {
    const t = 'Sowed the broad beans by the shed.'; const t2 = 'Staked the peas along the fence.';
    const a = V.note(t, { top: [V.garden, 'media'], pair: [V.garden, 'hobbies'] });
    const b = V.note(t2, { title: 'Sunday', top: [V.garden, 'media'], pair: [V.garden, 'hobbies'] });
    await tap(a, t, [V.garden]); await tap(b, t2, [V.garden]);
    expect(taughtFor(V.garden)).toEqual(expect.arrayContaining([t, t2]));
    const v0 = tagsVersion(root);
    expect(trashItem(a.id, root)).toBe(true);
    expect(taughtFor(V.garden)).not.toContain(t);
    expect(taughtFor(V.garden)).toContain(t2);
    expect(tagsVersion(root)).not.toBe(v0);
    expect(fs.readFileSync(path.join(homePaths(root).root, 'tags.json'), 'utf8')).not.toContain('broad beans');
    const name = listTrash(root).find(x => x.title === 'Saturday')!.name;
    expect(restoreItem(name, root)).not.toBeNull();
    expect(taughtFor(V.garden)).not.toContain(t);
  });
});
