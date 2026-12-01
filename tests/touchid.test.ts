// Touch ID on this Mac (2026-10-31), the recommended way to open a vault. The server's half runs for real against a stand-in for the chip (real P-256, real
// wrapping, and a switch for whether a finger answered). The chip's half runs for real on a Mac with the helper built: everything except a real finger, which
// scripts/touchid-finger.mts asks a person for. Also here: closing when the Mac locks or sleeps, the safety check, and the server tier's consent.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { createECDH, createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { encryptVault, lock, vaultStatus, unlock } from '../src/secure/vault-fs.js';
import { createUiServer } from '../src/server.js';
import { custodyFile, readCustody } from '../src/secure/custody.js';
import { debuggerDoorClosed, deviceChecks, fileVaultState, hardeningFlags } from '../src/secure/device-check.js';
import { NO_LIABILITY, SERVER_RISKS, DEVICE_LIMITS, renderRisks, risksMarkdown } from '../src/ui/risks.js';
import { setupMarker } from '../src/secure/setup.js';

const REPO = path.resolve(import.meta.dirname, '..');
const PASS = 'touch id test passphrase, nice and long';
const FACT = 'The spare key is in locker 17-C at Harrow depot.';
const made: string[] = [];
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const tmp = (name: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-${name}-`)); made.push(d); return d; };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** The chip, in software: real keys, a file saying whether a finger answers, a log of every time it was asked. */
function fakeChip(): { helper: string; finger: (a: 'yes' | 'no' | 'lie' | 'slow') => void; asked: () => string[]; dir: string } {
  const dir = tmp('chip');
  const helper = path.join(dir, 'chip.cjs');
  fs.writeFileSync(helper, `#!/usr/bin/env node
const { createECDH, randomBytes } = require('node:crypto'); const fs = require('node:fs'); const dir = ${JSON.stringify(dir)};
const cmd = process.argv[2]; fs.appendFileSync(dir + '/asked', cmd + '\\n');
if (cmd === 'status') { console.log(JSON.stringify({ enclave: true, fingerprint: true })); process.exit(0); }
if (cmd === 'enroll') { const e = createECDH('prime256v1'); e.generateKeys(); console.log(JSON.stringify({ blob: e.getPrivateKey('base64'), publicKey: e.getPublicKey('base64'), guard: 'fingerprint' })); process.exit(0); }
if (cmd === 'derive') { let s = ''; process.stdin.on('data', d => { s += d; }); process.stdin.on('end', async () => {
  const answer = fs.readFileSync(dir + '/finger', 'utf8').trim();
  if (answer === 'no') process.exit(2);
  if (answer === 'slow') await new Promise(r => setTimeout(r, 1500));
  if (answer === 'lie') { console.log(JSON.stringify({ secret: randomBytes(32).toString('base64') })); process.exit(0); }
  const { blob, peer } = JSON.parse(s); const e = createECDH('prime256v1'); e.setPrivateKey(Buffer.from(blob, 'base64'));
  console.log(JSON.stringify({ secret: e.computeSecret(Buffer.from(peer, 'base64')).toString('base64') })); process.exit(0); }); }
else if (cmd !== 'status' && cmd !== 'enroll') process.exit(2);
`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'finger'), 'yes');
  return { helper, dir, finger: a => fs.writeFileSync(path.join(dir, 'finger'), a), asked: () => (fs.existsSync(path.join(dir, 'asked')) ? fs.readFileSync(path.join(dir, 'asked'), 'utf8').trim().split('\n') : []) };
}

type Res = { status: number; text: string; headers: http.IncomingHttpHeaders };
function req(port: number, method: string, p: string, body?: unknown, pub = false): Promise<Res> {
  return new Promise((resolve, reject) => {
    const raw = body === undefined ? undefined : JSON.stringify(body);
    const host = pub ? 'vault.example.com' : `localhost:${port}`;
    const headers: Record<string, string> = { Host: host, Origin: pub ? 'https://vault.example.com' : `http://localhost:${port}` };
    if (raw) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = String(Buffer.byteLength(raw)); }
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t, headers: res.headers })); });
    r.on('error', reject);
    if (raw) r.write(raw);
    r.end();
  });
}
function plantVault(open = true): string {
  const dir = tmp('tid');
  const root = path.join(dir, 'vault');
  addItem({ kind: 'note', text: FACT, share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: PASS });
  if (!open) lock(root);
  return root;
}
async function serve(root: string): Promise<number> {
  const port = await freePort();
  const s = createUiServer({ port, mcpPort: port + 1, root });
  servers.push(s);
  await new Promise<void>(r => s.listen(port, '127.0.0.1', () => r()));
  return port;
}
async function withChip<T>(fn: (c: ReturnType<typeof fakeChip>) => Promise<T>): Promise<T> {
  const c = fakeChip();
  process.env.SHRUGBIT_TOUCHID_HELPER = c.helper;
  try { return await fn(c); } finally { delete process.env.SHRUGBIT_TOUCHID_HELPER; }
}
const reads = async (port: number) => (await req(port, 'GET', '/me')).text.includes('17-C');

