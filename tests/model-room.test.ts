// One language model in memory at a time. A sweep can ask the 8B (practice sentences, zero-question labels) and the
// 14B (second opinion, subject check) in the same pass; on a 16 GB Mac the two together do not fit. Before a stage asks its model, every
// other language model the server holds is unloaded and confirmed gone; if one will not leave, or the model is too large for this Mac, the
// stage asks nothing (today's behaviour without it). A fake model server that keeps models in memory as Ollama does; sample notes.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import * as tags from '../src/context/tags.js';
const { createTag, practiceDue } = tags;
import { loadState, recordModel } from '../src/sentinel/state.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { sweep, type SweepOptions } from '../src/sentinel/sweep.js';
import { GEMMA_EMBED, MXBAI_EMBED } from '../src/sentinel/pair.js';
import * as ollama from '../src/understand/ollama.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { strictOff } from './helpers/strict-off.js';

const GB = 1e9;
const SMALL = 'qwen3:8b', BIG = 'qwen3:14b';
const roots: string[] = [];
const fakes: FakeOllama[] = [];
afterEach(async () => { for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true }); for (const f of fakes.splice(0)) await f.close(); });

async function server(loaded: string[] = []): Promise<FakeOllama> {
  const f = await startFakeOllama([GEMMA_EMBED, MXBAI_EMBED, SMALL, BIG]);
  fakes.push(f);
  Object.assign(f.meta, { [GEMMA_EMBED]: { size: 0.34 * GB }, [MXBAI_EMBED]: { size: 0.67 * GB }, [SMALL]: { size: 5.2 * GB }, [BIG]: { size: 9.3 * GB } });
  f.residency.track = true;
  f.loaded.push(...loaded);
  return f;
}

function vault(): string {
  // Strict filing as it ships, except for the one test listed in strict-off-list.ts (its 14B stage needs a line the tag layer filed by itself).
  const root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-room-')));
  roots.push(root);
  createTag({ name: 'Kids', description: 'Omar and Layan, their school and homework.', silo: 'family', examples: ['Omar has homework.', 'Layan school play.'] }, root);
  // The zero-question labeller is one of the 8B stages (optional call: the same test runs on a commit before that layer existed).
  (tags as { setZeroQuestion?: (on: boolean, root: string) => void }).setZeroQuestion?.(true, root);
  const lines = ['Omar has maths homework again tonight', 'Layan school play rehearsal Thursday', 'pack Omar football boots for school', 'Layan reading homework chapter three',
    'Paid the rent in dollars this month', 'salary advance to cover rent', 'landlord wants rent dollars early', 'The radio said rain later', 'Bought new light bulbs'];
  for (const t of lines) addItem({ kind: 'note', title: 'Note', text: `${t}.`, share: 'personal' }, root);
  return root;
}

/** Every stage's question goes through the fake server (so it holds the model it was asked with), then answers as the stage expects. */
function asks(f: FakeOllama): Partial<SweepOptions> {
  const touch = async (model: string) => { await ollama.chat(model, [{ role: 'user', content: 'question' }], {}, { url: f.url, local: true, remoteAllowed: false }); };
  return {
    secondOpinionAsk: async (model) => { await touch(model); return '{}'; },
    practiceAsk: async (model) => { await touch(model); return { about: Array.from({ length: 20 }, (_, i) => `Omar homework night ${i}`) }; },
    subjectCheckAsk: async (model) => { await touch(model); return JSON.stringify({ mentions: [] }); },
    zqAsk: async (model) => { await touch(model); return JSON.stringify({ tag: 'none' }); },
  };
}
const chats = (f: FakeOllama, m: string) => f.requests.filter(r => r.url === '/api/chat' && r.model === m).length;
const unloads = (f: FakeOllama, m: string) => f.requests.filter(r => r.url === '/api/generate' && r.model === m && JSON.parse(r.body).keep_alive === 0).length;

