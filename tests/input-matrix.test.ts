// Every box, every input: each field of each API route, found by reading the server's own source (so a new route or field
// is covered without editing this test), is sent simple, long, over-long, foreign-script, invisible, control-character,
// injection and wrong-type values, alone and with the other fields filled in. Nothing may cause a server error, the
// server must stay healthy, and injection text saved through the main boxes must come back escaped on every page.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { createUiServer } from '../src/server.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-input-matrix-'));
const PASS = 'input matrix passphrase, long enough';
let server: http.Server;
let fake: FakeOllama;
let port = 0;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

function post(p: string, body: unknown, raw?: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const data = raw ?? JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
    });
    r.on('error', reject); r.write(data); r.end();
  });
}
function get(p: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p, headers: { Host: `127.0.0.1:${port}` } }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t })); }).on('error', reject);
  });
}

/** Routes and the fields each reads, from the server's source: `case '/api/x'` up to the next case, every `body.<field>`. */
function routesFromSource(): Map<string, string[]> {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.ts'), 'utf8');
  const out = new Map<string, string[]>();
  const re = /case '(\/api\/[a-z0-9/-]+)'/g;
  const hits = [...src.matchAll(re)];
  hits.forEach((m, i) => {
    const block = src.slice(m.index!, hits[i + 1]?.index ?? m.index! + 4000);
    out.set(m[1], [...new Set([...block.matchAll(/body\.([a-zA-Z_]+)/g)].map(x => x[1]))]);
  });
  // Fields read by helpers the routes call.
  for (const r of ['/api/wishlist/add', '/api/wishlist/preview']) out.set(r, [...new Set([...(out.get(r) ?? []), 'category', 'kind', 'details', 'budget', 'tolerance', 'region', 'weeks'])]);
  return out;
}

const NASTY: Array<[string, unknown]> = [
  ['empty', ''], ['space', '   '], ['one char', 'a'], ['normal', 'Normal text about my week, with a comma.'],
  ['100 chars', 'x'.repeat(100)], ['10k chars', 'lorem ipsum '.repeat(850)], ['one 5k word', 'y'.repeat(5000)],
  ['emoji', '😀🎉 ✓ café'], ['CJK', '中文日本語한국어テスト'], ['RTL', 'مرحبا بالعالم שלום'], ['combining', 'é́́ Z̶'],
  ['zero-width', 'zero​width‍join﻿'], ['script', '<script>alert(1)</script>'], ['img', '"><img src=x onerror=alert(1)>'],
  ['sql', "'; DROP TABLE notes; --"], ['json', '{"a":'], ['control', '\u0000\u0007\u001b[31m'], ['traversal', '../../../etc/passwd'],
  ['number', 123], ['negative', -1], ['huge number', 1e308], ['bool', true], ['array', ['x', 1]], ['object', { a: 1 }], ['null', null],
];

/** A plausible value for a field, so a request can get past the other fields' checks. */
function plausible(field: string): unknown {
  if (/^(budget|maxPrice|price|priceCents|cents|floor|limit|weeks|tolerance|maxTokens|max_tokens|slot|n|days|offer)$/i.test(field)) return field === 'weeks' ? 4 : field === 'tolerance' ? 10 : 100;
  if (/^(share)$/.test(field)) return 'personal';
  if (/^(key)$/.test(field)) return 'ai:chatgpt';
  if (/^(path)$/.test(field)) return 'about.md';
  if (/^(preset)$/.test(field)) return 'assistant';
  if (/^(kind)$/.test(field)) return 'note';
  if (/^(allow|share_on|on|keychain)$/.test(field)) return true;
  if (/^(silos|kinds|shares|tags|buckets|examples|ids|items|files)$/.test(field)) return [];
  return 'Test value';
}

