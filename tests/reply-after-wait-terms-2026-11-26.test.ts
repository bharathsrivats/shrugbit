// 2026-11-26 (referee on 75f9bcf): turning on-device answers off while a question waited on the model did not stop that reply, and
// neither did taking answering away from the connection or changing what it may do. Here the stand-in model is slowed, the person's
// terms change while the reply waits, and the reply must not hold the line; a search is not stopped by the answers setting, which it
// does not use. Made-up data only.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { buildIndex } from '../src/understand/indexer.js';
import { endpoint, resetInteractive } from '../src/understand/ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { SUBS } from '../src/context/silo.js';
import { ensureHome } from '../src/home.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const LINE = 'The allotment gate sticks, lift it by the blue handle.';
const ONE = 'How do I open the allotment gate?';
const TWO = 'How do I open the allotment gate? Which handle do I lift for the allotment gate?';
const dirs: string[] = [];
let fake: FakeOllama;
let oldUrl: string | undefined;
beforeAll(async () => { fake = await startFakeOllama(); oldUrl = process.env.SHRUGBIT_OLLAMA_URL; process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
afterAll(async () => { if (oldUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = oldUrl; await fake.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

let words = 0;
async function world(mode: 'read' | 'answers') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-after-wait-terms-'));
  dirs.push(root);
  addItem({ kind: 'note', text: LINE, share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) recordUser(root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0] });
  setOnDeviceAnswers(true, root);
  const made = createGrant({ vendor: 'Example App', kinds: ['note'], shares: ['personal', 'public'], silos: ['style'], mode, allowAnswers: true }, root).grant;
  await buildIndex(root, { ep: endpoint() });
  resetInteractive();
  /** The connection as a transport finds it: as it is on file when the request begins. */
  const grant = (): Grant => loadGrants(root).find(g => g.id === made.id)!;
  const call = async (tool: 'search' | 'ask', question: string): Promise<string> => {
    resetRateLimits();
    words++;
    const args = tool === 'search' ? { query: `allotment gate handle ${'please '.repeat(words)}` } : { question };
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }, { root, grant: grant(), surface: 'mcp' } as never) as { result?: { structuredContent?: unknown; content?: unknown } };
    return JSON.stringify(r?.result ?? r);
  };
  const during = async (tool: 'search' | 'ask', question: string, act: () => void): Promise<string> => {
    const several = question === TWO;
    fake.delay.embed = tool === 'search' ? 900 : 0; fake.delay.chat = tool === 'ask' ? (several ? 1200 : 1500) : 0;
    let done = false;
    const p = call(tool, question).then(x => { done = true; return x; });
    await new Promise(r => setTimeout(r, several ? 1800 : 400));
    expect(done, 'the reply must still be waiting when the change is made').toBe(false);
    act();
    const reply = await p;
    fake.delay.embed = 0; fake.delay.chat = 0;
    resetInteractive();
    return reply;
  };
  /** What the person's own change writes: the connection's entry in the connections file. */
  const edit = (change: Record<string, unknown>) => () => {
    const file = ensureHome(root).grants;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
    const list = (Array.isArray(raw) ? raw : (raw as { grants: unknown[] }).grants) as Array<Record<string, unknown>>;
    Object.assign(list.find(g => g.id === made.id)!, change);
    fs.writeFileSync(file, JSON.stringify(raw));
    expect(grant()).toMatchObject(change);
  };
  return { root, call, during, edit, off: () => setOnDeviceAnswers(false, root) };
}

describe('a reply that waited on a model is held when the person takes answering back meanwhile', () => {
  const CELLS: Array<[string, 'read' | 'answers', 'search' | 'ask', string, (w: Awaited<ReturnType<typeof world>>) => () => void]> = [
    ['answers turned off, an answers-only connection', 'answers', 'ask', ONE, w => w.off],
    ['answers turned off, a question of two parts, an answers-only connection', 'answers', 'ask', TWO, w => w.off],
    ['answers turned off, a reading connection', 'read', 'ask', ONE, w => w.off],
    ['answers turned off, a question of two parts, a reading connection', 'read', 'ask', TWO, w => w.off],
    ['answering taken from the connection', 'answers', 'ask', ONE, w => w.edit({ allowAnswers: false })],
    ['answering taken from the connection during a question of two parts', 'read', 'ask', TWO, w => w.edit({ allowAnswers: false })],
    ['the connection changed to answers only during a question', 'read', 'ask', ONE, w => w.edit({ mode: 'answers' })],
    ['the connection changed to answers only during a search', 'read', 'search', ONE, w => w.edit({ mode: 'answers' })],
  ];
  it.each(CELLS)('%s: the line is not in the reply (and was before)', async (_what, mode, tool, question, change) => {
    const w = await world(mode);
    expect(await w.call(tool, question)).toContain('blue handle');
    const reply = await w.during(tool, question, change(w));
    expect(reply).not.toContain('blue handle');
    expect(reply).not.toContain('allotment gate sticks');
  }, 60_000);
  it('controls: nothing changed, an ask and a two-part ask are served; the answers setting does not stop a search', async () => {
    const a = await world('answers');
    expect(await a.during('ask', ONE, () => {})).toContain('blue handle');
    expect(await a.during('ask', TWO, () => {})).toContain('blue handle');
    const r = await world('read');
    expect(await r.during('search', ONE, r.off)).toContain('blue handle');
  }, 90_000);
});
