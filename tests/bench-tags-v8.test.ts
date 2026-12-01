// Blind set v8 for the tag layer (code-blind authors, claim pre-registered, fixed by SHA-256 before its first scored run on 2026-11-14; see bench/sets/README-v8.md).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { TAG_ITEMS_V8, USER_TAGS_V8, validateTagsV8, fileHash, recordedHash } from '../scripts/bench-tags-v8.js';

describe('tag benchmark blind set v8', () => {
  it('validates against its own rules (420 items, 10 tags, 12 clear per tag, labels consistent, descriptions within the product limit)', () => {
    expect(validateTagsV8()).toEqual([]);
    expect(TAG_ITEMS_V8.length).toBe(420);
    expect(USER_TAGS_V8.length).toBe(10);
  });
  it('is the bytes written down before the first run: a changed set is a development set, not a blind one', () => {
    expect(recordedHash()).toMatch(/^[0-9a-f]{64}$/);
    expect(fileHash()).toBe(recordedHash());
  });
  it('the first scored run is on record, with the set it was run on', () => {
    const rec = fs.readFileSync('bench/results/tags-v8-2026-11-14-run1-first.txt', 'utf8');
    expect(rec).toContain('set v8');
    expect(rec).toMatch(/tagged sentences that reached an app they should not: \d+\/\d+/);
    expect(fs.readFileSync('bench/sets/README-v8.md', 'utf8')).toContain(recordedHash().slice(0, 16));
    expect(fs.readFileSync('bench/sets/README-v8-arms.md', 'utf8')).toContain('13 of 376');
  });
  it('the runner takes --set v8', () => { expect(fs.readFileSync('scripts/bench-tags-run.ts', 'utf8')).toContain("SET === 'v8'"); });
});
