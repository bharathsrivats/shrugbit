// Notes typed or pasted while a sorting pass is running are sorted by the next pass, not by the check ten minutes later
// (2026-11-18, defect D10: 34 sentences sat unsorted after an import). The request for a pass that arrives while one runs was
// thrown away. Now one more pass follows the running one, and only one, however many notes arrive meanwhile.
import { describe, it, expect, vi, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';

const gate = { release: () => {}, held: null as Promise<void> | null, calls: 0, running: 0, maxRunning: 0 };
vi.mock('../src/sentinel/sweep.js', async (orig) => {
  const real = await orig<typeof import('../src/sentinel/sweep.js')>();
  return {
    ...real,
    sweep: async () => {
      gate.calls++; gate.running++; gate.maxRunning = Math.max(gate.maxRunning, gate.running);
      if (gate.calls === 1) await gate.held;
      gate.running--;
      return { files: 1, sorted: 0, changed: 0, failed: 0, ms: 1, reviewed: 0 } as never;
    },
  };
});
const { createUiServer } = await import('../src/server.js');

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const cleanup: Array<() => void> = [];
afterAll(() => { for (const c of cleanup) c(); });

describe('a note added while a pass runs', () => {
  it('is sorted by a pass that starts when the running one ends, and the passes never overlap', async () => {
    gate.held = new Promise<void>(r => { gate.release = r; });
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-sweepagain-'));
    const port = await freePort();
    const server: http.Server = createUiServer({ port, mcpPort: port + 1, root, autoSweep: true });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    cleanup.push(() => { gate.release(); server.close(); fs.rmSync(root, { recursive: true, force: true }); });
    const origin = `http://localhost:${port}`;
    const add = (text: string) => fetch(`${origin}/api/me/add`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ kind: 'note', text, share: 'private' }) });
    expect((await add('First note, typed right after the import.')).status).toBe(200);
    const until = async (f: () => boolean, ms: number) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await sleep(100); } return f(); };
    expect(await until(() => gate.calls === 1, 20000), 'the first pass starts a few seconds after the note').toBe(true);
    // Three more notes while that pass is still running.
    for (const t of ['Second note.', 'Third note.', 'Fourth note.']) expect((await add(t)).status).toBe(200);
    await sleep(4500); // longer than the delay after the last change: the request for a pass arrives and the old code threw it away
    expect(gate.calls).toBe(1);
    gate.release();
    expect(await until(() => gate.calls === 2, 20000), 'one more pass follows the running one').toBe(true);
    await sleep(4500);
    expect(gate.calls, 'one pass for all three notes, not one each').toBe(2);
    expect(gate.maxRunning, 'never two at once').toBe(1);
  }, 60_000);
});
