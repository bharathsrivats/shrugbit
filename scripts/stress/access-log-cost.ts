/**
 * Why does writing one access-log line cost more as the log grows? (BENCHMARKS 33.5: 2.4 ms on a short log, 12 ms on a
 * 780 KB one, blamed on the antivirus opening the file twice.) This measures the product's own append (appendAccess) on
 * logs of growing size, then each system call it makes on its own, so the cost can be pinned to one of them.
 *
 * Usage: node --import tsx scripts/stress/access-log-cost.ts [--sizes 0,100,780,4000,20000] [--n 300] [--dir <folder>]
 * Sizes are in KB. --dir runs it in another folder (a fresh disk image, say) to compare file systems or scanners.
 */
import fs from 'node:fs';
import path from 'node:path';
import { cleanup, machine, median, pct, runDir, uptimeLine } from './lib.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const SIZES = arg('--sizes', '0,100,780,4000,20000').split(',').map(Number);
const N = Number(arg('--n', '300'));
const base = arg('--dir', '') || runDir('access-log-cost');
if (arg('--dir', '')) fs.mkdirSync(base, { recursive: true });

async function main() {
  const { appendAccess } = await import('../../src/connect/ledger.js');
  const { forgetRoot } = await import('../../src/secure/vault-fs.js');
  const rows: Array<Record<string, number | string>> = [];
  const line = JSON.stringify({ grantId: 'g_0123456789ab', vendor: 'Everything shareable', surface: 'mcp-http', action: 'search', ids: ['n_a1b2c3d4e5f6a7b8c9d0', 'n_b1b2c3d4e5f6a7b8c9d0'], bytes: 4123, outcome: 'ok', ts: new Date().toISOString() });
  console.log(`machine: ${uptimeLine()}`);
  for (const kb of SIZES) {
    const root = fs.mkdtempSync(path.join(base, `v${kb}-`));
    const file = path.join(root, 'access-log.jsonl');
    const lines = Math.ceil((kb * 1024) / (line.length + 1));
    if (kb) fs.writeFileSync(file, `${line}\n`.repeat(lines), { mode: 0o600 });
    const time = (f: () => void) => { const xs: number[] = []; for (let i = 0; i < N; i++) { const t = performance.now(); f(); xs.push(performance.now() - t); } return xs; };
    // The whole product call, as an app's read pays it.
    const product = time(() => appendAccess({ grantId: 'g_0123456789ab', vendor: 'Everything shareable', surface: 'mcp-http', action: 'search', ids: ['n_a1b2c3d4e5f6a7b8c9d0'], bytes: 4123, outcome: 'ok' }, root));
    // Its parts, one at a time.
    const openReadClose = time(() => { const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(1); fs.readSync(fd, b, 0, 1, Math.max(0, fs.fstatSync(fd).size - 1)); fs.closeSync(fd); });
    const openAppendClose = time(() => { fs.closeSync(fs.openSync(file, 'a')); });
    const appendOne = time(() => fs.appendFileSync(file, `${line}\n`, { mode: 0o600 }));
    const stat = time(() => fs.statSync(file));
    const fd = fs.openSync(file, 'a');
    const heldWrite = time(() => fs.writeSync(fd, `${line}\n`));
    fs.closeSync(fd);
    const size = fs.statSync(file).size;
    const row = {
      startKb: kb, endKb: Math.round(size / 1024), machine: JSON.stringify(machine()),
      productP50: median(product), productP95: pct(product, 0.95),
      endsCleanlyCheckP50: median(openReadClose), openAppendCloseNoWriteP50: median(openAppendClose), appendFileSyncP50: median(appendOne), appendFileSyncP95: pct(appendOne, 0.95), statP50: median(stat), writeOnHeldFdP50: median(heldWrite),
    };
    rows.push(row);
    console.log(JSON.stringify(row));
    forgetRoot(root);
  }
  return rows;
}

main().then(() => { if (!arg('--dir', '')) cleanup(base); }).catch(e => { console.error(e); if (!arg('--dir', '')) cleanup(base); process.exit(1); });
