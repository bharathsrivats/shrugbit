import { randomBytes } from 'node:crypto';
import path from 'node:path';
// Runs before every test file. A file that needs the practice flag sets it itself; none may inherit it from a file that ran before in
// the same process (the one-worker cell of the determinism matrix, and any worker that runs several files). src/demo/walkthrough.ts sets
// SHRUGBIT_PRACTICE=1 on the process it runs in, and a file that missed putting it back made tests/practice-no-keychain.test.ts and
// tests/touchid-silent-off.test.ts fail in round 61 ("a practice vault does not use the Keychain" in a vault that was not one).
delete process.env.SHRUGBIT_PRACTICE;
// The helper's installed-model default (connect/helper.ts) never reaches a real model server from a test; tests of it clear this.
process.env.SHRUGBIT_HELPER_DEFAULT = 'off';
// Its own, empty Shrugbit home folder for every file (2026-11-29), and none inherited from a file that ran before in the same process.
// A home the person running the tests named (SHRUGBIT_HOME set before the run) is left alone.
if (process.env.SHRUGBIT_TEST_HOMES) process.env.SHRUGBIT_HOME = path.join(process.env.SHRUGBIT_TEST_HOMES, `home-${randomBytes(4).toString('hex')}`);
