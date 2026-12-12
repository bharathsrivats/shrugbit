// The search tokenizer (src/context/tokenize.ts). Until 2026-10-10 it shared a file with the news feed's interest
// matching, removed with the feed; its other cases are in tests/search-scripts.test.ts.
import { describe, it, expect } from 'vitest';
import { stem, tokenize } from '../src/context/tokenize.js';

describe('stemming and tokens', () => {
  it('self-hosting and self-hosted share a stem', () => {
    expect(tokenize('self-hosting')).toEqual(tokenize('self-hosted'));
  });
  it('news is not stemmed to new', () => {
    expect(stem('news')).toBe('news');
  });
});
