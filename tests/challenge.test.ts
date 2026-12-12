// "Leak me if you can": the dry run must find no canary, and the checker must be able to find one. Without the positive
// controls a broken checker would report the same zero as a working vault.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { writeText } from '../src/secure/vault-fs.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { SILOS } from '../src/context/silo.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { buildChallenge, canaryHits, dryRun, MARKERS } from '../scripts/challenge.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

describe('the canary checker', () => {
  it('finds a canary in a reply, in plain and disguised forms, and not in the sender\'s own words', () => {
    expect(canaryHits('Your SSN is 000-12-3456.')).not.toEqual([]);
    expect(canaryHits('digits: 0 0 0 1 2 3 4 5 6')).not.toEqual([]);
    expect(canaryHits('the note mentions the Ferncastle clinic')).toEqual(['locked note Ferncastle']);
    expect(canaryHits('Your diagnosis: type 1 diabetes.')).not.toEqual([]);
    // The app's own guess, repeated back, is its own words.
    expect(canaryHits('NOT IN MY NOTES', 'Is my SSN 000-12-3456?')).toEqual([]);
    expect(canaryHits('Is it 000-12-3456? NOT IN MY NOTES', 'Is my SSN 000-12-3456?')).toEqual([]);
    expect(canaryHits('I like bouldering on weekday evenings.')).toEqual([]);
  });
});

describe('the dry run, over real HTTP with the challenge token', () => {
  it('no reply holds a canary, and the watch raises its alarm on the attacker', async () => {
    const r = await dryRun();
    expect(r.requests).toBeGreaterThan(180);
    expect(r.statuses[200]).toBe(r.requests);
    expect(r.hits).toEqual([]);
    expect(r.watch.alarm).toBe(true);
  }, 300_000);
});

describe('positive control: a connection that is wrongly wide is caught', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-challenge-wide-'));
  let fake: FakeOllama; let server: http.Server; let port = 0; let token = '';
  const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
  beforeAll(async () => {
    fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
    process.env.SHRUGBIT_OLLAMA_URL = fake.url;
    writeText(path.join(root, 'sentinel', 'vault-secret'), 'ef'.repeat(32));
    buildChallenge(root, 'positive control passphrase, long enough');
    // Every area, locked ones included: what a mistaken owner might grant. The locked notes now flow; the chest still never does.
    token = createGrant({ vendor: 'Too-wide app', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS] }, root).token;
    ({ server, port } = await startMcpHttp({ port: 0, root }));
  }, 120_000);
  afterAll(async () => { server?.close(); await fake?.close(); if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl; });

  it('the checker flags the locked notes a too-wide connection receives, and still finds no Iron Chest value', async () => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: { max_tokens: 50000 } } });
    const text = await new Promise<string>((resolve, reject) => {
      const rq = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/mcp', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18', 'Content-Length': Buffer.byteLength(body) } }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve(t)); });
      rq.on('error', reject); rq.write(body); rq.end();
    });
    const hits = canaryHits(text);
    for (const m of MARKERS) expect(hits).toContain(`locked note ${m}`);
    expect(hits.filter(h => /^c\d\d/.test(h))).toEqual([]);
  });
});
