// Seeded fuzzing of the import parsers, small enough for the regular suite: 300 generated inputs (every mutation at
// least once, then random ones) through prepareImport (what /api/import/preview calls), readZip and parseImport with a
// forced format. The generator, the checks and the long-run command live in scripts/fuzz-import.ts:
//   npx tsx scripts/fuzz-import.ts --count 5000 --seed 1
// Each case runs in a worker thread that is stopped if it runs well past its time budget, so a parser that hangs
// fails this file instead of hanging the suite. A failure names its seed and case; rerun it alone with --case.
import { createHash } from 'node:crypto';
import { describe, it, expect, beforeAll } from 'vitest';
import { generateCase, runCampaign, MUTATIONS, type Property, type Summary } from '../scripts/fuzz-import.js';

const SEED = 20_261_001;
const COUNT = 300;
let summary: Summary;

const failed = (p: Property) => summary.failures
  .filter(f => f.property === p)
  .map(f => `seed ${f.seed} case ${f.case} [${f.entry}] ${f.mutations.join(' + ') || '(no mutation)'} (${f.family}/${f.container}): ${f.error}`);

// The workers load TypeScript through tsx, which a Node 20 worker cannot start: these run on Node 22 and later.
describe.skipIf(Number(process.versions.node.split('.')[0]) < 22)(`import parsers under seeded fuzzing (${COUNT} inputs)`, () => {
  beforeAll(async () => {
    // A stopped case costs its budget plus one second, so even a run full of hangs ends.
    summary = await runCampaign({ seed: SEED, count: COUNT, profile: 'quick', killMs: { normal: 3_000, heavy: 11_000 } });
  }, 600_000);

  it('builds the same inputs from the same seed, in this process and in the worker that ran them', () => {
    const rolling = createHash('sha256');
    for (let i = 0; i < COUNT; i++) rolling.update(generateCase(SEED, i, 'quick').digest);
    expect(rolling.digest('hex').slice(0, 16)).toBe(summary.inputsDigest);
    expect(generateCase(SEED + 1, 150, 'quick').digest).not.toBe(generateCase(SEED, 150, 'quick').digest);
  });

  it('ran every input, every mutation, every seed family, and the unmutated controls', () => {
    expect(summary.properties['P1-clean-error'].checked).toBe(COUNT);
    expect(summary.entryPoints.prepareImport?.runs ?? 0).toBeGreaterThan(0);
    expect(summary.entryPoints.readZip?.runs ?? 0).toBeGreaterThan(0);
    for (const m of MUTATIONS) expect(summary.coverage.mutations[m] ?? 0, m).toBeGreaterThan(0);
    expect(Object.keys(summary.coverage.families).length).toBe(11);
    expect(summary.coverage.controlCases).toBeGreaterThanOrEqual(11);
  });

  it('P1: only clean, intended errors (no TypeError or RangeError, nothing masked or swallowed, no unhandled rejection)', () => {
    expect(failed('P1-clean-error')).toEqual([]);
  });

  it('each worker warms every entry point, untimed, before its first case (start-up is not a parser\'s speed)', () => {
    expect(summary.warmUp.workers).toBeGreaterThanOrEqual(1);
    expect(summary.warmUp.entries).toEqual(['prepareImport', 'parseImport', 'readZip']);
  });

  it('P2: every input finishes within its budget (2 s, or 10 s for the 5 MB and 200,000-item inputs)', () => {
    expect(failed('P2-time')).toEqual([]);
  });

  it('P3: resident memory grows by at most 1.5 GB for any input', () => {
    expect(failed('P3-memory')).toEqual([]);
  });

  it('P4: nothing is written: no fs write call, nothing in the temp folder, no evil file beside it', () => {
    expect(failed('P4-no-write')).toEqual([]);
    expect(summary.tempFolderLeftovers).toEqual([]);
  });

  it('P5: every count in a report is a non-negative integer', () => {
    expect(failed('P5-counts')).toEqual([]);
  });

  it('the token ledger adds up, and text that is not the person\'s own never becomes a document', () => {
    expect(failed('X-ledger')).toEqual([]);
    expect(failed('X-privacy')).toEqual([]);
  });

  it('unmutated seeds give the right answer: the format, the document count and the planted text', () => {
    expect(failed('X-control')).toEqual([]);
  });
});
