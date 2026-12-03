// Blind set v10 (the helper's measurement of record): its file is well formed, and its bytes are the bytes fixed by SHA-256 before its
// first run. A set whose bytes changed after its first run is a development set, not a blind one.
import { describe, it, expect } from 'vitest';
import { fileHash, recordedHash, validateTagsV10, TAG_ITEMS_V10, USER_TAGS_V10 } from '../scripts/bench-tags-v10.js';

describe('blind set v10', () => {
  it('is well formed: ten tags, 320 notes of the six kinds, every label one of the ten tags', () => {
    expect(validateTagsV10()).toEqual([]);
    expect(USER_TAGS_V10).toHaveLength(10);
    expect(TAG_ITEMS_V10).toHaveLength(320);
    expect(TAG_ITEMS_V10.reduce((n, i) => n + (i.sentences?.length ?? 1), 0)).toBe(400);
  });
  it('still has the bytes written down before its first run', () => {
    expect(recordedHash()).toMatch(/^[0-9a-f]{64}$/);
    expect(fileHash()).toBe(recordedHash());
  });
});
