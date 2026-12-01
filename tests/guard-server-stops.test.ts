// A tool server that stops listening, or stops (2026-10-27, from the matrix against the real filesystem server: a server
// command that fails). Guard wrote to it, the write failed (EPIPE), nothing listened for that error, and Guard itself
// crashed with a stack trace: the AI app's question got no answer. And Guard finished when the server ended, before it had
// read the server's last words, which are often the reason it stopped: the app's log lost them. Through the real command,
// as an AI app starts it.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

/** Starts `shrugbit guard` in front of a made-up server (a few lines of Node), sends the lines after a wait, reads to the end. */
function guard(server: string, lines: string[], waitMs: number): Promise<{ out: string; err: string; code: number | null }> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-stops-'));
  roots.push(home);
  const p = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts', 'guard', '--name', 'Files', '--', process.execPath, '-e', server], { env: { ...process.env, SHRUGBIT_HOME: home }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  p.stdout.on('data', (c: Buffer) => { out += c.toString(); });
  p.stderr.on('data', (c: Buffer) => { err += c.toString(); });
  p.stdin.on('error', () => { /* Guard may already be gone */ });
  setTimeout(() => { for (const l of lines) p.stdin.write(`${l}\n`); }, waitMs);
  return new Promise(resolve => { p.on('close', code => resolve({ out, err, code })); });
}
const INIT = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });

describe('a server that stops listening while it still runs', () => {
  it('the question gets an honest error, and Guard does not crash', async () => {
    // The server closes its input at once (the pipe's end, not only the stream), stays up 4 s, then exits 3. Guard writes
    // the question to a pipe nobody reads.
    const r = await guard("require('fs').closeSync(0); setTimeout(() => process.exit(3), 4000)", [INIT], 2500);
    expect(r.err).not.toMatch(/EPIPE|Unhandled 'error' event/);
    const replies = r.out.trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
    expect(replies).toEqual([{ jsonrpc: '2.0', id: 1, error: { code: -32002, message: 'Files stopped before it answered. Shrugbit Guard passed nothing.' } }]);
    expect(r.code).toBe(3);
  }, 60_000);
});

describe('a server that cannot start', () => {
  it('its last words reach the app\'s log, even when they come just after it ends', async () => {
    // A launcher that exits at once, leaving a helper that says why 0.3 s later on the same error stream (as a wrapper
    // script can). Guard now reads the server's output to its end (at most 2 s after the server stops).
    const helper = "setTimeout(() => process.stderr.write('Error: the settings file is missing\\\\n'), 300)";
    const r = await guard(`require('child_process').spawn(process.execPath, ['-e', "${helper}"], { stdio: ['ignore', 'ignore', 'inherit'] }); process.exit(4)`, [], 0);
    expect(r.err).toContain('Error: the settings file is missing');
    expect(r.code).toBe(4);
  }, 60_000);
});
