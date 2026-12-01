// Korean words carry their particles ("준호랑": with Junho; "보리는": Bori, as the topic). A blind test (2026-10-11) found a
// search for "준호" that missed a note saying "준호랑": the word was kept whole, so the name never matched. Whole words are
// kept, and their pairs of letters are added, as for Japanese and Chinese.
import { describe, it, expect } from 'vitest';
import { tokenize } from '../src/context/tokenize.js';
import { matchWaiting } from '../src/review/wanted.js';

describe('Korean words with particles', () => {
  it('a name finds the word it is part of', () => {
    expect(tokenize('준호랑 저녁 먹기')).toContain('준호');
    expect(tokenize('보리는 산책을 좋아해')).toContain('보리');
    expect(tokenize('준호랑 저녁 먹기')).toContain('준호랑');
  });
  it('a waiting line is found by the name alone', () => {
    const lines = [
      { key: 'a', text: '토요일에 준호랑 부산역에서 만나기' },
      { key: 'b', text: '우유랑 계란 사기' },
      { key: 'c', text: '세탁기 수리 예약' },
      { key: 'd', text: '영어 숙제 목요일까지' },
      { key: 'e', text: '보리 사료 주문' },
    ];
    expect(matchWaiting('준호', lines)).toEqual(['a']);
  });
  it('English and Japanese words are read as before', () => {
    expect(tokenize('Pilates moved')).toEqual(['pilate', 'mov']);
    expect(tokenize('会議')).toEqual(['会', '会議', '議']);
  });
});
