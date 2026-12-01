/**
 * The real Mac app, end to end, on a made-up vault in a temporary folder: it starts, the vault encrypts, closing ends the process and it comes back
 * locked, the lock-or-sleep signal does the same, quitting leaves nothing running, and the Touch ID helper inside the app works under the same
 * signature and rules it ships with.
 *
 *   sh scripts/build-mac-app.sh && ./node_modules/.bin/tsx scripts/mac-touchid-check.mts [--finger]
 *
 * --finger also needs a person at the Mac: the sensor is asked three times (touch, touch, then press Cancel). Nothing else can stand in for a real finger.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { createECDH } from 'node:crypto';

const REPO = path.resolve(import.meta.dirname, '..');
const APP = path.join(REPO, 'build/mac/Shrugbit.app');
const RES = path.join(APP, 'Contents/Resources');
const PORT = 4711;
const BASE = `http://localhost:${PORT}`;
const PASS = 'mac check passphrase, made up and long';
const FACT = 'The spare key is in locker 17-C at Harrow depot.';
const finger = process.argv.includes('--finger');
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let pass = 0, failed = 0;
const grade = (name: string, ok: boolean, seen = '') => { ok ? pass++ : failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${seen ? `  [${seen.slice(0, 150)}]` : ''}`); };

const home = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'shrugbit-mac-check-'));
const env: Record<string, string> = { ...process.env as Record<string, string>, HOME: home, CFFIXED_USER_HOME: home, SHRUGBIT_HOME: path.join(home, 'vault'), SHRUGBIT_APP_PORT: String(PORT), SHRUGBIT_APP_NO_BROWSER: '1', SHRUGBIT_WORKSPACES_FILE: path.join(home, 'workspaces.json'), SHRUGBIT_APP_CONFIGS: '', SHRUGBIT_OLLAMA_URL: 'http://127.0.0.1:9' };
const app = spawn(path.join(APP, 'Contents/MacOS/Shrugbit'), [], { env, stdio: 'ignore' });
let cookie = '';
const req = async (m: string, p: string, body?: unknown) => {
  const r = await fetch(`${BASE}${p}`, { method: m, redirect: 'manual', headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json', Origin: BASE } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, text: await r.text(), headers: r.headers };
};
const serverPid = () => { const out = spawnSync('/usr/sbin/lsof', ['-nP', `-iTCP:${PORT}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).stdout.trim(); return out.split('\n')[0] ?? ''; };
const healthy = async (ms: number) => { const t = Date.now(); while (Date.now() - t < ms) { try { if ((await fetch(`${BASE}/healthz`)).ok) return Date.now() - t; } catch { /* starting */ } await sleep(150); } return -1; };
const signInBrowser = async () => {
  const link = execFileSync(path.join(RES, 'node'), [path.join(RES, 'app/dist/index.js'), 'open', '--print', String(PORT)], { env, encoding: 'utf8', timeout: 20_000 }).trim();
  const r = await fetch(link, { redirect: 'manual' });
  const c = r.headers.get('set-cookie') ?? '';
  if (c) cookie = c.split(';')[0];
};
const reads = async () => (await req('GET', '/me')).text.includes('17-C');
/** Waits until a different process is serving, or gives up. */
const nextProcess = async (old: string, ms = 12_000) => { const t = Date.now(); while (Date.now() - t < ms) { const p = serverPid(); if (p && p !== old) { await healthy(4000); return Date.now() - t; } await sleep(100); } return -1; };

