// The profile drafted from notes uses only sentences the sorter has filed: an unsorted sentence has not been checked by
// the sorter (which may still lock it), and a line drafted from it would reach every approved app once approved.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerRoot } from '../src/secure/vault-fs.js';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { notesForProfile } from '../src/profile/from-notes.js';

describe('the notes draft waits for sorting', () => {
  it('an unsorted sentence is not drafted from, and is counted as left out', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-fn-sorted-'));
    registerRoot(root);
    try {
      addItem({ kind: 'note', text: 'I restore old wooden sailboats on weekends in the harbour workshop.', share: 'personal', title: 'Boats' }, root);
      // Nothing has been sorted: every sentence is pending.
      const states = analyzeVault(root).flatMap(a => a.spans).filter(s => s.unit !== 'heading').map(s => s.state);
      expect(states.length).toBeGreaterThan(0);
      expect(states.every(s => s === 'pending')).toBe(true);
      const r = notesForProfile(root);
      expect(r.text).not.toMatch(/sailboats/);
      expect(r.left).toBeGreaterThan(0);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
