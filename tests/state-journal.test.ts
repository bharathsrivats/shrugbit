// The sorting decisions as a snapshot and a journal (2026-10-29). Each save appends the decisions it changed; the snapshot
// is written whole only past COMPACT_BYTES. Until then every save rewrote and sealed the whole file, which at 300,000
// sentences was about 95% of a first sort that did not finish in an hour (BENCHMARKS 35). Fail closed as before: a journal
// line that cannot be read, or a journal gone, makes the decisions damaged; a save cut off by a stop is skipped.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { COMPACT_BYTES, loadState, recordModelMany, recordUserMany, sentinelPaths, spanKey } from '../src/sentinel/state.js';
import { encryptVault } from '../src/secure/vault-fs.js';

const REPO = path.resolve(import.meta.dirname, '..');
const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
function vault(): string { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-journal-')); made.push(d); return d; }
const META = { model: 'embed:test', prompt: 'p' };
/** Sorter verdicts for `n` sentences of one note. */
function sort(root: string, note: string, n: number, silo: 'work' | 'health' = 'work') {
  return recordModelMany(root, [{ fileId: note, items: Array.from({ length: n }, (_, i) => ({ key: spanKey(note, `line ${i}`), silo, sub: silo === 'work' ? 'meetings' : 'condition', flag: 'ok' as const, margin: 0.2 })) }], META);
}
/** What another process reads: the counts and one decision, from a fresh start. */
function readElsewhere(root: string): { model: number; user: number; damaged: string | null; one: unknown } {
  const script = `import { loadState, spanKey } from ${JSON.stringify(path.join(REPO, 'src/sentinel/state.ts'))};
const s = loadState(${JSON.stringify(root)});
console.log(JSON.stringify({ model: Object.keys(s.state.model).length, user: Object.keys(s.state.user).length, damaged: s.damaged, one: s.state.user[spanKey('n-a', 'line 3')] ?? null }));`;
  const f = path.join(root, '..', `${path.basename(root)}-read.mts`);
  fs.writeFileSync(f, script);
  const r = spawnSync(path.join(REPO, 'node_modules/.bin/tsx'), [f], { encoding: 'utf8', env: { ...process.env, SHRUGBIT_HOME: root } });
  fs.rmSync(f, { force: true });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop()!);
}

describe('decisions saved as a snapshot and a journal', () => {
  it('a save appends what changed instead of rewriting the snapshot, and another process reads exactly the same', () => {
    const root = vault();
    sort(root, 'n-a', 10);
    const p = sentinelPaths(root);
    const snap = fs.statSync(p.state);
    for (let i = 0; i < 30; i++) sort(root, `n-${i}`, 10);
    recordUserMany(root, [{ fileId: 'n-a', key: spanKey('n-a', 'line 3'), d: { hold: true } }]);
    expect(fs.statSync(p.state).mtimeMs).toBe(snap.mtimeMs);
    expect(fs.statSync(p.state).size).toBe(snap.size);
    expect(fs.readFileSync(p.journal, 'utf8').trim().split('\n').length).toBe(31);
    const here = loadState(root);
    expect(Object.keys(here.state.model).length).toBe(310);
    expect(readElsewhere(root)).toEqual({ model: 310, user: 1, damaged: null, one: expect.objectContaining({ hold: true }) });
  });

  it('past the size limit the next save writes a whole snapshot and empties the journal; nothing is lost', () => {
    const root = vault();
    const p = sentinelPaths(root);
    let i = 0;
    // Bounded: on a store without a journal (the code before 2026-10-29) this would never end.
    while (i < 150 && (!fs.existsSync(p.journal) || fs.statSync(p.journal).size < COMPACT_BYTES - 200_000)) sort(root, `big-${i++}`, 400);
    expect(fs.existsSync(p.journal), 'no journal was written').toBe(true);
    const before = Object.keys(loadState(root).state.model).length;
    for (let k = 0; k < 3; k++) sort(root, `big-${i++}`, 400);
    expect(fs.statSync(p.journal).size).toBeLessThan(COMPACT_BYTES);
    const s = readElsewhere(root);
    expect(s.damaged).toBeNull();
    expect(s.model).toBe(before + 1200);
  }, 120_000);

  it('a save cut off by a stop (the last line with no newline) is skipped; the next save repairs the journal', () => {
    const root = vault();
    sort(root, 'n-a', 5);
    sort(root, 'n-b', 5);
    const p = sentinelPaths(root);
    fs.appendFileSync(p.journal, '{"s":99,"m":{"abc":{"silo":"he');
    const s = readElsewhere(root);
    expect(s.damaged).toBeNull();
    expect(s.model).toBe(10);
    sort(root, 'n-c', 5);
    expect(fs.readFileSync(p.journal, 'utf8')).toBe('');
    expect(readElsewhere(root)).toMatchObject({ model: 15, damaged: null });
  });

  it('a line that cannot be read before the end, or a journal gone, makes the decisions damaged: everything waits', () => {
    const root = vault();
    sort(root, 'n-a', 5);
    sort(root, 'n-b', 5);
    const p = sentinelPaths(root);
    const good = fs.readFileSync(p.journal, 'utf8');
    fs.writeFileSync(p.journal, `not a decision\n${good}`);
    expect(readElsewhere(root)).toMatchObject({ damaged: expect.stringContaining('cannot be read'), model: 0 });
    fs.rmSync(p.journal);
    expect(readElsewhere(root)).toMatchObject({ damaged: expect.stringContaining('journal is missing'), model: 0 });
    expect(() => sort(root, 'n-c', 5)).toThrow(/damaged/);
  });

  it('a stop between a new snapshot and emptying the journal: lines the snapshot holds are not applied twice', () => {
    const root = vault();
    sort(root, 'n-a', 5);
    const p = sentinelPaths(root);
    recordUserMany(root, [{ fileId: 'n-a', key: spanKey('n-a', 'line 3'), d: { hold: true } }]);
    const lines = fs.readFileSync(p.journal, 'utf8');
    // The snapshot as a compaction writes it (everything up to the last line), and the old journal left behind.
    const snap = JSON.parse(fs.readFileSync(p.state, 'utf8'));
    const all = loadState(root).state;
    fs.writeFileSync(p.state, JSON.stringify({ ...all, seq: snap.seq + lines.trim().split('\n').length, journal: true }));
    // The old lines stay ahead of anything newer: the next save's line comes after them.
    recordUserMany(root, [{ fileId: 'n-a', key: spanKey('n-a', 'line 3'), d: null }]);
    expect(readElsewhere(root)).toMatchObject({ damaged: null, model: 5 });
  });

  it('in an encrypted vault each journal line is sealed on its own, and reads back', () => {
    const root = vault();
    encryptVault(root, { keychain: false, passphrase: 'journal passphrase, long enough' });
    sort(root, 'n-a', 7);
    recordUserMany(root, [{ fileId: 'n-a', key: spanKey('n-a', 'line 3'), d: { hold: true } }]);
    const p = sentinelPaths(root);
    const lines = fs.readFileSync(p.journal, 'utf8').trim().split('\n');
    expect(lines.length).toBeGreaterThanOrEqual(1);
    for (const l of lines) { expect(l.startsWith('e1.')).toBe(true); expect(l).not.toContain('meetings'); }
    expect(loadState(root).state.user[spanKey('n-a', 'line 3')]).toMatchObject({ hold: true });
  });
});
