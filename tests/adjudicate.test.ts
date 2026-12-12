// The adjudicator's rules, with a scripted stand-in model: what it may settle, what must keep waiting, what it never sees.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { createTag, compileWhitelist } from '../src/context/tags.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { loadState, recordModel, recordTags, recordUser } from '../src/sentinel/state.js';
import { adjudicateTags, adjudicateTodo, settle } from '../src/sentinel/adjudicate.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { viewFor } from '../src/sentinel/policy.js';
import { SUBS } from '../src/context/silo.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { strictOff } from './helpers/strict-off.js';

const root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-adj-')));
let fake: FakeOllama;
const ep = () => ({ url: fake.url, local: true, remoteAllowed: false });
const T: Record<string, string> = {};
const SENT = {
  pets: 'Walked the dog and fed the cat before work.',
  multi: 'The vet bill for the dog blew the monthly budget.',
  noneStrong: 'The train was late again this morning.',
  noneWeak: 'Fixed the squeaky hinge on the closet door.',
  disagree: 'Grandma asked how the puppy is doing.',
  secret: 'The router password is hunter2hunter2 for the guest network.',
  answered: 'Took the cat to the groomer on Saturday.',
};
const keyOf = (text: string) => { for (const a of analyzeVault(root)) for (const s of a.spans) if (s.text === text) return { fileId: a.file.id, key: s.key, s }; throw new Error(`no sentence ${text}`); };

beforeAll(async () => {
  fake = await startFakeOllama(['granite4:tiny-h', 'mxbai-embed-large:latest']);
  T.pets = createTag({ name: 'Pets', description: 'my dog and cat', silo: 'family', examples: ['Fed the dog.', 'The cat is sick.'] }, root).id;
  T.money = createTag({ name: 'Budget', description: 'spending and bills', silo: 'money', examples: ['Paid the rent.', 'Over budget this month.'] }, root).id;
  T.family = createTag({ name: 'Relatives', description: 'parents, grandparents, cousins', silo: 'family', examples: ['Called my mom.', 'Grandpa visited.'] }, root).id;
  for (const t of Object.values(SENT)) addItem({ kind: 'note', text: t, share: 'personal' }, root);
  // The area sorter filed each one confidently (so only the tag layer decides who may read it).
  for (const t of Object.values(SENT)) { const k = keyOf(t); recordModel(root, k.fileId, [{ key: k.key, silo: 'family', sub: SUBS.family[0], flag: 'ok', margin: 0.5 }], { model: 'embed:test', prompt: 'test' }); }
  // The tagger was unsure of each; its best guesses, and how strong its best score was (second + margin).
  // Verdicts of the day-one tag layer (control 296: a refit's own deliveries are covered in tests/refit-floor.test.ts).
  const unsure = (text: string, top: string[], second = 0.6) => { const k = keyOf(text); recordTags(root, k.fileId, [{ key: k.key, tag: null, top, margin: 0.01, second, base: 'day-one' }], 'sig-1'); };
  unsure(SENT.pets, [T.pets, T.family]);
  unsure(SENT.multi, [T.money, T.pets, T.family]);
  unsure(SENT.noneStrong, [T.family, T.money]);
  unsure(SENT.noneWeak, [T.family, T.money], 0.1);
  unsure(SENT.disagree, [T.family, T.money]);
  unsure(SENT.secret, [T.pets, T.money]);
  unsure(SENT.answered, [T.pets, T.family]);
  const a = keyOf(SENT.answered);
  recordUser(root, a.fileId, a.key, { tags: [T.pets] });
  fake.adjudicate = (sentence) => (
    sentence.startsWith('Walked the dog') ? ['Pets']
      : sentence.startsWith('The vet bill') ? ['Pets', 'Budget']
        : sentence.startsWith('The train') || sentence.startsWith('Fixed the squeaky') ? []
          : sentence.startsWith('Grandma') ? ['Pets'] // not among the tagger's two best: must keep waiting
            : ['Pets']);
});

afterAll(async () => { await fake.close(); });

