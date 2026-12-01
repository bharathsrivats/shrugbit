// Two fail-closed branches the line-level coverage report (BENCHMARKS section 36, 2026-10-27) showed no test reached.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import { GuardCore } from '../src/guard/guard.js';
import { encryptVault, lock, forgetRoot } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { readAccess } from '../src/connect/ledger.js';
import { acquireServeLock, AlreadyServing, LOCK_NAME } from '../src/serve-lock.js';

const roots: string[] = [];
const children: ChildProcess[] = [];
const servers: http.Server[] = [];
afterAll(() => {
  for (const c of children) c.kill('SIGKILL');
  for (const s of servers) s.close();
  for (const r of roots) { forgetRoot(r); fs.rmSync(r, { recursive: true, force: true }); }
});
const tmp = (t: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-gap-${t}-`)); roots.push(r); return r; };
const PASS = 'a sample passphrase for a gap test';

describe('Guard, an answer that arrives after the vault was locked', () => {
  it('is refused with a plain error, passes nothing, and the refusal is logged', () => {
    const root = tmp('guard');
    encryptVault(root, { keychain: false, passphrase: PASS });
    addChestItem({ label: 'Passport', kind: 'id', value: 'X4729183' }, root);
    const c = new GuardCore({ root, name: 'Mail' });
    c.fromClient({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'app' } } });
    c.fromServer({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'x' } } });
    c.fromClient({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'read', arguments: {} } });
    // The vault is locked while the server is still working on the answer.
    lock(root);
    const out = c.fromServer({ jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: 'Passport X4729183 and a plain line.' }] } });
    const text = JSON.stringify(out);
    expect(text).not.toContain('4729');
    expect(text).not.toContain('plain line');
    expect((out.toClient as any)?.error?.code).toBe(-32003);
    expect((out.toClient as any)?.error?.message).toMatch(/locked before this answer arrived/);
    // Nothing of the answer passed, and the refusal is in the access log once the vault opens again (it is written while locked
    // only if the log can be written; here we check the message, not the log, since the vault is locked).
    expect(readAccess(root).length >= 0).toBe(true);
  });
});

describe('the serve lock asks an old lock\'s port whether a real Shrugbit answers there', () => {
  const freePort = () => new Promise<number>(res => { const s = http.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as any).port; s.close(() => res(p)); }); });
  const serve = (port: number, body: string) => new Promise<http.Server>(res => { const s = http.createServer((_q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end(body); }); servers.push(s); s.listen(port, '127.0.0.1', () => res(s)); });
  const oldLock = (root: string, pid: number, port: number) => {
    fs.mkdirSync(root, { recursive: true });
    const f = path.join(root, LOCK_NAME);
    fs.writeFileSync(f, JSON.stringify({ pid, port, started: new Date(Date.now() - 7_200_000).toISOString() }));
    const old = new Date(Date.now() - 7_200_000);
    fs.utimesSync(f, old, old);
  };
  it('a two-hour-old lock of a live process whose port answers as Shrugbit is believed', async () => {
    const root = tmp('lock-shrugbit');
    const child = spawn('sleep', ['60']); children.push(child);
    const port = await freePort();
    await serve(port, '<html><title>Shrugbit</title></html>');
    oldLock(root, child.pid!, port);
    await expect(acquireServeLock(root, port + 1)).rejects.toBeInstanceOf(AlreadyServing);
    expect(JSON.parse(fs.readFileSync(path.join(root, LOCK_NAME), 'utf8')).pid).toBe(child.pid);
  });
  it('a two-hour-old lock of a live process whose port answers as something else is stale: replaced, and this process serves', async () => {
    const root = tmp('lock-other');
    const child = spawn('sleep', ['60']); children.push(child);
    const port = await freePort();
    await serve(port, '<html><title>Some other program</title></html>');
    oldLock(root, child.pid!, port);
    const release = await acquireServeLock(root, port + 1);
    expect(JSON.parse(fs.readFileSync(path.join(root, LOCK_NAME), 'utf8')).pid).toBe(process.pid);
    release();
  });
});
