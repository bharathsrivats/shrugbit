import fs from 'node:fs';
import { configDefaults, defineConfig } from 'vitest/config';

// The timing lane (tests/timing-lane.txt): left out ONLY when a release round sets SHRUGBIT_TIMING_LANE=exclude, because the
// round runs those files alone afterwards (scripts/timing-lane.sh). A plain `npx vitest run` includes them. An unreadable or
// empty list with the variable set stops the run rather than silently leaving nothing out.
const timingLane = (): string[] => {
  if (process.env.SHRUGBIT_TIMING_LANE !== 'exclude') return [];
  const files = fs.readFileSync(new URL('./tests/timing-lane.txt', import.meta.url), 'utf8').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  if (files.length === 0) throw new Error('SHRUGBIT_TIMING_LANE=exclude but tests/timing-lane.txt lists no file');
  return files;
};


export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: [...configDefaults.exclude, ...timingLane()],
    // One temporary folder per run, removed at the end (tests/helpers/global-setup.ts).
    globalSetup: ['tests/helpers/global-setup.ts'],
    // Before every test file: nothing inherited from a file that ran before in the same process (tests/helpers/per-file-setup.ts).
    setupFiles: ['tests/helpers/per-file-setup.ts'],
    // This Mac is often shared with other heavy work; a journey test that takes 5.3 s under load is not a failure.
    // Tests that check a speed budget assert their own limits explicitly.
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
