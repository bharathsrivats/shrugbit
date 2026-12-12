// A save of the sorting decisions is several writes: vault.json's record, the journal or a whole snapshot, the count of saves. Damaged decisions stop all sharing, so a stop between any two of
// them must never read as damage, and must never lose what the person kept back (with the record that a missing count is damage). scripts/crash-test.ts does not
// save decisions, so this stops each kind of save after its 1st, 2nd... write, plain and encrypted: every write after that fails, as for a process that has stopped.
import { describe, it, expect, vi, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, updateItem, listContext } from '../src/context/vault.js';
import { KINDS } from '../src/context/doc.js';
import { encryptVault, forgetRoot, markVaultHeld, readText, registerRoot, unlock, vaultHeld, writeText } from '../src/secure/vault-fs.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { viewFor } from '../src/sentinel/policy.js';
import { forgetDecisions, loadState, prune, recordModel, recordUser, sentinelPaths, spanKey } from '../src/sentinel/state.js';
import { sortLikePlacement } from './helpers/sort-like-placement.js';

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-mark-stops-'));
afterAll(() => fs.rmSync(SCRATCH, { recursive: true, force: true }));
afterEach(() => { vi.restoreAllMocks(); });

const OPEN = 'We walked by the Velmora river on Saturday.';
const HELD = 'I keep the Quendrith map behind the old clock.';
const OTHER = 'The Tolvanne roses bloomed early this year.';
const WRITES = ['renameSync', 'writeFileSync', 'appendFileSync', 'writeSync', 'rmSync', 'unlinkSync', 'linkSync', 'mkdirSync'] as const;

const PASSPHRASE = 'sample passphrase, long enough';

/**
 * A restart: a new process knows nothing the old one had read. This test puts files back under the running process; on Linux
 * the clock that stamps files ticks about once a millisecond (the Mac stamps every write differently), so a vault.json put back within a
 * tick of the process's own write kept the modified time that process remembered, the process went on believing the record it had read,
 * and a pristine vault read as damaged in about one run in five (no real crash does that: a real restart reads the disk afresh).
 */
function restart(root: string, enc: boolean): void {
  forgetDecisions();
  forgetRoot(root);
  registerRoot(root);
  if (enc) expect(unlock(root, PASSPHRASE)).toBe(true);
}

/** Runs `op`, letting only its first `k` writes through. Returns how many it tried (fewer than or equal to `k` means it finished) and any failure that was not the stop. */
function stoppedAfter(k: number, op: () => void): { tried: number; failed: string | null } {
  let n = 0;
  let failed: string | null = null;
  const realOpen = fs.openSync;
  for (const name of WRITES) {
    const real = fs[name] as (...a: unknown[]) => unknown;
    vi.spyOn(fs, name as never).mockImplementation(((...a: unknown[]) => { if (++n > k) throw new Error('stopped'); return real.apply(fs, a); }) as never);
  }
  vi.spyOn(fs, 'openSync').mockImplementation(((f: fs.PathLike, flags?: fs.OpenMode, mode?: fs.Mode) => {
    if (flags !== 'r' && flags !== undefined && ++n > k) throw new Error('stopped');
    return realOpen(f, flags, mode);
  }) as never);
  try { op(); } catch (e) { if ((e as Error).message !== 'stopped') failed = (e as Error).message; /* otherwise the save did not finish, as intended */ }
  vi.restoreAllMocks();
  return { tried: n, failed };
}

/** A save touches only the sorter's folder and vault.json. Turning encryption on takes seconds, so the vault is made once and these two are put back before each stop. */
function remembered(root: string): () => void {
  const dir = sentinelPaths(root).dir;
  const copy = fs.mkdtempSync(path.join(SCRATCH, 'copy-'));
  fs.cpSync(dir, copy, { recursive: true });
  const meta = path.join(root, 'vault.json');
  const metaBytes = fs.existsSync(meta) ? fs.readFileSync(meta) : null;
  return () => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.cpSync(copy, dir, { recursive: true });
    if (metaBytes) fs.writeFileSync(meta, metaBytes);
  };
}

