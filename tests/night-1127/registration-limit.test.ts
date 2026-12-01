// Night audit A-3 (2026-11-27): the hosted door's registration fix (11-26) had not reached the phone door's own copy. The count now
// lives once (src/connect/registration-limit.ts); this guard fails if either door grows its own copy again. Since 2026-11-28 the phone
// door stores and counts no registration at all (src/phone/stateless-client.ts; tests/door-register-stateless.test.ts).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { RegistrationLimit, HOSTED_REGISTRATIONS } from '../../src/connect/registration-limit.js';

const src = (p: string) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

describe('A-3: one registration count for both internet doors', () => {
  it('the hosted door uses the shared limit and keeps no count of its own', () => {
    const s = src('src/server.ts');
    expect(s).toContain('new RegistrationLimit(HOSTED_REGISTRATIONS)');
    expect(s).not.toMatch(/REGISTRATIONS_PER_HOUR|registrations\s*=\s*registrations\.filter|registrations\.push\(/);
  });

  it('the phone door keeps no registration count and writes no registration (A-3, 2026-11-28)', () => {
    const s = src('src/phone/public-entry.ts');
    expect(s).not.toMatch(/RegistrationLimit|PHONE_REGISTRATIONS|REGISTRATIONS_PER_HOUR|registerClient\(/);
    expect(s).toContain('issueStatelessClient(');
  });

  it('the hosted policy: 30 an hour from one address, 300 in all; a new address is not refused because of another', () => {
    const l = new RegistrationLimit(HOSTED_REGISTRATIONS);
    const t = 1_800_000_000_000;
    for (let i = 0; i < 30; i++) { expect(l.allowed('stranger', t)).toBe(true); l.record('stranger', t); }
    expect(l.allowed('stranger', t)).toBe(false);
    expect(l.allowed('owner', t)).toBe(true);
    for (let a = 0; a < 9; a++) for (let i = 0; i < 30; i++) l.record(`addr-${a}`, t);
    expect(l.allowed('owner', t)).toBe(false); // 300 in all
    expect(l.allowed('owner', t + 3600_000)).toBe(true); // an hour on
  });
});
