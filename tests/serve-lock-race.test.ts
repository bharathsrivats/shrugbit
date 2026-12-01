// One server per vault, when several start at the same moment (2026-10-27, scripts/stress/concurrency.ts: two `shrugbit serve`
// started together both served 19 of 20 times). The second process found the first one's lock, got no answer on its port
// (the first was still starting), judged the lock stale and removed it. Now a young lock whose process is alive is believed,
// and the lock is written whole or not at all. Both cells fail on the code before.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { acquireServeLock, AlreadyServing, LOCK_NAME } from '../src/serve-lock.js';

const REPO = path.resolve(__dirname, '..');
const roots: string[] = [];
const tmp = (tag: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-serve-race-${tag}-`)); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

/** A free port in the range the tests may use (4900 to 4999), never one of Shrugbit's or the demo's. */
const taken = new Set<number>();
async function freePort(): Promise<number> {
  for (let p = 4900; p <= 4999; p++) {
    if (taken.has(p)) continue;
    const free = await new Promise<boolean>(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
    if (free) { taken.add(p); return p; }
  }
  throw new Error('no free port between 4900 and 4999');
}
const listening = (port: number) => new Promise<boolean>(res => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); res(true); }); s.once('error', () => res(false)); });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

describe('a server that is still starting', () => {
  it('its young lock is believed, even though nothing answers on its port yet', async () => {
    const root = tmp('young');
    // Another live process holds a lock written just now, and nothing answers as Shrugbit on its port (it is still starting).
    const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'ignore' });
    try {
      fs.writeFileSync(path.join(root, LOCK_NAME), JSON.stringify({ pid: other.pid, port: 4999, started: new Date().toISOString() }));
      let asked = 0;
      const err = await acquireServeLock(root, 4998, async () => { asked++; return false; }).then(() => null, e => e as Error);
      expect(err).toBeInstanceOf(AlreadyServing);
      expect((err as AlreadyServing).starting).toBe(true);
      expect(err!.message).toMatch(/already starting/);
      expect(asked).toBe(1);
      // The lock is untouched: still the other process's.
      expect(JSON.parse(fs.readFileSync(path.join(root, LOCK_NAME), 'utf8')).pid).toBe(other.pid);
      expect(fs.readdirSync(root).filter(n => n.includes('.tmp-'))).toEqual([]);
    } finally { other.kill('SIGKILL'); }
  });
});

describe('five `shrugbit serve` started on one vault at the same moment', () => {
  it('exactly one listens; the others say Shrugbit is already starting or running and stop', async () => {
    const root = tmp('five');
    const N = 5;
    const ports: Array<{ ui: number; mcp: number }> = [];
    for (let i = 0; i < N; i++) ports.push({ ui: await freePort(), mcp: await freePort() });
    const env = {
      ...process.env, SHRUGBIT_HOME: root, NODE_NO_WARNINGS: '1',
      // No model server is contacted: a closed port on this computer.
      SHRUGBIT_OLLAMA_URL: 'http://127.0.0.1:1',
    };
    const children: Array<{ p: ChildProcess; err: string; out: string; code: number | null }> = ports.map(({ ui, mcp }) => {
      const p = spawn(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), 'serve', String(ui), '--mcp-port', String(mcp)], { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'] });
      const c = { p, err: '', out: '', code: null as number | null };
      p.stdout!.on('data', d => { c.out += d; });
      p.stderr!.on('data', d => { c.err += d; });
      p.on('exit', code => { c.code = code; });
      return c;
    });
    try {
      // Until all but one have stopped, or 40 s (a loaded Mac starts tsx slowly).
      const t0 = Date.now();
      while (children.filter(c => c.code === null).length > 1 && Date.now() - t0 < 40_000) await sleep(250);
      // The winner needs a moment to listen after taking the lock.
      let up: boolean[] = [];
      for (let i = 0; i < 80; i++) { up = await Promise.all(ports.map(x => listening(x.ui))); if (up.some(Boolean)) break; await sleep(250); }
      const alive = children.filter(c => c.code === null);
      const detail = children.map((c, i) => `#${i} ${c.code === null ? 'running' : `exit ${c.code}`} ${c.err.trim().split('\n').pop() ?? ''}`).join(' | ');
      expect(up.filter(Boolean).length, detail).toBe(1);
      expect(alive.length, detail).toBe(1);
      expect(up[children.indexOf(alive[0])]).toBe(true);
      for (const c of children) if (c !== alive[0]) {
        expect(c.code, detail).toBe(1);
        expect(c.err, detail).toMatch(/already (starting|running) for this vault/);
      }
      expect(JSON.parse(fs.readFileSync(path.join(root, LOCK_NAME), 'utf8')).pid).toBe(alive[0].p.pid);
    } finally {
      for (const c of children) if (c.code === null) c.p.kill('SIGTERM');
      await sleep(1500);
      for (const c of children) if (c.code === null) c.p.kill('SIGKILL');
    }
  }, 90_000);
});
