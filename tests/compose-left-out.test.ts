// An app that asks for a small max_tokens is told how many shared notes were left out (2026-11-06, basic-user runs): the answer was
// shorter than the person's notes and nothing said so, so an app took it for the whole. The count sits in the footer, inside the
// budget; it says nothing about the notes themselves, and a read that fits shows no such words.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { compose } from '../src/context/compose.js';

const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

describe('what did not fit is said', () => {
  it('a small limit names how many were left out, within the limit; a limit that fits says nothing', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-leftout-')); made.push(root);
    for (let i = 0; i < 30; i++) addItem({ kind: 'note', text: `Everyday note number ${i} about the allotment and the bus times.`, share: 'personal' }, root);
    const small = compose(listContext(root), { maxTokens: 200 });
    expect(small.receipt.overBudget.length).toBeGreaterThan(0);
    expect(small.markdown).toContain(`left out for size: ${small.receipt.overBudget.length};`);
    expect(Math.ceil(small.markdown.length / 4)).toBeLessThanOrEqual(200);
    const big = compose(listContext(root), { maxTokens: 20_000 });
    expect(big.receipt.overBudget.length).toBe(0);
    expect(big.markdown).not.toContain('left out for size');
  });
});