describe('the rule', () => {
  const v = (top: string[], second = 0.6, margin = 0.01) => ({ top, second, margin });
  it('delivers only on agreement, withholds only with evidence, and otherwise leaves it to the person', () => {
    expect(settle({ primary: 'a', also: [] }, v(['a', 'b']))).toEqual(['a']);
    expect(settle({ primary: 'b', also: [] }, v(['a', 'b']))).toEqual(['b']);
    expect(settle({ primary: 'c', also: [] }, v(['a', 'b', 'c']))).toBeNull();
    expect(settle({ primary: 'a', also: ['c'] }, v(['a', 'b', 'c']))).toEqual(['a', 'c']);
    expect(settle({ primary: 'a', also: ['d'] }, v(['a', 'b', 'c']))).toBeNull();
    expect(settle({ primary: 'none', also: [] }, v(['a', 'b'], 0.6))).toBeNull();
    expect(settle({ primary: 'none', also: [] }, v(['a', 'b'], 0.1, 0.05))).toEqual(['misc']);
    expect(settle({ primary: 'none', also: [] }, v(['a', 'b'], 0.3, 0.05), { weak: 0.3 })).toBeNull();
    expect(settle({ primary: null, also: [] }, v(['a', 'b'], 0.1))).toEqual(['misc']);
  });
});

describe('the adjudicator', () => {
  it('asks only about unsure sentences nobody answered, never a secret one', () => {
    const todo = adjudicateTodo(root, ep()).map(t => t.s.text);
    expect(todo.sort()).toEqual([SENT.disagree, SENT.multi, SENT.noneStrong, SENT.noneWeak, SENT.pets].sort());
  });
  it('settles what the rule allows, leaves the rest waiting, and never asks twice', async () => {
    const before = fake.received.length;
    const r = await adjudicateTags(root, 'granite4:tiny-h', { ep: ep() });
    expect(r).toMatchObject({ asked: 5, settled: 3, none: 1, multi: 1, kept: 2, failed: 0 });
    const sent = fake.received.slice(before).join('\n');
    expect(sent).not.toContain('hunter2');
    expect(sent).not.toContain('groomer');
    const tags = (t: string) => keyOf(t).s.tags;
    expect(tags(SENT.pets)).toEqual([T.pets]);
    expect(tags(SENT.multi)).toEqual([T.pets, T.money]);
    expect(tags(SENT.noneWeak)).toEqual(['misc']);
    expect(tags(SENT.noneStrong)).toEqual([]);
    expect(tags(SENT.disagree)).toEqual([]);
    expect(tags(SENT.answered)).toEqual([T.pets]);
    // Each answer is kept with the model's raw words, settled or not, so nothing is asked again until the tags change.
    const { state } = loadState(root);
    expect(state.tag?.[keyOf(SENT.disagree).key]?.adj).toMatchObject({ tags: [], raw: { primary: T.pets, also: [] } });
    expect(adjudicateTodo(root, ep())).toEqual([]);
  });
  it('a Pets app gets the settled pets sentence, and nothing that also belongs to another tag or that waits', () => {
    const { grant } = createGrant({ vendor: 'Pet app', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, compileWhitelist([T.pets], root), root);
    const g = loadGrants(root).find(x => x.id === grant.id)!;
    const got = analyzeVault(root).flatMap(a => viewFor(g, a).delivered.map(s => s.text));
    expect(got).toContain(SENT.pets);
    expect(got).toContain(SENT.answered);
    for (const t of [SENT.multi, SENT.disagree, SENT.noneStrong, SENT.noneWeak]) expect(got).not.toContain(t);
  });
  it('a settled verdict is dropped when the tags change, and nothing runs against a model server elsewhere', async () => {
    const k = keyOf(SENT.pets);
    recordTags(root, k.fileId, [{ key: k.key, tag: null, top: [T.pets, T.family], margin: 0.02, second: 0.6 }], 'sig-2');
    expect(keyOf(SENT.pets).s.tags).toEqual([]);
    const r = await adjudicateTags(root, 'granite4:tiny-h', { ep: { url: fake.url, local: false, remoteAllowed: true } });
    expect(r.asked).toBe(0);
  });
});