try {
  const up = await healthy(30_000);
  grade('the app starts its server', up >= 0, `${up} ms`);
  await signInBrowser();
  const page = await req('GET', '/me');
  grade('this browser is let in with its key', page.status === 200, String(page.status));
  grade('the server listens on this Mac alone', spawnSync('/usr/sbin/lsof', ['-nP', `-iTCP:${PORT}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).stdout.includes('127.0.0.1:'));
  const add = await req('POST', '/api/me/add', { kind: 'note', text: FACT, share: 'personal' });
  grade('a note goes in', add.status === 200, String(add.status));
  const enc = await req('POST', '/api/vault/encrypt', { keychain: false, passphrase: PASS, again: PASS });
  grade('encryption turns on', enc.status === 200, enc.text.slice(0, 60).replace(/Shrugbit-[A-Z0-9-]+/, 'KEY'));
  grade('the note reads while open', await reads());
  const vaultPage = (await req('GET', '/vault')).text;
  grade('the Vault page offers Touch ID on this Mac', vaultPage.includes('data-action="touchid-add"'));
  grade('the Vault page shows the safety check', /How safe is this Mac: \d of \d/.test(vaultPage), vaultPage.match(/How safe is this Mac: \d of \d/)?.[0]);

  // Closing ends the process; the app starts it again, locked.
  let pid = serverPid();
  const closed = await req('POST', '/api/vault/lock', {});
  grade('closing says the process will restart', JSON.parse(closed.text).restarting === true);
  let took = await nextProcess(pid);
  grade('a new process is serving, by itself', took >= 0, `${took} ms`);
  await signInBrowser();
  grade('and it is locked: the note cannot be read', !(await reads()) && (await req('GET', '/')).status === 423);
  const open1 = await req('POST', '/api/vault/unlock', { secret: PASS });
  grade('the passphrase opens it and the note is there', open1.status === 200 && await reads());

  // The lock-or-sleep signal, as the app sends it from the system's notice.
  const on = await req('POST', '/api/custody/close-on-sleep', { on: true });
  grade('close on lock or sleep is on', on.status === 200);
  pid = serverPid();
  process.kill(Number(pid), 'SIGUSR2');
  took = await nextProcess(pid);
  grade('the signal closes it and a new process serves', took >= 0, `${took} ms`);
  await signInBrowser();
  grade('locked again', !(await reads()));

  // The real system notice, through the app's own observer. Posted only when the screen is already locked, so no other app sees anything new.
  if (process.argv.includes('--post-lock-notice')) {
    const stillLocked = spawnSync('/usr/sbin/ioreg', ['-n', 'Root', '-d1'], { encoding: 'utf8' }).stdout.includes('CGSSessionScreenIsLocked');
    if (!stillLocked) grade('the screen is locked, so posting the notice is harmless', false);
    else {
      expect1: {
        await signInBrowser();
        const opened = await req('POST', '/api/vault/unlock', { secret: PASS });
        grade('opened again for this cell', opened.status === 200);
        const poster = path.join(home, 'post.swift');
        fs.writeFileSync(poster, 'import Foundation\nDistributedNotificationCenter.default().postNotificationName(Notification.Name("com.apple.screenIsLocked"), object: nil, userInfo: nil, deliverImmediately: true)\n');
        const pidBefore = serverPid();
        const r = spawnSync('/usr/bin/swift', [poster], { encoding: 'utf8', timeout: 120_000, env: { ...process.env, HOME: process.env.HOME! } });
        if (r.status !== 0) { grade('posted the notice', false, r.stderr.slice(0, 120)); break expect1; }
        const took2 = await nextProcess(pidBefore);
        await signInBrowser();
        grade('the screen-lock notice closes the vault through the app itself', took2 >= 0 && !(await reads()), `${took2} ms`);
      }
    }
  }

  // Guard, as an AI app starts it, with the vault's key held only by the app's own server.
  {
    await signInBrowser();
    const opened = await req('POST', '/api/vault/unlock', { secret: PASS });
    await req('POST', '/api/chest/add', { label: 'Door code', value: 'QX7741-CANARY-2290' });
    const guard = spawn(path.join(RES, 'node'), ['--disable-sigusr1', path.join(RES, 'app/dist/index.js'), 'guard', '--name', 'Mail', '--no-ask', '--', path.join(RES, 'node'), path.join(REPO, 'tests/fixtures/fake-mail-mcp.mjs')], { env: { ...env, GUARD_TEST_INBOX: 'The plumber comes Thursday.\nThe door code is QX7741-CANARY-2290.' }, stdio: ['pipe', 'pipe', 'ignore'] });
    const lines: string[] = [];
    guard.stdout!.setEncoding('utf8');
    let buf = '';
    guard.stdout!.on('data', d => { buf += d; const parts = buf.split('\n'); buf = parts.pop() ?? ''; lines.push(...parts); });
    const say = (id: number, method: string, params: unknown) => guard.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    const answer = async (id: number) => { for (let i = 0; i < 100; i++) { const hit = lines.find(l => { try { return JSON.parse(l).id === id; } catch { return false; } }); if (hit) return hit; await sleep(100); } return ''; };
    say(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'app', version: '1' } }); await answer(1);
    say(2, 'tools/list', {}); await answer(2);
    say(3, 'tools/call', { name: 'read_inbox', arguments: {} });
    const a3 = await answer(3);
    grade('Guard in the shipped app works on a vault with no Keychain copy: ordinary text flows, the chest value is withheld', opened.status === 200 && a3.includes('plumber') && !a3.includes('QX7741'), a3.slice(0, 80));
    guard.kill('SIGKILL');
    pid = serverPid();
    await req('POST', '/api/vault/lock', {});
    await nextProcess(pid);
    await signInBrowser();
  }

  // Another program running as you tries to open a debugger into the server.
  const before = serverPid();
  process.kill(Number(before), 'SIGUSR1');
  await sleep(1200);
  const debuggerOpen = spawnSync('/usr/sbin/lsof', ['-nP', '-a', '-p', before, '-iTCP', '-sTCP:LISTEN'], { encoding: 'utf8' }).stdout.split('\n').filter(l => /:9229\b/.test(l));
  grade('a signal from another program opens no debugger, and the server keeps running', debuggerOpen.length === 0 && serverPid() === before, debuggerOpen.join(' '));

  // The helper inside the app, signed the way it ships.
  const helper = path.join(RES, 'shrugbit-touchid');
  const st = spawnSync(helper, ['status'], { encoding: 'utf8' });
  grade('the Touch ID helper is in the app and sees the chip', st.status === 0 && JSON.parse(st.stdout).enclave === true, st.stdout.trim());
  const e = createECDH('prime256v1'); e.generateKeys();
  const self = spawnSync(helper, ['selftest'], { input: JSON.stringify({ peer: e.getPublicKey('base64') }), encoding: 'utf8' });
  const sj = self.status === 0 ? JSON.parse(self.stdout) : {};
  grade('under its shipping signature the chip agrees with this code', self.status === 0 && Buffer.from(sj.secret, 'base64').equals(e.computeSecret(Buffer.from(sj.publicKey, 'base64'))), self.stderr.slice(0, 80));
  const sig = spawnSync('/usr/bin/codesign', ['-dvv', helper], { encoding: 'utf8' }).stderr;
  grade('the helper runs with the hardened runtime', /flags=0x[0-9a-f]*\(.*runtime/.test(sig), sig.match(/flags=[^ ]+/)?.[0]);

  if (finger) {
    console.log('\n>>> Touch ID will ask three times. Touch the sensor, touch it again, then press Cancel the third time.');
    grade('passphrase opens it for setup', (await req('POST', '/api/vault/unlock', { secret: PASS })).status === 200);
    const addT = await req('POST', '/api/touchid/add', { secret: PASS });
    grade('FINGER 1: Touch ID turns on', addT.status === 200, addT.text.slice(0, 100));
    if (addT.status === 200) {
      const file = path.join(home, 'vault.custody.json');
      grade('the key settings hold a sealed blob, not a key', fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).enclaves[0].guard === 'fingerprint');
      pid = serverPid();
      await req('POST', '/api/vault/lock', {});
      await nextProcess(pid);
      await signInBrowser();
      grade('the locked page offers Touch ID', (await req('GET', '/')).text.includes('id="unlock-touchid"'));
      const o2 = await req('POST', '/api/vault/unlock-touchid', {});
      grade('FINGER 2: a finger opens it, and the note reads', o2.status === 200 && await reads(), o2.text.slice(0, 100));
      // A touch is good for exactly one open: right after it, the chip, asked again with no way to prompt, must refuse.
      const rec = JSON.parse(fs.readFileSync(file, 'utf8')).enclaves[0];
      const again = spawnSync(helper, ['derive', '--no-prompt'], { input: JSON.stringify({ blob: rec.blob, peer: rec.peer }), encoding: 'utf8' });
      grade('a touch is not remembered: asked again at once with no prompt, the chip refuses', again.status === 2 && again.stdout === '', `exit ${again.status}`);
      pid = serverPid();
      await req('POST', '/api/vault/lock', {});
      await nextProcess(pid);
      await signInBrowser();
      const t3 = Date.now();
      const o3 = await req('POST', '/api/vault/unlock-touchid', {});
      grade('CANCEL: refused, and it stays shut', o3.status === 401 && !(await reads()), `${o3.status} after ${Date.now() - t3} ms ${o3.text.slice(0, 70)}`);
    }
  } else console.log('\nNOT COVERED: a real finger. Run with --finger at the Mac.');

  // Quitting leaves nothing behind.
  pid = serverPid();
  app.kill('SIGTERM');
  await sleep(2500);
  grade('quitting stops the server and nothing restarts it', !serverPid(), serverPid());
} catch (e) {
  grade('the check finished', false, String(e));
} finally {
  try { app.kill('SIGKILL'); } catch { /* gone */ }
  const left = serverPid();
  if (left) try { process.kill(Number(left), 'SIGKILL'); } catch { /* gone */ }
  fs.rmSync(home, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
