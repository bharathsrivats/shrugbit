// The small extra that shipped with phone mode (2026-10-27): the Start page shows the result and date of the last "Check
// Shrugbit yourself" run, and offers to run it when there was none or it is more than seven days old. Nothing runs by itself:
// opening the page never starts the checks. The record holds the time and the three counts only, beside the vault folder:
// the checks promise to change nothing in the vault, and still do not.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { createUiServer, lastCheckFile } from '../src/server.js';
import { readLocalKey, localCookieName } from '../src/secure/local-key.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-last-check-'));
const PASS = 'copper lantern orbit meadow sixty';
const FILE = lastCheckFile(root);
/** Every file in the vault folder, by its SHA-256. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => { for (const n of fs.readdirSync(d)) { const f = path.join(d, n); const st = fs.lstatSync(f); if (st.isDirectory()) walk(f); else out[path.relative(dir, f)] = createHash('sha256').update(fs.readFileSync(f)).digest('hex'); } };
  walk(dir);
  return out;
}
let server: http.Server;
let port = 0;
let cookie = '';

function request(method: string, p: string, body?: unknown): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { Host: `127.0.0.1:${port}`, Cookie: cookie, ...(data ? { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}`, 'Content-Length': String(Buffer.byteLength(data)) } : {}) } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}
const card = (html: string) => /<div class="card" id="last-check"[\s\S]*?<\/div>\s*<\/div>/.exec(html)?.[0] ?? '';

beforeAll(async () => {
  addItem({ kind: 'note', text: 'A note for the start page test.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: PASS });
  port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  server = createUiServer({ port, mcpPort: port + 1, root, localAuth: true });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  cookie = `${localCookieName(port)}=${readLocalKey(root)}`;
}, 120_000);
afterAll(() => { server?.close(); });

describe('the Start page and the last "Check Shrugbit yourself"', () => {
  it('never run: says so and offers the button; opening the page runs nothing', async () => {
    fs.rmSync(FILE, { force: true }); // its own starting state, whatever ran before it (the in-file shuffle, 2026-10-28)
    const page = await request('GET', '/');
    expect(page.status).toBe(200);
    const c = card(page.text);
    expect(c).toContain('has not been checked on this computer yet');
    expect(c).toContain('data-action="run-checks-start"');
    expect(c).toContain('Run the checks now');
    await request('GET', '/');
    expect(fs.existsSync(FILE)).toBe(false);
  });

  it('after a run: the date and the counts, kept beside the vault (the vault itself unchanged); a fresh result offers no run', async () => {
    const before = snapshot(root);
    const r = await request('POST', '/api/selftest', {});
    expect(r.status).toBe(200);
    const report = JSON.parse(r.text) as { at: string; counts: { PASS: number; ATTENTION: number; FAIL: number } };
    expect(snapshot(root)).toEqual(before);
    expect(path.dirname(FILE)).toBe(path.dirname(path.resolve(root)));
    // The time and three counts, and nothing else: no check's sentence, detail, path or name.
    expect(JSON.parse(fs.readFileSync(FILE, 'utf8'))).toEqual({ at: report.at, counts: { PASS: report.counts.PASS, ATTENTION: report.counts.ATTENTION, FAIL: report.counts.FAIL } });
    const c = card((await request('GET', '/')).text);
    expect(c).toContain('Last checked today');
    expect(c).toContain(`${report.counts.PASS} PASS, ${report.counts.ATTENTION} ATTENTION, ${report.counts.FAIL} FAIL`);
    expect(c).toContain(`datetime="${report.at}"`);
    expect(c).not.toContain('data-action="run-checks-start"');
    expect(c).toContain('href="/check"');
  });

  it('seven days old: still no offer; more than seven: the offer to run them again', async () => {
    const at = (days: number) => new Date(Date.now() - days * 86_400_000 - 60_000).toISOString();
    fs.writeFileSync(FILE, JSON.stringify({ at: at(7), counts: { PASS: 6, ATTENTION: 1, FAIL: 0 } }));
    let c = card((await request('GET', '/')).text);
    expect(c).toContain('7 days ago');
    expect(c).not.toContain('data-action="run-checks-start"');
    fs.writeFileSync(FILE, JSON.stringify({ at: at(9), counts: { PASS: 5, ATTENTION: 1, FAIL: 1 } }));
    c = card((await request('GET', '/')).text);
    expect(c).toContain('9 days ago');
    expect(c).toContain('5 PASS, 1 ATTENTION, 1 FAIL');
    expect(c).toContain('more than a week ago');
    expect(c).toContain('Run the checks again');
    expect(c).toContain('data-action="run-checks-start"');
  });

  it('a damaged record counts as none: the offer comes back', async () => {
    fs.writeFileSync(FILE, '{"at":"not a date","counts":{"PASS":-1}}');
    expect(card((await request('GET', '/')).text)).toContain('has not been checked on this computer yet');
  });
});
