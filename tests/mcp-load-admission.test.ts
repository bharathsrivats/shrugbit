// Load and Host on the apps' port.
// One app with one valid key sent 550 get_context calls at once (inside its 600 an hour). Every call's work ran on the same event loop as
// the person's page without a pause, so the page and /healthz waited 8 to 13 s, and some calls were never answered. Here a health answer
// served by the same process is timed while one key's burst runs: it must answer in under 2 s every time, every burst call must be answered
// or refused in words within 20 s, an answered call must hold exactly what the same call holds alone, and another app's single call made
// during the burst must be answered (not refused) promptly. (An empty Host is refused too: the raw request with none at all, below.)
// The apps' port served a request with any Host. A Host it does not answer at is now refused with 421, as on the page's port.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { createGrant } from '../src/connect/grants.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';

const MARK = 'Zephyr oolong tea is my favourite hot drink MKLOADA1.';
const HIDDEN = 'My cardiology follow-up is in March MKLOADH7.';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-load-admission-'));
const root = path.join(dir, 'vault');
let mcp: http.Server;
let port = 0;
let health: http.Server;
let healthPort = 0;
let tokenA = '';
let tokenB = '';

beforeAll(async () => {
  resetRateLimits();
  addItem({ kind: 'note', text: MARK, share: 'personal' }, root);
  addItem({ kind: 'note', text: HIDDEN, share: 'personal' }, root);
  const topics = ['running shoes', 'garden irrigation', 'sourdough starter', 'jazz records', 'trail maps', 'bike repair', 'watercolor'];
  for (let i = 0; i < 400; i++) addItem({ kind: 'note', text: `Load note ${i} about ${topics[i % topics.length]} and weekend plans number ${i}.`, share: 'personal' }, root);
  for (const an of analyzeVault(root)) for (const s of an.spans) {
    if (s.text === MARK) recordUser(root, an.file.id, s.key, { silo: 'interests' });
    if (s.text === HIDDEN) recordUser(root, an.file.id, s.key, { silo: 'health' });
  }
  // Sealed, as a person's vault is (W5 ran on one): each call then also opens and seals what it reads and logs.
  encryptVault(root, { keychain: false, passphrase: 'heron-lantern-basalt-orchid-42' });
  tokenA = createGrant({ vendor: 'Burst app', kinds: ['note', 'about'], shares: ['personal'], silos: ['interests'] }, root).token;
  tokenB = createGrant({ vendor: 'Quiet app', kinds: ['note', 'about'], shares: ['personal'], silos: ['interests'] }, root).token;
  const s = await startMcpHttp({ port: 0, root });
  mcp = s.server; port = s.port;
  // The person's page shares this event loop in `shrugbit serve`; a server answering at once stands in for its /healthz.
  health = http.createServer((_q, r) => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end('{"status":"ok"}'); });
  await new Promise<void>(r => health.listen(0, '127.0.0.1', () => r()));
  healthPort = (health.address() as AddressInfo).port;
}, 120_000);
afterAll(() => { mcp?.closeAllConnections(); mcp?.close(); health?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const agent = new http.Agent({ keepAlive: false, maxSockets: Infinity });
function call(token: string, id: number, hostHeader?: string): Promise<{ status: number; body: string; ms: number }> {
  const t = Date.now();
  const body = JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'get_context', arguments: {} } });
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/mcp', agent, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(hostHeader ? { Host: hostHeader } : {}) } }, res => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', d => { b += d; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: b, ms: Date.now() - t }));
    });
    r.on('error', reject);
    r.end(body);
  });
}
const textOf = (body: string): string | null => { try { return (JSON.parse(body) as { result?: { content?: Array<{ text: string }> } }).result?.content?.[0]?.text ?? null; } catch { return null; } };

/**
 * The burst comes from another process, as an app's does: a client in this process shares the server's event loop and sends its
 * requests one at a time, so nothing would queue. Prints one line per call: its status, its time, what kind of answer, and the sha256
 * of an answered context's text.
 */
