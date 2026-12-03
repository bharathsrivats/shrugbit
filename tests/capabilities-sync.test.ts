// Behaviours of this build in plain words, turned on by the tree (2026-11-21). docs/claims-capabilities.json names each behaviour with the
// source files it needs and the tests that show it; pages carry it in a marker that scripts/sync-capabilities.mjs fills when the behaviour is
// in the tree and empties when it is not. This test fails when a page says a behaviour is on that the tree does not hold, or leaves one
// off that the tree holds, and when a behaviour is described without a test. It reads files only.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
// @ts-expect-error a plain .mjs script with no types
import { PAGES, syncText, offReason } from '../scripts/sync-capabilities.mjs';

const ROOT = path.join(__dirname, '..');
const read = (rel: string): string | null => { try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch { return null; } };
const reg = JSON.parse(read('docs/claims-capabilities.json')!) as { capabilities: { id: string; lane: string; words: string; source: string[]; tests: { file: string; has: string }[]; awaiting?: string }[]; switches: Record<string, { on: boolean; words: string }> };
const present = (PAGES as string[]).filter(p => read(p) !== null);

describe('behaviours described on the pages are the ones the tree holds', () => {
  it('the pages that carry markers exist, and between them they carry every behaviour that is in the tree', () => {
    expect(present).toEqual(expect.arrayContaining(['docs/TECHNICAL.md', 'site/index.html']));
    const used = new Set(present.flatMap(p => [...read(p)!.matchAll(/<!--cap:([a-z0-9-]+):/g)].map(m => m[1])));
    const inTree = reg.capabilities.filter(c => offReason(c, read) === null).map(c => c.id);
    expect(inTree.filter(id => !used.has(id)), 'a behaviour in the tree that no page describes').toEqual([]);
  });
  for (const p of present) {
    it(`${p}: every marker holds exactly what the tree says (words and test when on, empty when off)`, () => {
      expect(syncText(read(p)!, reg, read).drift).toEqual([]);
    });
  }
  it('running the script would change no file (idempotent)', () => {
    for (const p of present) expect(syncText(read(p)!, reg, read).text === read(p), p).toBe(true);
  });
  it('a behaviour is on only with a named test that exists and holds its title; one with no named test is off', () => {
    for (const c of reg.capabilities) {
      const off = offReason(c, read);
      if (c.tests.length === 0) { expect(off, c.id).not.toBeNull(); continue; }
      if (off === null) for (const t of c.tests) expect((read(t.file) ?? '').includes(t.has), `${c.id}: ${t.file}`).toBe(true);
    }
  });
  it('the words carry no figure and no absolute word (those would need a claims entry), and no vendor or model name', () => {
    for (const c of reg.capabilities) {
      expect(c.words, c.id).not.toMatch(/\d/);
      expect(c.words, c.id).not.toMatch(/\b(never|always|impossible|guarantee\w*|none of the|no one|nobody|nothing leaves|every read|every sentence|every message|every delivery|cannot|can only)\b/i);
      expect(c.words, c.id).not.toMatch(/—|c[l]aude|anthrop[i]c|o[p]enai|g[p]t/i);
    }
  });
  // Owner's decision 2026-11-27: the documents carry the patent wording now, only inside the one patent-status slot, which
  // scripts/set-patent-status.mjs clears; scripts/publish-check.sh stops publishing while it is there with no filing receipt.
  it('the filing switch is off until the receipt, and while it is off no page says so outside the patent status slot', () => {
    expect(reg.switches['filing-receipt']!.on).toBe(false);
    const slot = /<!-- \{\{PATENT_STATUS\}\} -->[\s\S]*?<!-- \{\{\/PATENT_STATUS\}\} -->|<span class="patent-status">[^<]*<\/span>/g;
    for (const p of present) expect(read(p)!.replace(slot, '').replace(/<!--[\s\S]*?-->/g, ''), p).not.toMatch(/patent pending/i);
    expect(read('scripts/publish-check.sh'), 'the publish gate').toMatch(/filing-receipt/);
  });
  it('the check bites: a behaviour left on after its test is gone, an empty marker over a behaviour in the tree, and an edited sentence each fail', () => {
    const on = reg.capabilities.find(c => offReason(c, read) === null)!;
    const marker = `<!--cap:${on.id}:md--><!--/cap-->`;
    expect(syncText(marker, reg, read).drift.length, 'empty over a behaviour that is in the tree').toBeGreaterThan(0);
    const filled = syncText(marker, reg, read).text;
    expect(syncText(filled, reg, read).drift).toEqual([]);
    expect(syncText(filled.replace(on.words.slice(0, 20), 'Something else entirely'), reg, read).drift.length, 'an edited sentence').toBeGreaterThan(0);
    const gone = (rel: string) => (rel === on.tests[0]!.file ? null : read(rel));
    expect(syncText(filled, reg, gone).drift.length, 'its test is gone').toBeGreaterThan(0);
    const noTitle = (rel: string) => (rel === on.tests[0]!.file ? (read(rel) ?? '').split(on.tests[0]!.has).join('x') : read(rel));
    expect(syncText(filled, reg, noTitle).drift.length, 'its test title is gone').toBeGreaterThan(0);
    const off = reg.capabilities.find(c => c.id === 'restore-does-not-loosen')!;
    // A test file that is not in the tree keeps the behaviour off. (This used tests/palette.test.ts, absent on the docs branch; the palette
    // lane's merge put it in the tree, so the case now names a file asserted to be absent, plus a present file without the named title.)
    const absent = 'tests/not-in-this-tree.test.ts';
    expect(read(absent), 'the absent file must stay absent for this case to mean anything').toBeNull();
    expect(offReason({ ...off, tests: [{ file: absent, has: 'x' }], source: [] }, read)).not.toBeNull();
    expect(offReason({ ...off, tests: [{ file: 'tests/palette.test.ts', has: 'a title no test holds 7f3e' }], source: [] }, read)).not.toBeNull();
    expect(() => syncText('<!--cap:not-a-behaviour:md--><!--/cap-->', reg, read)).toThrow();
    const sw = syncText('<!--sw:filing-receipt-->Patent pending.<!--/sw-->', reg, read);
    expect(sw.drift.length, 'the filing sentence on while the switch is off').toBeGreaterThan(0);
    expect(sw.text).toBe('<!--sw:filing-receipt--><!--/sw-->');
  });
});
