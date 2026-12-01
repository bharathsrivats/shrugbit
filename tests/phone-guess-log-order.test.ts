// Review (R5) finding 1 and 2: control 214, what the person's access log shows after a burst of wrong codes.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAccess } from '../src/connect/ledger.js';
import { PhoneMode, markerFile } from '../src/phone/controller.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) { fs.rmSync(r, { recursive: true, force: true }); fs.rmSync(markerFile(r), { force: true }); } });
function mk() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-phone-order-'));
  roots.push(root);
  const clock = { t: 1_800_000_000_000 };
  const pm = new PhoneMode(root, { tailscale: null, caffeinate: null }) as any;
  pm.now = () => clock.t;
  pm.window.now = () => clock.t;
  return { root, pm, clock };
}
const lines = (root: string) => readAccess(root, 100_000).map((l: any) => `${l.action}${l.detail ? ` [${l.detail}]` : ''}`).reverse(); // oldest first

describe('a burst of wrong codes, then an approval', () => {
  it('the log shows the burst before the approval line', () => {
    const { root, pm, clock } = mk();
    pm.window.open();
    for (let i = 0; i < 30; i++) { pm.doorEvent({ kind: 'wrong-code' }); clock.t += 1000; }
    pm.window.close('used');
    pm.doorEvent({ kind: 'approved', app: 'Some app' });
    clock.t += 20 * 60_000; // nothing else happens for 20 minutes
    const l = lines(root);
    console.log('log after burst then approval:\n  ' + l.join('\n  '));
    const approved = l.findIndex(x => /approved/.test(x));
    const counted = l.findIndex(x => /29 more wrong pairing codes in the minute before/.test(x));
    expect(counted, 'the 29 held-back wrong codes are in the log').toBeGreaterThanOrEqual(0);
    expect(counted).toBeLessThan(approved);
  });
});

describe('a burst, then the window runs out by its own timer', () => {
  it('the held count is written without a stop, a lock or a later guess', () => {
    const { root, pm, clock } = mk();
    pm.window.open();
    for (let i = 0; i < 40; i++) { pm.doorEvent({ kind: 'wrong-code' }); clock.t += 500; }
    clock.t += 16 * 60_000;
    pm.status?.();
    const l = lines(root);
    console.log('log after burst then expiry:\n  ' + l.join('\n  '));
    expect(l.some(x => /39 more wrong pairing codes in the minute before/.test(x))).toBe(true);
  });
});
