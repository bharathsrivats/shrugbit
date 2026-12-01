/**
 * A soak's result read again, with the machine's load beside each minute. Other work shares this computer, so the drift
 * between the first and the last ten minutes is also given for the minutes when the machine was about as busy (load within
 * the same band), and the memory fit is shown minute by minute.
 *
 * Usage: node --import tsx scripts/stress/soak-report.ts <soak.json> [--band 6]
 */
import fs from 'node:fs';
import { median, slope } from './lib.js';

const file = process.argv[2];
const i = process.argv.indexOf('--band');
const band = i >= 0 ? Number(process.argv[i + 1]) : 6;
const r = JSON.parse(fs.readFileSync(file, 'utf8')) as { samples: Array<{ minute: number; load1: number; allP50: number; allP95: number; calls: number; errors: number; serve: { rssMb: number; fds: number } }>; probeServe: Array<{ minute: number; heap: number; rss: number; fds: number; loopP99: number; loopMax: number }>; opts: { minutes: number } };
const total = r.opts.minutes;
const rows = r.samples.filter(s => s.minute >= 5 && s.minute <= total);
const quiet = rows.filter(s => s.load1 <= band);
const early = quiet.filter(s => s.minute < total / 3), late = quiet.filter(s => s.minute > (2 * total) / 3);
const p = (xs: number[]) => median(xs);
console.log(JSON.stringify({
  minutes: rows.map(s => `${s.minute.toFixed(0)}: p50 ${Math.round(s.allP50)} ms, p95 ${Math.round(s.allP95)} ms, load ${s.load1}, errors ${s.errors}`),
  loadBand: band,
  matched: { earlyMinutes: early.length, earlyP50: p(early.map(s => s.allP50)), earlyLoad: p(early.map(s => s.load1)), lateMinutes: late.length, lateP50: p(late.map(s => s.allP50)), lateLoad: p(late.map(s => s.load1)), change: early.length && late.length ? +((p(late.map(s => s.allP50)) / p(early.map(s => s.allP50)) - 1) * 100).toFixed(1) : null },
  heapAfterGc: (() => { const xs = r.probeServe.filter(x => x.minute >= 5 && x.minute <= total); const f = slope(xs.map(x => x.minute / 60), xs.map(x => x.heap)); return { first: xs[0]?.heap, last: xs.at(-1)?.heap, perHour: +f.slope.toFixed(2), upper95: +(f.slope + 2 * f.se).toFixed(2), r2: +f.r2.toFixed(2) }; })(),
  fdsInside: (() => { const xs = r.probeServe.filter(x => x.minute >= 5 && x.minute <= total); const f = slope(xs.map(x => x.minute / 60), xs.map(x => x.fds)); return { min: Math.min(...xs.map(x => x.fds)), max: Math.max(...xs.map(x => x.fds)), perHour: +f.slope.toFixed(2), upper95: +(f.slope + 2 * f.se).toFixed(2) }; })(),
  loopStallsOver2s: r.probeServe.filter(x => x.loopMax > 2000).map(x => `${x.minute.toFixed(1)} min: ${Math.round(x.loopMax)} ms`),
}, null, 1));
