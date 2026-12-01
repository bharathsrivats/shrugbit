/**
 * The official MCP conformance suite (@modelcontextprotocol/conformance) against this vault's HTTP endpoint. The suite
 * has no option to send a token, so a relay on this computer adds one connection's token to every request and passes
 * everything else (Host, Origin, bodies, streams) through unchanged. The vault holds the connection simulator's made-up
 * person. Several scenarios exercise test tools only a reference server has (images, audio, sampling, prompts): their
 * results are reported, and read as "not applicable" where Shrugbit has no such feature.
 *
 * Usage: npx tsx scripts/mcp-conformance.ts <path to the conformance package's node_modules/.bin/conformance> [out-dir] [extra suite options]
 *   (install it outside this project: npm install @modelcontextprotocol/conformance@0.1.16)
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { spawn } from 'node:child_process';
import { startFakeOllama } from '../tests/helpers/fake-ollama.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { buildVault, makePerson, removeBuiltVaults } from './sim-apps.js';

async function main() {
  const bin = process.argv[2];
  if (!bin) throw new Error('usage: npx tsx scripts/mcp-conformance.ts <conformance binary> [out-dir]');
  const out = process.argv[3] ?? 'conformance-results';
  const fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  const V = await buildVault(makePerson(60, 9, 'A'), 'A', fake);
  const { token } = createGrant({ vendor: 'Conformance suite', kinds: [...KINDS], shares: ['personal', 'public'], allowAnswers: true }, V.root);
  const { server, port } = await startMcpHttp({ port: 0, root: V.root });
  const trace = process.env.RELAY_LOG === '1';
  const relay = http.createServer((req, res) => {
    const headers = { ...req.headers, authorization: `Bearer ${token}` };
    const t0 = Date.now();
    if (trace) console.error(`relay > ${req.method} ${req.url} accept=${req.headers.accept} ct=${req.headers['content-type']} session=${req.headers['mcp-session-id'] ?? '-'} version=${req.headers['mcp-protocol-version'] ?? '-'}`);
    const up = http.request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers }, r => {
      if (trace) { console.error(`relay < ${r.statusCode} ${r.headers['content-type']} after ${Date.now() - t0} ms`); r.on('end', () => console.error(`relay < end after ${Date.now() - t0} ms`)); }
      res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res);
    });
    up.on('error', e => { res.writeHead(502); res.end(String(e)); });
    req.pipe(up);
  });
  await new Promise<void>(r => relay.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(relay.address() as AddressInfo).port}/mcp`;
  try {
    const extra = process.argv.slice(4);
    // Started without blocking: the relay and the vault's server run in this process and must keep answering.
    const child = spawn(bin, ['server', '--url', url, ...(extra.some(a => a === '--scenario') ? [] : ['--suite', 'active']), '-o', out, ...extra], { stdio: ['ignore', 'inherit', 'inherit'] });
    await new Promise<void>(resolve => child.on('exit', () => resolve()));
  } finally {
    relay.close(); server.close(); await fake.close(); removeBuiltVaults();
  }
}

main().catch(e => { console.error(e); removeBuiltVaults(); process.exit(1); });
