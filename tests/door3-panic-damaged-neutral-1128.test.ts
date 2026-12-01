// r3 A-2 (2026-11-28): with the key-settings file damaged, any stranger's POST /panic was answered with how many connections were just
// paused, whether a standby server exists and that the file is damaged, with no limit: each one closed the vault again and started a send to
// the standby server. Now the answer is a wrong code's, the same limits hold, and past them nothing happens. Made-up vault, loopback.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { SILOS } from '../src/context/silo.js';
import { vaultStatus } from '../src/secure/vault-fs.js';
import { custodyFile } from '../src/secure/custody.js';
import { cleanup, hosted, req, signIn } from './helpers/fix-hosted.js';

afterAll(cleanup);
const closed = async (root: string) => { for (let i = 0; i < 400 && vaultStatus(root).unlocked; i++) await new Promise(r => setTimeout(r, 25)); return !vaultStatus(root).unlocked; };
const post = (port: number, from: string) => req(port, 'POST', '/panic', { body: { code: 'AAAA-BBBB-CCCC-DDDD' }, headers: { 'X-Forwarded-For': from } });

describe('a panic request while the key settings are damaged', () => {
  it('closes the vault, answers exactly as a wrong code, and past the limit closes nothing more; the owner\'s pages say why', async () => {
    const { root, port } = await hosted('a2');
    const a = await signIn(port);
    expect((await req(port, 'POST', '/api/custody/panic-new', { cookie: a.cookie, body: { secret: 'lantern pebble orbit meadow harbour' } })).status).toBe(200);
    createGrant({ vendor: 'Made Up App', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS] }, root);
    const wrong = await post(port, '203.0.113.9'); // the file whole: a wrong code
    expect(wrong.status).toBe(401);
    fs.writeFileSync(custodyFile(root), '{ not json');
    const r = await post(port, '203.0.113.10');
    expect(r.status).toBe(wrong.status);
    expect(r.text).toBe(wrong.text);
    expect(await closed(root)).toBe(true);
    for (let i = 0; i < 9; i++) expect((await post(port, '203.0.113.10')).text).toBe(wrong.text);
    // The owner opens again and is told on the pages; a stranger's page says nothing.
    const b = await signIn(port);
    expect(b.status, b.text).toBe(200);
    expect((await req(port, 'GET', '/share', { cookie: b.cookie })).text).toContain('key settings file beside the vault is damaged');
    expect((await req(port, 'GET', '/panic')).text).not.toContain('key settings file');
    const limited = await post(port, '203.0.113.10');
    expect(limited.status).toBe(429);
    expect(limited.text).not.toMatch(/damaged|standby|paused/i);
    await new Promise(x => setTimeout(x, 500));
    expect(vaultStatus(root).unlocked, 'past the limit nothing is closed').toBe(true);
  }, 120_000);
});
