// Measured numbers for the patent's examples (2026-11-05): (a) an order-bound budget proof against an unbound one, and (b) ring
// signature size and time by ring size. Proof of concept code, not audited; times are this machine's, with its load recorded.
// Usage: tsx scripts/measure-proofs.mts [--runs 20] [--out file.json]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createRequest, newAppKey, verifyResponse } from '../src/verify/protocol.js';
import { cartRequest, checkCart } from '../src/verify/deals.js';
import { decide, demoIssuersPublic, getDemoCredentials, setSelfValue, submitRequest } from '../src/verify/holder.js';
import { ringSign, ringVerify } from '../src/demand/ring.js';
import { keygen } from '../src/market/zk.js';

const args = process.argv.slice(2);
const RUNS = Number(args[args.indexOf('--runs') + 1]) || 20;
const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return Math.round(s[Math.floor(s.length / 2)] * 10) / 10; };
const p95 = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] * 10) / 10; };
const out: Record<string, unknown> = { commit: execSync('git rev-parse --short HEAD').toString().trim(), node: process.version, cpus: os.cpus().length, loadStart: os.loadavg(), runs: RUNS, at: new Date().toISOString() };

// (a) The same "budget at least the total" statement, once bound to an order's hash and once not.
const root = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'measure-proofs-'));
getDemoCredentials(root, { birthYear: 1990, balance: 5200, region: 'US' }, RUNS * 2 + 4);
setSelfValue(root, 'budget_usd', 800);
const shop = newAppKey();
const SHOP = 'http://127.0.0.1:3470';
const trusted = demoIssuersPublic();
const rows: Record<'bound' | 'unbound', { prove: number[]; verify: number[]; bytes: number[] }> = { bound: { prove: [], verify: [], bytes: [] }, unbound: { prove: [], verify: [], bytes: [] } };
for (let i = 0; i < RUNS; i++) {
  const total = 300 + (i % 4);
  for (const kind of ['bound', 'unbound'] as const) {
    const checkoutHash = `${'ab'.repeat(16)}${i.toString(16).padStart(32, '0')}`;
    const req = kind === 'bound'
      ? cartRequest({ rpId: SHOP, rpName: 'Maple & Pine', secretKeyHex: shop.secretKeyHex, totalUsd: total, checkoutHash })
      : createRequest({ rpId: SHOP, rpName: 'Maple & Pine', secretKeyHex: shop.secretKeyHex, statements: [{ type: 'atLeast', attr: 'budget_usd', min: total }], purpose: 'Does this order fit?' });
    const p = submitRequest(root, req, 'web');
    const t0 = performance.now();
    const d = decide(root, p.id, 'allow');
    rows[kind].prove.push(performance.now() - t0);
    if (d.status !== 'allowed') throw new Error(`${kind} run ${i}: ${d.status} ${d.error ?? ''}`);
    rows[kind].bytes.push(Buffer.byteLength(JSON.stringify(d.response)));
    const seen = { nonces: new Set<string>(), commitments: new Set<string>() };
    const t1 = performance.now();
    const r = kind === 'bound'
      ? checkCart(d.response!, req, { checkoutHash, totalUsd: total, trustedIssuers: trusted, seen })
      : verifyResponse(d.response!, req, { trustedIssuers: trusted, seen, acceptSelfAsserted: true });
    rows[kind].verify.push(performance.now() - t1);
    if (!r.ok) throw new Error(`${kind} run ${i} did not verify: ${r.errors.join('; ')}`);
  }
  // A new month's budget for each pair, so the question budget does not stop the run (it counts distinct statements per fact).
  fs.rmSync(path.join(root, 'verify'), { recursive: true, force: true });
  getDemoCredentials(root, { birthYear: 1990, balance: 5200, region: 'US' }, 4);
  setSelfValue(root, 'budget_usd', 800);
}
out.a = Object.fromEntries((['bound', 'unbound'] as const).map(k => [k, { proofBytesMedian: med(rows[k].bytes), proveMsMedian: med(rows[k].prove), proveMsP95: p95(rows[k].prove), verifyMsMedian: med(rows[k].verify), verifyMsP95: p95(rows[k].verify) }]));

// (b) Linkable ring signatures by ring size.
const ringOut: Array<Record<string, number>> = [];
for (const n of [2, 8, 16, 32, 64, 128, 256]) {
  const keys = Array.from({ length: n }, () => keygen());
  const ring = keys.map(k => k.public);
  const me = Math.floor(n / 2);
  const sign: number[] = [], verify: number[] = [], bytes: number[] = [];
  const reps = n >= 128 ? Math.max(5, Math.floor(RUNS / 4)) : RUNS;
  for (let i = 0; i < reps; i++) {
    const msg = ['measure', String(n), String(i)];
    const t0 = performance.now();
    const sig = ringSign(msg, ring, me, keys[me].secret, `board|2026-W45|slot${i % 3}`);
    sign.push(performance.now() - t0);
    bytes.push(Buffer.byteLength(JSON.stringify(sig)));
    const t1 = performance.now();
    if (!ringVerify(msg, ring, sig, `board|2026-W45|slot${i % 3}`)) throw new Error(`ring ${n} did not verify`);
    verify.push(performance.now() - t1);
  }
  ringOut.push({ ringSize: n, reps, signatureBytes: med(bytes), signMsMedian: med(sign), verifyMsMedian: med(verify), verifyMsP95: p95(verify) });
}
out.b = ringOut;
out.loadEnd = os.loadavg();
fs.rmSync(root, { recursive: true, force: true });
const i = args.indexOf('--out');
if (i >= 0) fs.writeFileSync(args[i + 1], JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 1));
