// The analysis cache must hold a whole vault. Until 2026-10-02 it emptied itself completely at 5,000 notes, so on a
// larger vault every app request analysed every note again (2.3 s a search at 6,404 notes). A second pass over the same
// 5,200 notes must reuse every analysis from the first.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerRoot } from '../src/secure/vault-fs.js';
import { serializeDoc, toContextFile } from '../src/context/doc.js';
import { analyzeVault, analysisCacheStats } from '../src/sentinel/analyze.js';

describe('the analysis cache on a large vault', () => {
  it('a second pass over 5,200 notes reuses every analysis', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-acache-'));
    registerRoot(root);
    try {
      const files = Array.from({ length: 5200 }, (_, i) => toContextFile(`n${i}.md`, serializeDoc({ title: `Note ${i}`, shrugbit: { kind: 'note', share: 'personal' } }, `I walked ${i} steps along the river today. The cafe on corner ${i} opens early.`)));
      const first = analyzeVault(root, files);
      const second = analyzeVault(root, files);
      expect(second.length).toBe(5200);
      const reused = second.filter((a, i) => a === first[i]).length;
      expect(reused).toBe(5200);
      expect(analysisCacheStats().cap).toBeGreaterThanOrEqual(10_400);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 120_000);
});