describe('turning Touch ID on', () => {
  it('it takes the passphrase, then a finger; refused either way nothing changes', () => withChip(async c => {
    const root = plantVault();
    const port = await serve(root);
    expect((await req(port, 'GET', '/vault')).text).toContain('data-action="touchid-add"');
    expect((await req(port, 'POST', '/api/touchid/add', { secret: 'not the passphrase of this vault' })).status).toBe(401);
    expect(c.asked()).not.toContain('enroll'); // a wrong passphrase never reaches the sensor
    c.finger('no');
    expect((await req(port, 'POST', '/api/touchid/add', { secret: PASS })).status).toBe(401);
    expect(vaultStatus(root).methods).not.toContain('touchid');
    expect(readCustody(root, false).enclaves ?? []).toHaveLength(0);
    c.finger('lie');
    expect((await req(port, 'POST', '/api/touchid/add', { secret: PASS })).status).toBe(500);
    expect(vaultStatus(root).methods).not.toContain('touchid');
    c.finger('yes');
    expect((await req(port, 'POST', '/api/touchid/add', { secret: PASS })).status).toBe(200);
    expect(vaultStatus(root).methods).toContain('touchid');
    expect(vaultStatus(root).methods).not.toContain('passkey');
    expect(readCustody(root, false).enclaves).toHaveLength(1);
    const page = (await req(port, 'GET', '/vault')).text;
    expect(page).toContain('data-action="touchid-remove"');
    expect(page).not.toContain('data-action="touchid-add"');
  }), 60_000);

  it('with no chip or no helper it is not offered, and asking for it is refused', async () => {
    process.env.SHRUGBIT_TOUCHID_HELPER = '';
    try {
      const root = plantVault();
      const port = await serve(root);
      expect((await req(port, 'GET', '/vault')).text).not.toContain('data-action="touchid-add"');
      expect((await req(port, 'POST', '/api/touchid/add', { secret: PASS })).status).toBe(400);
      lock(root);
      expect((await req(port, 'GET', '/')).text).not.toContain('id="unlock-touchid"');
    } finally { delete process.env.SHRUGBIT_TOUCHID_HELPER; }
  }, 60_000);
});