interface V { root: string; note: string; held: boolean }
function fileNote(root: string, sorted = true): string {
  const f = addItem({ kind: 'note', title: 'Weekend', text: `${OPEN}\n\n${HELD}`, share: 'personal' }, root);
  updateItem(f.id, { silo: 'interests', siloBy: 'user', siloReason: 'chosen by the person' }, root, listContext(root).find(x => x.id === f.id));
  // A placement alone shares no line; the sorter's filing of each line in the same area does, as it would. (Not in the test about
  // vault.json: its first save would write the "state" record that test needs to be the one thing it adds itself.)
  if (sorted) sortLikePlacement(root, f.id);
  return f.id;
}
function fresh(enc: boolean): string {
  const root = fs.mkdtempSync(path.join(SCRATCH, 'v-'));
  if (enc) encryptVault(root, { keychain: false, passphrase: PASSPHRASE });
  return root;
}
/** A vault with a save behind it and the sentence kept private. */
function saved(enc: boolean): V {
  const root = fresh(enc);
  const note = fileNote(root);
  recordUser(root, note, spanKey(note, HELD), { hold: true });
  return { root, note, held: true };
}

const SCENARIOS: Array<[string, (enc: boolean) => { v: V; save: () => void }]> = [
  ['the first save of a new vault', enc => {
    const root = fresh(enc);
    const note = fileNote(root);
    return { v: { root, note, held: false }, save: () => recordUser(root, note, spanKey(note, HELD), { hold: true }) };
  }],
  ['an ordinary save, into the journal', enc => {
    const v = saved(enc);
    return { v, save: () => recordUser(v.root, v.note, spanKey(v.note, OTHER), { silo: 'interests', sub: 'hobbies' }) };
  }],
  ['the one save that brings in a vault from before the mark', enc => {
    const v = saved(enc);
    const p = sentinelPaths(v.root);
    const j = JSON.parse(readText(p.state)) as Record<string, unknown>;
    delete j.marked;
    writeText(p.state, JSON.stringify(j));
    fs.rmSync(p.mark);
    markVaultHeld(v.root, 'mark', false);
    return { v, save: () => recordUser(v.root, v.note, spanKey(v.note, OTHER), { silo: 'interests', sub: 'hobbies' }) };
  }],
  ['a compaction, a whole snapshot and the journal emptied', enc => {
    const v = saved(enc);
    recordModel(v.root, 'n-gone', [{ key: 'gone-key', silo: 'interests', sub: 'hobbies', flag: 'ok', margin: 0.9 }], { model: 'test-model', prompt: 'p' });
    return { v, save: () => { const { state } = loadState(v.root); prune(v.root, new Set([...Object.keys(state.model), ...Object.keys(state.user)].filter(k => k !== 'gone-key'))); } };
  }],
];

/** What a connection to this area would be allowed, sentence by sentence. The reads themselves are graded in tests/decisions-lost-every-path.test.ts. */
const GRANT = { scope: { kinds: [...KINDS], shares: ['personal' as const], silos: ['interests' as const] } };
const permitted = (v: V) => analyzeVault(v.root).filter(a => a.file.id === v.note).map(a => viewFor(GRANT as never, a).text).join('\n');

