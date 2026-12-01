// 2026-11-26 (audit AUDF3-2): a question of several parts became "not in my notes" after any change while it was answered, an added note
// with its sorting included, while the access log and the record of what left already said each part had been delivered. Now the parts are
// judged like a single question (what the reply was shown must still be allowed; something added changes nothing), the same holds for the
// lines of the profile, and the records of a part are written only when the part is sent. Made-up data only.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, trashItem, updateItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { readAccess } from '../src/connect/ledger.js';
import { buildIndex } from '../src/understand/indexer.js';
import { endpoint, resetInteractive } from '../src/understand/ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser, sentinelPaths } from '../src/sentinel/state.js';
import { readChain } from '../src/sentinel/chain.js';
import { SUBS } from '../src/context/silo.js';
import { addProfileLines, removeProfileFile } from '../src/profile/store.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const LINE = 'The allotment gate sticks, lift it by the blue handle.';
const OTHER = 'The library closes early on Mondays.';
const TWO = 'How do I open the allotment gate? When does the library close on Mondays?';
const dirs: string[] = [];
let fake: FakeOllama;
let oldUrl: string | undefined;
beforeAll(async () => { fake = await startFakeOllama(); oldUrl = process.env.SHRUGBIT_OLLAMA_URL; process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
afterAll(async () => { if (oldUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = oldUrl; await fake.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

const sortAll = (root: string) => { for (const a of analyzeVault(root)) for (const s of a.spans) recordUser(root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0] }); };

async function world() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-after-wait-parts-'));
  dirs.push(root);
  const note = addItem({ kind: 'note', text: LINE, share: 'personal' }, root);
  addItem({ kind: 'note', text: OTHER, share: 'personal' }, root);
  sortAll(root);
  setOnDeviceAnswers(true, root);
  const grant = createGrant({ vendor: 'Example App', kinds: ['note'], shares: ['personal', 'public'], silos: ['style'], mode: 'read', allowAnswers: true }, root).grant;
  await buildIndex(root, { ep: endpoint() });
  resetInteractive();
  const call = async (question: string): Promise<string> => {
    resetRateLimits();
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp' } as never) as { result?: { structuredContent?: unknown } };
    return JSON.stringify(r?.result?.structuredContent ?? r);
  };
  /** The two-part question with a slow model; `act` runs after the first part was answered, while the second waits. */
  const during = async (act: () => void, question = TWO): Promise<string> => {
    fake.delay.chat = 1200;
    let done = false;
    const p = call(question).then(x => { done = true; return x; });
    await new Promise(r => setTimeout(r, 1800));
    expect(done, 'the reply must still be waiting when the change is made').toBe(false);
    act();
    const reply = await p;
    fake.delay.chat = 0;
    resetInteractive();
    return reply;
  };
  /** What the records say left since `from`: access lines that delivered notes, and entries of what left. */
  const delivered = (from: { a: number; e: number }) => ({
    access: readAccess(root, 1000).slice(0, readAccess(root, 1000).length - from.a).filter(x => x.action === 'ask' && x.outcome === 'ok' && x.ids.length > 0).length,
    egress: left(root) - from.e,
  });
  const mark = () => ({ a: readAccess(root, 1000).length, e: left(root) });
  return { root, note, call, during, delivered, mark };
}
const left = (root: string) => { try { return readChain(sentinelPaths(root).egress).entries.length; } catch { return 0; } };

describe('a question of several parts, judged like a single one', () => {
  it('control: nothing changed: both parts are answered and each is recorded', async () => {
    const w = await world();
    const m = w.mark();
    const reply = await w.during(() => {});
    expect(reply).toContain('blue handle');
    expect(w.delivered(m).access).toBeGreaterThan(0);
    expect(w.delivered(m).egress).toBeGreaterThan(0);
  }, 60_000);
  it('a note added and sorted during the wait changes nothing: answered as before', async () => {
    const w = await world();
    const reply = await w.during(() => { addItem({ kind: 'note', text: 'A new note about bicycles.', share: 'personal' }, w.root); sortAll(w.root); });
    expect(reply).toContain('blue handle');
  }, 60_000);
  for (const [what, change] of [
    ['moved to Trash', (w: Awaited<ReturnType<typeof world>>) => { trashItem(w.note.id, w.root); }],
    ['made private', (w: Awaited<ReturnType<typeof world>>) => { updateItem(w.note.id, { share: 'private' }, w.root); }],
  ] as const) {
    it(`a note ${what} during the wait: the line is not sent, and no record says a part was delivered`, async () => {
      const w = await world();
      const m = w.mark();
      const reply = await w.during(() => change(w));
      expect(reply).not.toContain('blue handle');
      expect(reply).not.toContain('allotment gate sticks');
      expect(w.delivered(m)).toEqual({ access: 0, egress: 0 });
      expect(readAccess(w.root, 1000).some(x => x.action === 'ask' && x.detail === 'not in notes')).toBe(true);
    }, 60_000);
  }
  const Q = 'What colour is the tag on my shed key?';
  it('profile: a line added during the wait changes nothing; the line taken back, or its file removed, withholds the answer', async () => {
    for (const [what, act, kept] of [
      ['a line added', (root: string) => { addProfileLines('about.md', ['I repair bicycles at weekends.'], root); }, true],
      ['another file added', (root: string) => { addProfileLines('preferences.md', ['I like short answers.'], root); }, true],
      ['the file removed', (root: string) => { removeProfileFile('about.md', root); }, false],
    ] as const) {
      const w = await world();
      addProfileLines('about.md', ['My shed key has a purple tag.'], w.root);
      expect(await w.call(Q), what).toContain('purple');
      fake.delay.chat = 1500;
      const p = w.call(`${Q} `);
      await new Promise(r => setTimeout(r, 500));
      act(w.root);
      const reply = await p;
      fake.delay.chat = 0;
      resetInteractive();
      expect(reply.includes('purple'), what).toBe(kept);
    }
  }, 90_000);
});
