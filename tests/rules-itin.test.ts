// Found 2026-10-27 by Guard in front of the real filesystem server: a made-up ITIN (900-70-0001) in a file reached the AI
// app. The social security rule leaves out numbers that start with 9, and ITINs, adoption ATINs and the IRS's own
// numbers all do. They are secret now, in notes and through Guard.
import { describe, expect, it } from 'vitest';
import { detectRanges } from '../src/context/silo.js';

const secretWhy = (t: string) => detectRanges(t).filter(d => d.secret).map(d => d.reason);

describe('US taxpayer numbers that start with 9', () => {
  it.each([
    ['an ITIN, written like an SSN', 'My ITIN is 900-70-0001 for the tax forms.'],
    ['an ITIN in the newer range', 'Use 912-94-1234 on the W-7.'],
    ['an adoption ATIN', 'The ATIN for our son is 955-93-4410.'],
    ['an ITIN with spaces, where it is named', 'my itin 900 70 0001'],
    ['a taxpayer id with dots, where it is named', 'Taxpayer ID number: 931.88.2207'],
  ])('%s is secret', (_name, text) => {
    expect(secretWhy(text)).toContain('taxpayer ID number');
  });
  it.each([
    ['a phone number', 'Call 900-555-0100 after six.'],
    ['spaced digits nobody named', 'Order 900 70 0001 shipped.'],
    ['a date range', 'Open 1900-2000, closed 2001.'],
  ])('%s is not taken for one', (_name, text) => {
    expect(secretWhy(text)).not.toContain('taxpayer ID number');
  });
});
