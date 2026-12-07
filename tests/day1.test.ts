// Fresh-people runs measured a first-day state: the product wrote
// practice sentences for at most 3 tags a sweep, so on a new vault with 10 tags the zero-question layer stayed "not active" for days.
// And the product's own proposed area put a house tag in Money and a person's tag in Beliefs, which let private lines reach the wrong app.
// A. Settled from day one: one sweep writes practice for every tag that needs it (bounded per sweep, one model in memory, resumable,
// progress shown as its own stage), so the zero-question layer is active after the first sweep. No hold or check changes.
// B. Area confirmation: a tag whose area the product proposed is unconfirmed until the person confirms or changes it with one tap.
// The person's own tap still files it.
// Invented sentences, throwaway vaults, a stand-in model server on 127.0.0.1. Failing first on 0d9177e: the cells marked (red).
import { describe, it, expect, afterEach, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import * as tags from '../src/context/tags.js';
import { compileWhitelist, createTag, listTags, practiceDue, setPractice, setStrictFiling, setZeroQuestion, tagsVersion } from '../src/context/tags.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordTags, recordUser } from '../src/sentinel/state.js';
import { spanGate } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { sweep, type SweepOptions } from '../src/sentinel/sweep.js';
import * as practice from '../src/sentinel/practice.js';
import { zqStatus } from '../src/sentinel/zero-question.js';
import { GEMMA_EMBED, MXBAI_EMBED } from '../src/sentinel/pair.js';
import * as ollama from '../src/understand/ollama.js';
import { homePaths } from '../src/home.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

process.env.CI = '1';
const GB = 1e9;
const SMALL = 'qwen3:8b', BIG = 'qwen3:14b';
const roots: string[] = [];
const fakes: FakeOllama[] = [];
afterEach(async () => { for (const f of fakes.splice(0)) await f.close(); });
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const fresh = (name: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-day1-${name}-`)); roots.push(r); return r; };

async function server(): Promise<FakeOllama> {
  const f = await startFakeOllama([GEMMA_EMBED, MXBAI_EMBED, SMALL, BIG]);
  fakes.push(f);
  Object.assign(f.meta, { [GEMMA_EMBED]: { size: 0.34 * GB }, [MXBAI_EMBED]: { size: 0.67 * GB }, [SMALL]: { size: 5.2 * GB }, [BIG]: { size: 9.3 * GB } });
  f.residency.track = true;
  return f;
}

const TOPICS = ['allotment', 'choir', 'bicycle', 'chess club', 'sourdough', 'pottery', 'birdwatching', 'model trains', 'canoe', 'darts', 'knitting', 'kites'];
function vault(nTags: number, nLines = 45): string {
  const root = fresh('a');
  setZeroQuestion(true, root);
  for (let i = 0; i < nTags; i++) {
    const t = TOPICS[i % TOPICS.length] + (i >= TOPICS.length ? ` ${i}` : '');
    createTag({ name: `My ${t}`, description: `Everything about my ${t}.`, silo: 'interests', examples: [`Spent the evening on the ${t}.`, `Bought something for the ${t}.`] }, root);
  }
  for (let i = 0; i < nLines; i++) addItem({ kind: 'note', title: 'Note', text: `Saturday plan number ${i}: an hour on the ${TOPICS[i % TOPICS.length]}.`, share: 'personal' }, root);
  return root;
}

function asks(f: FakeOllama, fail: (name: string) => boolean = () => false): Partial<SweepOptions> {
  const touch = async (model: string) => { await ollama.chat(model, [{ role: 'user', content: 'question' }], {}, { url: f.url, local: true, remoteAllowed: false }); };
  return {
    secondOpinion: false, subjectCheck: false,
    practiceAsk: async (model, req) => {
      await touch(model);
      const name = /tag called "([^"]+)"/.exec(req.messages[0].content)?.[1] ?? '';
      if (fail(name)) throw new Error('the model stopped');
      return { about: Array.from({ length: 20 }, (_, i) => `${name} evening ${i}`) };
    },
    zqAsk: async (model) => { await touch(model); return JSON.stringify({ tag: 'none' }); },
  };
}
const LOCAL = { local: true };

describe('A. settled from day one: one sweep writes practice for every tag', () => {
  it('(red) ten tags, one sweep: every tag has practice sentences, none is still due', async () => {
    const f = await server();
    const root = vault(10);
    const ep = { url: f.url, local: true, remoteAllowed: false };
    const r = await sweep(root, { ep, review: false, ...asks(f) });
    expect(r.practiced).toBe(10);
    expect(practiceDue(root)).toEqual([]);
  });

  it('(red) the zero-question layer is active after the first sweep of a new vault (the product\'s own label limit, 50 a sweep)', async () => {
    const f = await server();
    const root = vault(10);
    const ep = { url: f.url, local: true, remoteAllowed: false };
    await sweep(root, { ep, review: false, ...asks(f) });
    const st = zqStatus(root, LOCAL);
    expect(st.why).toBe('');
    expect(st.active).toBe(true);
    // One model in memory at a time still holds.
    expect(f.residency.together).toEqual([]);
  });

  it('(red) progress is shown as its own stage, tag by tag, before the filing pass', async () => {
    const f = await server();
    const root = vault(4, 5);
    const ep = { url: f.url, local: true, remoteAllowed: false };
    const seen: Array<{ stage?: string; done: number; total: number }> = [];
    await sweep(root, { ep, review: false, ...asks(f), onProgress: p => seen.push({ ...p }) });
    const pr = seen.filter(p => p.stage === 'practice');
    expect(pr.map(p => p.done)).toEqual([0, 1, 2, 3, 4]);
    expect(pr.every(p => p.total === 4)).toBe(true);
  });

  it('bounded: at most PRACTICE_SWEEP_MAX tags a sweep; the rest are written on the next sweep', async () => {
    const max = (practice as { PRACTICE_SWEEP_MAX?: number }).PRACTICE_SWEEP_MAX;
    expect(max, '(red) the bound is one named constant').toBe(40);
    const root = vault(max! + 3, 1);
    let asked = 0;
    const ask = async () => { asked++; return { about: ['Pruned the plot.'] }; };
    const ep = { url: 'http://127.0.0.1:9', local: true, remoteAllowed: false };
    expect(await practice.writePractice(root, SMALL, { ep, ask })).toBe(max);
    expect(practiceDue(root).length).toBe(3);
    expect(await practice.writePractice(root, SMALL, { ep, ask })).toBe(3);
    expect(asked).toBe(max! + 3);
  });

  it('resumable: a tag whose question fails stays due, the others are kept, and the next sweep asks only for it', async () => {
    const f = await server();
    const root = vault(6, 5);
    const ep = { url: f.url, local: true, remoteAllowed: false };
    const r = await sweep(root, { ep, review: false, ...asks(f, n => n === 'My bicycle') });
    expect(r.practiced).toBe(5);
    expect(practiceDue(root).map(t => t.name)).toEqual(['My bicycle']);
    let again = 0;
    await sweep(root, { ep, review: false, ...asks(f), practiceAsk: async () => { again++; return { about: ['Pumped the tyres.'] }; } });
    expect(again).toBe(1);
    expect(practiceDue(root)).toEqual([]);
  });

  it('control: a model off this computer, or one it was not measured with, is still never asked', async () => {
    const root = vault(3, 1);
    let asked = 0;
    const ask = async () => { asked++; return { about: ['x'] }; };
    expect(await practice.writePractice(root, SMALL, { ep: { url: 'http://10.0.0.2:11434', local: false, remoteAllowed: true }, ask })).toBe(0);
    expect(await practice.writePractice(root, 'llama3:8b', { ep: { url: 'http://127.0.0.1:9', local: true, remoteAllowed: false }, ask })).toBe(0);
    expect(asked).toBe(0);
  });
});

// ---------- B ----------
type V = { root: string; id: string; tag: string; span: () => ReturnType<typeof analyzeVault>[number]['spans'][number]; reads: () => boolean };
const tagsFile = (root: string) => path.join(homePaths(root).root, 'tags.json');
const proposed = (input: Parameters<typeof createTag>[0], root: string) => (createTag as (i: Parameters<typeof createTag>[0] & { proposed?: boolean }, r: string) => ReturnType<typeof createTag>)({ ...input, proposed: true }, root);
type Change = { done: boolean; held?: number; confirm?: { lines: number; apps: string[]; from: string; to: string } };
const tagArea = async () => (await import('../src/sentinel/tag-area.js')) as unknown as { changeTagArea: (root: string, id: string, to: string, o?: { moveLines?: number }) => Change };
const confirm = async (id: string, silo: string, root: string, o?: { moveLines?: number }) => (await tagArea()).changeTagArea(root, id, silo, o);
const tagLedger = async (root: string) => {
  const { sentinelPaths } = await import('../src/sentinel/state.js');
  const f = sentinelPaths(root).decisions;
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as { type: string; data: Record<string, unknown> }).filter(e => e.type === 'tag-area').map(e => e.data);
};

/** A line the tag layer files under the tag by itself (a sure verdict), in an area of `silo`, with one app given that tag. */
function lineUnder(root: string, tag: string, silo: 'interests' | 'health' | 'money', text: string): V {
  const id = addItem({ kind: 'note', title: 'Note', text, share: 'personal' }, root).id;
  const span = () => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.text === text)!;
  const sub = silo === 'health' ? 'condition' : silo === 'money' ? 'debts' : 'hobbies';
  recordModel(root, id, [{ key: span().key, silo: silo as never, sub, flag: 'ok', margin: 0.9, alts: [`${silo}/${sub}`, 'interests/media'] }], { model: 'embed:test', prompt: 'embed-v1' });
  recordTags(root, id, [{ key: span().key, tag, top: [tag, 'hobbies'], margin: 0.4 }], `sig-${tag}`);
  const { grant } = createGrant({ vendor: `App ${tag} ${id}`, kinds: ['note'], shares: ['personal'] }, root);
  updateGrantScope(grant.id, compileWhitelist([tag], root), root);
  return { root, id, tag, span, reads: () => spanGate(loadGrants(root).find(g => g.id === grant.id)!, span()) === null };
}

describe('B. a tag whose area the product proposed files nothing by itself until the person confirms it', () => {
  it('(red) a tag made with a proposed area reads as unconfirmed; the person\'s one tap confirms it; an area the person chose is confirmed', async () => {
    const root = fresh('b1');
    const p = proposed({ name: 'Sugars', description: 'My type 1 diabetes.', silo: 'health', examples: ['Low at 3am again.'] }, root);
    expect((listTags(root).find(t => t.id === p.id) as { areaConfirmed?: boolean }).areaConfirmed).toBe(false);
    await confirm(p.id, 'health', root);
    expect((listTags(root).find(t => t.id === p.id) as { areaConfirmed?: boolean }).areaConfirmed).toBe(true);
    const c = createTag({ name: 'Garden', description: 'My garden.', silo: 'interests', examples: ['Weeded.'] }, root);
    expect((listTags(root).find(t => t.id === c.id) as { areaConfirmed?: boolean }).areaConfirmed).toBe(true);
  });

  it('(red) locked area, unconfirmed: the line waits as a one-tap card; confirmed: it is filed exactly as before (control)', async () => {
    const root = fresh('b2');
    const p = proposed({ name: 'Sugars', description: 'My type 1 diabetes.', silo: 'health', examples: ['Low at 3am again.'] }, root);
    const v = lineUnder(root, p.id, 'health', 'Sensor fell off in the shower.');
    expect(v.span().tags).toEqual([]);
    expect(v.span().strictHeld).toEqual([p.id]);
    expect(v.reads()).toBe(false);
    await confirm(p.id, 'health', root);
    expect(v.span().tags).toEqual([p.id]);
    expect(v.reads()).toBe(true);
  });

  it('(red) everyday area with strict filing off: unconfirmed waits; confirmed is filed (control)', async () => {
    const root = fresh('b3');
    setStrictFiling(false, root);
    const p = proposed({ name: 'Kites', description: 'Flying kites on the hill.', silo: 'interests', examples: ['New kite string.'] }, root);
    const v = lineUnder(root, p.id, 'interests', 'Tangled the kite in the oak tree.');
    expect(v.span().tags).toEqual([]);
    expect(v.span().strictHeld).toEqual([p.id]);
    expect(v.reads()).toBe(false);
    await confirm(p.id, 'interests', root);
    expect(v.span().tags).toEqual([p.id]);
    expect(v.reads()).toBe(true);
  });

  it('(red) the development set two shape: a house tag the product put in Money takes no line by itself; the person moves it to an everyday area and the line is a card under strict filing', async () => {
    const root = fresh('b4');
    const p = proposed({ name: 'The house', description: 'The rented house: housemates, damp, bins, chores.', silo: 'money', examples: ['Bins out tonight.'] }, root);
    const v = lineUnder(root, p.id, 'money', 'Damp patch is back above the window.');
    expect(v.span().tags).toEqual([]);
    expect(v.reads()).toBe(false);
    await confirm(p.id, 'family', root);
    const t = listTags(root).find(x => x.id === p.id)!;
    expect(t.silo).toBe('family');
    expect(t.sensitive).toBe(false);
    expect((t as { areaConfirmed?: boolean }).areaConfirmed).toBe(true);
    // Strict filing (on, as shipped) now holds it as an everyday tag: still a card, never filed by itself.
    expect(v.reads()).toBe(false);
  });

  it('a line under an unconfirmed tag beside a confirmed one waits whole (an app must hold every tag a line carries)', () => {
    const root = fresh('b5');
    const a = createTag({ name: 'Clinic', description: 'My clinic visits.', silo: 'health', examples: ['Clinic Tuesday.'] }, root);
    const p = proposed({ name: 'Sugars', description: 'My type 1 diabetes.', silo: 'health', examples: ['Low at 3am again.'] }, root);
    const text = 'Clinic changed the pump settings.';
    const id = addItem({ kind: 'note', title: 'Note', text, share: 'personal' }, root).id;
    const span = () => analyzeVault(root).find(x => x.file.id === id)!.spans.find(s => s.text === text)!;
    recordModel(root, id, [{ key: span().key, silo: 'health' as never, sub: 'condition', flag: 'ok', margin: 0.9, alts: ['health/condition'] }], { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, id, [{ key: span().key, tag: null, top: [a.id, p.id], margin: 0.4 }], 'sig-two');
    // Whatever the layer made of it, the unconfirmed tag is never among the tags a line carries by itself.
    expect(span().tags ?? []).not.toContain(p.id);
  });

  it('the person\'s own tap still files a line under an unconfirmed tag (only the person loosens)', () => {
    const root = fresh('b6');
    const p = proposed({ name: 'Sugars', description: 'My type 1 diabetes.', silo: 'health', examples: ['Low at 3am again.'] }, root);
    const v = lineUnder(root, p.id, 'health', 'Pump site itches.');
    recordUser(root, v.id, v.span().key, { tags: [p.id] });
    expect(v.span().tags).toEqual([p.id]);
  });

  it('(red) fail closed: only an exact stored true is confirmed; a tag stored before this build (no mark) is unconfirmed and holds its lines until the person confirms', async () => {
    const root = fresh('b7');
    const c = createTag({ name: 'Sugars', description: 'My type 1 diabetes.', silo: 'health', examples: ['Low at 3am again.'] }, root);
    const j = JSON.parse(fs.readFileSync(tagsFile(root), 'utf8'));
    expect(j.tags[0].areaConfirmed).toBe(true);
    for (const odd of [undefined, 'yes', 1, null, {}, 'true', false]) {
      if (odd === undefined) delete j.tags[0].areaConfirmed; else j.tags[0].areaConfirmed = odd;
      fs.writeFileSync(tagsFile(root), JSON.stringify(j));
      expect((listTags(root).find(t => t.id === c.id) as { areaConfirmed?: boolean }).areaConfirmed, JSON.stringify(odd)).toBe(false);
    }
    // The legacy tag (no mark) holds a line the tag layer files under it, until the person's one tap.
    delete j.tags[0].areaConfirmed;
    fs.writeFileSync(tagsFile(root), JSON.stringify(j));
    const v = lineUnder(root, c.id, 'health', 'Basal rate changed overnight.');
    expect(v.reads()).toBe(false);
    await confirm(c.id, 'health', root);
    expect((listTags(root).find(t => t.id === c.id) as { areaConfirmed?: boolean }).areaConfirmed).toBe(true);
    expect(v.reads()).toBe(true);
  });

  it('(red) H1-1: moving a tag that holds lines the person tapped onto it asks first with the count and the apps, then keeps those lines private; Ledger records it', async () => {
    const root = fresh('h11');
    const t = createTag({ name: 'Therapy', description: 'My therapy and how I feel.', silo: 'health', examples: ['Session on Thursday.'] }, root);
    const text = 'I started sertraline last week.';
    const id = addItem({ kind: 'note', title: 'Note', text, share: 'personal' }, root).id;
    const span = () => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.text === text)!;
    recordUser(root, id, span().key, { tags: [t.id] });
    const { grant } = createGrant({ vendor: 'Home app', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, { silos: ['family'] }, root);
    const home = () => spanGate(loadGrants(root).find(g => g.id === grant.id)!, span());
    expect(home()).not.toBeNull();
    // No count named: nothing changes; the answer names the count and the apps of the new area.
    const ask = await confirm(t.id, 'family', root);
    expect(ask.done).toBe(false);
    expect(ask.confirm).toEqual({ lines: 1, apps: ['Home app'], from: 'health', to: 'family' });
    expect(listTags(root).find(x => x.id === t.id)!.silo).toBe('health');
    // A wrong count: still nothing changes.
    expect((await confirm(t.id, 'family', root, { moveLines: 2 })).done).toBe(false);
    expect(listTags(root).find(x => x.id === t.id)!.silo).toBe('health');
    // The person confirms with the count: the line is kept private, no app reads it, and the Ledger says so.
    const done = await confirm(t.id, 'family', root, { moveLines: 1 });
    expect(done).toMatchObject({ done: true, held: 1 });
    expect(listTags(root).find(x => x.id === t.id)!.silo).toBe('family');
    expect(span().user?.hold).toBe(true);
    expect(home()).not.toBeNull();
    expect(await tagLedger(root)).toEqual([expect.objectContaining({ tag: t.id, from: 'health', to: 'family', held: 1 })]);
  });

  it('(red) H1-1 and the proof review: lines ticked into the tag when it was made (pinned to its old area) are counted and held the same way', async () => {
    const root = fresh('h11b');
    const t = createTag({ name: 'Therapy', description: 'My therapy and how I feel.', silo: 'health', examples: ['Session on Thursday.'] }, root);
    const text = 'Cried in the car after the session.';
    const id = addItem({ kind: 'note', title: 'Note', text, share: 'personal' }, root).id;
    const span = () => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.text === text)!;
    // What /api/tags/create writes for a ticked line.
    recordUser(root, id, span().key, { silo: 'health', sub: t.id });
    const ask = await confirm(t.id, 'family', root);
    expect(ask.confirm?.lines).toBe(1);
    await confirm(t.id, 'family', root, { moveLines: 1 });
    expect(span().user?.hold).toBe(true);
    const { grant } = createGrant({ vendor: 'Any app', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, { silos: ['family', 'health'] }, root);
    expect(spanGate(loadGrants(root).find(g => g.id === grant.id)!, span())).not.toBeNull();
  });

  it('(red) a same-area confirmation is recorded in the Ledger too and needs no count', async () => {
    const root = fresh('h11c');
    const p = proposed({ name: 'Sugars', description: 'My type 1 diabetes.', silo: 'health', examples: ['Low at 3am again.'] }, root);
    expect((await confirm(p.id, 'health', root)).done).toBe(true);
    expect(await tagLedger(root)).toEqual([expect.objectContaining({ tag: p.id, from: 'health', to: 'health', held: 0 })]);
  });

  it('(red) H1-2: the area route refuses a request carrying an app key (owner only, like the import and helper routes)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.ts'), 'utf8');
    const owner = /const OWNER_ONLY_ROUTES = new Set\(\[(.*)\]\);/.exec(src)![1];
    expect(owner).toContain("'/api/tags/area'");
    // Coverage F6: the two switches that loosen filing are owner only too.
    expect(owner).toContain("'/api/tags/strict-filing'");
    expect(owner).toContain("'/api/tags/zero-question'");
  });

  it('(red) coverage F4: a standing rule\'s approval files nothing under an unconfirmed tag, with strict filing off too; the person\'s own tap still does (control)', () => {
    const root = fresh('f4');
    setStrictFiling(false, root);
    const p = proposed({ name: 'Kites', description: 'Flying kites on the hill.', silo: 'interests', examples: ['New kite string.'] }, root);
    const v = lineUnder(root, p.id, 'interests', 'Bought a stunt kite at the market.');
    recordUser(root, v.id, v.span().key, { tags: [p.id], rule: true });
    expect(v.span().tags).toEqual([]);
    expect(v.reads()).toBe(false);
    recordUser(root, v.id, v.span().key, { tags: [p.id] });
    expect(v.span().tags).toEqual([p.id]);
  });

  it('(red) H1-6: a sweep starts no new practice question once its time budget is spent', async () => {
    const root = vault(5, 1);
    let asked = 0;
    const ask = async () => { asked++; await new Promise(r => setTimeout(r, 30)); return { about: ['Pruned the plot.'] }; };
    const n = await practice.writePractice(root, SMALL, { ep: { url: 'http://127.0.0.1:9', local: true, remoteAllowed: false }, ask, budgetMs: 1 } as never);
    expect(asked).toBeLessThan(5);
    expect(n).toBe(asked);
    expect(practiceDue(root).length).toBe(5 - n);
  });

  it('(red) changing the area writes the practice sentences again (they were filtered for the old area) and changes the tag layer\'s fingerprint', async () => {
    const root = fresh('b8');
    const p = proposed({ name: 'The house', description: 'The rented house.', silo: 'money', examples: ['Bins out tonight.'] }, root);
    setPractice(p.id, ['Mopped the hall.'], root);
    expect(practiceDue(root)).toEqual([]);
    const v0 = tagsVersion(root);
    await confirm(p.id, 'family', root);
    expect(practiceDue(root).map(t => t.id)).toEqual([p.id]);
    expect(tagsVersion(root)).not.toBe(v0);
    // Confirming the same area changes nothing the layer learns from.
    const q = proposed({ name: 'Clinic', description: 'My clinic.', silo: 'health', examples: ['Clinic Tuesday.'] }, root);
    setPractice(q.id, ['Bloods taken.'], root);
    const v1 = tagsVersion(root);
    await confirm(q.id, 'health', root);
    expect(practiceDue(root).map(t => t.id)).toEqual([p.id]);
    expect(tagsVersion(root)).toBe(v1);
  });

  it('(red) only an area that exists, only one of the person\'s own tags', async () => {
    const root = fresh('b9');
    const p = proposed({ name: 'Kites', description: 'Kites.', silo: 'interests', examples: ['String.'] }, root);
    await expect(confirm(p.id, 'nowhere', root)).rejects.toThrow();
    await expect(confirm('medical', 'health', root)).rejects.toThrow();
    await expect(confirm('t-nope', 'health', root)).rejects.toThrow();
  });
});
