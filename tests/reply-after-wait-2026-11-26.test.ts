// A reply that waited on a model is judged again against the vault as it is when the reply leaves (2026-11-26, audit of 348bcde). A search
// waiting for the meaning model (up to 3 s) and an ask waiting for the answer model re-checked only the sorting decisions and the connection's
// scope, so a note the person moved to Trash or made private during the wait still went out (4 of 4). Here the stand-in model is slowed, the
// note is changed while the reply waits, and the reply must not hold its line; an untouched note, or a new one added meanwhile, is served.
// Made-up data only.
import { describe, it, expect, afterAll, beforeAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, trashItem, updateItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { buildIndex } from '../src/understand/indexer.js';
import { endpoint, resetInteractive } from '../src/understand/ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { SUBS } from '../src/context/silo.js';
import { ensureHome } from '../src/home.js';
import { addProfileLines, removeProfileFile } from '../src/profile/store.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const LINE = 'The allotment gate sticks, lift it by the blue handle.';
const OTHER = 'The library closes early on Mondays.';
const dirs: string[] = [];
let fake: FakeOllama;
let oldUrl: string | undefined;
beforeAll(async () => { fake = await startFakeOllama(); oldUrl = process.env.SHRUGBIT_OLLAMA_URL; process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
afterAll(async () => { if (oldUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = oldUrl; await fake.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

// Each call's wording differs by the number of "please"s. Each test starts the count afresh, so its questions do not depend on how many
// calls ran before it. It starts at 1, so the first question says "please please": with exactly one closing "please?" the ask check
// refuses this question ("the quoted words are about lift, not please", src/understand/ask.ts, otherSubject). That is a product defect,
// found by shuffling on 2026-11-28 and not fixed here; this file tests what leaves after a wait, not that check.
let words = 1;
beforeEach(() => { words = 1; fake.delay.embed = 0; fake.delay.chat = 0; resetInteractive(); });
/** One vault, one reading and asking connection, an index; the call returns the reply as text. */
async function world() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-after-wait-'));
  dirs.push(root);
  const note = addItem({ kind: 'note', text: LINE, share: 'personal' }, root);
  const other = addItem({ kind: 'note', text: OTHER, share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) recordUser(root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0] });
  setOnDeviceAnswers(true, root);
  const grant = createGrant({ vendor: 'Example App', kinds: ['note'], shares: ['personal', 'public'], silos: ['style'], mode: 'read', allowAnswers: true }, root).grant;
  await buildIndex(root, { ep: endpoint() });
  resetInteractive();
  const call = async (tool: 'search' | 'ask', question?: string): Promise<string> => {
    resetRateLimits();
    words++;
    const args = tool === 'search' ? { query: `allotment gate handle ${'please '.repeat(words)}` } : { question: question ?? `How do I open the allotment gate${' please'.repeat(words)}?` };
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }, { root, grant, surface: 'mcp' } as never) as { result?: { structuredContent?: unknown } };
    return JSON.stringify(r?.result?.structuredContent ?? r);
  };
  /** Starts the call with a slow model, runs `act` while the reply waits, and returns the reply. */
  const during = async (tool: 'search' | 'ask', act: () => void, question?: string): Promise<string> => {
    fake.delay.embed = tool === 'search' ? 900 : 0; fake.delay.chat = tool === 'ask' ? 1500 : 0;
    let done = false;
    const p = call(tool, question).then(x => { done = true; return x; });
    await new Promise(r => setTimeout(r, 400));
    expect(done, 'the reply must still be waiting when the change is made').toBe(false);
    act();
    const reply = await p;
    fake.delay.embed = 0; fake.delay.chat = 0;
    resetInteractive();
    return reply;
  };
  return { root, note, other, grant, call, during };
}

const CHANGES: Array<[string, (w: Awaited<ReturnType<typeof world>>) => void]> = [
  ['moved to Trash', w => { trashItem(w.note.id, w.root); }],
  ['made private', w => { updateItem(w.note.id, { share: 'private' }, w.root); }],
  ['the line taken out of it', w => { // as the person's own editor would: the note's file rewritten without the line
    const full = path.join(ensureHome(w.root).context, w.note.file);
    const raw = fs.readFileSync(full, 'utf8');
    expect(raw).toContain(LINE);
    const edited = raw.split('blue handle').join('red latch').split('allotment gate sticks').join('shed door is stiff');
    expect(edited).not.toContain('blue handle');
    fs.writeFileSync(full, edited);
  }],
];

describe('a reply that waited on a model does not carry what the person took back meanwhile', () => {
  for (const tool of ['search', 'ask'] as const) for (const [what, change] of CHANGES) {
    it(`${tool}: a note ${what} during the wait is not in the reply (and was before)`, async () => {
      const w = await world();
      expect(await w.call(tool)).toContain('blue handle');
      const reply = await w.during(tool, () => change(w));
      expect(reply).not.toContain('blue handle');
      // The note's title is its line: its words are not in the reply either.
      expect(reply).not.toContain('allotment gate sticks');
    }, 60_000);
  }

  for (const tool of ['search', 'ask'] as const) {
    it(`${tool}: with nothing changed, or only a new note added during the wait, the reply is served as before`, async () => {
      const w = await world();
      expect(await w.during(tool, () => {})).toContain('blue handle');
      expect(await w.during(tool, () => { addItem({ kind: 'note', text: 'A new note about bicycles.', share: 'personal' }, w.root); })).toContain('blue handle');
    }, 60_000);
  }

  it('ask: a line of the profile taken back during the wait is not in the answer (and was before)', async () => {
    const w = await world();
    addProfileLines('about.md', ['My shed key has a purple tag.'], w.root);
    const q = 'What colour is the tag on my shed key?';
    expect(await w.call('ask', q)).toContain('purple');
    const reply = await w.during('ask', () => { removeProfileFile('about.md', w.root); }, q);
    expect(reply).not.toContain('purple');
  }, 60_000);

  it('search: the profile taken back during the wait is no longer listed', async () => {
    const w = await world();
    addProfileLines('about.md', ['The allotment gate handle is mine to mend.'], w.root);
    expect(await w.call('search')).toContain('profile/about.md');
    const reply = await w.during('search', () => { removeProfileFile('about.md', w.root); });
    expect(reply).not.toContain('profile/about.md');
  }, 60_000);

  it('ask with two questions: a note taken back while the second is answered does not leave in the first answer', async () => {
    const w = await world();
    const two = 'How do I open the allotment gate? When does the library close on Mondays?';
    expect(await w.call('ask', two)).toContain('blue handle');
    fake.delay.chat = 1200;
    const p = w.call('ask', two);
    await new Promise(r => setTimeout(r, 1800)); // the first part has been answered, the second waits on the model
    trashItem(w.note.id, w.root);
    const reply = await p;
    fake.delay.chat = 0;
    resetInteractive();
    expect(reply).not.toContain('blue handle');
  }, 60_000);
});
