// "21 or older" is asked for the date in the earliest time zone (2026-10-20, the demo walk): with the UTC date, at 7 pm in
// California on 20 October, a person whose 21st birthday was the next day already passed the demo shop's age check.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ageAtLeast, createRequest, newAppKey } from '../src/verify/protocol.js';
import { decide, getDemoCredentials, submitRequest } from '../src/verify/holder.js';

const EVENING_IN_CALIFORNIA = new Date('2026-10-21T02:03:00Z'); // 19:03 on 20 October in California
const app = newAppKey();

describe('the age question', () => {
  it('uses a date on which it is already that day everywhere', () => {
    expect(ageAtLeast(21, EVENING_IN_CALIFORNIA)).toEqual({ type: 'atMost', attr: 'birth_date', max: 20051020 });
    expect(ageAtLeast(21, new Date('2026-10-21T12:00:00Z'))).toEqual({ type: 'atMost', attr: 'birth_date', max: 20051021 });
  });
  it('a person turning 21 tomorrow in California is refused this evening', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-age-zone-'));
    getDemoCredentials(root, { birthDate: '2005-10-21' }, 1, EVENING_IN_CALIFORNIA);
    const req = createRequest({ rpId: 'http://127.0.0.1:3470', rpName: 'Shop', secretKeyHex: app.secretKeyHex, statements: [ageAtLeast(21, EVENING_IN_CALIFORNIA)], purpose: 'Age check', now: EVENING_IN_CALIFORNIA });
    const d = decide(root, submitRequest(root, req, 'web', undefined, EVENING_IN_CALIFORNIA).id, 'allow', EVENING_IN_CALIFORNIA);
    expect(d.status).toBe('failed');
    fs.rmSync(root, { recursive: true, force: true });
  });
});
