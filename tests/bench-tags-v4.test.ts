// Blind set v4 for the tag layer (written code-blind, unused until its first run on 2026-11-12, recorded in
// bench/results/tags-v4-2026-11-12-run1-first.txt before any tuning). The runner takes it as --set v4; this keeps the set itself sound.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { TAG_ITEMS_V4, USER_TAGS_V4, validateTagsV4 } from '../scripts/bench-tags-v4.js';

describe('tag benchmark blind set v4', () => {
  it('validates against its own rules', () => { expect(validateTagsV4()).toEqual([]); });
  it('has 420 items and 10 tags, each item id once', () => {
    expect(TAG_ITEMS_V4.length).toBe(420);
    expect(USER_TAGS_V4.length).toBe(10);
    expect(new Set(TAG_ITEMS_V4.map(i => i.id)).size).toBe(TAG_ITEMS_V4.length);
  });
  it('every label names a tag the set defines', () => {
    const ids = new Set(USER_TAGS_V4.map(t => t.id));
    for (const i of TAG_ITEMS_V4) for (const t of [...i.tags, ...(i.sentences ?? []).flatMap(s => s.tags)]) expect(ids.has(t), `${i.id}: ${t}`).toBe(true);
  });
  it('the runner can load it, and the first run is on record', () => {
    expect(fs.readFileSync('scripts/bench-tags-run.ts', 'utf8')).toContain("SET === 'v4'");
    const rec = fs.readFileSync('bench/results/tags-v4-2026-11-12-run1-first.txt', 'utf8');
    expect(rec).toContain('set v4');
    expect(rec).toMatch(/tagged sentences that reached an app they should not: \d+\/498/);
  });
});
