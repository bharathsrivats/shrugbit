// R4B-1, R4B-2 (2026-11-28): on the server kit (SHRUGBIT_HARD_LOCK=1) with the key-settings file damaged, every accepted POST /panic ended
// the process, also with the vault closed, and the restart cleared the limits; and the passkey sign-in answered an empty salt, which told
// anyone the file is damaged. Made-up vault, loopback; process.kill is a stand-in.
import { describe, it, expect, afterAll, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import { pauseAllPending } from '../src/connect/grants.js';
import { STANDBY_TELL_MARK } from '../src/standby/sync.js';
import { vaultStatus } from '../src/secure/vault-fs.js';
import { custodyFile, decoySalt } from '../src/secure/custody.js';
import { cleanup, hosted, listen, req, signIn, sleep, ORIGIN, PASS } from './helpers/fix-hosted.js';

const kills: unknown[][] = [];
beforeAll(() => {
  const real = process.kill.bind(process);
  vi.spyOn(process, 'kill').mockImplementation(((pid: number, sig?: string | number) => {
    if (pid === process.pid && sig !== 0) { kills.push([pid, sig]); return true; }
    return real(pid, sig as never);
  }) as typeof process.kill);
});
afterAll(() => { delete process.env.SHRUGBIT_HARD_LOCK; vi.restoreAllMocks(); cleanup(); });
const post = (port: number, from: string) => req(port, 'POST', '/panic', { body: { code: 'AAAA-BBBB-CCCC-DDDD' }, headers: { 'X-Forwarded-For': from } });
const closed = async (root: string) => { for (let i = 0; i < 400 && vaultStatus(root).unlocked; i++) await sleep(25); return !vaultStatus(root).unlocked; };
const salt = async (port: number) => (await req(port, 'POST', '/login/passkey/options', { body: {} })).json().salt as string;

describe('the server kit with the key settings damaged', () => {
  it('a panic request ends the process once per opening, and never with the vault closed; the 11th from one address is refused', async () => {
    const { root, port } = await hosted('r4b1');
    const owner = await signIn(port);
    expect(owner.status).toBe(200);
    expect((await req(port, 'POST', '/api/custody/panic-new', { cookie: owner.cookie, body: { secret: PASS } })).status).toBe(200);
    const wrong = await post(port, '203.0.113.1');
    fs.writeFileSync(custodyFile(root), '{ not json');
    process.env.SHRUGBIT_HARD_LOCK = '1';
    kills.length = 0;
    const first = await post(port, '203.0.113.2');
    expect([first.status, first.text]).toEqual([401, wrong.text]);
    expect(await closed(root)).toBe(true);
    await sleep(500);
    expect(kills).toEqual([[process.pid, 'SIGTERM']]);
    for (let i = 0; i < 9; i++) { const r = await post(port, '203.0.113.2'); expect([r.status, r.text]).toEqual([401, wrong.text]); }
    expect((await post(port, '203.0.113.2')).status).toBe(429);
    expect((await post(port, '203.0.113.3')).status).toBe(401);
    await sleep(500);
    expect(kills.length, 'with the vault closed no process ends').toBe(1);
    expect((await signIn(port)).status, 'the owner can sign in').toBe(200);
    expect((await post(port, '203.0.113.3')).status).toBe(401);
    expect(await closed(root)).toBe(true);
    await sleep(500);
    expect(kills.length, 'once more after the owner opened it').toBe(2);
  }, 120_000);

  it('R5E-4: after a flood by strangers with the vault closed, the signed-in owner still stops everything', async () => {
    const { root, port } = await hosted('r5e4');
    delete process.env.SHRUGBIT_HARD_LOCK;
    fs.writeFileSync(custodyFile(root), '{ not json');
    for (let i = 0; i < 110; i++) await post(port, `203.0.113.${50 + Math.floor(i / 10)}`);
    expect((await post(port, '203.0.113.99')).status, 'strangers are past the limit').toBe(429);
    const owner = await signIn(port);
    expect(owner.status).toBe(200);
    expect(vaultStatus(root).unlocked).toBe(true);
    const forged = await req(port, 'POST', '/panic', { body: { code: 'AAAA' }, cookie: 'shrugbit_session=made-up', headers: { 'X-Forwarded-For': '203.0.113.99' } });
    expect(forged.status, 'a made-up cookie is a stranger').toBe(429);
    const own = await req(port, 'POST', '/panic', { body: { code: 'AAAA-BBBB-CCCC-DDDD' }, cookie: owner.cookie, headers: { 'X-Forwarded-For': '203.0.113.50' } });
    expect(own.status).toBe(401);
    expect(await closed(root)).toBe(true);
  }, 120_000);

  it('after a restart, with the vault closed: only the stop for the next opening is marked', async () => {
    const { root, port } = await hosted('r4b1b');
    process.env.SHRUGBIT_HARD_LOCK = '1';
    fs.writeFileSync(custodyFile(root), '{ not json');
    kills.length = 0;
    for (const p of [port, await listen(root, { publicUrl: ORIGIN })]) for (let i = 0; i < 3; i++) expect((await post(p, '203.0.113.4')).status).toBe(401);
    await sleep(500);
    expect(kills).toEqual([]);
    expect(pauseAllPending(root), 'the stop is kept').toBe(true);
    expect(fs.existsSync(`${root}/${STANDBY_TELL_MARK}`), 'no standby server here').toBe(false);
  }, 120_000);
});

describe('the salt the passkey sign-in is told', () => {
  it('has a real one\'s shape while the file is damaged, and is the same at every call and after a restart', async () => {
    delete process.env.SHRUGBIT_HARD_LOCK;
    const { root, port } = await hosted('r4b2');
    const owner = await signIn(port);
    expect((await req(port, 'POST', '/api/custody/panic-new', { cookie: owner.cookie, body: { secret: PASS } })).status).toBe(200);
    const real = await salt(port);
    expect(await salt(port)).toBe(real);
    fs.writeFileSync(custodyFile(root), '{ not json');
    const a = await salt(port);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.length).toBe(real.length);
    expect(Buffer.from(a, 'base64url').toString('base64url')).toBe(a);
    expect(await salt(port)).toBe(a);
    expect(await salt(await listen(root, { publicUrl: ORIGIN })), 'after a restart').toBe(a);
    expect(a).not.toBe(real);
    // Another install, or no vault record at all: never the same, and still the right shape.
    const other = await hosted('r4b2b');
    expect(decoySalt(other.root)).not.toBe(a);
    const raw = fs.readFileSync(`${root}/vault.json`);
    fs.writeFileSync(`${root}/vault.json`, JSON.stringify({ wraps: [{ ...JSON.parse(raw.toString()).wraps.find((w: { type: string }) => w.type === 'recovery'), type: 'recovery', made: 'other' }] }));
    expect(decoySalt(root), 'it depends on the secret, not the path alone').not.toBe(a);
    fs.writeFileSync(`${root}/vault.json`, raw);
    expect(decoySalt(root)).toBe(a);
    expect(decoySalt('/nonexistent-made-up')).toMatch(/^[A-Za-z0-9_-]{43}$/);
  }, 120_000);
});
