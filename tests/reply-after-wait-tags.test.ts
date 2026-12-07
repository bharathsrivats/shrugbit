// A reply that waited on a model is judged again against the tag settings as they are when it leaves. The
// recheck compared the sorting decisions, the connection, the notes and the profile; deleting a tag, turning the second opinion on or
// making the tag layer stricter writes only the tag settings, so an app limited to tags still received the line. Here the stand-in model
// is slowed, a tag setting is changed while the reply waits, and the reply must not hold the line; with nothing changed, or only another
// tag made meanwhile, it is served. Sample data only.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, updateItem } from '../src/context/vault.js';
import { compileWhitelist, createTag, deleteTag, setSecondOpinion, setStrictness } from '../src/context/tags.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { buildIndex } from '../src/understand/indexer.js';
import { endpoint, resetInteractive } from '../src/understand/ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordTags, recordUser } from '../src/sentinel/state.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { strictOff } from './helpers/strict-off.js';

const LINE = 'The allotment gate sticks, lift it by the blue handle.';
const dirs: string[] = [];
let fake: FakeOllama;
let oldUrl: string | undefined;
beforeAll(async () => { fake = await startFakeOllama(); oldUrl = process.env.SHRUGBIT_OLLAMA_URL; process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
afterAll(async () => { if (oldUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = oldUrl; await fake.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

/** Why the line reaches the app: the person's own tag on it, or the tag layer's verdict under a setting the person chose. */
type Why = 'your tag' | 'second opinion off' | 'relaxed';
let words = 0;
async function world(why: Why) {
  const root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-after-wait-tags-')));
  dirs.push(root);
  const note = addItem({ kind: 'note', text: LINE, share: 'personal' }, root);
  const tag = createTag({ name: 'Allotment', description: 'The allotment and its gate', silo: 'style', examples: ['The shed on the allotment'] }, root);
  const key = analyzeVault(root).find(a => a.file.id === note.id)!.spans.find(s => s.text === LINE)!.key;
  if (why === 'your tag') recordUser(root, note.id, key, { silo: 'style', sub: tag.id, tags: [tag.id] });
  else {
    updateItem(note.id, { silo: 'style' }, root);
    // The area sorter's record of the line, as every swept line has one: an open area, no locked guess. Without a record the hint hold
    // holds the line as a card (no record counts as locked, fail closed), so no
    // tag-layer verdict alone would ever deliver it and these cells would test nothing. The hold itself is tested in hint-l1-2026-12-06.
    recordModel(root, note.id, [{ key, silo: 'style', sub: 'tools', flag: 'ok', margin: 0.9 }], { model: 'embed:test', prompt: 'embed-v1' });
    if (why === 'relaxed') setStrictness('relaxed', root); else setSecondOpinion(false, root);
    recordTags(root, note.id, [why === 'relaxed'
      // Sure under "relaxed" (runner-up below 0.30), not under "strict" (below 0.25).
      ? { key, tag: tag.id, top: [tag.id], margin: 0.4, second: 0.28 }
      // Sure for the first model; the second did not answer, which only "second opinion off" lets through.
      : { key, tag: tag.id, top: [tag.id], margin: 0.4, second: 0.1, pair: { model: 'sample-second', failed: true } }], 'sample-signature');
  }
  setOnDeviceAnswers(true, root);
  const list = compileWhitelist([tag.id], root);
  const made = createGrant({ vendor: 'Example App', kinds: ['note'], shares: ['personal', 'public'], silos: ['style'], mode: 'read', allowAnswers: true }, root).grant;
  // Limited to the tag as the Share page does it: the limit is on file, where the recheck reads it.
  updateGrantScope(made.id, { silos: list.silos, tags: list.tags }, root);
  const grant = loadGrants(root).find(g => g.id === made.id)!;
  expect(grant.scope.tags).toEqual([tag.id]);
  await buildIndex(root, { ep: endpoint() });
  resetInteractive();
  const call = async (tool: 'search' | 'ask'): Promise<string> => {
    resetRateLimits();
    words++;
    const args = tool === 'search' ? { query: `allotment gate handle ${'please '.repeat(words)}` } : { question: `How do I open the allotment gate${' please'.repeat(words)}?` };
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }, { root, grant, surface: 'mcp' } as never) as { result?: { structuredContent?: unknown } };
    return JSON.stringify(r?.result?.structuredContent ?? r);
  };
  const during = async (tool: 'search' | 'ask', act: () => void): Promise<string> => {
    fake.delay.embed = tool === 'search' ? 900 : 0; fake.delay.chat = tool === 'ask' ? 1500 : 0;
    let done = false;
    const p = call(tool).then(x => { done = true; return x; });
    await new Promise(r => setTimeout(r, 400));
    expect(done, 'the reply must still be waiting when the change is made').toBe(false);
    act();
    const reply = await p;
    fake.delay.embed = 0; fake.delay.chat = 0;
    resetInteractive();
    return reply;
  };
  return { root, note, tag, grant, call, during };
}

const CHANGES: Array<[string, Why, (w: Awaited<ReturnType<typeof world>>) => void]> = [
  ['the tag deleted', 'your tag', w => { expect(deleteTag(w.tag.id, w.root)).toBe(true); }],
  ['the second opinion turned on', 'second opinion off', w => { setSecondOpinion(true, w.root); }],
  ['the tag layer made strict', 'relaxed', w => { setStrictness('strict', w.root); }],
];

describe('a reply that waited on a model follows the tag settings as they are when it leaves', () => {
  for (const tool of ['search', 'ask'] as const) for (const [what, why, change] of CHANGES) {
    it(`${tool}: ${what} during the wait, and the line is not in the reply (it was before, and after the change a new call has none)`, async () => {
      const w = await world(why);
      // What the app gets is the sentence ("ask") or the note under its one-line title ("search"): either way these words.
      expect(await w.call(tool)).toContain('blue handle');
      const reply = await w.during(tool, () => change(w));
      expect(reply).not.toContain('blue handle');
      expect(reply).not.toContain('allotment gate sticks');
      expect(await w.call(tool)).not.toContain('blue handle');
    }, 60_000);
  }
  for (const tool of ['search', 'ask'] as const) for (const why of ['your tag', 'second opinion off', 'relaxed'] as const) {
    it(`${tool} (${why}): with nothing changed, or only another tag made during the wait, the line is served as before`, async () => {
      const w = await world(why);
      expect(await w.during(tool, () => {})).toContain('blue handle');
      expect(await w.during(tool, () => { createTag({ name: 'Bicycles', description: 'Bicycles and their repair', silo: 'style', examples: ['A flat tyre'] }, w.root); })).toContain('blue handle');
    }, 60_000);
  }
});

/** A model slower than the 3 s the meaning search waits: the word search answers, after the change. */
async function slowSearch(w: Awaited<ReturnType<typeof world>>, act: () => void): Promise<string> {
  fake.delay.embed = 4500;
  let done = false;
  const p = w.call('search').then(x => { done = true; return x; });
  await new Promise(r => setTimeout(r, 600));
  expect(done, 'the reply must still be waiting when the change is made').toBe(false);
  act();
  const reply = await p;
  fake.delay.embed = 0;
  await new Promise(r => setTimeout(r, 1800));
  resetInteractive();
  return reply;
}
/** A second line the app may read whatever happens to the first, found by the same query, so a reply is never empty by accident. */
const steady = (w: Awaited<ReturnType<typeof world>>) => {
  const n = addItem({ kind: 'note', text: 'The allotment shed handle is green.', share: 'personal' }, w.root);
  for (const a of analyzeVault(w.root)) if (a.file.id === n.id) for (const s of a.spans) recordUser(w.root, n.id, s.key, { silo: 'style', sub: w.tag.id, tags: [w.tag.id] });
};

describe('the word search that answers when the model is slow, a damaged tag file, and a question of two parts', () => {
  for (const [what, why, change] of CHANGES) {
    it(`slow model: ${what} during the wait, and the line is not in the reply`, async () => {
      const w = await world(why);
      expect(await slowSearch(w, () => {})).toContain('blue handle');
      const reply = await slowSearch(w, () => change(w));
      expect(reply).toContain('"mode":"keyword"');
      expect(reply).not.toContain('blue handle');
    }, 90_000);
  }
  for (const tool of ['search', 'ask'] as const) {
    it(`${tool}: the tag file damaged during the wait: the line is not in the reply`, async () => {
      const w = await world('your tag');
      expect(await w.call(tool)).toContain('blue handle');
      const reply = await w.during(tool, () => { fs.writeFileSync(path.join(w.root, 'tags.json'), '{ not a tag file'); });
      expect(reply).not.toContain('blue handle');
    }, 60_000);
  }
  it('a question of two parts: the tag deleted while the second is answered, and neither part carries the line', async () => {
    const w = await world('your tag');
    const two = 'How do I open the allotment gate? Which handle do I lift for the allotment gate?';
    const ask = async () => {
      resetRateLimits();
      const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question: two } } }, { root: w.root, grant: w.grant, surface: 'mcp' } as never) as { result?: { structuredContent?: unknown } };
      return JSON.stringify(r?.result?.structuredContent ?? r);
    };
    expect(await ask()).toContain('blue handle');
    fake.delay.chat = 1200;
    let done = false;
    const p = ask().then(x => { done = true; return x; });
    await new Promise(r => setTimeout(r, 1800));
    expect(done).toBe(false);
    deleteTag(w.tag.id, w.root);
    const reply = await p;
    fake.delay.chat = 0;
    resetInteractive();
    expect(reply).not.toContain('blue handle');
  }, 60_000);
});

