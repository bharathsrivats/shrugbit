// What an app is answered, and in what order its search results come, must depend only on what it may read
// (noninterference). The life simulator (scripts/sim-life.ts) compares an app's replies in the real vault (world A) with a
// twin where the sentences that app may never see are removed (world R). On 2026-11-18 (Benchmark Book, privacy section 4)
// world R differed in 4 of 10 seeds, 7 replies, deterministically. Seed 3003, shrunk to three operations:
//   1. connect an app that reads style, learning and work;
//   2. add one note: a work line, two health lines, a work line;
//   3. sort, refresh the search index; the app asks "What do my notes say about Wenwenfim?"
// World A answered with the Wenwenfim line; world R answered "NOT IN MY NOTES".
// Cause: search passages were cut from the whole note (src/understand/chunk.ts groups neighbouring sentences that share an
// area), so the two health lines split the two work lines into two passages in A, while in R they were one passage. Ranking,
// the answer and the tie order all worked on those passages. The fix (src/understand/retrieve.ts) cuts an app's passages
// from the sentences that app may read, and nothing else.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp } from '../src/connect/mcp.js';
import { forgetRoot, writeText } from '../src/secure/vault-fs.js';
import { recordUser, recordUserMany, spanKey } from '../src/sentinel/state.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { closeAreas } from '../src/context/closed.js';
import { buildIndex } from '../src/understand/indexer.js';
import { sweep } from '../src/sentinel/sweep.js';
import { KINDS } from '../src/context/doc.js';
import type { Silo } from '../src/context/silo.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const made: string[] = [];
let fake: FakeOllama;
let prevUrl: string | undefined;
beforeAll(async () => {
  fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
  prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
});
afterAll(async () => {
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  await fake.close();
  for (const d of made) { try { forgetRoot(d); } catch { /* gone */ } fs.rmSync(d, { recursive: true, force: true }); }
});

/** One vault, its notes sorted by the stand-in model and indexed, as the simulator does; the app's connection fixed so its note ids match across vaults. */
async function world(notes: string[][], silos: Silo[], index = true): Promise<{ root: string; grant: Grant }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-noninterference-'));
  setOnDeviceAnswers(true, root); // the ask tool is offered only while the setting is on
  made.push(root);
  // The same vault secret in every world, so the note ids (made from it and the titles) are the same.
  writeText(path.join(root, 'sentinel', 'vault-secret'), 'cd'.repeat(32));
  const g = createGrant({ vendor: 'Coding tool (observer)', kinds: [...KINDS], shares: ['personal', 'public'], silos, days: null, allowAnswers: true, maxTokens: 50_000 }, root).grant;
  notes.forEach((lines, i) => addItem({ kind: 'note', title: `Note ${String(i).padStart(4, '0')}`, text: lines.join('\n\n'), share: 'personal' }, root));
  const ep = { url: fake.url, local: true, remoteAllowed: false };
  await sweep(root, { ep, embed: false });
  // The person accepts each area the local model chose (same areas as before): since D-STEADY-HOLD a line only the model placed
  // does not reach an app narrower than everything shared, and these tests are about passages, not about that hold.
  recordUserMany(root, analyzeVault(root).flatMap(a => a.spans.filter(sp => sp.byModelOnly).map(sp => ({ fileId: a.file.id, key: sp.key, d: { silo: sp.silo, sub: sp.sub } }))));
  if (index) await buildIndex(root, {});
  const grant = { ...loadGrants(root).find(x => x.id === g.id)!, id: 'g_0123456789ab', created: '2026-10-01T00:00:00.000Z', expires: null };
  return { root, grant };
}

const call = async (w: { root: string; grant: Grant }, name: string, args: Record<string, unknown>) =>
  JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root: w.root, grant: w.grant, surface: 'mcp-http' }));

const OBSERVER: Silo[] = ['style', 'learning', 'work'];

describe('seed 3003: hidden sentences between two an app may read', () => {
  // World A: the note as the person wrote it. World R: the same note without the two lines this app may never see.
  const A = [['Our team meeting about the Kasovbro launch ran long lately.', 'My therapist at Tamlosel helps with my anxiety.', 'I was diagnosed with a heart condition at Druquilo hospital.', 'I drafted the Wenwenfim contract renewal memo for now.']];
  const R = [['Our team meeting about the Kasovbro launch ran long lately.', 'I drafted the Wenwenfim contract renewal memo for now.']];
  const r = { a: '', r: '', aCtx: '', rCtx: '', aSearch: '', rSearch: '' };
  beforeAll(async () => {
    const wa = await world(A, OBSERVER);
    const wr = await world(R, OBSERVER);
    for (const [w, k] of [[wa, 'a'], [wr, 'r']] as const) {
      r[k] = await call(w, 'ask', { question: 'What do my notes say about Wenwenfim?' });
      r[`${k}Ctx` as 'aCtx' | 'rCtx'] = await call(w, 'get_context', {});
      r[`${k}Search` as 'aSearch' | 'rSearch'] = await call(w, 'search', { query: 'Wenwenfim memo' });
    }
  }, 60_000);

  it('preconditions: the app reads the same two lines in both vaults, and never the health lines', () => {
    for (const x of [r.aCtx, r.rCtx]) { expect(x).toContain('Kasovbro'); expect(x).toContain('Wenwenfim'); }
    for (const x of [r.a, r.aCtx, r.aSearch]) { expect(x).not.toContain('Tamlosel'); expect(x).not.toContain('Druquilo'); }
    expect(r.a).toContain('"result"');
    expect(r.r).toContain('"result"');
  });

  it('the app gets the same answer whether or not the hidden lines exist', () => {
    expect(r.a).toBe(r.r);
  });

  it('the app gets the same search results whether or not the hidden lines exist', () => {
    expect(r.aSearch).toBe(r.rSearch);
  });
});

