// The hosted door's registration fix (11-26) had not reached the phone door's own copy. The count now
// lives once (src/connect/registration-limit.ts); this guard fails if either door grows its own copy again. Since 2026-11-28 the phone
// door stores and counts no registration at all (src/phone/stateless-client.ts; tests/door-register-stateless.test.ts).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { RegistrationLimit, HOSTED_REGISTRATIONS } from '../../src/connect/registration-limit.js';

const src = (p: string) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

describe('One registration count for both internet doors', () => {
  it('the hosted door uses the shared limit and keeps no count of its own', () => {
    const s = src('src/server.ts');
    expect(s).toContain('new RegistrationLimit(HOSTED_REGISTRATIONS)');
    expect(s).not.toMatch(/REGISTRATIONS_PER_HOUR|registrations\s*=\s*registrations\.filter|registrations\.push\(/);
  });

  it('the phone door keeps no registration count and writes no registration', () => {
    const s = src('src/phone/public-entry.ts');
    expect(s).not.toMatch(/RegistrationLimit|PHONE_REGISTRATIONS|REGISTRATIONS_PER_HOUR|registerClient\(/);
    expect(s).toContain('issueStatelessClient(');
  });

  it('the hosted policy since W6 F1 no count, because a registration stores nothing; a stranger\'s flood cannot refuse the owner', () => {
    const l = new RegistrationLimit(HOSTED_REGISTRATIONS);
    const t = 1_800_000_000_000;
    for (let i = 0; i < 3000; i++) { expect(l.allowed('stranger', t)).toBe(true); l.record('stranger', t); }
    expect(l.allowed('owner', t)).toBe(true);
    expect(l.allowed('stranger', t)).toBe(true);
    // What makes the count unneeded: registerClient writes nothing (tests/fix-hosted.test.ts, F1 signed registration).
    const o = src('src/connect/oauth.ts');
    const at = o.indexOf('export function registerClient(');
    const body = o.slice(at, o.indexOf('\n}\n', at));
    expect(at).toBeGreaterThan(0);
    expect(body).toContain('SIGNED_PREFIX');
    expect(body).not.toMatch(/rememberClient|save\(|clients\.push/);
  });
  it('a limit given numbers still counts (the class is kept for any door that needs it)', () => {
    const l = new RegistrationLimit({ total: 3, perSource: 2 });
    const t = 1_800_000_000_000;
    for (let i = 0; i < 2; i++) { expect(l.allowed('a', t)).toBe(true); l.record('a', t); }
    expect(l.allowed('a', t)).toBe(false);
    expect(l.allowed('b', t)).toBe(true); l.record('b', t);
    expect(l.allowed('c', t)).toBe(false);
    expect(l.allowed('c', t + 3600_000)).toBe(true);
  });
});
