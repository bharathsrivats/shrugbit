// A port another program holds (gate round 32, 2026-11-05). Before: "Shrugbit running at ..." was printed, then the process quit
// with "Shrugbit: listen EADDRINUSE: address already in use", so a person read that Shrugbit was running when it was not. Now Shrugbit
// names the busy port in plain words, says what to do, never says it is running, and exits 1. Real processes, real ports.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';

const REPO = path.resolve(import.meta.dirname, '..');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-portbusy-'));
afterAll(() => fs.rmSync(base, { recursive: true, force: true }));
const hold = () => new Promise<net.Server>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => res(s)); });
const portOf = (s: net.Server) => (s.address() as net.AddressInfo).port;
const close = (s: net.Server) => new Promise<void>(r => s.close(() => r()));

function serve(ui: number, mcp: number): Promise<{ code: number | null; out: string; err: string }> {
  const home = fs.mkdtempSync(path.join(base, 'v-'));
  return new Promise(res => {
    const env = { PATH: process.env.PATH ?? '', HOME: home, SHRUGBIT_HOME: path.join(home, 'vault'), SHRUGBIT_OLLAMA_URL: 'http://127.0.0.1:9', SHRUGBIT_APP_CONFIGS: '' };
    const c = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts', 'serve', String(ui), '--mcp-port', String(mcp)], { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    c.stdout!.on('data', d => { out += String(d); });
    c.stderr!.on('data', d => { err += String(d); });
    // A process that is still running after a minute has not refused: it is killed and the test fails on its exit code.
    const t = setTimeout(() => c.kill('SIGKILL'), 60_000);
    c.on('exit', code => { clearTimeout(t); res({ code, out, err }); });
  });
}

describe('a port another program holds', () => {
  for (const what of ['for this page', 'for AI apps'] as const) {
    it(`the port ${what} is busy: one plain line naming it, exit 1, and never "Shrugbit running"`, async () => {
      const blocker = await hold();
      const spare = await hold();
      const busy = portOf(blocker);
      const other = portOf(spare);
      await close(spare);
      try {
        const r = what === 'for this page' ? await serve(busy, other) : await serve(other, busy);
        expect(r.code).toBe(1);
        expect(r.err).toContain(`Shrugbit could not start: port ${busy} (${what}) is in use by another program. Close that program, or start Shrugbit on other ports`);
        expect(r.out + r.err).not.toMatch(/Shrugbit running|Shrugbit ready|EADDRINUSE|\n\s+at /);
        // The other port was let go: nothing of this Shrugbit is left listening.
        const again = net.createServer();
        await new Promise<void>((ok, bad) => { again.once('error', bad); again.listen(other, '127.0.0.1', () => ok()); });
        await close(again);
      } finally { await close(blocker); }
    }, 90_000);
  }
});