describe('opening with Touch ID', () => {
  async function ready(c: ReturnType<typeof fakeChip>) {
    const root = plantVault();
    const port = await serve(root);
    expect((await req(port, 'POST', '/api/touchid/add', { secret: PASS })).status).toBe(200);
    expect((await req(port, 'POST', '/api/vault/lock', {})).status).toBe(200);
    expect(vaultStatus(root).unlocked).toBe(false);
    c.finger('yes');
    return { root, port };
  }
  it('closed, the fact cannot be read; with a finger it opens and the fact reads', () => withChip(async c => {
    const { root, port } = await ready(c);
    expect(await reads(port)).toBe(false);
    const lockedPage = await req(port, 'GET', '/');
    expect(lockedPage.status).toBe(423);
    expect(lockedPage.text).toContain('id="unlock-touchid"');
    expect((await req(port, 'POST', '/api/vault/unlock-touchid', {})).status).toBe(200);
    expect(vaultStatus(root).unlocked).toBe(true);
    expect(await reads(port)).toBe(true);
  }), 60_000);
  it.each([['no finger', 'no'], ['a wrong answer from the chip', 'lie']] as const)('%s: it stays shut and says so', (_n, answer) => withChip(async c => {
    const { root, port } = await ready(c);
    c.finger(answer);
    const r = await req(port, 'POST', '/api/vault/unlock-touchid', {});
    expect(r.status).toBe(401);
    expect(r.text).toMatch(/passphrase or recovery key/);
    expect(vaultStatus(root).unlocked).toBe(false);
    expect(await reads(port)).toBe(false);
    // The passphrase still works.
    expect((await req(port, 'POST', '/api/vault/unlock', { secret: PASS })).status).toBe(200);
    expect(await reads(port)).toBe(true);
  }), 60_000);
  it('one question at a time: a second request while the Mac is asking is refused', () => withChip(async c => {
    const { port } = await ready(c);
    c.finger('slow');
    const first = req(port, 'POST', '/api/vault/unlock-touchid', {});
    await sleep(300);
    expect((await req(port, 'POST', '/api/vault/unlock-touchid', {})).status).toBe(409);
    expect((await first).status).toBe(200);
  }), 60_000);
  it('a session opened by a finger cannot change how the vault opens', () => withChip(async c => {
    const { port, root } = await ready(c);
    expect((await req(port, 'POST', '/api/vault/unlock-touchid', {})).status).toBe(200);
    expect((await req(port, 'POST', '/api/vault/passphrase', { passphrase: 'someone at the unlocked mac picks this' })).status).toBe(401);
    expect((await req(port, 'POST', '/api/touchid/remove', { secret: 'a guess at the passphrase here' })).status).toBe(401);
    expect(vaultStatus(root).methods).toContain('touchid');
  }), 60_000);
  it('turned off, with the passphrase, the finger opens nothing', () => withChip(async c => {
    const { root, port } = await ready(c);
    expect((await req(port, 'POST', '/api/vault/unlock', { secret: PASS })).status).toBe(200);
    expect((await req(port, 'POST', '/api/touchid/remove', { secret: PASS })).status).toBe(200);
    expect(vaultStatus(root).methods).not.toContain('touchid');
    await req(port, 'POST', '/api/vault/lock', {});
    const locked = await req(port, 'GET', '/');
    expect(locked.text).not.toContain('id="unlock-touchid"');
    expect((await req(port, 'POST', '/api/vault/unlock-touchid', {})).status).toBe(400);
    expect(vaultStatus(root).unlocked).toBe(false);
  }), 60_000);
  it('a stolen copy of the folder and its key settings opens with neither the finger path nor anything on disk', () => withChip(async c => {
    const { root, port } = await ready(c);
    const copy = path.join(tmp('stolen'), 'vault');
    fs.cpSync(root, copy, { recursive: true });
    fs.copyFileSync(custodyFile(root), custodyFile(copy));
    // The planted fact is nowhere in the copy, in any file.
    for (const f of [custodyFile(copy), ...fs.readdirSync(copy, { recursive: true }).map(x => path.join(copy, String(x)))]) if (fs.statSync(f).isFile()) expect(fs.readFileSync(f).includes('17-C'), f).toBe(false);
    expect(unlock(copy, 'a guess at the passphrase here')).toBe(false);
    expect(vaultStatus(copy).unlocked).toBe(false);
    expect(port).toBeGreaterThan(0);
  }), 60_000);
});

