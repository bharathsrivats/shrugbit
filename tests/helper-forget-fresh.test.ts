/**
 * 2026-12-03 (audit 3, P1): "forget" on a vault that had never saved its sorting decisions wrote a record to the chained decisions log
 * with no decisions file beside it. After a restart the vault read as damaged ("it is missing") and refused every save. The record
 * now never stands alone: the empty decisions are saved first. Checked after the cache is cleared, as a restart would.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { forgetHelper, helperRun, helperStored, setHelper } from '../src/connect/helper.js';
import { forgetDecisions, loadState, recordUser, sentinelPaths } from '../src/sentinel/state.js';
import { readChain } from '../src/sentinel/chain.js';

describe('helper forget on a vault with no saved decisions', () => {
  it('leaves the vault readable and saving after a restart, and the forget is still logged', () => {
    const root = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'forget-fresh-'));
    try {
      expect(fs.existsSync(sentinelPaths(root).state)).toBe(false);
      expect(forgetHelper(root)).toBe(0);
      forgetDecisions(); // a restart: nothing remembered in this process
      expect(loadState(root).damaged).toBeNull();
      recordUser(root, 'f1', 'k1', { silo: 'health' } as never);
      forgetDecisions();
      const after = loadState(root);
      expect(after.damaged).toBeNull();
      expect(Object.keys(after.state.user)).toEqual(['k1']);
      expect(readChain<{ forgotten?: number }>(sentinelPaths(root).decisions).entries.some(e => e.data?.forgotten === 0)).toBe(true);
    } finally { fs.rmSync(root, { recursive: true, force: true }); forgetDecisions(); }
  });

  it('a first save that stopped after the empty journal: forget leaves the vault readable', () => {
    const root = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'forget-half-'));
    try {
      const p = sentinelPaths(root);
      fs.mkdirSync(path.dirname(p.journal), { recursive: true });
      fs.writeFileSync(p.journal, '');
      forgetHelper(root);
      forgetDecisions();
      expect(loadState(root).damaged).toBeNull();
    } finally { fs.rmSync(root, { recursive: true, force: true }); forgetDecisions(); }
  });

  it('a vault whose decisions file went missing stays damaged: forget never papers over it', () => {
    const root = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'forget-gone-'));
    try {
      recordUser(root, 'f1', 'k1', { silo: 'health' } as never);
      forgetHelper(root); // a decisions log record exists now too
      const p = sentinelPaths(root);
      fs.rmSync(p.state); fs.rmSync(p.journal, { force: true });
      forgetDecisions();
      forgetHelper(root);
      forgetDecisions();
      expect(loadState(root).damaged).not.toBeNull();
    } finally { fs.rmSync(root, { recursive: true, force: true }); forgetDecisions(); }
  });
});

describe('a damaged suggestion store', () => {
  it('is said plainly before any question is asked', async () => {
    const root = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'forget-bad-'));
    try {
      setHelper(true, root);
      fs.writeFileSync(path.join(root, 'helper-suggestions.json'), '{"v":1,');
      const out = await helperRun(root, { env: { ...process.env, SHRUGBIT_HELPER_MODEL: 'qwen3:8b' } });
      expect(out.ok).toBe(false);
      expect(out.looked).toBe(0);
      expect(out.message).toMatch(/cannot be read/);
      expect(helperStored(root)).toBe(0);
    } finally { fs.rmSync(root, { recursive: true, force: true }); forgetDecisions(); }
  });
});
