/** Outside-reader audit P2-9: the retrieval figure is a scripted search, not an AI's, on people already used once. The guide must say so. */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const line = fs.readFileSync(path.resolve(__dirname, '../../docs/START-HERE.md'), 'utf8').split('\n').find(l => l.includes('183 of 201')) ?? '';
describe('START-HERE retrieval line', () => {
  it('is there', () => expect(line).not.toBe(''));
  it('does not call it an AI search or a blind run', () => { expect(line).not.toMatch(/an AI's first search/); expect(line).not.toMatch(/blind run/); });
  it('says no model was in the loop and that the ten people were used before', () => { expect(line).toContain('no model in the loop'); expect(line).toContain('already been used once'); });
  it('keeps the figure and the unmet bar', () => { expect(line).toContain('183 of 201'); expect(line).toContain('is not met'); });
});