beforeAll(async () => {
  fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  addItem({ kind: 'note', text: 'Vault for the input matrix. We ship on Thursdays.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: PASS });
  addChestItem({ label: 'SSN', value: '987-65-4320', kind: 'id' }, root);
  createGrant({ vendor: 'Matrix app', kinds: [...KINDS], shares: ['personal'] }, root);
  port = await freePort();
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
}, 120_000);
afterAll(async () => {
  server?.close();
  await fake?.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
});

describe('every field of every route', () => {
  it('no input causes a server error, and the server stays healthy', async () => {
    const routes = routesFromSource();
    // Routes that end the session's state for everything after them are exercised at the end, one call each.
    const last = new Set(['/api/vault/lock', '/api/vault/decrypt', '/api/demo/reset', '/api/tour/reset', '/api/sample/remove']);
    const errors: string[] = [];
    const statuses = new Map<number, number>();
    let calls = 0;
    const send = async (r: string, body: unknown, label: string) => {
      const res = await post(r, body);
      calls++;
      statuses.set(res.status, (statuses.get(res.status) ?? 0) + 1);
      if (res.status >= 500) errors.push(`${r} ${label}: ${res.status} ${res.text.slice(0, 120)}`);
      if (res.status === 423) await post('/api/vault/unlock', { secret: PASS });
    };
    for (const [r, fields] of routes) {
      if (last.has(r)) continue;
      await send(r, {}, 'empty body');
      for (const f of fields) {
        const base = Object.fromEntries(fields.map(x => [x, plausible(x)]));
        for (const [name, v] of NASTY) {
          await send(r, { [f]: v }, `${f}=${name} alone`);
          await send(r, { ...base, [f]: v }, `${f}=${name} with the rest filled`);
        }
      }
    }
    // Bodies that are not JSON objects at all.
    for (const r of ['/api/me/add', '/api/chest/add', '/api/wishlist/add', '/api/appnotes/save', '/api/grants/create']) {
      for (const raw of ['', 'null', '[]', '"text"', '{', '{"a":1', 'x'.repeat(300 * 1024)]) {
        const res = await post(r, undefined, raw);
        calls++;
        if (res.status >= 500) errors.push(`${r} raw ${raw.slice(0, 10)}: ${res.status}`);
      }
    }
    for (const r of last) await send(r, {}, 'last');
    expect(errors, errors.slice(0, 20).join('\n')).toEqual([]);
    expect(calls).toBeGreaterThan(2000);
    const health = await get('/');
    expect([200, 423]).toContain(health.status);
    console.log(`input matrix: ${calls} requests over ${routes.size} routes; statuses ${JSON.stringify(Object.fromEntries(statuses))}`);
  }, 900_000);
});

describe('injection text saved through the main boxes comes back escaped', () => {
  it('on every page', async () => {
    await post('/api/vault/unlock', { secret: PASS });
    const X = '"><img src=x onerror=alert(91)><script>alert(92)</script>';
    await post('/api/me/add', { text: `Note with ${X}`, kind: 'note', share: 'personal' });
    await post('/api/chest/add', { label: `Label ${X}`, value: 'x-value-791', kind: 'text' });
    await post('/api/appnotes/save', { key: 'ai:claude', text: `Claude note ${X}` });
    await post('/api/wishlist/add', { category: `Cat ${X}`, kind: `Kind ${X}`, details: `Details ${X}`, budget: 50, tolerance: 0, region: 'Oakland', weeks: 2 });
    await post('/api/grants/create', { vendor: `Vendor ${X}`, preset: 'assistant' });
    for (const p of ['/', '/me', '/chest', '/profile', '/wishlist', '/share', '/tags', '/ledger', '/import', '/vault', '/demo', '/ask', '/verify', '/market', '/guard']) {
      const r = await get(p);
      expect(r.status, p).toBeLessThan(500);
      expect(r.text, p).not.toMatch(/<img src=x onerror=alert\(9[12]\)>|<script>alert\(9[12]\)<\/script>/);
    }
  }, 120_000);
});
