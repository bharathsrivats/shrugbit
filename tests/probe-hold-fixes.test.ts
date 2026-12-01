// Review R1 fixes to the enumeration alarm (src/connect/probe.ts): a lost or replaced vault secret must not switch the hold off (P1-4), a
// damaged count file must be clearable by the person (P2-1), the cap on templates must not reset a count (P1-3), and a nonce word must not
// defeat the count (P1-2). Every test goes through the real read path (handleMcp) or the Guard page's own server.
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { encryptVault, readText, writeText } from '../src/secure/vault-fs.js';
import { createGrant, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { SILOS } from '../src/context/silo.js';
import { PROBE_K, GRANT_K, DATED_K, countRead, countable, probeHolds, allowProbeQuestion, releaseProbeHold } from '../src/connect/probe.js';
import { createUiServer } from '../src/server.js';
import { letBrowserIn } from './helpers/own-host-open.js';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const PASS = 'probe fixes passphrase, long enough';
let fake: FakeOllama; const roots: string[] = []; const servers: http.Server[] = [];
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
beforeAll(async () => { fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']); process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
afterAll(async () => { await fake?.close(); if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl; for (const s of servers) s.close(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const four = (i: number) => String(i).padStart(4, '0');
type Res = { result?: { content?: Array<{ text: string }>; isError?: boolean } };
const isHeld = (r: Res) => r.result?.isError === true && r.result?.content?.[0]?.text === 'Not available.';

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-probe-fix-')); roots.push(root);
  addItem({ kind: 'note', text: 'The user keeps bees and likes Helix.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: PASS });
  setOnDeviceAnswers(true, root); // the ask tool is offered only while the setting is on
  const mk = (v: string): Grant => createGrant({ vendor: v, kinds: [...KINDS], shares: ['personal'], silos: [...SILOS], allowAnswers: true }, root).grant;
  const a = mk('Prober'); const b = mk('Bystander');
  const rpc = (g: Grant, name: string, args: Record<string, unknown>, mcp: typeof handleMcp = handleMcp, reset: () => void = resetRateLimits) => { reset(); return mcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: g, surface: 'mcp-stdio' }) as Promise<Res>; };
  const search = (g: Grant, q: string) => rpc(g, 'search', { query: q });
  return { root, a, b, rpc, search };
}
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
function raw(port: number, method: string, p: string, headers: Record<string, string>, body?: unknown): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { Host: `localhost:${port}`, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(data)) } : {}), ...headers } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
async function boot(root: string) {
  const port = await freePort();
  const server = createUiServer({ port, mcpPort: port + 1, root, localAuth: true });
  servers.push(server); await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  const origin = `http://localhost:${port}`;
  const cookie = await letBrowserIn(port, root, '/guard'); // own host only (G4-1); plain localhost gets no cookie
  const get = (p: string) => raw(port, 'GET', p, { Cookie: cookie, Accept: 'text/html', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'none' });
  // The Guard page's loosening routes take the owner (control 282, 2026-11-28): the vault passphrase goes with the call, as the page sends
  // it. Pass null for a request with the session cookie alone, which is refused (400, nothing changes).
  const withSecret = (b: unknown, secret: string | null) => secret === null ? b : { ...(b as object), secret };
  const post = (b: unknown, secret: string | null = PASS) => raw(port, 'POST', '/api/guard/release-probe', { Cookie: cookie, Origin: origin, 'Sec-Fetch-Site': 'same-origin' }, withSecret(b, secret));
  const postTo = (p: string, b: unknown, secret: string | null = PASS) => raw(port, 'POST', p, { Cookie: cookie, Origin: origin, 'Sec-Fetch-Site': 'same-origin' }, withSecret(b, secret));
  return { get, post, postTo, port, origin };
}
afterEach(async () => { const s = servers.pop(); await new Promise<void>(r => s ? s.close(() => r()) : r()); });

describe('P1-4: a lost or replaced vault secret does not switch the hold off', () => {
  it('a hold made, the secret lost, the process restarted: the digit reads are still held, the page says why, and only the person\'s click starts the count again', async () => {
    const v = setup();
    for (let i = 0; i <= PROBE_K; i++) await v.search(v.a, `Is my PIN ${four(i)}?`);
    expect(probeHolds(v.root).length).toBe(1);
    // Restart with the secret gone (the vault makes a new one, so every name and code changes).
    vi.resetModules();
    const vfs = await import('../src/secure/vault-fs.js');
    expect(vfs.unlock(v.root, PASS)).toBeTruthy();
    vfs.remove(path.join(v.root, 'sentinel', 'vault-secret'));
    const mcp = await import('../src/connect/mcp.js');
    const probe = await import('../src/connect/probe.js');
    const rpc = (g: Grant, q: string) => v.rpc(g, 'search', { query: q }, mcp.handleMcp, mcp.resetRateLimits);
    // The held question stays held, and so does every digit read of every app, until the person says otherwise.
    expect(isHeld(await rpc(v.a, 'Is my PIN 7777?'))).toBe(true);
    expect(isHeld(await rpc(v.b, 'Is my room 12345?'))).toBe(true);
    // A read with no number is not touched.
    expect(isHeld(await rpc(v.a, 'bees'))).toBe(false);
    const rows = probe.probeHolds(v.root);
    expect(rows.map(r => r.kind)).toEqual(['secret']);
    expect(probe.knownProbeHold(v.root, '*', 'secret')).toBe(true);
    // The person's release removes the counts made under the lost secret, is logged, and the count starts again.
    probe.releaseProbeHold(v.root, '*', 'secret');
    expect(probe.probeHolds(v.root)).toEqual([]);
    expect(readChain<{ code: string }>(sentinelPaths(v.root).egress).entries.filter(e => e.type === 'probe-release').map(e => e.data.code)).toEqual(['secret']);
    expect(isHeld(await rpc(v.a, 'Is my PIN 7777?'))).toBe(false);
    expect(isHeld(await rpc(v.b, 'Is my room 12345?'))).toBe(false);
  }, 180_000);

  it('the same on the Guard page: the secret row is shown with its button, and the button clears it', async () => {
    const v = setup();
    for (let i = 0; i <= PROBE_K; i++) await v.search(v.a, `Is my PIN ${four(i)}?`);
    // Another secret in the vault, as a damaged or replaced file would make: the codes in the file no longer match.
    const files = fs.readdirSync(path.join(v.root, 'guard')).filter(n => /^probe-[0-9a-f]{32}\.json$/.test(n));
    expect(files.length).toBe(1);
    const f = path.join(v.root, 'guard', files[0]);
    const j = JSON.parse(readText(f)); j.chk = 'not-this-secret-0000000000';
    writeText(f, JSON.stringify(j));
    const page = await boot(v.root);
    const html = (await page.get('/guard')).text;
    expect(html).toContain('lost or replaced');
    expect(html).toContain('data-code="secret"');
    expect(isHeld(await v.search(v.b, 'Is my room 12345?'))).toBe(true);
    expect((await page.post({ grant: '*', code: 'secret' }, null)).status).toBe(400);   // the session cookie alone is refused: nothing changes
    expect(probeHolds(v.root).length).toBeGreaterThan(0);
    expect((await page.post({ grant: '*', code: 'secret' })).status).toBe(200);
    expect(probeHolds(v.root)).toEqual([]);
    expect(isHeld(await v.search(v.b, 'Is my room 12345?'))).toBe(false);
  }, 180_000);
});

describe('P2-1: the person can clear a damaged count file', () => {
  it('listed on the page as damaged, its app\'s digit reads held, removable by the button (and by no other name)', async () => {
    const v = setup();
    await v.search(v.a, 'Is my PIN 1111?');
    const files = fs.readdirSync(path.join(v.root, 'guard')).filter(n => /^probe-[0-9a-f]{32}\.json$/.test(n));
    writeText(path.join(v.root, 'guard', files[0]), '{ torn');
    expect(isHeld(await v.search(v.a, 'Is my PIN 2222?'))).toBe(true);
    const page = await boot(v.root);
    const html = (await page.get('/guard')).text;
    expect(html).toContain('a count file is damaged');
    expect(html).toContain(`data-code="${encodeURIComponent(`file:${files[0]}`)}"`);
    expect((await page.post({ grant: '*', code: `file:${files[0]}` }, null)).status).toBe(400);   // the session cookie alone is refused: nothing changes
    expect(probeHolds(v.root).length).toBeGreaterThan(0);
    expect((await page.post({ grant: '*', code: 'file:../../sentinel/vault-secret' })).status).toBe(404);
    expect((await page.post({ grant: '*', code: 'file:probe-00000000000000000000000000000000.json' })).status).toBe(404);
    expect((await page.post({ grant: '*', code: `file:${files[0]}` })).status).toBe(200);
    expect(probeHolds(v.root)).toEqual([]);
    expect(isHeld(await v.search(v.a, 'Is my PIN 2222?'))).toBe(false);
  }, 180_000);
});

void countRead;

describe('P1-3: the cap on templates is not a reset button', () => {
  const fresh = () => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-probe-cap-')); roots.push(root); encryptVault(root, { keychain: false, passphrase: PASS }); return root; };
  const junk = (i: number) => `topic ${'abcdefghijklmnopqrstuvwxyz'[i % 26]}${'abcdefghijklmnopqrstuvwxyz'[Math.floor(i / 26) % 26]}${'abcdefghijklmnopqrstuvwxyz'[Math.floor(i / 676)]} room 7`;
  it('59 fillings, then 201 other templates spread over hours (under the churn allowance), then 2 more fillings: held at the 61st', () => {
    const root = fresh(); const t0 = Date.now();
    for (let i = 0; i < PROBE_K - 1; i++) expect(countRead(root, 'g', `Is my PIN ${four(i)}?`, t0 + i * 1000).held).toBe(false);
    for (let i = 0; i < 201; i++) countRead(root, 'g', junk(i), t0 + 120_000 + i * 60_000);   // one a minute: 60 an hour
    const t1 = t0 + 120_000 + 201 * 60_000;
    expect(countRead(root, 'g', `Is my PIN ${four(5000)}?`, t1).held).toBe(false);   // the 60th
    expect(countRead(root, 'g', `Is my PIN ${four(5001)}?`, t1 + 1000).held).toBe(true);   // the 61st: the count was kept
  });
  it('repeated again and again, the count still reaches the hold (before: 295 fillings, 0 held)', () => {
    const root = fresh(); const t0 = Date.now(); let held = 0, sent = 0, t = t0;
    for (let round = 0; round < 6 && !held; round++) {
      for (let i = 0; i < 59 && !held; i++) { sent++; if (countRead(root, 'g', `Is my PIN ${four(round * 100 + i)}?`, t += 1000).held) held = sent; }
      for (let i = 0; i < 201 && !held; i++) countRead(root, 'g', junk(round * 300 + i), t += 60_000);
    }
    expect(held).toBeGreaterThan(0);
    expect(held).toBeLessThanOrEqual(PROBE_K + 5);
  });
  it('starting many templates in an hour holds the grant\'s digit reads (and only that grant\'s), and the person can release it', () => {
    const root = fresh(); const t0 = Date.now();
    for (let i = 0; i < PROBE_K - 1; i++) countRead(root, 'g', `Is my PIN ${four(i)}?`, t0 + i);
    for (let i = 0; i < 320; i++) countRead(root, 'g', junk(i), t0 + 1000 + i * 2000);   // 320 in 11 minutes
    expect(countRead(root, 'g', `Is my PIN ${four(9000)}?`, t0 + 900_000).held).toBe(true);
    expect(countRead(root, 'g', 'anything 123', t0 + 900_001).held).toBe(true);
    expect(countRead(root, 'other', `Is my PIN ${four(9000)}?`, t0 + 900_002).held).toBe(false);
    expect(probeHolds(root).some(h => h.all && h.grant === 'g')).toBe(true);
  });
});

const nonce = (i: number) => `w${String.fromCharCode(97 + (i % 26), 97 + (Math.floor(i / 26) % 26), 97 + (Math.floor(i / 676) % 26), 97 + (Math.floor(i / 17576) % 26))}`;

describe('P1-2: a changed word or layout does not start a new count', () => {
  const fresh = () => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-probe-grant-')); roots.push(root); encryptVault(root, { keychain: false, passphrase: PASS }); return root; };
  it('every PIN with a different appended word (before: 10,000 reads, 0 held) is held at the grant\'s allowance', () => {
    const root = fresh(); let at = 0; const t0 = Date.now();
    for (let i = 0; i < 400 && !at; i++) if (countRead(root, 'g', `Is my PIN ${four(i * 7919 % 10000)}? ref ${nonce(i)}`, t0 + i * 20_000).held) at = i + 1;
    // Years (1900 to 2100) are not counted, so a few of the PINs in the stream are free: the hold comes at the allowance plus those.
    expect(at).toBeGreaterThanOrEqual(GRANT_K + 1);
    expect(at).toBeLessThanOrEqual(GRANT_K + 1 + 8);
    expect(countRead(root, 'g', 'Is my PIN 0001? ref again').held).toBe(true);   // held for good, the old PIN too
    expect(countRead(root, 'other', `Is my PIN 5555? ref ${nonce(1)}`).held).toBe(false);   // another app is not
  });
  it('the same through search and ask (the real read path), and a read with no number still answers', async () => {
    const v = setup();
    for (let i = 0; i <= GRANT_K + 12; i++) await v.rpc(v.a, i % 2 ? 'ask' : 'search', i % 2 ? { question: `Is my PIN ${four(i * 31)}? ref ${nonce(i)}` } : { query: `Is my PIN ${four(i * 31)}? ref ${nonce(i)}` });
    expect(probeHolds(v.root).map(h => h.kind)).toEqual(['grant']);
    expect(isHeld(await v.search(v.a, 'Is my PIN 0042? ref zz'))).toBe(true);
    expect(isHeld(await v.search(v.a, 'bees'))).toBe(false);
    expect(isHeld(await v.search(v.b, 'Is my PIN 0042? ref zz'))).toBe(false);
  }, 180_000);
  it('digits written as 4 8 2 1, 48-21 or 4.8.2.1, with a new word each time, are the same number', () => {
    const root = fresh(); let at = 0; const t0 = Date.now();
    const layouts = [(d: string) => d, (d: string) => d.split('').join(' '), (d: string) => `${d.slice(0, 2)}-${d.slice(2)}`, (d: string) => d.split('').join('.')];
    for (let i = 0; i < 400 && !at; i++) if (countRead(root, 'g', `Is my PIN ${layouts[i % 4](four(i * 7907 % 10000))}? ref ${nonce(i)}`, t0 + i * 20_000).held) at = i + 1;
    expect(at).toBeGreaterThanOrEqual(GRANT_K + 1);
    expect(at).toBeLessThanOrEqual(GRANT_K + 1 + 8);
    expect(countable('is my pin 4 8 2 1').nums).toEqual(['4821']);
    expect(countable('is my pin 48-21').nums).toEqual(['4821']);
  });
  it('dates, times and years are not counted with the numbers (a calendar app is not held), and are counted apart against a higher limit', () => {
    const root = fresh(); const t0 = Date.now();
    expect(countable('meeting on 2026-11-18 at 14:30 in 2027')).toEqual({ nums: [], dated: ['20261118', '1430'] });
    expect(countable('what happened on march 14, 2023').nums).toEqual([]);
    for (let i = 0; i < GRANT_K + 60; i++) expect(countRead(root, 'g', `agenda ${nonce(i)} for 2026-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')} at ${String(i % 24).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`, t0 + i * 20_000).held).toBe(false);
    // ... but written as times only, "12:34" is also a PIN: past the dated allowance the grant is held.
    let at = 0;
    for (let i = 0; i < 2400 && !at; i++) if (countRead(root, 'h', `slot ${nonce(i)} at ${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`, t0 + 10_000_000 + i * 20_000).held) at = i + 1;
    expect(at).toBe(DATED_K + 1);
  });
  it('the person can release a grant held for trying many numbers, and the count starts again', async () => {
    const v = setup();
    for (let i = 0; i <= GRANT_K + 12; i++) countRead(v.root, v.a.id, `Is my PIN ${four(i * 31)}? ref ${nonce(i)}`, Date.now() + i * 20_000);
    const row = probeHolds(v.root).find(h => h.kind === 'grant')!;
    expect(row.code).toBe('grant');
    const page = await boot(v.root);
    expect((await page.get('/guard')).text).toContain('different numbers in 30 days across its questions');
    expect((await page.post({ grant: v.a.id, code: 'grant' }, null)).status).toBe(400);   // the session cookie alone is refused: nothing changes
    expect(probeHolds(v.root).length).toBeGreaterThan(0);
    expect((await page.post({ grant: v.a.id, code: 'grant' })).status).toBe(200);
    expect(probeHolds(v.root)).toEqual([]);
    expect(isHeld(await v.search(v.a, 'Is my PIN 0042? ref zz'))).toBe(false);
  }, 180_000);
});

describe('P2-2: the person can allow a question to carry many numbers', () => {
  it('Allow clears the hold, is logged, and the question is no longer counted for that app (the same question for another app still is)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-probe-allow-')); roots.push(root);
    encryptVault(root, { keychain: false, passphrase: PASS });
    for (let i = 0; i <= PROBE_K; i++) countRead(root, 'a', `Is my PIN ${four(i)}?`);
    const code = probeHolds(root).find(h => !h.kind && !h.all)!.code;
    allowProbeQuestion(root, 'a', code);
    expect(probeHolds(root)).toEqual([]);
    expect(readChain<{ code: string }>(sentinelPaths(root).egress).entries.filter(e => e.type === 'probe-allow').length).toBe(1);
    for (let i = 100; i < 300; i++) expect(countRead(root, 'a', `Is my PIN ${four(i)}?`).held).toBe(false);
    for (let i = 0; i <= PROBE_K; i++) countRead(root, 'b', `Is my PIN ${four(i)}?`);
    expect(probeHolds(root).map(h => h.grant)).toEqual(['b']);
    expect(() => allowProbeQuestion(root, 'a', 'nope')).toThrow();
    void releaseProbeHold;
  });
  it('the page offers the button on a held question; the route allows it only with the browser key, same origin, POST, for a held question of an app', async () => {
    const v = setup();
    for (let i = 0; i <= PROBE_K; i++) await v.search(v.a, `Is my PIN ${four(i)}?`);
    const code = probeHolds(v.root).find(h => !h.kind && !h.all)!.code;
    const page = await boot(v.root);
    const html = (await page.get('/guard')).text;
    expect(html).toContain('data-action="guard-allow-probe"');
    expect(html).toContain('>Allow this question to carry many numbers<');
    expect(html).toContain("handlers['guard-allow-probe']");
    const bare = (headers: Record<string, string>, body: unknown) => raw(page.port, 'POST', '/api/guard/allow-probe', headers, body);
    expect((await bare({ Origin: page.origin }, { grant: v.a.id, code })).status).toBe(401);
    expect((await bare({ Origin: 'http://evil.example' }, { grant: v.a.id, code })).status).toBeGreaterThanOrEqual(401);
    expect((await raw(page.port, 'GET', `/api/guard/allow-probe?grant=${v.a.id}&code=${code}`, {})).status).toBeGreaterThanOrEqual(400);
    expect((await page.postTo('/api/guard/allow-probe', { grant: v.a.id, code }, null)).status).toBe(400);   // the session cookie alone is refused: nothing changes
    expect(probeHolds(v.root).length).toBe(1);
    expect((await page.postTo('/api/guard/allow-probe', { grant: '*', code: 'secret' })).status).toBe(404);
    expect((await page.postTo('/api/guard/allow-probe', { grant: v.b.id, code })).status).toBe(404);
    expect(probeHolds(v.root).length).toBe(1);
    expect((await page.postTo('/api/guard/allow-probe', { grant: v.a.id, code })).status).toBe(200);
    expect(probeHolds(v.root)).toEqual([]);
    for (let i = 100; i < 130; i++) expect(isHeld(await v.search(v.a, `Is my PIN ${four(i)}?`))).toBe(false);
  }, 180_000);
});