describe('one language model in memory at a time', () => {
  it('a sweep that asks both the 8B and the 14B never has them loaded together: the first is unloaded and gone before the second is asked', async () => {
    const f = await server([BIG]);   // left in memory by an earlier sweep
    const root = vault();
    const ep = { url: f.url, local: true, remoteAllowed: false };
    // The 14B is asked here by the subject check, which reads only a line the tag layer delivers by itself. Since HINT L1 (6 December
    // 2026, sentinel/hint-hold.ts) no such line is delivered while the area sorter's record holds a locked area, and the stand-in
    // embedder's hash vectors leave a locked area in the record of the Kids lines, so nothing reached the 14B and this cell failed. The
    // Kids lines are given the record a real embedder writes for them (family/children, no locked guess) before the sweep, which then
    // sorts only the other lines; L1 itself is tested in hint-l1-2026-12-06.
    for (const a of analyzeVault(root)) {
      const kids = a.spans.filter(s => (s.unit === 'sentence' || s.unit === 'item') && /Omar|Layan/.test(s.text));
      if (kids.length) recordModel(root, a.file.id, kids.map(s => ({ key: s.key, silo: 'family' as const, sub: 'children', flag: 'ok' as const, margin: 0.9 })), { model: 'embed:test', prompt: 'embed-v1' });
    }
    for (let i = 0; i < 2; i++) await sweep(root, { ep, review: false, zqLabelLimit: 5, ...asks(f) });
    // Both models were really asked (the test is not vacuous), and never while the other was still held.
    expect(chats(f, SMALL)).toBeGreaterThan(0);
    expect(chats(f, BIG)).toBeGreaterThan(0);
    expect(f.residency.together).toEqual([]);
    expect(unloads(f, BIG)).toBeGreaterThan(0);
    // Each unload came before the next question to the other model.
    const seq = f.requests.filter(r => r.url !== '/api/embed').map(r => `${r.url === '/api/generate' ? 'unload' : 'ask'} ${r.model}`);
    const firstSmall = seq.indexOf(`ask ${SMALL}`);
    expect(seq.slice(0, firstSmall)).toContain(`unload ${BIG}`);
    // The embedders were never unloaded.
    expect(unloads(f, GEMMA_EMBED) + unloads(f, MXBAI_EMBED)).toBe(0);
  });

  it('with strict filing as it ships: no line is filed by itself, so the 14B subject check has nothing to read and is not asked; the 8B is asked only after the 14B is unloaded and gone', async () => {
    const f = await server([BIG]);
    const root = vault();
    const ep = { url: f.url, local: true, remoteAllowed: false };
    for (let i = 0; i < 2; i++) await sweep(root, { ep, review: false, zqLabelLimit: 5, ...asks(f) });
    expect(chats(f, SMALL)).toBeGreaterThan(0);
    expect(chats(f, BIG)).toBe(0);
    expect(f.residency.together).toEqual([]);
    const seq = f.requests.filter(r => r.url !== '/api/embed').map(r => `${r.url === '/api/generate' ? 'unload' : 'ask'} ${r.model}`);
    expect(seq.slice(0, seq.indexOf(`ask ${SMALL}`))).toContain(`unload ${BIG}`);
    expect(unloads(f, GEMMA_EMBED) + unloads(f, MXBAI_EMBED)).toBe(0);
  });

  it('a model that will not leave: the stage that needs room asks nothing, and the rest of the sweep is today\'s', async () => {
    const f = await server([BIG]);
    f.residency.stuck.push(BIG);
    const root = vault();
    const ep = { url: f.url, local: true, remoteAllowed: false };
    await sweep(root, { ep, review: false, zqLabelLimit: 5, secondOpinion: false, subjectCheck: false, ...asks(f) });
    expect(chats(f, SMALL)).toBe(0);
    expect(f.residency.together).toEqual([]);
    expect(practiceDue(root).length).toBe(1);   // no practice sentences written
    expect(Object.values(loadState(root).state.tag ?? {}).length).toBeGreaterThan(0);   // the tag layer still judged every sentence
    expect(Object.values(loadState(root).state.tag ?? {}).some(r => r.zl)).toBe(false);
  });

  it('on a Mac with too little memory for the 14B, its stages are skipped and the 8B still runs', async () => {
    const f = await server();
    const root = vault();
    const ep = { url: f.url, local: true, remoteAllowed: false };
    await sweep(root, { ep, review: false, zqLabelLimit: 5, memoryBytes: 12 * 1024 ** 3, ...asks(f) });
    expect(chats(f, BIG)).toBe(0);
    expect(chats(f, SMALL)).toBeGreaterThan(0);
    // With 8 GB, neither.
    const g = await server();
    const root2 = vault();
    await sweep(root2, { ep: { url: g.url, local: true, remoteAllowed: false }, review: false, zqLabelLimit: 5, memoryBytes: 8 * 1024 ** 3, ...asks(g) });
    expect(chats(g, BIG) + chats(g, SMALL)).toBe(0);
  });

  it('makeRoomFor fails closed: a server that is not on this computer, or one that cannot say what it holds', async () => {
    const f = await server([BIG]);
    expect(await ollama.makeRoomFor(SMALL, { url: f.url, local: false, remoteAllowed: true })).toBe(false);
    expect(await ollama.makeRoomFor(SMALL, { url: 'http://127.0.0.1:9', local: true, remoteAllowed: false })).toBe(false);
    expect(await ollama.makeRoomFor(SMALL, { url: f.url, local: true, remoteAllowed: false })).toBe(true);
    expect(f.loaded).not.toContain(BIG);
    f.loaded.push(BIG); f.residency.stuck.push(BIG);
    expect(await ollama.makeRoomFor(SMALL, { url: f.url, local: true, remoteAllowed: false }, { waitMs: 300 })).toBe(false);
  });
});
