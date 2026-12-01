// K-2 (2026-11-29): one import report's cap counts titles, source names and a fixed amount per document, and reading stops at the cap.
// Made-up files.
import { describe, it, expect } from 'vitest';
import { prepareImportMany } from '../src/import/report.js';
import { DOC_OVERHEAD, parseImport } from '../src/import/formats.js';

const enc = (s: string) => new TextEncoder().encode(s);
const tiny = (name: string, n: number, dir = '') => ({ name, input: { files: Array.from({ length: n }, (_, i) => ({ path: `${dir}${name}-${i}.md`, data: enc(`a${i}`) })) } });
const refused = (fn: () => unknown): string => { try { fn(); } catch (e) { return (e as Error).message; } return ''; };

describe('K-2: the import cap', () => {
  it('many near-empty documents reach the cap, in one file and added again and again', () => {
    expect(refused(() => prepareImportMany([tiny('one', 100)], undefined, 20 * DOC_OVERHEAD))).toMatch(/too large for one report/);
    let prior = prepareImportMany([tiny('start', 10)], undefined, 45 * DOC_OVERHEAD);
    for (let i = 0; i < 10; i++) prior = prepareImportMany([tiny(`again${i}`, 10)], { parts: prior.parts, unread: prior.report.unread }, 45 * DOC_OVERHEAD);
    expect(prior.docs.length).toBeGreaterThanOrEqual(30);
    expect(prior.docs.length).toBeLessThanOrEqual(45);
    expect(prior.report.unread.every(u => /too large/.test(u.reason))).toBe(true);
  });
  it('a long title or source name counts', () => {
    const cap = 3 * DOC_OVERHEAD;
    expect(refused(() => prepareImportMany([tiny('short', 2)], undefined, cap))).toBe('');
    expect(refused(() => prepareImportMany([tiny('long', 2, `${'d'.repeat(200)}/${'e'.repeat(200)}/${'f'.repeat(200)}/`)], undefined, cap))).toMatch(/too large/);
  });
  it('a full report opens no further file, and a file past the cap is not read to its end', () => {
    let reads = 0;
    const counted = (name: string, n: number) => ({ name, input: { files: Array.from({ length: n }, (_, i) => ({ path: `${name}-${i}.md`, get data() { reads++; return enc(`a${i}`); } })) } });
    const first = prepareImportMany([tiny('first', 4)], undefined, 1_000_000);
    const full = prepareImportMany([counted('never', 5)], { parts: first.parts, unread: [] }, 4 * DOC_OVERHEAD);
    expect(full.report.unread).toHaveLength(1);
    expect(reads).toBe(0);
    // The reader itself: the documents before the cap are all that is ever made.
    expect(refused(() => parseImport(tiny('many', 100).input, undefined, 5 * DOC_OVERHEAD))).toMatch(/too large for one report/);
  });
  it('an ordinary import well under the cap is the same as before', () => {
    const r = prepareImportMany([tiny('a', 3), tiny('b', 2)]);
    expect(r.docs).toHaveLength(5);
    expect(r.report.unread).toEqual([]);
  });
});