describe('a setting loosened during the wait releases nothing: what leaves was readable when the request began and still is', () => {
  /** The line starts held; the person's change during the wait would let a new request have it. */
  const LOOSER: Array<[string, Why, (w: Awaited<ReturnType<typeof world>>) => void, (w: Awaited<ReturnType<typeof world>>) => void]> = [
    ['the tag layer made relaxed', 'relaxed', w => setStrictness('strict', w.root), w => setStrictness('relaxed', w.root)],
    ['the second opinion turned off', 'second opinion off', w => setSecondOpinion(true, w.root), w => setSecondOpinion(false, w.root)],
    ['the person puts the tag on the held line', 'relaxed', w => setStrictness('strict', w.root), w => {
      const key = analyzeVault(w.root).find(a => a.file.id === w.note.id)!.spans.find(s => s.text === LINE)!.key;
      recordUser(w.root, w.note.id, key, { silo: 'style', sub: w.tag.id, tags: [w.tag.id] });
    }],
  ];
  for (const [what, why, hold, loosen] of LOOSER) for (const path_ of ['slow model', 'meaning search', 'ask'] as const) {
    it(`${path_}: ${what} during the wait: the held line is not in that reply, and a new request has it`, async () => {
      const w = await world(why);
      steady(w);
      hold(w);
      await buildIndex(w.root, { ep: endpoint() });
      resetInteractive();
      expect(await w.call(path_ === 'ask' ? 'ask' : 'search')).not.toContain('blue handle');
      const reply = path_ === 'slow model' ? await slowSearch(w, () => loosen(w)) : await w.during(path_ === 'ask' ? 'ask' : 'search', () => loosen(w));
      expect(reply).not.toContain('blue handle');
      if (path_ !== 'ask') expect(reply).toContain('shed handle is green');
      expect(await w.call('search')).toContain('blue handle');
    }, 90_000);
  }
});
