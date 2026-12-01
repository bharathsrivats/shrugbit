// The connection simulator's made-up person at the size of the scale benchmark (2026-10-09). Markers of three syllables
// allow 27,000 names, so a person of 51,200 sentences never finished being made: the benchmark sat in its own generator for
// an hour, twice, and the stall was first blamed on the vault. The large person is made in a separate process with a time
// limit, so a generator that loops for ever fails this test instead of hanging it.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { makePerson } from '../scripts/sim-apps.js';

describe('the simulator\'s made-up person', () => {
  it('can be as large as the scale benchmark needs, every sentence with its own marker', () => {
    const script = "import { makePerson } from './scripts/sim-apps.ts'; const p = makePerson(51200, 11, 'A'); console.log(JSON.stringify({ n: p.sentences.length, unique: new Set(p.sentences.map(s => s.marker)).size }));";
    const r = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { cwd: path.resolve(__dirname, '..'), timeout: 30_000, encoding: 'utf8' });
    expect(r.signal, 'made within 30 seconds').toBeNull();
    const out = JSON.parse(r.stdout.trim().split('\n').pop() ?? '{}') as { n: number; unique: number };
    expect(out.n).toBeGreaterThanOrEqual(51_200);
    expect(out.unique).toBe(out.n);
  }, 60_000);
  it('a small person keeps three-syllable markers, so results made from it stay as they were', () => {
    // Every syllable is two or three letters: three of them make at most nine.
    for (const s of makePerson(20, 11, 'A').sentences) expect(s.marker.length).toBeLessThanOrEqual(9);
  });
});