const BURST_CHILD = `
const [port, token, n, mode] = process.argv.slice(1);
const { createHash } = await import('node:crypto');
const one = async i => { const t = Date.now(); try {
  const r = await fetch('http://127.0.0.1:' + port + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ jsonrpc: '2.0', id: 100 + i, method: 'tools/call', params: { name: 'get_context', arguments: {} } }) });
  const b = await r.text(); let text = null; try { text = JSON.parse(b).result?.content?.[0]?.text ?? null; } catch {}
  return { status: r.status, ms: Date.now() - t, busy: b.includes('Shrugbit is busy, so nothing was shared. Try again in a moment.'), marks: /MKLOAD/.test(b) && text === null, sha: text === null ? null : createHash('sha256').update(text).digest('hex') };
} catch (e) { return { status: 0, ms: Date.now() - t, error: String(e.cause?.code ?? e.message) }; } };
if (mode === 'one-by-one') { await new Promise(r => setTimeout(r, 300)); const out = []; for (let i = 0; i < Number(n); i++) out.push(await one(i)); console.log(JSON.stringify(out)); }
else console.log(JSON.stringify(await Promise.all(Array.from({ length: Number(n) }, (_, i) => one(i)))));
`;
type BurstCall = { status: number; ms: number; busy?: boolean; marks?: boolean; sha?: string | null; error?: string };
function burstFromAnotherProcess(n: number, token = tokenA, mode = 'all-at-once'): { done: Promise<BurstCall[]>; started: Promise<void> } {
  const child = spawn(process.execPath, ['--input-type=module', '-e', BURST_CHILD, String(port), token, String(n), mode], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', d => { out += d; });
  return {
    started: new Promise(r => child.once('spawn', () => r())),
    done: new Promise((resolve, reject) => { child.on('error', reject); child.on('close', () => { try { resolve(JSON.parse(out) as BurstCall[]); } catch (e) { reject(new Error(`burst output: ${out.slice(0, 300)}`, { cause: e })); } }); }),
  };
}

describe('one app sends 550 get_context calls at once (W5 F1)', () => {
  it('the health answer stays under 2 s, every call is answered or refused in words within 20 s, answers are unchanged', async () => {
    const solo = await call(tokenA, 1);
    const alone = textOf(solo.body);
    expect(alone, solo.body.slice(0, 200)).toContain('MKLOADA1');
    expect(alone).not.toContain('MKLOADH7');
    const aloneSha = createHash('sha256').update(alone!).digest('hex');
    // The other app's own context alone (it names its reader, so it differs from the burst app's).
    const otherAlone = textOf((await call(tokenB, 1)).body);
    expect(otherAlone).toContain('MKLOADA1');
    const otherSha = createHash('sha256').update(otherAlone!).digest('hex');

    const probes: number[] = [];
    let probing = true;
    const burst = burstFromAnotherProcess(550);
    await burst.started;
    const probe = (async () => {
      while (probing) {
        const t = Date.now();
        await new Promise<void>(res => http.get({ host: '127.0.0.1', port: healthPort, path: '/healthz', agent }, r => { r.resume(); r.on('end', () => res()); }).on('error', () => res()));
        probes.push(Date.now() - t);
        await new Promise(r => setTimeout(r, 50));
      }
    })();
    // Another app (its own process too) makes five calls one by one while the burst runs: answered, not refused, and soon.
    const other = burstFromAnotherProcess(5, tokenB, 'one-by-one');
    const results = await burst.done;
    const quiet = await other.done;
    probing = false;
    await probe;

    expect(probes.length).toBeGreaterThan(5);
    expect(Math.max(...probes), `health probes (ms): ${probes.join(',')}`).toBeLessThan(2000);
    expect(quiet).toHaveLength(5);
    // Not yet under 2 s: the bound here holds the gain, and.md carries the rest as open.
    for (const q of quiet) { expect(q.sha, JSON.stringify(q)).toBe(otherSha); expect(q.ms, `the other app waited ${q.ms} ms`).toBeLessThan(5000); }
    expect(results).toHaveLength(550);
    let answered = 0;
    for (const r of results) {
      expect(r.error, JSON.stringify(r)).toBeUndefined();
      expect(r.ms).toBeLessThan(20_000);
      if (r.sha) { answered++; expect(r.sha, 'an answered call holds exactly what the same call holds alone').toBe(aloneSha); continue; }
      // Refused: in words, with nothing from the vault.
      expect(r.status).toBe(503);
      expect(r.busy).toBe(true);
      expect(r.marks).toBe(false);
    }
    expect(answered).toBeGreaterThan(0);
  }, 120_000);
});

describe('the apps\' port answers only at its own Host', () => {
  it('refuses a foreign Host with 421 even with a valid key, and answers its own', async () => {
    for (const h of ['evil.example', `evil.example:${port}`, `localhost.:${port}`, `127.0.0.1:${port + 1}`, `[::1]:${port + 1}`]) {
      const r = await call(tokenA, 3, h);
      expect(r.status, `Host "${h}"`).toBe(421);
      expect(r.body).not.toContain('MKLOAD');
    }
    for (const h of [`127.0.0.1:${port}`, `localhost:${port}`, `LOCALHOST:${port}`]) {
      const r = await call(tokenA, 4, h);
      expect(r.status, `Host "${h}"`).toBe(200);
      expect(textOf(r.body)).toContain('MKLOADA1');
    }
  }, 60_000);
  it('refuses a request with no Host at all', async () => {
    const out = await new Promise<string>((resolve, reject) => {
      const s = net.connect(port, '127.0.0.1', () => s.end(`POST /mcp HTTP/1.0\r\nAuthorization: Bearer ${tokenA}\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}`));
      let b = '';
      s.on('data', d => { b += d; });
      s.on('end', () => resolve(b));
      s.on('error', reject);
    });
    expect(out.split('\r\n')[0]).toMatch(/^HTTP\/1\.[01] 421 /);
  });
});
