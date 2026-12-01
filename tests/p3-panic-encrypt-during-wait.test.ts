// BC-7 (2026-11-29): a stranger's panic request on a plain hosted vault keeps the process running (R5E-5). If the owner turned
// encryption on while the panic waited on the standby server, the vault locked but the process stayed, judged by the state read before
// the wait. Now the state is read again before closing. The standby step is a mock that turns encryption on; process.kill is a stand-in.
import { describe, it, expect, afterAll, beforeAll, vi } from 'vitest';
import fs from 'node:fs';

const PASSPHRASE = 'a made-up passphrase, long enough';
vi.mock('../src/standby/sync.js', async orig => {
  const real = await orig<typeof import('../src/standby/sync.js')>();
  const { encryptVault } = await import('../src/secure/vault-fs.js');
  return { ...real, standbyPanicHere: async (root: string) => { encryptVault(root, { keychain: false, passphrase: PASSPHRASE }); return { on: false, told: true, message: '' }; } };
});

import { createGrant } from '../src/connect/grants.js';
import { decryptVault, vaultStatus } from '../src/secure/vault-fs.js';
import { markSetupDone } from '../src/secure/setup.js';
import { custodyFile } from '../src/secure/custody.js';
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

describe('BC-7: encryption turned on while a panic waits on standby', () => {
  it('the process ends, as for any encrypted vault', async () => {
    const { root, port } = await hosted('bc7', r => markSetupDone(r));
    const owner = await signIn(port);
    expect(owner.status).toBe(200);
    createGrant({ vendor: 'MadeUpApp', kinds: ['note'], shares: ['public'], days: 30, mode: 'answers' } as Parameters<typeof createGrant>[0], root);
    expect((await req(port, 'POST', '/api/custody/panic-new', { cookie: owner.cookie, body: { secret: PASS } })).status).toBe(200);
    decryptVault(root);
    expect(vaultStatus(root).encrypted).toBe(false);
    fs.writeFileSync(custodyFile(root), '{ not json');
    process.env.SHRUGBIT_HARD_LOCK = '1';
    kills.length = 0;
    const r = await req(port, 'POST', '/panic', { body: { code: 'AAAA-BBBB-CCCC-DDDD' }, headers: { 'X-Forwarded-For': '203.0.113.9' } });
    expect(r.status).toBe(401);
    for (let i = 0; i < 40 && !kills.length; i++) await sleep(25);
    expect(vaultStatus(root).encrypted).toBe(true);
    expect(kills).toEqual([[process.pid, 'SIGTERM']]);
  }, 120_000);
});
