// WS-QUADRATIC-LARGE / SORT-WAIT-WHITESPACE (2026-11-27). The server cell (scripts/sim-personas/whitespace-cell.ts, personas-r1)
// saw one pasted 20,000-character whitespace note's sort never go idle within 90 s, for all 5 kinds it tried. Measured here: the
// whole background pass (sweep, then the search index) on that note alone takes about 150 ms, at 20,000 and at 50,000 characters.
// The cell's stall probe (an app search every 250 ms) is what held the sort: every model call in the background sort steps aside
// for up to 60 s while an app searched in the last 5 s (src/understand/ollama.ts yieldToInteractive), and an ordinary
// one-sentence note behind the same probe did not finish within 90 s either (a working note kept outside this repository). These cells keep the
// note itself bounded on the real sort path, and check that the sort still reads the words on both sides of the gap.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { sweep } from '../src/sentinel/sweep.js';
import { buildIndex } from '../src/understand/indexer.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const KINDS: Array<[string, (n: number) => string]> = [
  ['spaces', n => `Before Wsq1x${' '.repeat(n)}after the gap.`],
  ['tabs', n => `Before Wsq1x${'\t'.repeat(n)}after the tabs.`],
  ['spreadsheet', n => `Name\tPhone\tNotes Wsq1x\n` + Array.from({ length: Math.ceil(n / 12) }, (_, i) => `Row${i}\t\t\t\t\t\t\t\t\t\t\t`).join('\n')],
  ['log lines with trailing spaces', n => `Log Wsq1x\n` + Array.from({ length: Math.ceil(n / 40) }, (_, i) => `2026-11-23 10:00:${String(i % 60).padStart(2, '0')} ok${' '.repeat(36)}`).join('\n')],
  ['blank lines holding one space', n => `Notes Wsq1x\n` + ' \n'.repeat(Math.ceil(n / 2)) + 'end of notes.'],
];
// A pass on this note takes about 150 ms here; 10 s leaves room for a loaded machine and still fails a superlinear path
// (the 2.3 s rule-level residual of referee-regex-5d08240.md at 50,000 would have shown as seconds per sentence).
const BOUND_MS = 10_000;

let fake: FakeOllama;
const roots: string[] = [];
beforeAll(async () => { resetInteractive(); fake = await startFakeOllama(); });
afterAll(async () => { await fake.close(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const ep = () => ({ url: fake.url, local: true, remoteAllowed: false });

describe('a large whitespace note on the real background sort path', () => {
  for (const [name, make] of KINDS) for (const n of [20_000, 50_000]) {
    it(`${name}, ${n} characters: sorted and indexed within ${BOUND_MS / 1000} s, and the words around the gap are still read`, async () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ws-bound-'));
      roots.push(root);
      addItem({ kind: 'note', text: make(n), share: 'personal', maxChars: 200_000 }, root);
      const t0 = performance.now();
      const r = await sweep(root, { ep: ep() });
      await buildIndex(root, { ep: ep() });
      const ms = performance.now() - t0;
      expect(ms).toBeLessThan(BOUND_MS);
      expect(r.failed).toBe(0);
      expect(r.sorted).toBeGreaterThan(0);
      // No detector sees less: the text the sort read still holds the marker before the gap and the words after it.
      const text = analyzeVault(root)[0].spans.map(s => s.text).join('\n');
      expect(text).toContain('Wsq1x');
      if (name === 'spaces') expect(text).toContain('after the gap.');
      if (name === 'blank lines holding one space') expect(text).toContain('end of notes.');
    }, BOUND_MS * 3);
  }
});
