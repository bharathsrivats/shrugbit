// The tag layer: which of YOUR tags a sentence carries, and an app whitelisted by tag receiving only sentences whose every tag it may read.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { compileWhitelist, createTag, listTags, setStrictness, tagExamples, tagsVersion, teachTag, whitelistTags } from '../src/context/tags.js';
import { addItem } from '../src/context/vault.js';
import { analyzeVault, type SpanView } from '../src/sentinel/analyze.js';
import { lockedInRecord } from '../src/sentinel/hint-hold.js';
import { loadState, recordModel, recordTags, recordUser } from '../src/sentinel/state.js';
import { needsTags, sweep, tagLayerWanted } from '../src/sentinel/sweep.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { viewFor } from '../src/sentinel/policy.js';
import { createUiServer } from '../src/server.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { freePort } from './helpers/ports.js';
import { strictOff } from './helpers/strict-off.js';

const tmp = (n: string) => strictOff(fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-taglayer-${n}-`)));

describe('the gate for an app whitelisted by tag', () => {
  const root = tmp('gate');
  const text = 'Biscuit has his vet appointment on Tuesday morning.';
  const f = addItem({ kind: 'note', text, share: 'personal' }, root);
  const key = analyzeVault(root)[0].spans[0].key;
  const pets = createTag({ name: 'Pets', description: 'Biscuit and Mochi', silo: 'family', examples: ['Biscuit needs a walk'] }, root);
  const faith = createTag({ name: 'Faith', description: 'church and prayer', silo: 'beliefs', examples: ['Sunday mass at the parish'] }, root);
  const app = (vendor: string, tagIds: string[] | null) => {
    const { grant } = createGrant({ vendor, kinds: ['note'], shares: ['personal'] }, root);
    if (tagIds) updateGrantScope(grant.id, compileWhitelist(tagIds, root), root);
    return grant.id;
  };
  const petApp = app('Pet app', [pets.id]);
  const faithApp = app('Faith app', [faith.id]);
  const bothApp = app('Both app', [pets.id, faith.id]);
  const plainApp = app('Area app', null);
  const view = (id: string) => viewFor(loadGrants(root).find(g => g.id === id)!, analyzeVault(root)[0]);
  const span = (): SpanView => analyzeVault(root)[0].spans[0];
  const filed = (margin = 0.5, silo: 'family' | 'interests' = 'family', sub = pets.id.startsWith('t-') && silo === 'family' ? pets.id : 'hobbies') => recordModel(root, f.id, [{ key, silo, sub, flag: 'ok', margin }], { model: 'embed:test', prompt: 'embed-v1' });
  // A verdict is stored as evidence (best guesses, margin, runner-up score); a sure one has a clear lead and a low runner-up, an unsure one does not.
  const tagged = (tag: string | null, top: string[] = []) => recordTags(root, f.id, [{ key, tag, top, margin: tag ? 0.4 : 0.01, second: tag ? 0.05 : 0.25 }], `sig-${Math.random()}`);

  it('is withheld from a tag-whitelisted app until a verdict exists, then goes only to the app that has its tag', () => {
    filed();
    expect(span().tags).toBeNull();
    expect(view(petApp).withheld.map(w => w.reason)).toEqual(['untagged']);
    tagged(pets.id, [pets.id, faith.id]);
    expect(span().tags).toEqual([pets.id]);
    expect(view(petApp).delivered.length).toBe(1);
    expect(view(bothApp).delivered.length).toBe(1);
    expect(view(faithApp).withheld.map(w => w.reason)).toEqual(['tag']);
  });

  it('a sentence the tag layer is unsure about goes to no tag-whitelisted app, and shows its best guesses', () => {
    tagged(null, [pets.id, faith.id]);
    expect(span().tags).toEqual([]);
    expect(span().tagTop).toEqual([pets.id, faith.id]);
    for (const id of [petApp, faithApp, bothApp]) expect(view(id).withheld.map(w => w.reason)).toEqual(['tag-unsure']);
  });

  it('your answer replaces the guess, and a sentence about two things reaches only an app allowed both', () => {
    recordUser(root, f.id, key, { tags: [pets.id, faith.id] });
    expect(span().tags).toEqual([pets.id, faith.id]);
    expect(span().silo).toBe('beliefs'); // your tags decide the area: the strictest of them
    expect(view(petApp).withheld.map(w => w.reason)).toEqual(['silo']); // the locked area is closed to it before its tags are even compared
    expect(view(faithApp).withheld.map(w => w.reason)).toEqual(['tag']);  // it may read beliefs, but not the pets part
    expect(view(bothApp).delivered.length).toBe(1);
    recordUser(root, f.id, key, { tags: [pets.id] });
    expect(view(petApp).delivered.length).toBe(1);
    expect(view(faithApp).withheld.map(w => w.reason)).toEqual(['tag']);
    recordUser(root, f.id, key, null);
  });

  it('the area sorter\'s small margin does not hold back a tag-whitelisted app, but still holds an app that is not', () => {
    const h = addItem({ kind: 'note', text: 'Mochi refused the salmon cat food again tonight.', share: 'personal' }, root);
    const hk = analyzeVault(root).find(a => a.file.id === h.id)!.spans[0].key;
    recordModel(root, h.id, [{ key: hk, silo: 'family', sub: pets.id, flag: 'ok', margin: 0.001 }], { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, h.id, [{ key: hk, tag: pets.id, top: [pets.id], margin: 0.4, second: 0.05 }], 'sig-h');
    const a = analyzeVault(root).find(x => x.file.id === h.id)!;
    expect(a.spans[0].state).toBe('pending');
    expect(a.spans[0].areaUnsure).toBe(true);
    expect(viewFor(loadGrants(root).find(x => x.id === petApp)!, a).delivered.length).toBe(1);
    expect(viewFor(loadGrants(root).find(x => x.id === plainApp)!, a).withheld.map(w => w.reason)).toEqual(['pending']);
  });

  it('locked areas stay closed to a tag-whitelisted app unless one of its tags lives there', () => {
    const g = addItem({ kind: 'note', text: 'Take the insulin pen with dinner every evening.', share: 'personal' }, root);
    const gk = analyzeVault(root).find(a => a.file.id === g.id)!.spans[0].key;
    recordModel(root, g.id, [{ key: gk, silo: 'family', sub: pets.id, flag: 'ok', margin: 0.5 }], { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, g.id, [{ key: gk, tag: pets.id, top: [pets.id], margin: 0.4, second: 0.05 }], 'sig-x');
    const a = analyzeVault(root).find(x => x.file.id === g.id)!;
    expect(a.spans[0].silos).toContain('health'); // the rules found a medication: locked
    expect(viewFor(loadGrants(root).find(x => x.id === petApp)!, a).withheld.map(w => w.reason)).toEqual(['silo']);
    // The same sentence, tagged Medical, reaches an app whitelisted for Medical because that tag lives in the locked area.
    const medApp = app('Medical app', ['medical']);
    recordTags(root, g.id, [{ key: gk, tag: 'medical', top: ['medical'], margin: 0.4, second: 0.05 }], 'sig-y');
    const a2 = analyzeVault(root).find(x => x.file.id === g.id)!;
    expect(viewFor(loadGrants(root).find(x => x.id === medApp)!, a2).delivered.length).toBe(1);
  });

  it('a heading about another tag does not ride above a permitted sentence', () => {
    const note = addItem({ kind: 'note', text: '# Family fight with dad\nBiscuit has his vet appointment on Tuesday.', share: 'personal' }, root);
    const a = analyzeVault(root).find(x => x.file.id === note.id)!;
    const [heading, sentence] = a.spans;
    expect(heading.unit).toBe('heading');
    recordModel(root, note.id, [{ key: heading.key, silo: 'family', sub: 'relatives', flag: 'ok', margin: 0.5 }, { key: sentence.key, silo: 'family', sub: pets.id, flag: 'ok', margin: 0.5 }], { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, note.id, [{ key: heading.key, tag: 'family', top: ['family'], margin: 0.4, second: 0.05 }, { key: sentence.key, tag: pets.id, top: [pets.id], margin: 0.4, second: 0.05 }], 'sig-heading');
    const v = viewFor(loadGrants(root).find(g => g.id === petApp)!, analyzeVault(root).find(x => x.file.id === note.id)!);
    expect(v.text).toContain('vet appointment');
    expect(v.text).not.toContain('Family fight');
    expect(v.withheld.map(w => w.reason)).toEqual(['tag']);
  });

  it('"keep this private" and unknown or removed tags hold a sentence back from everyone', () => {
    tagged(pets.id, [pets.id]);
    recordUser(root, f.id, key, { hold: true });
    for (const id of [petApp, bothApp, plainApp]) expect(view(id).delivered.length).toBe(0);
    recordUser(root, f.id, key, null);
    recordTags(root, f.id, [{ key, tag: 't-deleted-tag', top: [], margin: 0.4 }], 'sig-z');
    expect(span().tags).toBeNull(); // a verdict naming a tag that no longer exists counts as not yet checked
    expect(view(petApp).withheld.map(w => w.reason)).toEqual(['untagged']);
  });

  it('the same evidence is sure under Relaxed and unsure under Strict, at once and without new embeddings', () => {
    const k = addItem({ kind: 'note', text: 'Mochi and Biscuit went to the parish blessing of the animals.', share: 'personal' }, root);
    const kk = analyzeVault(root).find(a => a.file.id === k.id)!.spans[0].key;
    recordModel(root, k.id, [{ key: kk, silo: 'family', sub: pets.id, flag: 'ok', margin: 0.5 }], { model: 'embed:test', prompt: 'embed-v1' });
    // Best tag 0.65, runner-up 0.28: a second tag scoring that high blocks Strict (0.25) and Balanced (0.27) but not Relaxed (0.30); and it is
    // well under half of the best score, so the share limit lets it through at Relaxed.
    recordTags(root, k.id, [{ key: kk, tag: pets.id, top: [pets.id, faith.id], margin: 0.37, second: 0.28 }], 'sig-strictness');
    const tags = () => analyzeVault(root).find(a => a.file.id === k.id)!.spans[0].tags;
    try {
      setStrictness('strict', root);
      expect(tags()).toEqual([]);
      setStrictness('balanced', root);
      expect(tags()).toEqual([]);
      setStrictness('relaxed', root);
      expect(tags()).toEqual([pets.id]);
      // The same lead with a runner-up more than half as strong as the best (0.40 beside 0.23): about two things, so it waits at every level.
      recordTags(root, k.id, [{ key: kk, tag: pets.id, top: [pets.id, faith.id], margin: 0.17, second: 0.23 }], 'sig-share');
      expect(tags()).toEqual([]);
      // A best score under the floor (0.30) is not really about any tag, whatever the lead: it waits.
      recordTags(root, k.id, [{ key: kk, tag: pets.id, top: [pets.id, faith.id], margin: 0.2, second: 0.05 }], 'sig-floor');
      expect(tags()).toEqual([]);
    } finally { setStrictness('strict', root); }
  });

  it('a whitelist is shown back as the tags that were ticked, and an app not whitelisted by tag keeps the old rules', () => {
    expect(whitelistTags(loadGrants(root).find(g => g.id === petApp)!.scope, root)).toEqual([pets.id]);
    expect(loadGrants(root).find(g => g.id === plainApp)!.scope.tags).toBeUndefined();
    expect(() => updateGrantScope(petApp, { silos: ['family'], tags: ['Not A Tag!'] }, root)).toThrow(/valid tags/);
  });
});

describe('teaching a tag, and what the layer learns from', () => {
  it('starter tags can be taught, the examples are yours, and any change makes earlier verdicts stale', () => {
    const r = tmp('teach');
    const before = tagsVersion(r);
    expect(tagLayerWanted(r)).toBe(false);
    teachTag('hobbies', ['bouldering at the gym', 'knitting the blue scarf'], r);
    expect(tagLayerWanted(r)).toBe(true);
    expect(tagsVersion(r)).not.toBe(before);
    const mine = tagExamples(r).filter(e => e.tag === 'hobbies');
    expect(mine.map(e => [e.text, e.weight])).toEqual([['Hobbies: Things you do for fun', 1], ['bouldering at the gym', 3], ['knitting the blue scarf', 3]]);
    expect(() => teachTag('nope', ['x'], r)).toThrow(/no such tag/);
    expect(listTags(r).find(t => t.id === 'hobbies')!.custom).toBe(false);
  });
});

describe('the sweep gives every sentence a verdict', () => {
  const root = tmp('sweep');
  let fake: FakeOllama;
  const ep = () => ({ url: fake.url, local: true, remoteAllowed: false });
  const notes = {
    pet: 'Biscuit and Mochi have vet appointments on tuesday, bring the salmon cat food and the leash.',
    petTwo: 'Mochi keeps scratching the sofa, order a scratching post and cat food for Biscuit and Mochi.',
    sail: 'Rig the sloop on saturday, check the mainsail halyard and the jib sheets before the regatta.',
    sailTwo: 'The regatta starts at noon, the sloop needs a new mainsail halyard and fresh jib sheets.',
    both: 'Took Biscuit and Mochi out on the sloop, mainsail up, cat food in the galley and the leash on the halyard.',
    neither: 'Quarterly payer denial report is due to the billing office on friday afternoon.',
  };
  beforeAll(async () => {
    fake = await startFakeOllama();
    for (const t of Object.values(notes)) addItem({ kind: 'note', text: t, share: 'personal' }, root);
    createTag({ name: 'Pets', description: 'Biscuit and Mochi', silo: 'family', examples: ['Biscuit needs a vet appointment', 'salmon cat food for Mochi', 'walk Biscuit on the leash', 'Mochi scratching post', 'vet visit for Biscuit and Mochi', 'cat food and dog treats'] }, root);
    createTag({ name: 'Sailing', description: 'the sloop and regattas', silo: 'interests', examples: ['rig the sloop for the regatta', 'mainsail halyard is frayed', 'jib sheets and the new mainsail', 'regatta starts at noon on the sloop', 'sloop needs a new halyard', 'sailing the regatta course'] }, root);
  });
  afterAll(async () => { await fake.close(); });

  it('tags every sentence once, only when tags are in use, and a tap or a new example makes them stale', async () => {
    const empty = tmp('sweep-empty');
    addItem({ kind: 'note', text: 'Biscuit has a vet appointment.', share: 'personal' }, empty);
    expect((await sweep(empty, { ep: ep() })).tagged).toBeUndefined(); // no tags in use: the layer does not run
    const r = await sweep(root, { ep: ep() });
    expect(r.tagged).toBe(6);
    expect(needsTags(root, ep())).toBe(false);
    teachTag('hobbies', ['bouldering'], root);
    expect(needsTags(root, ep())).toBe(true);
    await sweep(root, { ep: ep() });
    expect(needsTags(root, ep())).toBe(false);
  });

  it('delivers each sentence under the tag it is about, and holds the one about two things and the one about neither', () => {
    const petsId = listTags(root).find(t => t.name === 'Pets')!.id;
    const sailId = listTags(root).find(t => t.name === 'Sailing')!.id;
    const span = (text: string) => analyzeVault(root).flatMap(a => a.spans).find(x => x.text === text)!;
    // HINT L1: while the area sorter's record of a line holds a locked area (here the stand-in
    // embedder's guesses), the tag layer's verdict waits as a one-tap card naming the same tag instead of reaching the tag's apps. So the
    // verdict is the tag delivered, or, for a line L1 holds, the tag its card names, and then it is delivered to no app until the tap.
    const held: Array<{ text: string; tag: string }> = [];
    const verdict = (text: string) => {
      const s = span(text);
      if (!lockedInRecord(s)) return s.tags;
      expect(s.tags ?? [], `${text}: held by L1, not delivered`).toEqual([]);
      return s.strictHeld;
    };
    for (const [text, tag] of [[notes.pet, petsId], [notes.petTwo, petsId], [notes.sail, sailId], [notes.sailTwo, sailId]] as const) {
      expect(verdict(text), text).toEqual([tag]);
      if (lockedInRecord(span(text))) held.push({ text, tag });
    }
    const reach = (tagId: string) => {
      const { grant } = createGrant({ vendor: `Only ${tagId}`, kinds: ['note'], shares: ['personal'] }, root);
      updateGrantScope(grant.id, compileWhitelist([tagId], root), root);
      const g = loadGrants(root).find(x => x.id === grant.id)!;
      return analyzeVault(root).flatMap(a => viewFor(g, a).delivered.map(s => s.text));
    };
    // A line L1 holds reaches neither tag's app before the person's tap; the tap on its card (the tag it names) then files it.
    if (held.length) {
      const before = [...reach(petsId), ...reach(sailId)];
      for (const h of held) expect(before, `${h.text}: no app before the tap`).not.toContain(h.text);
      for (const h of held) { const a = analyzeVault(root).find(x => x.spans.some(s => s.text === h.text))!; recordUser(root, a.file.id, span(h.text).key, { tags: [h.tag] }); }
    }
    const pets = reach(petsId);
    const sail = reach(sailId);
    expect(pets).toContain(notes.pet);
    expect(pets).toContain(notes.petTwo);
    expect(pets).not.toContain(notes.sail);
    expect(sail).toContain(notes.sail);
    expect(sail).not.toContain(notes.pet);
    // About both, or about neither: an app with only one of the tags must not get it.
    for (const t of [notes.both, notes.neither]) { expect(pets).not.toContain(t); expect(sail).not.toContain(t); }
    expect(Object.keys(loadState(root).state.tag ?? {})).toHaveLength(6);
  });
});

describe('privacy of the tag layer', () => {
  it('never sends a tag\'s examples, description or your answers to a model server that is not on this computer', async () => {
    const fake = await startFakeOllama();
    try {
      const r = tmp('remote');
      addItem({ kind: 'note', text: 'Biscuit has a vet appointment on tuesday morning.', share: 'personal' }, r);
      createTag({ name: 'PLANTEDNAME', description: 'PLANTEDDESCRIPTION about dogs', silo: 'family', examples: ['PLANTEDEXAMPLE sentence about Biscuit the dog'] }, r);
      teachTag('hobbies', ['PLANTEDTAUGHT sentence about bouldering'], r);
      const rep = await sweep(r, { ep: { url: fake.url, local: false, remoteAllowed: true } });
      expect(rep.tagged ?? 0).toBe(0);
      expect(fake.received.filter(t => /PLANTED/.test(t))).toEqual([]);
      // The same vault against a server on this computer does learn from them.
      const local = await sweep(r, { ep: { url: fake.url, local: true, remoteAllowed: false } });
      expect(local.tagged).toBeGreaterThan(0);
      expect(fake.received.some(t => /PLANTEDEXAMPLE/.test(t))).toBe(true);
    } finally { await fake.close(); }
  });
});

describe('the Review page API', () => {
  const root = tmp('api');
  let port = 0; let origin = ''; let server: http.Server; let fake: FakeOllama;
  const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
  beforeAll(async () => {
    fake = await startFakeOllama();
    process.env.SHRUGBIT_OLLAMA_URL = fake.url;
    port = await freePort();
    origin = `http://127.0.0.1:${port}`;
    server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  });
  afterAll(async () => { server.close(); await fake.close(); if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl; });
  const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };

  it('asks about doubtful sentences only once an app is whitelisted by tag, takes one or several tags as the answer, and teaches', async () => {
    const f = addItem({ kind: 'note', text: 'Signed up for the pottery class on Saturdays.', share: 'personal' }, root);
    const key = analyzeVault(root).find(a => a.file.id === f.id)!.spans[0].key;
    recordModel(root, f.id, [{ key, silo: 'interests', sub: 'hobbies', flag: 'ok', margin: 0.5 }], { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, f.id, [{ key, tag: null, top: ['hobbies', 'education'], margin: 0.01, second: 0.3 }], 'sig');
    expect((await post('/api/review/list', {})).json.items).toEqual([]); // nobody uses tags yet: no new questions
    const { grant } = createGrant({ vendor: 'Hobby app', kinds: ['note'], shares: ['personal'] }, root);
    expect((await post('/api/tags/app', { id: grant.id, tags: ['hobbies'] })).status).toBe(200);
    const q = (await post('/api/review/list', {})).json.items;
    expect(q).toHaveLength(1);
    expect(q[0].choices.map((c: { tag: string; name: string }) => c.name)).toEqual(['Hobbies', 'Education and learning']);
    expect((await post('/api/review/decide', { fileId: f.id, key, tags: ['nope'] })).status).toBe(400);
    expect((await post('/api/review/decide', { fileId: f.id, key, tags: ['hobbies', 'education', 'money', 'medical'] })).status).toBe(400); // one to three
    expect((await post('/api/review/decide', { fileId: f.id, key, tags: ['hobbies', 'education'] })).status).toBe(200);
    expect(analyzeVault(root).find(a => a.file.id === f.id)!.spans[0].tags).toEqual(['hobbies', 'education']);
    const t = await post('/api/tags/teach', { id: 'hobbies', examples: ['pottery wheel and clay', 'bouldering'] });
    expect(t.status).toBe(200);
    expect((await post('/api/tags/teach', { id: 'hobbies', examples: [] })).status).toBe(400);
    expect((await post('/api/tags/teach', { id: 'nope', examples: ['x'] })).status).toBe(400);
    const list = (await post('/api/tags/list', {})).json;
    expect(list.apps.find((a: { id: string }) => a.id === grant.id).tags).toEqual(['hobbies']);
  });
});