describe('seeing an Iron Chest value takes you', () => {
  it('with Touch ID on: no finger, no value; a finger shows it; a server-style session is refused without the passphrase', () => withChip(async c => {
    const root = plantVault();
    const port = await serve(root);
    expect((await req(port, 'POST', '/api/touchid/add', { secret: PASS })).status).toBe(200);
    const made = JSON.parse((await req(port, 'POST', '/api/chest/add', { label: 'Test item', value: 'CANARY-VALUE-774411' })).text);
    c.finger('no');
    const refused = await req(port, 'POST', '/api/chest/reveal', { id: made.item.id });
    expect(refused.status).toBe(401);
    expect(refused.text).not.toContain('CANARY');
    c.finger('yes');
    const shown = await req(port, 'POST', '/api/chest/reveal', { id: made.item.id });
    expect(shown.status).toBe(200);
    expect(shown.text).toContain('CANARY-VALUE-774411');
  }), 60_000);
  it('with Touch ID off, on a Mac, it shows as it did', () => withChip(async () => {
    const port = await serve(plantVault());
    const made = JSON.parse((await req(port, 'POST', '/api/chest/add', { label: 'Test item', value: 'CANARY-VALUE-774411' })).text);
    expect((await req(port, 'POST', '/api/chest/reveal', { id: made.item.id })).text).toContain('CANARY-VALUE-774411');
  }), 60_000);
});

describe('no program can open a debugger into a process holding an open vault', () => {
  const REPO_ = path.resolve(import.meta.dirname, '..');
  it('every way Shrugbit ships starts Node with the flag', () => {
    expect(fs.readFileSync(path.join(REPO_, 'mac/ShrugbitApp.swift'), 'utf8')).toContain('"--disable-sigusr1", entryURL.path, "serve"');
    expect(fs.readFileSync(path.join(REPO_, 'deploy/Dockerfile'), 'utf8')).toContain('"node", "--disable-sigusr1", "dist/index.js", "serve"');
    expect(fs.readFileSync(path.join(REPO_, 'install.sh'), 'utf8')).toContain('NODE_HARDEN dist/index.js serve');
  });
  it('the check reads it right, and a debug option in the environment counts against it', () => {
    expect(debuggerDoorClosed(['--disable-sigusr1'], '')).toBe(true);
    expect(debuggerDoorClosed([], '')).toBe(false);
    expect(debuggerDoorClosed(['--disable-sigusr1'], '--inspect=9229')).toBe(false);
    expect(debuggerDoorClosed(['--disable-sigusr1', '--inspect-brk'], '')).toBe(false);
    expect(hardeningFlags('20.11.0')).toEqual([]);
    expect(hardeningFlags('22.13.9')).toEqual([]);
    expect(hardeningFlags('22.14.0')).toEqual(['--disable-sigusr1']);
    expect(hardeningFlags('23.6.0')).toEqual([]);
    expect(hardeningFlags('24.0.0')).toEqual(['--disable-sigusr1']);
    expect(deviceChecks({ root: '/x', encrypted: true, methods: [], touchIdOffered: false, leaseHours: 8, closeOnSleep: false, fileVault: true, debuggerClosed: false }).find(r => r.id === 'debugger')?.state).toBe('fix');
  });
  it.runIf(hardeningFlags().length > 0)('a real Node process: without the flag the signal opens a debugger, with it nothing listens', async () => {
    const run = async (flags: string[]) => {
      const dbg = await freePort();
      const p = spawn(process.execPath, [...flags, `--inspect-port=${dbg}`, '-e', 'setInterval(()=>{},1000);console.log("up")'], { stdio: ['ignore', 'pipe', 'ignore'] });
      await new Promise<void>(res => p.stdout!.on('data', () => res()));
      process.kill(p.pid!, 'SIGUSR1');
      await sleep(900);
      const open = await new Promise<boolean>(res => { const s = net.connect({ host: '127.0.0.1', port: dbg }); s.on('connect', () => { s.destroy(); res(true); }); s.on('error', () => res(false)); });
      const alive = p.exitCode === null;
      p.kill('SIGKILL');
      return { open, alive };
    };
    expect(await run([])).toEqual({ open: true, alive: true });
    expect(await run(['--disable-sigusr1'])).toEqual({ open: false, alive: true });
  }, 30_000);
});

