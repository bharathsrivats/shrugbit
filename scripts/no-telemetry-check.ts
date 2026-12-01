/**
 * No telemetry, measured (release gate D3). Runs the server on a throwaway vault with every network destination it
 * tries recorded from inside the process (scripts/net-trace.mjs: TCP and TLS connects, UDP sends, DNS lookups) and its
 * open sockets sampled from outside (lsof), first idle, then in use: every everyday page, a pasted history saved as
 * notes, "keep only the essentials", and an app reading over MCP with its token. Passes only if every destination is
 * this computer (loopback or a local socket). The local model server, if running, is on this computer too.
 *
 * --self-check proves the tracer sees what it must: a child process tries 192.0.2.1 (a documentation address that
 * reaches no one) and the check must flag it.
 *
 * Usage: npx tsx scripts/no-telemetry-check.ts [--idle 20] [--port 3560] [--self-check]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PersonBrowser } from './own-host.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const IDLE_S = Number(arg('--idle', '20'));
const PORT = Number(arg('--port', '3560'));
const MCP = PORT + 1;
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-netcheck-'));
const trace = path.join(tmp, 'trace.jsonl');
const env = { ...process.env, SHRUGBIT_HOME: path.join(tmp, 'vault'), NET_TRACE_FILE: trace };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const LOCAL = /^(?:127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+|localhost|\[::1\])(?::\d+)?$/i;

function isLocal(dest: string): boolean {
  if (dest.startsWith('/')) return true; // a socket file on this computer
  const host = dest.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return LOCAL.test(dest) || LOCAL.test(host);
}

function selfCheck(): void {
  const code = "const s = require('node:net').connect({ host: '192.0.2.1', port: 9 }); s.on('error', () => {}); s.destroy();";
  spawnSync(process.execPath, ['--import', './scripts/net-trace.mjs', '-e', code], { cwd: repo, env, encoding: 'utf8' });
  const lines = fs.existsSync(trace) ? fs.readFileSync(trace, 'utf8') : '';
  fs.rmSync(tmp, { recursive: true, force: true });
  const caught = /"dest":"192\.0\.2\.1:9"/.test(lines) && !isLocal('192.0.2.1:9') && isLocal('127.0.0.1:11434') && isLocal('::1') && !isLocal('8.8.8.8:53') && !isLocal('api.example.com:443');
  console.log(caught ? 'self-check: a connection to 192.0.2.1 was recorded and flagged; local addresses pass' : `self-check FAILED: ${lines || 'nothing recorded'}`);
  process.exit(caught ? 0 : 1);
}

async function main() {
  if (process.argv.includes('--self-check')) return selfCheck();
  // A connection for the "app" to read with: made before the server starts, outside the traced process.
  const g = spawnSync(process.execPath, ['--import', 'tsx', 'src/index.ts', 'grant', 'add', '--vendor', 'Probe'], { cwd: repo, env, encoding: 'utf8' });
  const token = g.stdout.trim().split('\n').pop()!.trim();
  if (!/^\S{20,}$/.test(token)) throw new Error(`could not create a connection: ${g.stdout}${g.stderr}`);

  const server = spawn(process.execPath, ['--import', 'tsx', '--import', './scripts/net-trace.mjs', 'src/index.ts', 'serve', String(PORT)], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  server.stdout.on('data', d => { out += d; });
  server.stderr.on('data', d => { out += d; });
  const outside: string[] = [];
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      try {
        const s = execFileSync('lsof', ['-a', '-nP', '-iTCP', '-iUDP', '-p', String(server.pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        for (const line of s.split('\n')) {
          const m = /->(\S+)/.exec(line);
          if (m && !isLocal(m[1])) outside.push(m[1]);
        }
      } catch { /* no sockets open at this instant */ }
      await sleep(500);
    }
  })();
  const base = `http://127.0.0.1:${PORT}`;
  // The browser key of a real `shrugbit serve` (2026-10-20): read from the vault folder once the server has made it.
  // Opened on Shrugbit's own host, the only place the key's cookie is set (G4-1, 2026-11-28).
  const person = new PersonBrowser(PORT, env.SHRUGBIT_HOME!);
  const api = async (p: string, body: unknown = {}) => {
    const r = await person.post(p, body);
    let j: unknown = {};
    try { j = JSON.parse(r.text); } catch { /* not JSON */ }
    if (r.status < 200 || r.status > 299) throw new Error(`${p}: ${r.status} ${JSON.stringify(j)}`);
    return j as Record<string, unknown>;
  };
  const steps: string[] = [];
  try {
    for (let i = 0; ; i++) {
      try { await fetch(base + '/'); break; } catch { if (i > 120) throw new Error(`server did not start:\n${out}`); await sleep(500); }
    }
    await person.open();
    steps.push(`idle ${IDLE_S} s`);
    await sleep(IDLE_S * 1000);

    for (const p of ['/', '/me', '/import', '/profile', '/chest', '/share', '/vault', '/receipt.svg']) {
      const r = await person.get(p);
      if (r.status !== 200) throw new Error(`${p}: ${r.status}`);
    }
    steps.push('8 pages');
    const text = ['I work as a nurse on night shifts.', 'I prefer short answers with a checklist at the end.', 'Never use emojis in replies.', 'Can you summarize this article for me?'].join('\n');
    const pv = await api('/api/import/preview', { text });
    await api('/api/import/commit', { token: pv.token });
    steps.push('a pasted history saved as notes');
    await api('/api/distill/notes', {});
    for (let i = 0; i < 240; i++) {
      const s = await api('/api/distill/status');
      if (!s.running) { steps.push(`keep only the essentials (${s.error ? 'stopped: ' + s.error : 'finished'})`); break; }
      await sleep(500);
    }
    const mcp = async (method: string, params: Record<string, unknown> = {}) => {
      const r = await fetch(`http://127.0.0.1:${MCP}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      return r.status;
    };
    const codes = [
      await mcp('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'probe', version: '1' } }),
      await mcp('tools/list'),
      await mcp('tools/call', { name: 'search', arguments: { query: 'answers' } }),
      await mcp('tools/call', { name: 'get_context', arguments: { max_tokens: 2000 } }),
    ];
    steps.push(`an app over MCP (${codes.join(', ')})`);
    await sleep(3000);
  } finally {
    sampling = false;
    await sampler;
    server.kill('SIGTERM');
    await sleep(500);
  }

  const lines = fs.existsSync(trace) ? fs.readFileSync(trace, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l) as { kind: string; dest: string }) : [];
  const byDest = new Map<string, number>();
  for (const l of lines) byDest.set(`${l.kind} ${l.dest}`, (byDest.get(`${l.kind} ${l.dest}`) ?? 0) + 1);
  const away = lines.filter(l => !isLocal(l.dest));
  console.log(`Steps: ${steps.join('; ')}.`);
  console.log(`Destinations tried from inside the process (${lines.length} in all):`);
  for (const [k, n] of [...byDest].sort((a, b) => b[1] - a[1])) console.log(`  ${n.toString().padStart(4)}  ${k}${isLocal(k.split(' ')[1]) ? '' : '   <-- NOT THIS COMPUTER'}`);
  console.log(`Sockets seen from outside (lsof every 0.5 s) to anything but this computer: ${outside.length ? [...new Set(outside)].join(', ') : 'none'}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  if (!lines.length) { console.log('FAIL: the tracer recorded nothing, so this run proves nothing'); process.exit(1); }
  if (away.length || outside.length) { console.log('FAIL: something tried to leave this computer'); process.exit(1); }
  console.log('PASS: every network destination was this computer.');
}

main().catch(e => { console.error(e); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(1); });
