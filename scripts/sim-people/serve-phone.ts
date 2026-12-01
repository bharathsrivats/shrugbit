/**
 * `shrugbit serve` for a simulated person who uses phone access: the same steps as src/index.ts `serve` and startServer
 * (one server per vault, stale temporary files swept, the pages with the browser key and the background sort, the MCP
 * endpoint), with one difference: phone mode (src/phone/controller.ts) is given a stand-in for the `tailscale` program and
 * a stand-in for Funnel's journey from the internet, so no real Tailscale command runs and nothing leaves this computer.
 *
 *   node --import tsx [--import scripts/stress/probe.ts] scripts/sim-people/serve-phone.ts <ui port> <mcp port>
 *
 * SIM_PHONE_STANDIN names the stand-in's folder (written by the simulator): `tailscale` (the program), `name` (the
 * public address it plays), and the state the program keeps (serve.json: which port it shares).
 * Not part of Shrugbit and never loaded by it.
 */
import '../../src/legacy-env.js';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../../src/server.js';
import { startMcpHttp } from '../../src/connect/mcp-http.js';
import { PhoneMode, type Prober } from '../../src/phone/controller.js';
import { shrugbitHome } from '../../src/home.js';
import { acquireServeLock, AlreadyServing } from '../../src/serve-lock.js';
import { sweepStaleTemp } from '../../src/secure/vault-fs.js';

const [ui, mcp] = process.argv.slice(2).map(Number);
const standin = process.env.SIM_PHONE_STANDIN ?? '';
if (!standin || !Number.isInteger(ui) || !Number.isInteger(mcp)) { console.error('usage: serve-phone.ts <ui port> <mcp port> (with SIM_PHONE_STANDIN)'); process.exit(2); }
const NAME = fs.readFileSync(path.join(standin, 'name'), 'utf8').trim();

/** Funnel, played on this computer: a GET to the public address reaches the phone door only while the stand-in shares its port. */
const probe: Prober = (url, headers) => new Promise((resolve, reject) => {
  const u = new URL(url);
  let shared: { port?: number } = {};
  try { shared = JSON.parse(fs.readFileSync(path.join(standin, 'serve.json'), 'utf8')); } catch { /* nothing shared */ }
  if (!shared.port || u.host !== NAME) { reject(new Error('connect ECONNREFUSED (nothing at the public address)')); return; }
  const req = http.request({ host: '127.0.0.1', port: shared.port, method: 'GET', path: u.pathname + u.search, headers: { Host: NAME, 'X-Forwarded-For': '198.51.100.4', 'X-Forwarded-Proto': 'https', ...headers }, timeout: 10_000 }, res => {
    let t = '';
    res.setEncoding('utf8');
    res.on('data', c => { t += c; });
    res.on('end', () => resolve({ status: res.statusCode ?? 0, header: n => { const v = res.headers[n.toLowerCase()]; return v === undefined ? null : Array.isArray(v) ? v.join(', ') : String(v); }, text: t }));
  });
  req.on('timeout', () => req.destroy(new Error('timeout')));
  req.on('error', reject);
  req.end();
});

async function main(): Promise<void> {
  try { await acquireServeLock(shrugbitHome(), ui); } catch (e) {
    if (e instanceof AlreadyServing) { console.error(e.message); process.exit(1); }
    throw e;
  }
  try { const n = sweepStaleTemp(shrugbitHome()); if (n) console.log(`Removed ${n} unfinished temporary file${n === 1 ? '' : 's'} left by an earlier stop.`); } catch { /* never blocks starting */ }
  const phone = new PhoneMode(shrugbitHome(), {
    tailscale: path.join(standin, 'tailscale'), env: { PATH: `${standin}${path.delimiter}${process.env.PATH ?? ''}`, HOME: process.env.HOME }, locations: [], caffeinate: null,
    probe, hostname: 'Sim-Mac.local', username: 'simperson', funnelWaitMs: 10_000, selftestWaitMs: 6000, retryMs: 150, lockPollMs: 500,
  });
  const server = createUiServer({ port: ui, mcpPort: mcp, autoSweep: true, localAuth: true, phone });
  server.listen(ui, '127.0.0.1', () => console.log(`Shrugbit running at http://localhost:${ui} (phone stand-in ${NAME})`));
  await startMcpHttp({ port: mcp });
  console.log(`Shrugbit MCP endpoint at http://127.0.0.1:${mcp}/mcp`);
}

main().catch(e => { console.error(`Shrugbit: ${(e as Error).message}`); process.exit(1); });
