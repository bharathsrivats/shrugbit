// A key-settings file whose lease is missing, text, "never" or an object gave the lease an end of now + NaN, which never
// comes: a hosted vault stayed open for good while its page said "It closes by itself after the time you choose". A file that cannot be read
// keeps the strictest answer, the default lease (custody.ts). Sample vault in a temporary folder.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import { DEFAULT_LEASE_HOURS, KeyLease, custodyFile, readCustody } from '../src/secure/custody.js';
import { cleanup, hosted, req, signIn } from './helpers/fix-hosted.js';

afterAll(cleanup);

const damages: Array<[string, (j: Record<string, unknown>) => void]> = [
  ['no lease at all', j => { delete j.leaseHours; }],
  ['the lease as text', j => { j.leaseHours = 'soon'; }],
  ['the lease as the word never', j => { j.leaseHours = 'never'; }],
  ['the lease as an object', j => { j.leaseHours = {}; }],
  ['a lease of minus one hour', j => { j.leaseHours = -1; }],
  ['a lease of 9999 hours', j => { j.leaseHours = 9999; }],
];

describe('A damaged lease is the default lease', () => {
  it.each(damages)('read from the file: %s', async (_what, damage) => {
    const { root, port } = await hosted('st2');
    const j = JSON.parse(fs.readFileSync(custodyFile(root), 'utf8')) as Record<string, unknown>;
    damage(j);
    fs.writeFileSync(custodyFile(root), JSON.stringify(j));
    expect(readCustody(root, true).leaseHours).toBe(DEFAULT_LEASE_HOURS);
    const s = await signIn(port);
    expect(s.status).toBe(200);
    const page = await req(port, 'GET', '/vault', { cookie: s.cookie, headers: { Accept: 'text/html' } });
    // Both are read, and must agree.
    const m = /Open until <time datetime="(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)">(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d) UTC<\/time>\. Then it closes by itself/.exec(page.text);
    expect(page.text, 'the end time is a <time> element, not its escaped text shown to the person').not.toContain('&lt;time');
    expect(m, 'the Settings page names when the vault closes, in UTC').toBeTruthy();
    const ends = Date.UTC(+m![2], +m![3] - 1, +m![4], +m![5], +m![6]);
    expect(Math.floor(Date.parse(m![1]) / 60_000) * 60_000, 'the words and the exact moment name the same minute').toBe(ends);
    expect(ends - Date.now()).toBeGreaterThan((DEFAULT_LEASE_HOURS - 1) * 3_600_000);
    expect(ends - Date.now()).toBeLessThanOrEqual(DEFAULT_LEASE_HOURS * 3_600_000);
  }, 60_000);

  it('a lease shorter than every choice is kept (it only closes the vault sooner); the person\'s "until I close it" is kept', async () => {
    const { root } = await hosted('st2-short');
    const j = JSON.parse(fs.readFileSync(custodyFile(root), 'utf8')) as Record<string, unknown>;
    fs.writeFileSync(custodyFile(root), JSON.stringify({ ...j, leaseHours: 0.5 }));
    expect(readCustody(root, true).leaseHours).toBe(0.5);
    fs.writeFileSync(custodyFile(root), JSON.stringify({ ...j, leaseHours: null }));
    expect(readCustody(root, true).leaseHours).toBeNull();
  }, 60_000);

  it('a lease started with a number that is not a time still ends', () => {
    for (const h of [NaN, Infinity, -5, 0]) {
      const l = new KeyLease();
      l.start(h, 1_000);
      expect(l.ends, String(h)).toBe(1_000 + DEFAULT_LEASE_HOURS * 3_600_000);
      expect(l.due(1_000 + DEFAULT_LEASE_HOURS * 3_600_000), String(h)).toBe(true);
    }
    const never = new KeyLease();
    never.start(null, 1_000);
    expect(never.ends, 'the person\'s own "until I close it" is kept').toBeNull();
  });
});