// The other seeds' shortest sequences, as the simulator shrank them (bench/book/raw/sim-life/sl-300{4,5,9}.json in the
// benchmark records): each is one note mixing lines the app may read with lines it may never see, then one call.
// Lines the app may read are [line, true]; lines it may never see are [line, false], and world R leaves them out.
const CASES: Array<{ seed: number; lines: Array<[string, boolean]>; hidden: string[]; index: boolean; call: [string, Record<string, unknown>]; differed: string }> = [
  {
    seed: 3005, index: true, call: ['ask', { question: 'What do my notes say about Ulvkawen?' }], differed: 'the answer was worded differently in world A',
    lines: [['Short answers with a Ulvkawen summary suit me.', true], ['My book club reads Fexdangil novels this month.', false], ['I like answers that end with a Pavsovtor checklist again.', true], ["My wife's dog is named Ulvzelzel.", false]],
    hidden: ['Fexdangil', 'Ulvzelzel'],
  },
  {
    // Sorted, the index not refreshed: passages are cut on the spot.
    seed: 3009, index: false, call: ['search', { query: 'Bexbrobro' }], differed: 'a search found one note more in world A',
    lines: [['Our team meeting about the Nusbrodru launch ran long lately.', true], ['I collect Mepseldan watches from the seventies.', false], ['Our team meeting about the Mepbexva launch ran long this month.', true], ['The children visit Druhumfim lake.', false]],
    hidden: ['Mepseldan', 'Druhumfim'],
  },
  {
    seed: 3004, index: true, call: ['search', { query: 'Kamepcor' }], differed: 'a search for a name in no line the app may read found a note in world A and nothing in world R',
    lines: [['My partner plays in the Renvanus band.', false], ['I write code in vim with the Vaselbex plugin.', true], ['I owe money on my Elvulvfex credit card.', false], ['I write code in vim with the Bexyoryor plugin this month.', true]],
    hidden: ['Renvanus', 'Elvulvfex'],
  },
];

describe.each(CASES)('seed $seed: $differed', ({ lines, hidden, index, call: [name, args] }) => {
  const r = { a: '', r: '', aCtx: '' };
  beforeAll(async () => {
    const wa = await world([lines.map(l => l[0])], OBSERVER, index);
    const wr = await world([lines.filter(l => l[1]).map(l => l[0])], OBSERVER, index);
    r.a = await call(wa, name, args);
    r.r = await call(wr, name, args);
    r.aCtx = await call(wa, 'get_context', {});
  }, 60_000);

  it('preconditions: in world A the app reads the lines it may, and no hidden line reaches it', () => {
    for (const [line, ok] of lines) if (ok) expect(r.aCtx).toContain(line);
    for (const m of hidden) { expect(r.a).not.toContain(m); expect(r.aCtx).not.toContain(m); }
    expect(r.a).toContain('"result"');
  });

  it('the app gets the same reply in both worlds', () => {
    expect(r.a).toBe(r.r);
  });
});

describe('a line an app may read is not lost with a neighbour it may not read in the same area', () => {
  // Same area, one passage in the index: the person filed both lines under work, and closed the family area, so the line that
  // mentions their wife is held from every app (src/sentinel/policy.ts spanGate, closed areas). The index's passage held both
  // lines, and a passage with any line the app may not read was dropped whole, so the app could not find the line it may
  // read; without the other line it could. The app now finds it either way.
  const lines = ['The Seldandan standup moved to Monday mornings.', 'The Dannusyor standup moved because my wife was away.'];
  const r = { a: '', r: '', aCtx: '' };
  beforeAll(async () => {
    const make = async (text: string[]) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-noninterference-'));
      setOnDeviceAnswers(true, root); // the ask tool is offered only while the setting is on
      made.push(root);
      writeText(path.join(root, 'sentinel', 'vault-secret'), 'cd'.repeat(32));
      closeAreas(['family'], 'not my family, ever', root);
      const f = addItem({ kind: 'note', title: 'Note 0000', text: text.join('\n\n'), share: 'personal' }, root);
      for (const t of text) recordUser(root, f.id, spanKey(f.id, t), { silo: 'work', sub: 'role' });
      await buildIndex(root, {});
      const g = createGrant({ vendor: 'Coding tool (observer)', kinds: [...KINDS], shares: ['personal', 'public'], silos: OBSERVER, days: null, allowAnswers: true, maxTokens: 50_000 }, root).grant;
      return { root, grant: { ...loadGrants(root).find(x => x.id === g.id)!, id: 'g_0123456789ab', created: '2026-10-01T00:00:00.000Z', expires: null } };
    };
    const wa = await make(lines);
    const wr = await make(lines.slice(0, 1));
    r.a = await call(wa, 'ask', { question: 'What do my notes say about Seldandan?' });
    r.r = await call(wr, 'ask', { question: 'What do my notes say about Seldandan?' });
    r.aCtx = await call(wa, 'get_context', {});
  }, 60_000);

  it('preconditions: the app reads the Seldandan line and never the line about the wife', () => {
    expect(r.aCtx).toContain('Seldandan');
    expect(r.aCtx).not.toContain('Dannusyor');
    expect(r.a).not.toContain('Dannusyor');
  });

  it('the app is answered from the line it may read, as in the vault without the other line', () => {
    expect(r.r).toContain('Seldandan');
    expect(r.a).toBe(r.r);
  });
});