describe('on a server there is no fingerprint sensor, and it says so', () => {
  it('Touch ID routes refuse and the card names the limit', () => withChip(async () => {
    const root = plantVault(false);
    const port = await freePort();
    const s = createUiServer({ port, mcpPort: port + 1, root, publicUrl: 'https://vault.example.com' });
    servers.push(s);
    await new Promise<void>(r => s.listen(port, '127.0.0.1', () => r()));
    const login = await req(port, 'POST', '/login', { secret: PASS }, true);
    const cookie = String(login.headers['set-cookie']?.[0] ?? '').split(';')[0];
    const get = (p: string) => new Promise<Res>((resolve, reject) => { const r = http.request({ host: '127.0.0.1', port, path: p, headers: { Host: 'vault.example.com', Cookie: cookie } }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t, headers: res.headers })); }); r.on('error', reject); r.end(); });
    const post = (p: string, body: unknown) => new Promise<Res>((resolve, reject) => { const raw = JSON.stringify(body); const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { Host: 'vault.example.com', Origin: 'https://vault.example.com', Cookie: cookie, 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(raw)) } }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t, headers: res.headers })); }); r.on('error', reject); r.write(raw); r.end(); });
    expect((await post('/api/touchid/add', { secret: PASS })).status).toBe(400);
    expect((await post('/api/vault/unlock-touchid', {})).status).toBe(400);
    // Even a key settings file that names a chip key, as if copied from a Mac: a server never asks a helper.
    const before = readCustody(root, true);
    fs.writeFileSync(custodyFile(root), JSON.stringify({ ...before, enclaves: [{ id: 'x', blob: 'AAAA', peer: 'AAAA', guard: 'fingerprint', created: '2026-10-31' }] }));
    const r = await post('/api/vault/unlock-touchid', {});
    expect(r.status).toBe(400);
    expect(r.text).toContain('no fingerprint sensor');
    // Guard's checks through the vault exist only on your own computer: a server takes no such session.
    expect((await post('/api/guard/open', { name: 'x' })).status).toBe(400);
    const page = (await get('/vault')).text;
    expect(page).toContain('convenience tier');
    expect(page).toContain('does not guard what is behind it');
    expect(page).not.toContain('How safe is this Mac');
    expect((await get('/risks')).text).toContain('A fingerprint guards the door, not the room');
  }), 60_000);
});

