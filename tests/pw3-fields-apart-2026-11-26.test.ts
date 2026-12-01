// Audit round 2 of 4b0c4c3: a password word and its value with one to three fields between them, any order, nested. Made-up values.
import { describe, it, expect } from 'vitest';
import { outgoingPasswordLines, cutPasswordLinesIn } from '../src/guard/line-rule.js';
import { zero } from '../src/guard/guard-checks.js';

const V = 'Zq8!vT2m';

describe('a password word with its value one to three fields away', () => {
  const shapes: unknown[] = [
    { label: 'password', note: 'see below', value: V },
    { label: 'password', a: 'x', b: 'y', value: V },
    { label: 'password', a: 'x', b: 'y', c: 'z', value: V },
    { value: V, note: 'see above', label: 'password' },
    { outer: { label: 'Password', meta: { note: 'n' } }, inner: { deep: { value: V } } },
    [{ k: 'passphrase' }, { k: 'ignore' }, { k: V }],
  ];
  for (const v of shapes) {
    it(`held going out and withheld from the AI: ${JSON.stringify(v)}`, () => {
      expect(outgoingPasswordLines(v)).toBe(true);
      expect(cutPasswordLinesIn(v, zero()).whole).toBe(true);
    });
  }
  it('ordinary objects with a password word and no credential stay open', () => {
    expect(outgoingPasswordLines({ label: 'password', note: 'reset it', value: 'tomorrow' })).toBe(false);
    expect(cutPasswordLinesIn({ title: 'Change your password', body: 'Open settings and choose Security' }, zero()).whole).toBe(false);
  });
});

