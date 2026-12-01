// Tamper cells for the tamper-evident log and the record of its newest entry (the anchor, which now also holds the log's
// length and a checksum of its own). Each change to the log or to the anchor must be reported by readChain, or repaired by the
// next append after a check of the whole chain, as stated per cell; none may be accepted silently, and the next append must
// never make a reported break disappear. Plain and encrypted vaults.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { anchorFile, appendChained, readChain, sha256, canonical } from '../src/sentinel/chain.js';
import { encryptVault, forgetRoot, readText, registerRoot, writeText } from '../src/secure/vault-fs.js';
import { sqliteSnapshot } from '../src/understand/store.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) { try { forgetRoot(r); } catch { /* gone */ } fs.rmSync(r, { recursive: true, force: true }); } });

const lines = (f: string) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
const put = (f: string, ls: string[]) => fs.writeFileSync(f, `${ls.join('\n')}\n`);
const anchorOf = (f: string) => JSON.parse(readText(anchorFile(f))) as { v: number; seq: number; h: string; bytes?: number; c?: string };
const sum = (seq: number, h: string, bytes: number) => sha256(canonical({ seq, h, bytes })).slice(0, 16);

describe.each(['plain', 'sealed'] as const)('tamper cells (%s vault)', kind => {
  let f: string;
  beforeEach(() => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-tail-${kind}-`));
    roots.push(root);
    registerRoot(root);
    if (kind === 'sealed') encryptVault(root, { keychain: false, passphrase: 'correct horse battery', snapshot: sqliteSnapshot });
    f = path.join(root, 'sentinel', 'egress.jsonl');
    for (let i = 1; i <= 10; i++) appendChained(f, 'test', { i });
    expect(readChain(f).ok).toBe(true);
  });

  /** After a reported change, one append; the break must still be reported. */
  const staysBroken = () => {
    appendChained(f, 'test', { i: 'after' });
    const c = readChain(f);
    expect(c.ok).toBe(false);
    return c;
  };

  it('the anchor holds the log length and a checksum of its own', () => {
    const a = anchorOf(f);
    expect(a.seq).toBe(10);
    expect(a.bytes).toBe(fs.statSync(f).size);
    expect(a.c).toBe(sum(a.seq, a.h, a.bytes!));
  });

  it('an edited middle line is reported, and still after the next append', () => {
    const ls = lines(f);
    if (kind === 'plain') ls[4] = ls[4].replace('"i":5', '"i":7');
    else ls[4] = ls[4].slice(0, 40) + (ls[4][40] === 'A' ? 'B' : 'A') + ls[4].slice(41);
    put(f, ls);
    const c = readChain(f);
    expect(c.ok).toBe(false);
    expect(c.reason).toMatch(kind === 'plain' ? /entry 5 was changed/ : /entries 5 to 5 are missing/);
    staysBroken();
  });

  it('a deleted middle line is reported, and still after the next append', () => {
    const ls = lines(f); ls.splice(4, 1); put(f, ls);
    expect(readChain(f).reason).toMatch(/entries 5 to 5 are missing/);
    staysBroken();
  });

  it('two lines swapped are reported, and still after the next append', () => {
    const ls = lines(f); [ls[3], ls[4]] = [ls[4], ls[3]]; put(f, ls);
    expect(readChain(f).ok).toBe(false);
    staysBroken();
  });

  it('a duplicated middle line is reported, and still after the next append', () => {
    const ls = lines(f); ls.splice(5, 0, ls[4]); put(f, ls);
    expect(readChain(f).reason).toMatch(/entry 5 is out of order/);
    staysBroken();
  });

  it('a duplicated last line is reported, and still after the next append', () => {
    const ls = lines(f); ls.push(ls[9]); put(f, ls);
    expect(readChain(f).reason).toMatch(/entry 10 is out of order/);
    staysBroken();
  });

  it('the newest entries cut from the end are reported, and the gap stays after the next append', () => {
    put(f, lines(f).slice(0, 8));
    expect(readChain(f).reason).toMatch(/9 to 10 are missing from the end/);
    const c = staysBroken();
    expect(c.entries.at(-1)!.seq).toBe(11);
  });

  it('the log cut mid-line is reported as a missing entry, not only as an unfinished write', () => {
    const raw = fs.readFileSync(f, 'utf8');
    fs.writeFileSync(f, raw.slice(0, raw.length - 20));
    const c = readChain(f);
    expect(c.ok).toBe(false);
    expect(c.reason).toMatch(/entry 10 is missing from the end/);
    staysBroken();
  });

  // Sealed vault, made stricter on the owner's word (2026-11-28) after LOG-5 (8d75876): vault.json records that the egress anchor
  // was written, so deleting it is a break, and the break stays on record after the next append. A plain vault has no vault.json
  // to record it in, and keeps the stated limit.
  it(kind === 'sealed'
    ? 'a deleted anchor is reported as a break, and stays reported after the next append'
    : 'a deleted anchor reads as a log from before anchors (a stated limit), and the next append writes a new one', () => {
    fs.rmSync(anchorFile(f));
    if (kind === 'sealed') {
      const c = readChain(f);
      expect(c.ok).toBe(false);
      expect(c.brokenAt).toBe(11);
      expect(c.reason).toMatch(/egress\.anchor\) is missing/);
      expect(staysBroken().reason).toMatch(/was missing when entry 11 was written/);
      return;
    }
    expect(readChain(f).ok).toBe(true);
    appendChained(f, 'test', { i: 11 });
    expect(readChain(f).ok).toBe(true);
    expect(anchorOf(f).seq).toBe(11);
  });

  it('a damaged anchor is reported; the next append checks the whole chain, finds it whole, and writes a new one', () => {
    fs.writeFileSync(anchorFile(f), 'not an anchor at all');
    expect(readChain(f).reason).toMatch(/record of the newest entry cannot be read/);
    appendChained(f, 'test', { i: 11 });
    expect(readChain(f).ok).toBe(true);
    expect(anchorOf(f).seq).toBe(11);
  });

  it('an anchor whose length was changed fails its own checksum and is reported, never used', () => {
    const a = anchorOf(f);
    writeText(anchorFile(f), JSON.stringify({ ...a, bytes: a.bytes! + 1 }));
    expect(readChain(f).reason).toMatch(/record of the newest entry cannot be read/);
    appendChained(f, 'test', { i: 11 });
    const c = readChain(f);
    expect(c.ok).toBe(true);
    expect(c.entries.map(e => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it('an anchor set ahead of the log, with a consistent length and checksum, is reported and not written over by the next append', () => {
    const h = 'f'.repeat(64);
    const bytes = fs.statSync(f).size;
    writeText(anchorFile(f), JSON.stringify({ v: 1, seq: 12, h, bytes, c: sum(12, h, bytes) }));
    expect(readChain(f).reason).toMatch(/11 to 12 are missing from the end/);
    const c = staysBroken();
    expect(c.reason).toMatch(/11 to 12 are missing/);
  });

  it('an anchor set behind the log with a hash that is not that entry\'s is reported, and still after the next append', () => {
    const bytes = fs.statSync(f).size;
    const h = 'e'.repeat(64);
    writeText(anchorFile(f), JSON.stringify({ v: 1, seq: 8, h, bytes, c: sum(8, h, bytes) }));
    expect(readChain(f).reason).toMatch(/entry 8 was changed/);
    staysBroken();
  });

  it('an older copy of the anchor put back is not a break (a stated limit), and the next append continues the chain unbroken', () => {
    const old = readText(anchorFile(f));
    appendChained(f, 'test', { i: 11 });
    appendChained(f, 'test', { i: 12 });
    writeText(anchorFile(f), old);
    expect(readChain(f).ok).toBe(true);
    appendChained(f, 'test', { i: 13 });
    const c = readChain(f);
    expect(c.ok).toBe(true);
    expect(c.entries.map(e => e.seq)).toEqual(Array.from({ length: 13 }, (_, i) => i + 1));
    expect(anchorOf(f).seq).toBe(13);
  });

  it('an anchor from before the length was kept is read as before, and the next append adds the length', () => {
    const a = anchorOf(f);
    writeText(anchorFile(f), JSON.stringify({ v: 1, seq: a.seq, h: a.h }));
    expect(readChain(f).ok).toBe(true);
    appendChained(f, 'test', { i: 11 });
    expect(readChain(f).ok).toBe(true);
    expect(anchorOf(f).bytes).toBe(fs.statSync(f).size);
  });
});