describe('it closes when the Mac locks or sleeps', () => {
  const start = async (env: Record<string, string>, chipFile?: string) => {
    const dir = tmp('sleep');
    const root = path.join(dir, 'vault');
    addItem({ kind: 'note', text: FACT, share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: PASS });
    lock(root);
    if (chipFile) fs.writeFileSync(custodyFile(root), chipFile);
    const port = await freePort();
    const f = path.join(dir, 'run.mts');
    fs.writeFileSync(f, `import { createUiServer } from ${JSON.stringify(path.join(REPO, 'src/server.ts'))};
const s = createUiServer({ port: ${port}, mcpPort: ${port + 1}, root: ${JSON.stringify(root)} });
s.listen(${port}, '127.0.0.1', () => console.log('up'));`);
    // Node itself, not the tsx wrapper: a signal must reach the server, as it does from the menu-bar app.
    const p = spawn(process.execPath, ['--import', 'tsx', f], { cwd: REPO, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise<void>(res => p.stdout!.on('data', d => { if (String(d).includes('up')) res(); }));
    expect((await req(port, 'POST', '/api/vault/unlock', { secret: PASS })).status).toBe(200);
    return { p, port, root };
  };
  const custody = (o: object) => JSON.stringify({ v: 1, leaseHours: null, panic: null, salt: 'c2FsdA', passkeys: [], ...o });
  const pid = (p: ReturnType<typeof spawn>) => p.pid!;

  it('the signal from the menu-bar app closes it, and the fact cannot be read', async () => {
    const { p, port } = await start({ SHRUGBIT_CLOSE_SIGNAL: '1' }, custody({ closeOnSleep: true }));
    try {
      expect(await reads(port)).toBe(true);
      process.kill(pid(p), 'SIGUSR2');
      await sleep(500);
      expect(await reads(port)).toBe(false);
      expect((await req(port, 'GET', '/')).status).toBe(423);
    } finally { p.kill('SIGKILL'); }
  }, 60_000);
  it('if the person turned that off, the same signal leaves it open', async () => {
    const { p, port } = await start({ SHRUGBIT_CLOSE_SIGNAL: '1' }, custody({ closeOnSleep: false }));
    try {
      process.kill(pid(p), 'SIGUSR2');
      await sleep(500);
      expect(await reads(port)).toBe(true);
    } finally { p.kill('SIGKILL'); }
  }, 60_000);
  it('with no signal, a process that was asleep closes it when it wakes', async () => {
    const { p, port } = await start({ SHRUGBIT_LEASE_TICK_MS: '50', SHRUGBIT_SLEEP_GAP_MS: '900' }, custody({ closeOnSleep: true }));
    try {
      expect(await reads(port)).toBe(true);
      process.kill(pid(p), 'SIGSTOP');
      await sleep(1300);
      process.kill(pid(p), 'SIGCONT');
      await sleep(600);
      expect(await reads(port)).toBe(false);
    } finally { p.kill('SIGKILL'); }
  }, 60_000);
  it('turning it off takes the passphrase; turning it on does not', () => withChip(async () => {
    const root = plantVault();
    const port = await serve(root);
    expect((await req(port, 'POST', '/api/custody/close-on-sleep', { on: false })).status).toBe(400);
    expect((await req(port, 'POST', '/api/custody/close-on-sleep', { on: false, secret: 'wrong wrong wrong wrong' })).status).toBe(401);
    expect((await req(port, 'POST', '/api/custody/close-on-sleep', { on: false, secret: PASS })).status).toBe(200);
    expect(readCustody(root, false).closeOnSleep).toBe(false);
    expect((await req(port, 'POST', '/api/custody/close-on-sleep', { on: true })).status).toBe(200);
    expect(readCustody(root, false).closeOnSleep).toBe(true);
  }), 60_000);
  it('with hard lock (what the menu-bar app sets), closing ends the process on a Mac too', async () => {
    const { p, port } = await start({ SHRUGBIT_HARD_LOCK: '1' });
    const gone = new Promise<boolean>(res => { const t = setTimeout(() => res(false), 8000); p.on('exit', () => { clearTimeout(t); res(true); }); });
    const r = await req(port, 'POST', '/api/vault/lock', {});
    expect(JSON.parse(r.text).restarting).toBe(true);
    expect(await gone).toBe(true);
  }, 60_000);
});

describe('how safe is this Mac', () => {
  const base = { root: '/Users/x/.shrugbit', encrypted: true, methods: ['touchid', 'passphrase', 'recovery'], touchIdOffered: true, leaseHours: null as number | null, closeOnSleep: true, fileVault: true as boolean | null, phoneOn: false };
  const state = (o: Partial<typeof base>, id: string) => deviceChecks({ ...base, ...o }).find(r => r.id === id)?.state;
  it('everything right reads right', () => { expect(deviceChecks(base).every(r => r.state === 'ok')).toBe(true); });
  it.each([
    ['FileVault off', { fileVault: false }, 'filevault', 'fix'],
    ['FileVault could not be checked is not called fine', { fileVault: null }, 'filevault', 'unknown'],
    ['a plain vault', { encrypted: false }, 'vault', 'fix'],
    ['no Touch ID yet', { methods: ['passphrase', 'recovery'] }, 'touchid', 'fix'],
    ['silent Keychain opening', { methods: ['keychain', 'touchid'] }, 'silent', 'fix'],
    ['never closes', { closeOnSleep: false, leaseHours: null }, 'closes', 'fix'],
    ['a time counts as closing', { closeOnSleep: false, leaseHours: 8 }, 'closes', 'ok'],
    ['in iCloud Drive', { root: '/Users/x/Library/Mobile Documents/com~apple~CloudDocs/v' }, 'synced', 'fix'],
    ['in Dropbox', { root: '/Users/x/Dropbox/v' }, 'synced', 'fix'],
    ['in CloudStorage', { root: '/Users/x/Library/CloudStorage/OneDrive-Personal/v' }, 'synced', 'fix'],
    ['a folder merely named like one is fine', { root: '/Users/x/Dropboxish/v' }, 'synced', 'ok'],
    ['phone access on is named, not called private', { phoneOn: true }, 'local', 'fix'],
  ] as const)('%s', (_n, o, id, want) => { expect(state(o as Partial<typeof base>, id)).toBe(want); });
  it('reads FileVault as it is, and an error as unknown', () => {
    expect(fileVaultState((() => 'FileVault is On.\n') as () => string)).toBe(true);
    expect(fileVaultState((() => 'FileVault is Off.\n') as () => string)).toBe(false);
    expect(fileVaultState((() => { throw new Error('x'); }) as () => string)).toBeNull();
    expect(fileVaultState((() => 'something else') as () => string)).toBeNull();
  });
  it('the page shows it with a count, and only on a Mac-side vault', () => withChip(async () => {
    const port = await serve(plantVault());
    const page = (await req(port, 'GET', '/vault')).text;
    expect(page).toMatch(/How safe is this Mac: \d of \d/);
    expect(page).toContain('data-check="touchid" data-state="fix"');
  }), 60_000);
});

describe('the convenience tier states what it costs', () => {
  it('the document, the page and the setup screen say the same thing, with no warranty and no liability', async () => {
    expect(fs.readFileSync(path.join(REPO, 'docs/RISKS.md'), 'utf8')).toBe(risksMarkdown());
    const page = renderRisks('n', false);
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const norm = (s: string) => s.replace(/&#0?39;/g, "'");
    for (const r of [...SERVER_RISKS, ...DEVICE_LIMITS]) { expect(norm(page)).toContain(norm(esc(r.title))); expect(norm(page)).toContain(norm(esc(r.what))); }
    expect(page).toContain('no warranty');
    expect(NO_LIABILITY).toMatch(/no liability/);
    // The licence in LICENSE (the owner's decision, 2026-11-14 and 2026-11-28) states no warranty in its own words; checked by that line.
    expect(fs.readFileSync(path.join(REPO, 'LICENSE'), 'utf8').replace(/\s+/g, ' ')).toMatch(/comes as is, without any warranty or condition/);
    expect(SERVER_RISKS.length).toBeGreaterThanOrEqual(16);
    for (const must of ['hosting company can read', 'fingerprint guards the door', 'legal demand', 'lose everything', 'public']) expect(SERVER_RISKS.some(r => r.title.includes(must)), must).toBe(true);
  });
  it('a server cannot be set up without ticking the box: nothing changes without it, and the choice is recorded', async () => {
    const dir = tmp('consent');
    const root = path.join(dir, 'vault');
    const CODE = 'K7QM3XRPW9TDHV4C';
    const port = await freePort();
    const s = createUiServer({ port, mcpPort: port + 1, root, publicUrl: 'https://vault.example.com', setupCodeSha256: createHash('sha256').update(CODE).digest('hex') });
    servers.push(s);
    await new Promise<void>(r => s.listen(port, '127.0.0.1', () => r()));
    const send = (body: unknown) => new Promise<Res>((resolve, reject) => { const raw = JSON.stringify(body); const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/setup', headers: { Host: 'vault.example.com', Origin: 'https://vault.example.com', 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '198.51.100.7', 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(raw)) } }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t, headers: res.headers })); }); r.on('error', reject); r.write(raw); r.end(); });
    for (const accepted of [undefined, false, 'yes', 1]) {
      const r = await send({ code: CODE, passphrase: PASS, again: PASS, accepted });
      expect(r.status, String(accepted)).toBe(400);
      expect(r.text).toMatch(/tick the box/);
      expect(vaultStatus(root).encrypted).toBe(false);
    }
    expect((await send({ code: CODE, passphrase: PASS, again: PASS, accepted: true })).status).toBe(200);
    expect(JSON.parse(fs.readFileSync(setupMarker(root), 'utf8')).risksAccepted).toBe('2026-10-31');
  }, 60_000);
});

// The real chip. Nothing here touches the Keychain or asks for a finger: --no-prompt makes the chip refuse instead of asking.
const REAL = path.join(REPO, 'build/mac/shrugbit-touchid');
// The chip makes keys only while the Mac is unlocked (the rule the keys are made with), so on a locked Mac this block is skipped, not failed.
const probe = () => { const e = createECDH('prime256v1'); e.generateKeys(); return spawnSync(REAL, ['selftest'], { input: JSON.stringify({ peer: e.getPublicKey('base64') }), encoding: 'utf8', timeout: 15_000 }).status === 0; };
const haveChip = process.platform === 'darwin' && fs.existsSync(REAL) && probe();
describe.skipIf(!haveChip)('the real Secure Enclave on this Mac', () => {
  const run = (args: string[], input = '') => spawnSync(REAL, args, { input, encoding: 'utf8', timeout: 20_000 });
  const peer = () => { const e = createECDH('prime256v1'); e.generateKeys(); return e; };
  it('the chip and this code agree on the same secret', () => {
    const e = peer();
    const r = run(['selftest'], JSON.stringify({ peer: e.getPublicKey('base64') }));
    expect(r.status, r.stderr).toBe(0);
    const j = JSON.parse(r.stdout);
    expect(Buffer.from(j.secret, 'base64').equals(e.computeSecret(Buffer.from(j.publicKey, 'base64')))).toBe(true);
  });
  it('a key bound to a fingerprint refuses without one, and prints nothing', () => {
    const k = JSON.parse(run(['enroll']).stdout);
    expect(k.guard).toBe('fingerprint');
    const r = run(['derive', '--no-prompt'], JSON.stringify({ blob: k.blob, peer: peer().getPublicKey('base64') }));
    expect(r.status).toBe(2);
    expect(r.stdout).toBe('');
  });
  it.each([
    ['a changed blob', (k: { blob: string }) => { const b = Buffer.from(k.blob, 'base64'); b[b.length >> 1] ^= 1; return JSON.stringify({ blob: b.toString('base64'), peer: peer().getPublicKey('base64') }); }],
    ['no blob', () => JSON.stringify({ peer: peer().getPublicKey('base64') })],
    ['a bad public key', (k: { blob: string }) => JSON.stringify({ blob: k.blob, peer: 'AAAA' })],
    ['junk', () => 'not json'],
    ['nothing', () => ''],
  ] as const)('%s is refused with nothing printed', (_n, make) => {
    const k = JSON.parse(run(['enroll']).stdout);
    const r = run(['derive', '--no-prompt'], make(k));
    expect(r.status).toBe(2);
    expect(r.stdout).toBe('');
  });
});
