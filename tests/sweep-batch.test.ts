// The background sort records its results a batch at a time, and lets other work run while it does. It saved the whole
// sorting state and took the log's lock once per note, in one unbroken run per batch: a sort of 300 one-sentence notes
// took 16.6 s, wrote the state about 600 times, and answered nobody for up to 5.2 s at a stretch (measured 2026-10-02 with
// a CPU profile of the input test, whose lost requests it caused; tests/keep-alive.test.ts). The cost per note grew with
// the vault, so a sort grew with its square.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { createTag } from '../src/context/tags.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { readChain } from '../src/sentinel/chain.js';
import { loadState, sentinelPaths } from '../src/sentinel/state.js';
import { sweep } from '../src/sentinel/sweep.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const NOTES = 300;
let fake: FakeOllama;
const roots: string[] = [];
beforeAll(async () => { fake = await startFakeOllama(); });
afterAll(async () => { await fake.close(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

function vault(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-sweep-batch-'));
  roots.push(root);
  for (let i = 0; i < NOTES; i++) addItem({ kind: 'note', text: `Walked Biscuit by the river, stop ${i}.`, share: 'personal' }, root);
  createTag({ name: 'Pets', description: 'Biscuit and Mochi', silo: 'family', examples: ['Biscuit needs a vet appointment', 'salmon cat food for Mochi', 'walk Biscuit on the leash', 'Mochi scratching post'] }, root);
  return root;
}
const ep = () => ({ url: fake.url, local: true, remoteAllowed: false });

describe('the background sort', () => {
  it('saves its state once per batch, not once per note, and still logs one entry per note', async () => {
    const root = vault();
    const state = path.join(sentinelPaths(root).dir, 'state.json');
    const renames = vi.spyOn(fs, 'renameSync');
    try {
      const r = await sweep(root, { ep: ep() });
      expect(r.sorted).toBe(NOTES);
      const saves = renames.mock.calls.filter(([, to]) => String(to) === state).length;
      // 10 batches of 32 sentences to sort, 2 of 256 to tag: a dozen saves. Before: one per note for each, about 600.
      expect(saves).toBeGreaterThan(0);
      expect(saves).toBeLessThanOrEqual(30);
    } finally { renames.mockRestore(); }
    // The log reads as before: unbroken, one sorting entry and one tagging entry per note.
    const chain = readChain(sentinelPaths(root).decisions);
    expect(chain.ok).toBe(true);
    const files = (type: string) => new Set(chain.entries.filter(e => e.type === type).map(e => (e.data as { file: string }).file));
    expect(files('model').size).toBe(NOTES);
    expect(files('tags').size).toBe(loadState(root).state.tag ? Object.keys(loadState(root).state.tag!).length : -1);
    expect(chain.entries.map(e => e.seq)).toEqual(chain.entries.map((_, i) => i + 1));
  }, 120_000);

  it('lets other work run while it records: a few writes at most between turns, never hundreds', async () => {
    const root = vault();
    analyzeVault(root); // read once, as a running server has: what is counted is the sort's own work
    // A turn: the timer below gets to run, as a waiting request would. Writes are counted between turns.
    let since = 0;
    let most = 0;
    const tick = setInterval(() => { most = Math.max(most, since); since = 0; }, 1);
    const real = fs.renameSync;
    fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => { since++; return real(from, to); }) as typeof fs.renameSync;
    try { await sweep(root, { ep: ep() }); } finally { fs.renameSync = real; clearInterval(tick); }
    most = Math.max(most, since);
    // Before: 256 state saves in one go while tagging, then 300 notes rewritten in one go. Now it pauses at least every 8
    // notes; a timer runs only once per turn of the loop, so two pauses can fall between ticks: at most 16 notes and a save.
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(20);
  }, 120_000);

  it('reads many just-written notes a few at a time before sorting them, not all in one go', async () => {
    const root = vault();
    // Written ten seconds ago, as after an import the sort starts a few seconds later; nothing has listed them yet.
    const context = path.join(root, 'context');
    const then = new Date(Date.now() - 10_000);
    for (const n of fs.readdirSync(context)) fs.utimesSync(path.join(context, n), then, then);
    let since = 0;
    let most = 0;
    const tick = setInterval(() => { most = Math.max(most, since); since = 0; }, 1);
    const real = fs.readFileSync;
    fs.readFileSync = ((...a: Parameters<typeof fs.readFileSync>) => { if (String(a[0]).startsWith(context)) since++; return real(...a); }) as typeof fs.readFileSync;
    try { await sweep(root, { ep: ep() }); } finally { fs.readFileSync = real; clearInterval(tick); }
    most = Math.max(most, since);
    // Before: the first listing read all 300 in one go (half a millisecond each, nothing else running meanwhile).
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(20);
  }, 120_000);
});
