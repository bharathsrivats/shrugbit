// R5E-5 (2026-11-29): on the server kit (SHRUGBIT_HARD_LOCK=1), with the vault not encrypted and the key settings damaged, one panic
// request by a stranger ended the process, and a hosted start refuses an unencrypted vault: down until repaired over SSH. Now the apps
// are paused, the sign-ins end, and the process stays. Made-up vault, loopback; process.kill is a stand-in.
import { describe, it, expect, afterAll, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import { createGrant, loadGrants, pauseAllPending, resumeGrants } from '../src/connect/grants.js';
import { decryptVault, vaultStatus } from '../src/secure/vault-fs.js';
import { markSetupDone } from '../src/secure/setup.js';
import { custodyFile } from '../src/secure/custody.js';
import { homePaths } from '../src/home.js';
import { cleanup, hosted, req, signIn, sleep, PASS } from './helpers/fix-hosted.js';

const kills: unknown[][] = [];
beforeAll(() => {
  const real = process.kill.bind(process);
  vi.spyOn(process, 'kill').mockImplementation(((pid: number, sig?: string | number) => {
    if (pid === process.pid && sig !== 0) { kills.push([pid, sig]); return true; }
    return real(pid, sig as never);
  }) as typeof process.kill);
});
afterAll(() => { delete process.env.SHRUGBIT_HARD_LOCK; vi.restoreAllMocks(); cleanup(); });
const post = (port: number, from: string, cookie?: string) => req(port, 'POST', '/panic', { body: { code: 'AAAA-BBBB-CCCC-DDDD' }, headers: { 'X-Forwarded-For': from }, ...(cookie ? { cookie } : {}) });
const paused = async (root: string) => { for (let i = 0; i < 200; i++) { if (loadGrants(root).every(g => g.paused)) return true; await sleep(25); } return false; };

/** A hosted server whose owner turned encryption off, with one app connected, and the key settings damaged. */
async function plainHosted(tag: string) {
  const { root, port } = await hosted(tag, r => markSetupDone(r)); // as the server kit's own setup does
  const owner = await signIn(port);
  expect(owner.status).toBe(200);
  createGrant({ vendor: 'MadeUpApp', kinds: ['note'], shares: ['public'], days: 30, mode: 'answers' } as Parameters<typeof createGrant>[0], root);
  expect((await req(port, 'POST', '/api/custody/panic-new', { cookie: owner.cookie, body: { secret: PASS } })).status).toBe(200);
  const wrong = await post(port, '203.0.113.1');
  decryptVault(root);
  expect(vaultStatus(root).encrypted).toBe(false);
  fs.writeFileSync(custodyFile(root), '{ not json');
  process.env.SHRUGBIT_HARD_LOCK = '1';
  kills.length = 0;
  return { root, port, owner, wrong };
}

describe('R5E-5: the server kit, not encrypted, key settings damaged', () => {
  it('a stranger\'s panic request pauses every app and ends the sign-ins; the process stays, every time', async () => {
    const { root, port, owner, wrong } = await plainHosted('r5e5');
    for (let i = 0; i < 3; i++) {
      resumeGrants('all', root);
      const r = await post(port, '203.0.113.2');
      expect([r.status, r.text]).toEqual([401, wrong.text]);
      expect(await paused(root)).toBe(true);
      await sleep(500);
      expect(kills, 'no process ends').toEqual([]);
    }
    const after = await req(port, 'POST', '/api/custody/panic-new', { cookie: owner.cookie, body: { secret: PASS } });
    expect(after.status, 'the sign-in is over').toBe(401);
    for (let i = 0; i < 7; i++) expect((await post(port, '203.0.113.2')).status).toBe(401);
    expect((await post(port, '203.0.113.2')).status, 'the limit on wrong codes still holds').toBe(429);
    await sleep(500);
    expect(kills).toEqual([]);
  }, 120_000);

  it('a list of connections that cannot be read: the stop is kept as a mark, and the process stays', async () => {
    const { root, port } = await plainHosted('r5e5c');
    fs.writeFileSync(homePaths(root).grants, '{ not a list');
    expect((await post(port, '203.0.113.4')).status).toBe(401);
    for (let i = 0; i < 100 && !pauseAllPending(root); i++) await sleep(25);
    expect(pauseAllPending(root)).toBe(true);
    await sleep(500);
    expect(kills).toEqual([]);
  }, 120_000);

  it('the signed-in owner\'s panic still ends the process', async () => {
    const { root, port, owner } = await plainHosted('r5e5b');
    expect((await post(port, '203.0.113.3', owner.cookie)).status).toBe(401);
    expect(await paused(root)).toBe(true);
    await sleep(500);
    expect(kills).toEqual([[process.pid, 'SIGTERM']]);
  }, 120_000);
});
