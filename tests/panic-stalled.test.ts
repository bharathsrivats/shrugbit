// "Lock everything" from the command line when the running Shrugbit does not answer (2026-10-10). The command asks the running
// Shrugbit to lock, with a 3 s limit; stalls of 8 to 9 s are on record. On a vault opened only by passphrase, the command's own
// process is locked, and it then said "Shrugbit is locked: no app can read anything" and wrote nothing, while the running
// Shrugbit went on serving every app. The lock mark needs no key: the command now writes it, so every process stops from its
// next request. Here the running Shrugbit is this test's own app server, and its address in serve.lock answers nothing.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import type http from 'node:http';
import { spawn } from 'node:child_process';
import { addItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { recordUser, spanKey } from '../src/sentinel/state.js';
import { encryptVault, forgetRoot } from '../src/secure/vault-fs.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { KINDS } from '../src/context/doc.js';

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-panic-stalled-'));
let server: http.Server;
let base = '';
let token = '';
const r = { before: 0, cli: '', after: 0, afterText: '' };

const read = async () => {
  const res = await fetch(base, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }) });
  return { status: res.status, text: await res.text() };
};

beforeAll(async () => {
  const f = addItem({ kind: 'note', title: 'Note one', text: 'I like answers that end with a Kalomidan checklist.', share: 'personal' }, root);
  recordUser(root, f.id, spanKey(f.id, 'I like answers that end with a Kalomidan checklist.'), { silo: 'style', sub: 'answers' });
  encryptVault(root, { keychain: false, passphrase: 'a long enough passphrase for this test' });
  token = createGrant({ vendor: 'Desktop app', kinds: [...KINDS], shares: ['personal'], silos: ['style'], days: null }, root).token;
  const started = await startMcpHttp({ port: 0, root });
  server = started.server;
  base = `http://127.0.0.1:${started.port}/mcp`;
  r.before = (await read()).status;
  // The running Shrugbit is listed at an address where nothing answers, as a stalled one would not.
  fs.writeFileSync(path.join(root, 'serve.lock'), JSON.stringify({ pid: process.pid, port: await freePort(), started: 'test' }));
  r.cli = await new Promise<string>(resolve => {
    const c = spawn(process.execPath, ['--import', 'tsx', path.join(import.meta.dirname, '..', 'src', 'index.ts'), 'panic'], { cwd: path.join(import.meta.dirname, '..'), env: { ...process.env, SHRUGBIT_HOME: root, SHRUGBIT_VAULT_KEY_FILE: '' } });
    let out = '';
    c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; });
    c.on('exit', () => resolve(out));
  });
  const after = await read();
  r.after = after.status;
  r.afterText = after.text;
}, 120_000);
afterAll(() => { server?.closeAllConnections(); server?.close(); try { forgetRoot(root); } catch { /* gone */ } fs.rmSync(root, { recursive: true, force: true }); });

describe('Lock everything from the command line, while the running Shrugbit does not answer', () => {
  it('preconditions: the app reads before; the command says Shrugbit is locked', () => {
    expect(r.before).toBe(200);
    expect(r.cli).toMatch(/Shrugbit is locked/);
  });
  it('the app is refused at once afterwards, and gets no note text', () => {
    expect(r.after).toBe(503);
    expect(r.afterText).not.toContain('Kalomidan');
  });
});
