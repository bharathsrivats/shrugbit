/**
 * Many apps ask at once on the person's real local model: how many hear a true answer, how many hear "could not answer right
 * now", and how long each waited. The answer is graded against a planted fact, not against the reply's status.
 * Usage: tsx scripts/stress/ask-burst.ts [--apps 13] [--rounds 2]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { addItem } from '../../src/context/vault.js';
import { createGrant } from '../../src/connect/grants.js';
import { startMcpHttp } from '../../src/connect/mcp-http.js';
import { buildIndex } from '../../src/understand/indexer.js';
import { sweep } from '../../src/sentinel/sweep.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const apps = Number(arg('--apps', '13'));
const rounds = Number(arg('--rounds', '2'));
process.env.SHRUGBIT_OLLAMA_URL = process.env.SHRUGBIT_REAL_OLLAMA_URL ?? 'http://127.0.0.1:11434';

const root = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'shrugbit-burst-'));
const ep = { url: process.env.SHRUGBIT_OLLAMA_URL!, local: true, remoteAllowed: false };
addItem({ kind: 'about', text: 'PLANTED-BURST-4242 favorite editor is Helix', share: 'personal' }, root);
for (let i = 0; i < 30; i++) addItem({ kind: 'about', text: `Note ${i}: I walk the dog near the river on weekday number ${i}.`, share: 'personal' }, root);
await sweep(root, { ep, embed: false, batch: 8 });
await buildIndex(root, { ep });
const s = await startMcpHttp({ port: 0, root });
const base = `http://127.0.0.1:${s.port}/mcp`;
const tokens = Array.from({ length: apps }, (_, i) => createGrant({ vendor: `Burst app ${i}`, kinds: ['about'], shares: ['personal'], allowAnswers: true }, root).token);

async function one(token: string) {
  const c = new Client({ name: 'shrugbit-burst', version: '1.0.0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(base), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const t0 = performance.now();
  let out: 'true' | 'wrong' | 'could-not' | 'gave-up' = 'wrong';
  try {
    const r = await c.callTool({ name: 'ask', arguments: { question: 'Which editor is the favorite?' } }) as any;
    if (r.isError && /Could not answer right now/.test(JSON.stringify(r.content))) out = 'could-not';
    else if (/Helix/.test(JSON.stringify(r.structuredContent ?? r.content))) out = 'true';
  } catch { out = 'gave-up'; }
  const ms = performance.now() - t0;
  await c.close().catch(() => {});
  return { out, ms };
}

const all: Array<{ out: string; ms: number }> = [];
for (let r = 0; r < rounds; r++) {
  const res = await Promise.all(tokens.map(one));
  all.push(...res);
  console.log(`round ${r + 1}: ${res.map(x => `${x.out[0]}${Math.round(x.ms / 1000)}`).join(' ')}`);
}
const n = (k: string) => all.filter(x => x.out === k).length;
const worst = Math.max(...all.map(x => x.ms));
console.log(`of ${all.length}: true answer ${n('true')}, could not answer ${n('could-not')}, wrong ${n('wrong')}, gave up ${n('gave-up')} | slowest ${(worst / 1000).toFixed(1)} s`);
s.server.close();
fs.rmSync(root, { recursive: true, force: true });
process.exit(0);
