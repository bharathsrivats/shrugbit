// Blind set v6 for the tag layer (code-blind authors, claim pre-registered, fixed by SHA-256 before its first scored run on 2026-11-13; see bench/sets/README-v6.md).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { TAG_ITEMS_V6, USER_TAGS_V6, validateTagsV6, fileHash, recordedHash } from '../scripts/bench-tags-v6.js';

describe('tag benchmark blind set v6', () => {
  it('validates against its own rules (420 items, 10 tags, 12 clear per tag, labels consistent, descriptions within the product limit)', () => {
    expect(validateTagsV6()).toEqual([]);
    expect(TAG_ITEMS_V6.length).toBe(420);
    expect(USER_TAGS_V6.length).toBe(10);
  });
  it('is the bytes written down before the first run: a changed set is a development set, not a blind one', () => {
    expect(recordedHash()).toMatch(/^[0-9a-f]{64}$/);
    expect(fileHash()).toBe(recordedHash());
  });
  it('the first scored run is on record, with the set it was run on', () => {
    const rec = fs.readFileSync('bench/results/tags-v6-2026-11-13-run1-first.txt', 'utf8');
    expect(rec).toContain('set v6');
    expect(rec).toMatch(/tagged sentences that reached an app they should not: \d+\/434/);
    expect(fs.readFileSync('bench/sets/README-v6.md', 'utf8')).toContain(recordedHash().slice(0, 16));
  });
  it('the runner takes --set v6', () => { expect(fs.readFileSync('scripts/bench-tags-run.ts', 'utf8')).toContain("SET === 'v6'"); });
});
