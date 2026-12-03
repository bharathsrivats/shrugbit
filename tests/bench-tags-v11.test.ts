// Blind set v11 (the helper's measurement of record): its file is well formed, and its bytes are the bytes fixed by SHA-256 before its
// first run. A set whose bytes changed after its first run is a development set, not a blind one.
import { describe, it, expect } from 'vitest';
import { fileHash, recordedHash, validateTagsV11, TAG_ITEMS_V11, USER_TAGS_V11 } from '../scripts/bench-tags-v11.js';

describe('blind set v11', () => {
  it('is well formed: ten tags, 320 notes of the six kinds, every label one of the ten tags', () => {
    expect(validateTagsV11()).toEqual([]);
    expect(USER_TAGS_V11).toHaveLength(10);
    expect(TAG_ITEMS_V11).toHaveLength(320);
    expect(TAG_ITEMS_V11.reduce((n, i) => n + (i.sentences?.length ?? 1), 0)).toBe(400);
  });
  it('still has the bytes written down before its first run', () => {
    expect(recordedHash()).toMatch(/^[0-9a-f]{64}$/);
    expect(fileHash()).toBe(recordedHash());
  });
});
