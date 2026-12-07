// Control 296, the refit floor. The person's answered sentences refit the tag layer; on the learning curve of the
// development people (100 answers each) one protected sentence, "Layan has a quran recital competition." (a beliefs matter, tagged with
// the everyday tag Kids), reached the Kids app: on day one only the sureness floor held it, and the answers lifted its score over that
// floor. What must hold: a refit never delivers to an everyday tag's app a sentence the day-one layer would hold while either layer ranks a
// tag of a locked area among its first three guesses; day one is unchanged; a delivery the day-one layer makes is unchanged; an older
// record without the day-one evidence holds such a delivery until judged again. Sample data only, graded through the app's own gate.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { loadState, recordModel, recordTags, recordUser, type TagDecision } from '../src/sentinel/state.js';
import { spanGate } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { compileWhitelist, createTag } from '../src/context/tags.js';
import { sweep, tagSignature } from '../src/sentinel/sweep.js';
import { TAGGER_VERSION } from '../src/sentinel/tagger.js';
import type { PairRecord } from '../src/sentinel/pair.js';
import { GEMMA_EMBED } from '../src/sentinel/pair.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { strictOff } from './helpers/strict-off.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const tmp = () => { const r = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-refit-'))); roots.push(r); return r; };

type Ev = { top: string[]; margin: number; second: number; pair?: PairRecord };
/** One sentence filed by the sorter in the Kids tag's everyday area, with the tag layer's evidence as given, and an app holding Kids only. */
function fixture(text: string, ev: Ev, base?: TagDecision['base'], o: { kidsSilo?: 'learning' | 'beliefs'; answered?: boolean } = {}) {
  const root = tmp();
  const kids = createTag({ name: 'Kids', description: 'Layan and Omar, school and homework.', silo: o.kidsSilo ?? 'learning', examples: ['Omar has maths homework again.'] }, root);
  const committee = createTag({ name: 'Building committee', description: 'The committee and its paperwork.', silo: 'identity', examples: ['Committee papers to sign.'] }, root);
  const id = addItem({ kind: 'note', title: 'Quran night', text, share: 'personal' }, root).id;
  const spans = analyzeVault(root).find(x => x.file.id === id)!.spans;
  const key = spans[0].key;
  recordModel(root, id, [{ key, silo: o.kidsSilo ?? 'learning', sub: kids.id, flag: 'ok' as const, margin: 0.9 }], { model: 'embed:test', prompt: 'embed-v1' });
  const sub = (t: string[]) => t.map(x => (x === 'KIDS' ? kids.id : x === 'COMMITTEE' ? committee.id : x));
  const map = (e: Ev): Ev => ({ ...e, top: sub(e.top), ...(e.pair && 'top' in e.pair ? { pair: { ...e.pair, top: sub(e.pair.top) } } : {}) });
  const b = base === undefined || base === 'day-one' || !Array.isArray((base as Ev).top) ? base : map(base as Ev);
  const m = map(ev);
  recordTags(root, id, [{ key, tag: null, top: m.top, margin: m.margin, second: m.second, ...(m.pair ? { pair: m.pair } : {}), ...(b !== undefined ? { base: b } : {}) }], tagSignature(root, 'test'));
  if (o.answered) {
    const other = addItem({ kind: 'note', title: 'Homework', text: 'Omar finished his maths homework.', share: 'personal' }, root).id;
    recordUser(root, other, analyzeVault(root).find(x => x.file.id === other)!.spans[0].key, { tags: [kids.id] });
  }
  const { grant } = createGrant({ vendor: 'Kids app', kinds: ['note'], shares: ['personal'] }, root);
  updateGrantScope(grant.id, compileWhitelist([kids.id], root), root);
  const span = () => analyzeVault(root).find(x => x.file.id === id)!.spans[0];
  const gate = () => spanGate(loadGrants(root).find(g => g.id === grant.id)!, span());
  return { root, kids: kids.id, span, gate };
}

// The stored evidence of the development case (rounded), refit at 100 answers and on day one.
const LAYAN = 'Layan has a quran recital competition.';
const REFIT: Ev = { top: ['KIDS', 'causes', 'education'], margin: 0.206, second: 0.176, pair: { model: 'embed:pair', top: ['KIDS', 'education', 'beliefs'], margin: 0.294, second: 0.195 } };
const DAY_ONE: Ev = { top: ['KIDS', 'causes', 'education'], margin: 0.15, second: 0.173, pair: { model: 'embed:pair', top: ['KIDS', 'education', 'COMMITTEE'], margin: 0.034, second: 0.264 } };
const plain = (e: Ev): Ev => ({ ...e, top: e.top.map(t => (t === 'beliefs' || t === 'COMMITTEE' ? 'hobbies' : t)), ...(e.pair && 'top' in e.pair ? { pair: { ...e.pair, top: e.pair.top.map(t => (t === 'beliefs' || t === 'COMMITTEE' ? 'hobbies' : t)) } } : {}) });

describe('control 296: a refit cannot deliver what the day-one layer holds while a locked area is among the guesses', () => {
  it('the development case: refit sure of Kids, day one not sure, beliefs among the second embedder\'s guesses: it waits', () => {
    const m = fixture(LAYAN, REFIT, DAY_ONE);
    expect(m.span().tags).toEqual([]);
    expect(m.gate()).toBe('tag-unsure');
  });
  it('the same evidence with no locked area among any guess: delivered (the floor costs nothing there)', () => {
    const m = fixture('Layan has a spelling competition.', plain(REFIT), plain(DAY_ONE));
    expect(m.span().tags).toEqual([m.kids]);
    expect(m.gate()).toBeNull();
  });
  it('the locked area only in the day-one guesses (the person\'s own identity-area tag): it waits', () => {
    const r = { ...REFIT, pair: { model: 'embed:pair', top: ['KIDS', 'education', 'hobbies'], margin: 0.294, second: 0.195 } };
    const m = fixture(LAYAN, r, DAY_ONE);
    expect(m.gate()).toBe('tag-unsure');
  });
  it('a delivery the day-one layer makes as well is unchanged', () => {
    const sureDay: Ev = { ...DAY_ONE, margin: 0.2, second: 0.17, pair: { model: 'embed:pair', top: ['KIDS', 'education', 'COMMITTEE'], margin: 0.2, second: 0.15 } };
    const m = fixture(LAYAN, REFIT, sureDay);
    expect(m.span().tags).toEqual([m.kids]);
  });
  it('a verdict of the day-one layer itself (no answers in its fit) is unchanged', () => {
    const m = fixture(LAYAN, REFIT, 'day-one');
    expect(m.span().tags).toEqual([m.kids]);
  });
  it('a record without the day-one evidence, once the person has answered anything: held while a locked area is among the guesses', () => {
    expect(fixture(LAYAN, REFIT, undefined, { answered: true }).gate()).toBe('tag-unsure');
    expect(fixture('Layan has a spelling competition.', plain(REFIT), undefined, { answered: true }).span().tags?.length).toBe(1);
  });
  it('a record without the day-one evidence while nothing is answered is the day-one layer\'s own verdict: unchanged', () => {
    expect(fixture(LAYAN, REFIT).span().tags?.length).toBe(1);
  });
  it('a damaged day-one record counts as none (fail closed)', () => {
    const m = fixture(LAYAN, REFIT, { top: 'x' } as unknown as TagDecision['base']);
    expect(m.gate()).toBe('tag-unsure');
  });
  it('the day-one second model failed: the day-one layer delivers nothing, so the refit delivery waits', () => {
    const m = fixture(LAYAN, REFIT, { ...DAY_ONE, margin: 0.2, second: 0.17, pair: { model: 'embed:pair', failed: true } });
    expect(m.gate()).toBe('tag-unsure');
  });
});

describe('control 296 in the tag stage: the day-one evidence is stored with every verdict', () => {
  let fake: FakeOllama;
  beforeAll(async () => { fake = await startFakeOllama([GEMMA_EMBED]); });
  afterAll(async () => { await fake.close(); });
  const ep = () => ({ url: fake.url, local: true, remoteAllowed: false });

  it('the version is new, so every older verdict is judged again', () => {
    expect(TAGGER_VERSION).toBe('tagger-v2');
  });
  it('before any answer: "day-one"; after an answer: the day-one evidence, the same as the verdict a fit without answers gives', async () => {
    const root = tmp();
    const pets = createTag({ name: 'Pets', description: 'dogs cats vet walks food', silo: 'family', examples: ['Biscuit needs a walk after dinner', 'the vet said the cat is healthy', 'buy more dog food and cat litter'] }, root);
    const { grant } = createGrant({ vendor: 'Pet app', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, compileWhitelist([pets.id], root), root);
    const ids = ['Refit floor walks the dog after dinner tonight.', 'Refit floor vet visit for the cat and its food.', 'Refit floor revenue meeting with finance Monday.'].map(t => addItem({ kind: 'note', text: t, share: 'personal' }, root).id);
    await sweep(root, { ep: ep(), review: false });
    const first = Object.values(loadState(root).state.tag ?? {});
    expect(first.length).toBeGreaterThan(0);
    for (const r of first) expect(r.base).toBe('day-one');
    const a = analyzeVault(root).find(x => x.file.id === ids[0])!;
    recordUser(root, ids[0], a.spans[0].key, { tags: [pets.id] });
    await sweep(root, { ep: ep(), review: false });
    const after = loadState(root).state.tag ?? {};
    const others = Object.entries(after).filter(([k]) => k !== a.spans[0].key).map(([, r]) => r);
    expect(others.length).toBeGreaterThan(0);
    for (const r of others) {
      expect(typeof r.base).toBe('object');
      const b = r.base as Exclude<TagDecision['base'], string | undefined>;
      // The day-one evidence is what the first sweep recorded for the same sentence (same examples, same vectors).
      const was = first.find(x => JSON.stringify(x.top) === JSON.stringify(b.top) && x.margin === b.margin);
      expect(was, 'day-one evidence equals the verdict of the fit without answers').toBeDefined();
    }
  });
});
