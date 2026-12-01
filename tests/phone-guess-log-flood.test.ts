// While the owner's pairing window is open, a stranger can send wrong pairing codes as fast as the door answers (the door slows
// the comparing, not the answering). Each used to write a line into the sealed access log: 57,600 guesses made 19.6 MB (benchmark,
// 2026-11-18). The log is now bounded per kind of guess, and the first line of each kind is still written at once.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { readAccess } from '../src/connect/ledger.js';
import { Codes, s256 } from '../src/connect/oauth.js';
import { Sessions, TrustedDevices } from '../src/secure/session.js';
import { PhoneMode, markerFile } from '../src/phone/controller.js';
import { createPublicEntry } from '../src/phone/public-entry.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-guess-flood-'));
const PUBLIC = 'https://shrugbit-k3f9q2.tail1234.ts.net';
const CB = 'https://claude.ai/api/mcp/auth_callback';
let entry: http.Server; let port = 0; let clock = 1_800_000_000_000;
const pm = new PhoneMode(root, { tailscale: null, caffeinate: null }) as any;
pm.now = () => clock;

let lastText = '';
const post = (p: string, body: unknown, origin?: string) => new Promise<number>((resolve, reject) => {
  const b = JSON.stringify(body);
  const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { Host: 'shrugbit-k3f9q2.tail1234.ts.net', 'X-Forwarded-For': '203.0.113.7', 'X-Forwarded-Proto': 'https', 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(b)), ...(origin ? { Origin: origin } : {}) } }, res => { let t = ''; res.on('data', c => { t += c; }); res.on('end', () => { lastText = t; resolve(res.statusCode ?? 0); }); });
  r.on('error', reject); r.end(b);
});

beforeAll(async () => {
  const mcp = createMcpHttpServer({ port: 0, root, publicUrl: PUBLIC });
  entry = createPublicEntry({ root, publicUrl: PUBLIC, window: pm.window, mcp, limiter: new Sessions(), devices: new TrustedDevices(`${path.resolve(root)}.phone-devices.json`), codes: new Codes(), probe: () => null, now: () => clock, onEvent: (e: any) => pm.doorEvent(e) });
  await new Promise<void>(r => entry.listen(0, '127.0.0.1', () => r()));
  port = (entry.address() as net.AddressInfo).port;
});
afterAll(() => { entry?.close(); fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(markerFile(root), { force: true }); });

describe('wrong pairing codes while the window is open', () => {
  it('are all refused, but the access log gains only a few lines, and the first guess is recorded', async () => {
    pm.window.open();
    const reg = await new Promise<string>((resolve, reject) => {
      const b = JSON.stringify({ client_name: 'Claude', redirect_uris: [CB] });
      const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/oauth/register', headers: { Host: 'shrugbit-k3f9q2.tail1234.ts.net', 'X-Forwarded-For': '203.0.113.7', 'X-Forwarded-Proto': 'https', 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(b)) } }, res => { let t = ''; res.on('data', c => { t += c; }); res.on('end', () => resolve(JSON.parse(t).client_id)); });
      r.on('error', reject); r.end(b);
    });
    const v = randomBytes(32).toString('base64url');
    const q = { response_type: 'code', client_id: reg, redirect_uri: CB, code_challenge: s256(v), code_challenge_method: 'S256', state: 's', resource: `${PUBLIC}/mcp` };
    const codes = new Set<number>();
    const N = 1500;
    for (let i = 0; i < N; i++) {
      if (i === N / 2) clock += 30_000; // still inside the same minute
      codes.add(await post('/oauth/authorize/decide', { ...q, allow: true, pair: String(10_000_000 + i), preset: 'assistant', secret: 'x' }, PUBLIC));
    }
    expect([...codes].every(c => c === 403), `answers: ${[...codes]} ${lastText}`).toBe(true);
    const lines = readAccess(root, 100_000).filter((l: any) => /wrong pairing code/.test(JSON.stringify(l)));
    expect(lines.length, `the log gained ${lines.length} lines`).toBeGreaterThanOrEqual(1);
    expect(lines.length).toBeLessThanOrEqual(2);
    // A minute later the next guess is written, and carries the count of those held back.
    clock += 61_000;
    await post('/oauth/authorize/decide', { ...q, allow: true, pair: '12345670', preset: 'assistant', secret: 'x' }, PUBLIC);
    const after = readAccess(root, 100_000).filter((l: any) => /wrong pairing code/.test(JSON.stringify(l)));
    expect(JSON.stringify(after)).toMatch(/\d+ more wrong pairing codes in the minute before/);
  }, 120_000);
  it('a wrong passphrase is a new kind of event: its first line is written even in the middle of a code flood', () => {
    const n = () => readAccess(root, 100_000).filter((l: any) => /wrong passphrase/.test(JSON.stringify(l))).length;
    const b = n();
    pm.doorEvent({ kind: 'wrong-passphrase' });
    pm.doorEvent({ kind: 'wrong-passphrase' });
    expect(n() - b).toBe(1);
  });
  it('a flood that simply stops is still counted in full when the window closes', () => {
    pm.window.open();
    clock += 120_000;
    for (let i = 0; i < 50; i++) pm.doorEvent({ kind: 'wrong-code' });
    const before = readAccess(root, 100_000).length;
    pm.closeWindow();
    const all = readAccess(root, 100_000); // newest first
    const added = all.slice(0, all.length - before);
    expect(JSON.stringify(added), 'the 49 held back must reach the log when the window closes').toMatch(/49 more wrong pairing codes in the minute before/);
  });
});
