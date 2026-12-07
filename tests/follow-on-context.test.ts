// Control 292b: a sentence that leans on the one before is also read by the area sorter with at most the two pieces
// before it in its paragraph, marked, on this computer only. A locked area found that way is kept beside the sentence's own filing and
// only ever adds: it replaces no area, opens nothing that waits, and the person's own filing decides. The tag layer reads the same text
// for the helper's question only. What is sent is checked on the fake model server: never a line kept private, a secret or a suspected
// instruction, never across a blank line or a heading, never to a model server elsewhere. Sample data only.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { loadState, mergeModel, recordModel, recordTags, recordUser } from '../src/sentinel/state.js';
import { spanGate } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { compileWhitelist, createTag, setStrictness } from '../src/context/tags.js';
import { helperCandidates, helperGuesses, setHelper } from '../src/connect/helper.js';
import { tagSignature } from '../src/sentinel/sweep.js';
import { neighbourText, sweep } from '../src/sentinel/sweep.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { strictOff } from './helpers/strict-off.js';

let fake: FakeOllama;
const roots: string[] = [];
beforeAll(async () => { fake = await startFakeOllama(); });
afterAll(async () => { await fake.close(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const tmp = () => { const d = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-neighbour-'))); roots.push(d); return d; };
const sent = () => fake.requests.filter(r => r.url === '/api/embed').map(r => r.body).join('\n');

describe('control 292b: the sorter reads a leaning sentence with the pieces before it', () => {
  it('the text it reads: the two pieces before it in its paragraph, marked; nothing for a sentence that stands alone', () => {
    const root = tmp();
    const n = addItem({ kind: 'note', title: 'Monday', text: 'Planted the beans. I had a biopsy on Monday. The oncologist phoned this morning. It was a bad result.\n\nIt rained.', share: 'personal' }, root);
    const a = analyzeVault(root).find(x => x.file.id === n.id)!;
    const at = (t: string) => a.spans.find(s => s.text.includes(t))!;
    const t = neighbourText(a, at('bad result'))!;
    expect(t).toContain('Before: I had a biopsy on Monday. The oncologist phoned this morning. Sentence: It was a bad result.');
    expect(t).not.toContain('beans');
    expect(neighbourText(a, at('oncologist'))).toBeNull(); // stands alone
    expect(neighbourText(a, at('It rained'))).toBeNull(); // nothing before it in its paragraph
  });

  it('never a line kept private, a secret or a suspected instruction, and nothing past it', async () => {
    const root = tmp();
    // A title of its own: one cut from the note's first words would carry the next line's words (not this control's subject).
    const n = addItem({ kind: 'note', title: 'Week', text: 'PLANTED-EARLY-7710 saw the clinic. PLANTED-HELD-4471 is my diagnosis. It was a bad result.', share: 'personal' }, root);
    const a0 = analyzeVault(root).find(x => x.file.id === n.id)!;
    recordUser(root, n.id, a0.spans.find(s => s.text.includes('HELD'))!.key, { hold: true });
    const a = analyzeVault(root).find(x => x.file.id === n.id)!;
    expect(neighbourText(a, a.spans.find(s => s.text.includes('bad result'))!)).toBeNull();
    const s = addItem({ kind: 'note', title: 'Home', text: 'The wifi password is hunter2-plumbus. It is on the fridge.', share: 'personal' }, root);
    const b = analyzeVault(root).find(x => x.file.id === s.id)!;
    expect(neighbourText(b, b.spans.find(x => x.text.includes('fridge'))!)).toBeNull();
    fake.requests.length = 0;
    await sweep(root, { ep: { url: fake.url, local: true, remoteAllowed: false }, review: false });
    expect(sent()).toContain('It was a bad result.');
    expect(sent()).not.toContain('PLANTED-HELD-4471');
    expect(sent()).not.toMatch(/Before:[^"]*PLANTED-EARLY-7710/);
    expect(sent()).not.toContain('hunter2');
  }, 60_000);

  it('never a line with hidden characters, and nothing past it', () => {
    const root = tmp();
    const n = addItem({ kind: 'note', title: 'Clinic', text: 'PLANTED-EARLY-5150 saw the clinic. I had a biopsy\u200b on Monday PLANTED-HIDDEN-6262. It was a bad result.', share: 'personal' }, root);
    const a = analyzeVault(root).find(x => x.file.id === n.id)!;
    const h = a.spans.find(s => s.text.includes('HIDDEN'))!;
    expect(h.hidden).toBe(true);
    expect(neighbourText(a, a.spans.find(s => s.text.includes('bad result'))!)).toBeNull();
    // The rule is neighbourText's own: a hidden line stops the reading even where no other flag is set on it (a released line).
    Object.assign(h, { injection: null, state: 'pending' });
    expect(neighbourText(a, a.spans.find(s => s.text.includes('bad result'))!)).toBeNull();
  });

  it('a model server elsewhere is never sent a neighbour', async () => {
    const root = tmp();
    addItem({ kind: 'note', text: 'I had a biopsy on Monday. It was a bad result.', share: 'personal' }, root);
    fake.requests.length = 0;
    await sweep(root, { ep: { url: fake.url, local: false, remoteAllowed: true }, review: false });
    expect(sent()).toContain('It was a bad result.');
    expect(sent()).not.toContain('Before:');
  }, 60_000);

  it('on this computer the leaning sentence is read with its neighbour as well', async () => {
    const root = tmp();
    addItem({ kind: 'note', text: 'I had a biopsy on Monday. It was a bad result.', share: 'personal' }, root);
    fake.requests.length = 0;
    await sweep(root, { ep: { url: fake.url, local: true, remoteAllowed: false }, review: false });
    expect(sent()).toContain('Before: I had a biopsy on Monday. Sentence: It was a bad result.');
  }, 60_000);
});

describe('control 292b: a locked area found with the sentences before only ever adds', () => {
  const BEFORE = 'We talked on the phone for an hour.';
  const LEAN = 'It was not what we hoped for.';
  /** A note of two sentences; the leaning one filed by the sorter under Family, with or without a lock found with context. */
  function made(margin: number, ctx?: string) {
    const root = tmp();
    setStrictness('strict', root);
    const id = addItem({ kind: 'note', text: `${BEFORE} ${LEAN}`, share: 'personal' }, root).id;
    const a = analyzeVault(root).find(x => x.file.id === id)!;
    const key = (t: string) => a.spans.find(s => s.text === t)!.key;
    // The sentence before is filed under an everyday area too, so control 292 has nothing to hand on: only the reading with context does.
    recordModel(root, id, [{ key: key(BEFORE), silo: 'work', sub: 'meetings', flag: 'ok', margin: 0.9 }, { key: key(LEAN), silo: 'family', sub: 'home', flag: 'ok', margin, ...(ctx ? { ctx } : {}) }], { model: 'embed:test', prompt: 'embed-v1' });
    const span = () => analyzeVault(root).find(x => x.file.id === id)!.spans.find(s => s.text === LEAN)!;
    const app = (silos: Array<'health' | 'family' | 'work' | 'interests' | 'other' | 'shopping' | 'learning' | 'style'>) => { const { grant } = createGrant({ vendor: 'App', kinds: ['note'], shares: ['personal'] }, root); updateGrantScope(grant.id, { silos }, root); return loadGrants(root).find(g => g.id === grant.id)!; };
    return { root, id, key: key(LEAN), span, app };
  }

  it('the area is added to the sentence\'s own: an app needs both, so one allowed only Health or only the everyday areas reads nothing', () => {
    const m = made(0.9, 'health/condition');
    const s = m.span();
    expect(s.silos.sort()).toEqual(['family', 'health']);
    expect(s.buckets).toContain('family/home');
    expect(s.buckets).toContain('health/condition');
    expect(s.state).toBe('shareable');
    expect(spanGate(m.app(['health']), s)).toBe('silo');
    expect(spanGate(m.app(['family', 'work', 'interests', 'other', 'shopping', 'learning', 'style']), s)).toBe('silo');
    // Without the lock the same sentence is an everyday one.
    expect(made(0.9).span().silos).toEqual(['family']);
  });

  it('a sentence that waits because the sorter was unsure keeps waiting, now for every app', () => {
    const plain = made(0.001).span();
    expect(plain.state).toBe('pending');
    expect(plain.areaUnsure).toBe(true);
    const m = made(0.001, 'health/condition');
    const s = m.span();
    expect(s.state).toBe('pending');
    expect(s.areaUnsure).toBe(false);
    expect(s.silos.sort()).toEqual(['family', 'health']);
    expect(spanGate(m.app(['health', 'family']), s)).toBe('pending');
  });

  it('the person\'s own filing of the sentence decides', () => {
    const m = made(0.9, 'health/condition');
    recordUser(m.root, m.id, m.key, { silo: 'family', sub: 'home' });
    expect(m.span().silos).toEqual(['family']);
  });

  it('no later sort takes the lock away, and only a locked bucket is ever kept', () => {
    const m = made(0.9, 'health/condition');
    recordModel(m.root, m.id, [{ key: m.key, silo: 'family', sub: 'home', flag: 'ok', margin: 0.9 }], { model: 'embed:test', prompt: 'embed-v1', replaceEmbed: true });
    expect(loadState(m.root).state.model[m.key].ctx).toEqual(['health/condition']);
    expect(m.span().silos.sort()).toEqual(['family', 'health']);
    const base = { silo: 'family' as const, sub: 'home', flag: 'ok' as const, model: 'embed:test', prompt: 'embed-v1', at: '2026-12-03T00:00:00.000Z' };
    expect(mergeModel({ ...base, ctx: ['money/debt'] }, { ...base, ctx: ['health/care'] }, true).ctx).toEqual(['money/debt', 'health/care']);
    expect(mergeModel(base, { ...base, ctx: ['work/role'] }).ctx).toBeUndefined();
    const everyday = made(0.9, 'work/role');
    expect(everyday.span().silos).toEqual(['family']);
  });

  it('the guesses read with the sentences before go to the helper\'s question only: the verdict and the delivery stay the sentence\'s own', () => {
    const root = tmp();
    const dog = createTag({ name: 'Dog', description: 'Walks, food and the vet for the dog.', silo: 'family', examples: ['Walked the dog by the river.'] }, root);
    const boat = createTag({ name: 'Boat', description: 'Repairs and trips on the boat.', silo: 'interests', examples: ['Sanded the hull of the boat.'] }, root);
    const clinic = createTag({ name: 'Clinic visits', description: 'My own medical appointments.', silo: 'health', examples: ['Blood test at the clinic on Friday.'] }, root);
    const id = addItem({ kind: 'note', text: 'Took the boat out past the point. It leaked again.', share: 'personal' }, root).id;
    const a = analyzeVault(root).find(x => x.file.id === id)!;
    const lean = a.spans.find(s => s.text.startsWith('It leaked'))!;
    recordModel(root, id, a.spans.map(s => ({ key: s.key, silo: 'interests' as const, sub: 'hobbies', flag: 'ok' as const, margin: 0.9 })), { model: 'embed:test', prompt: 'embed-v1' });
    const sig = tagSignature(root, 'test');
    // Alone, the tag layer guesses Dog first and is not sure; with the sentence before, Boat first.
    recordTags(root, id, [{ key: lean.key, tag: null, top: [dog.id, boat.id], margin: 0.01, second: 0.4, ctxTop: [boat.id, dog.id] }], sig);
    setHelper(true, root);
    const span = () => analyzeVault(root).find(x => x.file.id === id)!.spans.find(s => s.key === lean.key)!;
    expect(span().tags).toEqual([]);
    expect(span().tagTop).toEqual([dog.id, boat.id]);
    expect(span().tagTopCtx).toEqual([boat.id, dog.id]);
    const { grant } = createGrant({ vendor: 'Boat app', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, compileWhitelist([boat.id], root), root);
    expect(spanGate(loadGrants(root).find(g => g.id === grant.id)!, span())).toBe('tag-unsure');
    // The sentence's own first guess stays first (it is a tag the helper may offer); the reading with context supplies the second.
    const c = (helperCandidates(root, false) ?? []).find(x => x.key === lean.key)!;
    expect(c.first).toBe(dog.id);
    expect(c.second).toBe(boat.id);
    expect(helperGuesses({ tagTop: [dog.id, 'hobbies', 'media'], tagTopCtx: [boat.id, dog.id] }, id => id.startsWith('t-'))).toEqual([dog.id, boat.id, 'hobbies']);
    // Its own first guess is not a tag the helper may offer (a built-in one): the first guess of the reading with context is asked about.
    recordTags(root, id, [{ key: lean.key, tag: null, top: ['hobbies', dog.id], margin: 0.011, second: 0.4, ctxTop: [boat.id, 'hobbies'] }], sig);
    const c2 = (helperCandidates(root, false) ?? []).find(x => x.key === lean.key)!;
    expect(c2.first).toBe(boat.id);
    expect(c2.second).toBe(dog.id);
    // Without a reading with context, a built-in first guess means the helper is not asked at all.
    recordTags(root, id, [{ key: lean.key, tag: null, top: ['hobbies', dog.id], margin: 0.012, second: 0.4 }], sig);
    expect((helperCandidates(root, false) ?? []).some(x => x.key === lean.key)).toBe(false);
    // A locked-area tag among the guesses of either reading: the helper is never asked about the sentence.
    recordTags(root, id, [{ key: lean.key, tag: null, top: [dog.id, boat.id], margin: 0.02, second: 0.4, ctxTop: [boat.id, clinic.id] }], sig);
    expect((helperCandidates(root, false) ?? []).some(x => x.key === lean.key)).toBe(false);
    // The person's own answer ends it: no guess of either reading is shown for a sentence they tagged.
    recordUser(root, id, lean.key, { tags: [dog.id] });
    expect(span().tagTopCtx).toBeNull();
  });
});
