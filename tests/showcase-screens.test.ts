/** The launch screenshots (scripts/showcase/capture.ts): all thirteen are there, each a real PNG under 1.5 MB. */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const FILES = ['01-home', '02-notes', '03-review', '04-apps-at-a-glance', '05-connect-an-app', '06-iron-chest', '07-guard', '08-proofs', '09-market', '10-phone-face-id', '11-ledger', '12-notes-dark', '13-phone-width'];
const dir = path.join(__dirname, '..', 'docs', 'launch', 'screens');

describe('showcase screenshots', () => {
  it.each(FILES)('%s.png is a PNG under 1.5 MB', name => {
    const b = fs.readFileSync(path.join(dir, `${name}.png`));
    expect(b.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(b.length).toBeLessThan(1.5 * 1024 * 1024);
  });
});