describe('a stop after every write of a save', () => {
  describe.each([false, true])('encrypted %s', enc => {
    it.each(SCENARIOS)('%s: never reads as damaged, keeps what was kept back, and the next save works', (_name, make) => {
      const { v, save } = make(enc);
      // The first save of a new vault has nothing in the sorter's folder yet.
      fs.mkdirSync(sentinelPaths(v.root).dir, { recursive: true });
      const putBack = remembered(v.root);
      const problems: string[] = [];
      let stops = 0;
      let finished = false;
      for (let k = 0; k < 300; k++) {
        putBack();
        // The process that makes this save starts fresh on the files as they were put back.
        restart(v.root, enc);
        const { tried, failed } = stoppedAfter(k, save);
        const done = tried <= k;
        if (!done) stops++;
        const where = `after write ${k} of ${tried}`;
        // A save that ends early for any reason but the stop is not "finished": it would hide every later write from this test.
        if (failed !== null) problems.push(`${where}: the save failed for a reason other than the stop (${failed})`);
        // What a restart finds: the locks of a stopped process are cleared by the next start.
        for (const f of fs.readdirSync(sentinelPaths(v.root).dir)) if (f.includes('.lock')) fs.rmSync(path.join(sentinelPaths(v.root).dir, f), { force: true });
        forgetDecisions();
        const { damaged } = loadState(v.root);
        if (damaged) problems.push(`${where}: reads as damaged (${damaged})`);
        else {
          const out = permitted(v);
          if (v.held && out.includes('Quendrith')) problems.push(`${where}: the kept-private sentence would reach an app`);
          if (v.held && !out.includes('Velmora')) problems.push(`${where}: the open sentence no longer flows`);
          recordUser(v.root, v.note, spanKey(v.note, 'a later answer'), { silo: 'interests', sub: 'hobbies' });
          if (loadState(v.root).damaged) problems.push(`${where}: the next save reads as damaged (${loadState(v.root).damaged})`);
          if (!fs.existsSync(sentinelPaths(v.root).mark)) problems.push(`${where}: the next save wrote no mark`);
        }
        if (done) { finished = true; break; }
      }
      expect(problems).toEqual([]);
      expect(finished, 'a stop was tried after every write, up to the save that runs to its end').toBe(true);
      expect(stops, 'the save has writes to stop between').toBeGreaterThan(1);
    }, 120_000);
  });
});

describe('vault.json put back under a running process', () => {
  it('is refused after a restart (locked, nothing readable), even when the file keeps the modified time the process remembers', () => {
    const root = fresh(true);
    const noteId = fileNote(root, false);
    const all = (fs.readdirSync(root, { recursive: true }) as string[]).map(f => path.join(root, f)).filter(f => fs.statSync(f).isFile());
    // The note's logical file (the name on disk is opaque in an encrypted vault): the open vault reads the sentence from it.
    const note = path.join(root, 'context', `${noteId}.md`);
    expect(readText(note)).toContain('Velmora');
    const meta = path.join(root, 'vault.json');
    const pristine = fs.readFileSync(meta);
    markVaultHeld(root, 'state');
    const stamp = 1_700_000_000;
    const rewind = () => { fs.utimesSync(meta, stamp, stamp); registerRoot(root); };
    rewind(); // the process now remembers this file at this time, with its "state" record
    expect(vaultHeld(root, 'state')).toBe(true);
    fs.writeFileSync(meta, pristine);
    fs.utimesSync(meta, stamp, stamp); // put back within the same clock tick: the same modified time
    // What the old harness left in place (forgetting only the decisions): the process still believes the record that is no longer on disk.
    forgetDecisions();
    expect(vaultHeld(root, 'state'), 'a process keeps what it read while the modified time is unchanged').toBe(true);
    // A restart reads the disk afresh, as every real process does after a crash. Since G4-2 the older record put back is
    // refused: the right passphrase does not open the vault, again on a second try, and nothing of it can be read.
    for (let i = 0; i < 2; i++) {
      expect(() => restart(root, true)).toThrow(/vault\.json\) is an older copy than the one Shrugbit last wrote.*stays locked/);
      expect(() => readText(note)).toThrow();
      expect(() => listContext(root)).toThrow();
      expect(() => analyzeVault(root)).toThrow();
    }
    for (const f of all) for (const word of ['Velmora', 'Quendrith']) expect(fs.readFileSync(f).includes(word), f).toBe(false);
  });
});
