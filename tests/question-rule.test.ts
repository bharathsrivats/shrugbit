// Question rule Q2: a sentence the tag layer is unsure of is put to the person for an app whitelisted by tag under its
// first guess, and under its second only when the first is a built-in tag. When the first guess is another of the person's own tags,
// an app that holds only the second is not asked about it. Asking less never sends more: the sentence still waits. Sample data only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordTags } from '../src/sentinel/state.js';
import { spanGate, viewFor } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { askedGuesses, compileWhitelist, createTag } from '../src/context/tags.js';
import { tagSignature } from '../src/sentinel/sweep.js';
import { unsureKeys } from '../src/review/refused.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

function setup(top: (ids: { dog: string; boat: string }) => string[]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-qrule-')); roots.push(root);
  const dog = createTag({ name: 'Dog', description: 'Walks, food and the vet for the dog.', silo: 'family', examples: ['Walked the dog by the river.'] }, root);
  const boat = createTag({ name: 'Boat', description: 'Repairs and trips on the boat.', silo: 'interests', examples: ['Sanded the hull of the boat.'] }, root);
  const id = addItem({ kind: 'note', title: 'Saturday', text: 'Took the old rope down to the water.', share: 'personal' }, root).id;
  const key = analyzeVault(root).find(x => x.file.id === id)!.spans[0].key;
  recordModel(root, id, [{ key, silo: 'interests', sub: 'hobbies', flag: 'ok', margin: 0.9 }], { model: 'embed:test', prompt: 'embed-v1' });
  recordTags(root, id, [{ key, tag: null, top: top({ dog: dog.id, boat: boat.id }), margin: 0.01, second: 0.4 }], tagSignature(root, 'test'));
  const app = (tag: string) => {
    const { grant } = createGrant({ vendor: 'App', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, compileWhitelist([tag], root), root);
    return loadGrants(root).find(g => g.id === grant.id)!;
  };
  const asked = (tag: string) => { const g = app(tag); return unsureKeys(g, analyzeVault(root).map(a => viewFor(g, a))).includes(key); };
  const gate = (tag: string) => spanGate(app(tag), analyzeVault(root).find(x => x.file.id === id)!.spans[0]);
  return { dog: dog.id, boat: boat.id, asked, gate };
}

describe('question rule Q2: which unsure sentences an app whitelisted by tag asks about', () => {
  it('first guess another of the person\'s own tags: the app holding only the second is not asked; the first one\'s app is', () => {
    const m = setup(t => [t.dog, t.boat]);
    expect(m.asked(m.boat)).toBe(false);
    expect(m.asked(m.dog)).toBe(true);
  });

  it('first guess a built-in tag: the second guess is asked about, as before', () => {
    const m = setup(t => ['hobbies', t.boat]);
    expect(m.asked(m.boat)).toBe(true);
  });

  it('asking less sends nothing more: the sentence still waits for every app', () => {
    const m = setup(t => [t.dog, t.boat]);
    expect(m.gate(m.boat)).toBe('tag-unsure');
    expect(m.gate(m.dog)).toBe('tag-unsure');
  });

  it('the rule itself', () => {
    expect(askedGuesses(['t-dog', 't-boat', 'hobbies'])).toEqual(['t-dog']);
    expect(askedGuesses(['hobbies', 't-boat', 't-dog'])).toEqual(['hobbies', 't-boat']);
    expect(askedGuesses([])).toEqual([]);
  });

  it('a guess the tag layer scores under the floor is not asked about (and nothing more is sent)', () => {
    expect(askedGuesses(['hobbies', 't-boat'], { margin: 0.1, second: 0.25 })).toEqual(['hobbies', 't-boat']);
    expect(askedGuesses(['hobbies', 't-boat'], { margin: 0.1, second: 0.15 })).toEqual(['hobbies']);
    expect(askedGuesses(['t-dog', 't-boat'], { margin: 0.02, second: 0.15 })).toEqual([]);
  });
});
