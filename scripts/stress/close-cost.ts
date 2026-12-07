/**
 * Which step of "open for append, write one line, close" costs the milliseconds? Each step is timed on its own, on logs
 * of growing size, so the cost can be put on the open, the write or the close (a scanner that reads a file each time it
 * is closed after a change would put it on the close, and make it grow with the file).
 *
 * Usage: node --import tsx scripts/stress/close-cost.ts [--sizes 0,64,128,256,780,4000,20000] [--n 200] [--dir <folder>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { cleanup, machine, median, pct, runDir, uptimeLine } from './lib.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const SIZES = arg('--sizes', '0,64,128,256,780,4000,20000').split(',').map(Number);
const N = Number(arg('--n', '200'));
const own = !arg('--dir', '');
const base = own ? runDir('close-cost') : arg('--dir', '');
fs.mkdirSync(base, { recursive: true });

const line = `${JSON.stringify({ grantId: 'g_0123456789ab', vendor: 'Everything shareable', surface: 'mcp-http', action: 'search', ids: ['n_a1b2c3d4e5f6a7b8c9d0'], bytes: 4123, outcome: 'ok', ts: '2026-10-27T07:00:00.000Z' })}\n`;
console.log(`machine: ${uptimeLine()}`);
for (const kb of SIZES) {
  const dir = fs.mkdtempSync(path.join(base, `c${kb}-`));
  const file = path.join(dir, 'access-log.jsonl');
  fs.writeFileSync(file, kb ? line.repeat(Math.ceil(kb * 1024 / line.length)) : '', { mode: 0o600 });
  const open: number[] = [], write: number[] = [], close: number[] = [], closeClean: number[] = [], rplus: number[] = [];
  for (let i = 0; i < N; i++) {
    let t = performance.now();
    const fd = fs.openSync(file, 'a', 0o600);
    open.push(performance.now() - t);
    t = performance.now();
    fs.writeSync(fd, line);
    write.push(performance.now() - t);
    t = performance.now();
    fs.closeSync(fd);
    close.push(performance.now() - t);
    // The same open and close with no write in between: is it the change that costs?
    t = performance.now();
    fs.closeSync(fs.openSync(file, 'a', 0o600));
    closeClean.push(performance.now() - t);
  }
  // A file kept open: many writes, one close at the end.
  const fd = fs.openSync(file, 'a', 0o600);
  const t0 = performance.now();
  for (let i = 0; i < N; i++) fs.writeSync(fd, line);
  const heldPerWrite = (performance.now() - t0) / N;
  const tc = performance.now();
  fs.closeSync(fd);
  const heldClose = performance.now() - tc;
  // Open for read and write (not append) at the end, write, close: does the open mode matter?
  for (let i = 0; i < N / 4; i++) {
    const t = performance.now();
    const f2 = fs.openSync(file, 'r+');
    fs.writeSync(f2, line, fs.fstatSync(f2).size);
    fs.closeSync(f2);
    rplus.push(performance.now() - t);
  }
  console.log(JSON.stringify({
    startKb: kb, endKb: Math.round(fs.statSync(file).size / 1024), ...machine(),
    openP50: median(open), writeP50: median(write), closeAfterWriteP50: median(close), closeAfterWriteP95: pct(close, 0.95), openCloseNoWriteP50: median(closeClean),
    heldFdPerWrite: +heldPerWrite.toFixed(4), heldFdFinalClose: +heldClose.toFixed(2), rPlusWriteCloseP50: median(rplus),
  }));
}
if (own) cleanup(base);
