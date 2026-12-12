// Strict filing off, for one listed test only. The tests written before strict
// filing whose expectations include a line filed to an everyday tag by itself are listed by name in strict-off-list.ts; for those, and only
// while one of them is running, the vault is set to off by the person's own setting. Every other test, in the same files included, gets
// the vault exactly as created, with strict filing as it ships. Never weakens a hold: with the switch off the code is exactly the code
// the listed tests were written for. A vault made outside a test (beforeAll) stays as it ships, unless its file is listed in
// NEEDS_STRICT_OFF_SETUP: a shared fixture whose own setup needs an app to have read a line the sorter alone placed.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, expect } from 'vitest';
import { setStrictFiling } from '../../src/context/tags.js';
import { NEEDS_STRICT_OFF, NEEDS_STRICT_OFF_SETUP } from './strict-off-list.js';

/** The running test's name as vitest reports it ("tests/x.test.ts > describe > test"), or null outside a test. */
export function runningTest(): string | null {
  const st = expect.getState();
  if (!st.currentTestName || !st.testPath) return null;
  return `${path.relative(process.cwd(), st.testPath).split(path.sep).join('/')} > ${st.currentTestName}`;
}

/** The running file, as vitest names it, or null. */
function runningFile(): string | null {
  const st = expect.getState();
  return st.testPath ? path.relative(process.cwd(), st.testPath).split(path.sep).join('/') : null;
}

// Every vault this file made through strictOff, wherever it was made (module level, a describe body, beforeAll or the test itself). The
// decision is taken per test, around the test: a listed test runs with these vaults off and they are put back on after it; any other test
// sees them as they ship. Vitest gives every test file a fresh copy of this module, so the hooks below belong to the importing file.
const roots = new Set<string>();
/** Vaults a listed test left off that could not be put back on at once (a test locked an encrypted vault): put back before the next test. */
const pending = new Set<string>();
let offNow = false;
const tryOn = (r: string): boolean => { try { setStrictFiling(true, r); return true; } catch { return false; } };
beforeEach(() => {
  const name = runningTest();
  offNow = name !== null && NEEDS_STRICT_OFF.has(name);
  if (offNow) {
    // A vault that cannot be written now (locked) keeps the setting it has: stricter, never looser.
    for (const r of roots) if (fs.existsSync(r)) { try { setStrictFiling(false, r); } catch { /* stays as it is */ } }
    return;
  }
  // A vault a listed test left locked cannot be written; while locked, its settings cannot be read either, so the app reads strict filing
  // as on (strict-filing.ts fails closed). It is put back on before the first test that runs after it can be written again.
  for (const r of [...pending]) if (!fs.existsSync(r) || tryOn(r)) pending.delete(r);
});
afterEach(() => {
  if (!offNow) return;
  offNow = false;
  if (NEEDS_STRICT_OFF_SETUP.has(runningFile() ?? '')) return;
  for (const r of roots) if (fs.existsSync(r) && !tryOn(r)) pending.add(r);
});

export const strictOff = (root: string): string => {
  roots.add(root);
  const name = runningTest();
  if (name !== null ? NEEDS_STRICT_OFF.has(name) : NEEDS_STRICT_OFF_SETUP.has(runningFile() ?? '')) setStrictFiling(false, root);
  return root;
};
