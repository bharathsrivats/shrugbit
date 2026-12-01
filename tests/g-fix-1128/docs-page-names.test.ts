/** Outside-reader audit P2-4: the guide names the full-view pages, and says what the simple view calls each one. */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { VIEW_NAMES } from '../../src/ui/layout.js';

const GUIDE = fs.readFileSync(path.resolve(__dirname, '../../docs/START-HERE.md'), 'utf8');

describe('START-HERE names both labels of every page that has two', () => {
  const line = GUIDE.split('\n').find(l => l.startsWith('Page names:')) ?? '';
  it('has a Page names line', () => expect(line).not.toBe(''));
  for (const [tab, [full, simple]] of Object.entries(VIEW_NAMES).filter(([tab]) => tab !== 'market') as Array<[string, [string, string]]>) {
    // (the Proof market page keeps its own name in both views, so it is not in the sentence)
    it(`${tab}: ${full} is ${simple}`, () => expect(line).toContain(`${full} is ${simple}`));
  }
});
