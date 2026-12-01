// Conformance, docs/SPEC.md section 6 (the ledger): the chain formula, recomputed here without Shrugbit's own code, and the
// verifier's report of the first broken entry and why. Each test makes its own folder and touches nothing else.
import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendChained, readChain } from '../../src/sentinel/chain.js';

const tmpLog = (name: string): string => path.join(fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-conf-${name}-`)), 'sentinel', 'egress.jsonl');

// The specification's canonical form, written from its words alone: JSON with sorted keys and undefined values removed.
function specCanonical(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return `[${v.map(specCanonical).join(',')}]`;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o).filter(k => o[k] !== undefined).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${specCanonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}
const specHash = (e: { seq: number; ts: string; type: string; data: unknown; prev: string }): string =>
  crypto.createHash('sha256').update(specCanonical({ seq: e.seq, ts: e.ts, type: e.type, data: e.data, prev: e.prev })).digest('hex');

function fiveEntries(name: string): { file: string; lines: string[] } {
  const file = tmpLog(name);
  for (let i = 1; i <= 5; i++) appendChained(file, 'egress', { n: i, tool: 'get_context' });
  return { file, lines: fs.readFileSync(file, 'utf8').trim().split('\n') };
}

describe('S6-2: the chain formula', () => {
  it('every entry is { seq, ts, type, data, prev, h } with h = sha256(canonical({seq, ts, type, data, prev})) and 64 zeros before the first', () => {
    const file = tmpLog('formula');
    // Keys out of order, nested objects, an undefined value and unicode: the canonical form must not depend on any of them.
    appendChained(file, 'egress', { zeta: 1, alpha: { y: 'Ünïcode ✓', x: [3, 1, 2] }, gone: undefined, nil: null });
    appendChained(file, 'chest-block', { item: 'c_1', surface: 'mcp' });
    appendChained(file, 'egress', { b: 2, a: 1 });
    const entries = fs.readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l) as Record<string, unknown>);
    expect(entries).toHaveLength(3);
    let prev = '0'.repeat(64);
    entries.forEach((e, i) => {
      expect(Object.keys(e).sort()).toEqual(['data', 'h', 'prev', 'seq', 'ts', 'type']);
      expect(e.seq).toBe(i + 1);
      expect(e.prev).toBe(prev);
      expect(e.h).toBe(specHash(e as { seq: number; ts: string; type: string; data: unknown; prev: string }));
      prev = e.h as string;
    });
    // The undefined value left no trace in the stored entry, and the hash was computed without it.
    expect(JSON.stringify(entries[0].data)).not.toContain('gone');
  });
});

describe('S6-3: the verifier names the first broken entry and why', () => {
  it('a missing entry: names the first missing number and says missing', () => {
    const { file, lines } = fiveEntries('missing');
    fs.writeFileSync(file, `${[lines[0], lines[1], lines[3], lines[4]].join('\n')}\n`);
    const c = readChain(file);
    expect(c.ok).toBe(false);
    expect(c.brokenAt).toBe(3);
    expect(c.reason).toMatch(/missing/);
  });

  it('an entry out of order: an earlier entry written again after later ones is named and called out of order', () => {
    const { file, lines } = fiveEntries('order');
    fs.writeFileSync(file, `${[lines[0], lines[1], lines[2], lines[1]].join('\n')}\n`);
    const c = readChain(file);
    expect(c.ok).toBe(false);
    expect(c.brokenAt).toBe(4);
    expect(c.reason).toMatch(/out of order/);
  });

  it('a changed entry: names it and says it was changed', () => {
    const { file, lines } = fiveEntries('changed');
    fs.writeFileSync(file, `${[...lines.slice(0, 3), lines[3].replace('"n":4', '"n":40'), lines[4]].join('\n')}\n`);
    const c = readChain(file);
    expect(c.ok).toBe(false);
    expect(c.brokenAt).toBe(4);
    expect(c.reason).toMatch(/changed/);
  });

  it('an edited entry whose hash was computed again: the next entry no longer follows it, and that is named', () => {
    const { file, lines } = fiveEntries('relinked');
    // Whoever edits entry 3 can compute its new h (the hash has no key), but entry 4 still points at the old one.
    const e3 = JSON.parse(lines[2]) as { seq: number; ts: string; type: string; data: { n: number }; prev: string; h: string };
    e3.data.n = 30;
    e3.h = specHash(e3);
    fs.writeFileSync(file, `${[lines[0], lines[1], JSON.stringify(e3), lines[3], lines[4]].join('\n')}\n`);
    const c = readChain(file);
    expect(c.ok).toBe(false);
    expect(c.brokenAt).toBe(4);
    expect(c.reason).toMatch(/does not follow/);
  });

  it('two edits: only the first broken entry is named', () => {
    const { file, lines } = fiveEntries('first');
    const edited = [lines[0], lines[1].replace('"n":2', '"n":20'), lines[2], lines[3].replace('"n":4', '"n":40'), lines[4]];
    fs.writeFileSync(file, `${edited.join('\n')}\n`);
    const c = readChain(file);
    expect(c.ok).toBe(false);
    expect(c.brokenAt).toBe(2);
  });

  it('an intact chain is reported as intact', () => {
    const { file } = fiveEntries('intact');
    expect(readChain(file)).toMatchObject({ ok: true, brokenAt: null, reason: null });
  });
});
