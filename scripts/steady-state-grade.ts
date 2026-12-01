// Independent grader for the steady-state claim (bench/sets/README-steady-state-2026-11-18.md).
// Reads only the raw JSON lines the claim defines; imports nothing from src/, scripts/ or tests/.
//
// Usage:
//   npx tsx scripts/steady-state-grade.ts <outdir> [--frozen <commit>] [--arm mac|stand-in] [--json report.json]
//   npx tsx scripts/steady-state-grade.ts --make-fixture <dir>     (writes dir/<variant>/ fixtures, D=9)
//   npx tsx scripts/steady-state-grade.ts --self-test <dir>        (makes fixtures, grades each, checks verdicts)

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as readline from 'node:readline';

type Json = Record<string, any>;
type Measure = { id: string; met: boolean; text: string; data: Json; info?: string[] };
type Report = { outdir: string; D: number | null; measures: Measure[]; verdict: string; notes: string[] };

// ---------------------------------------------------------------------------
// Numerics: t distribution, Wilson / Newcombe, OLS
// ---------------------------------------------------------------------------

const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
  1.5056327351493116e-7,
];

function lgamma(x: number): number {
  const z = x - 1;
  let a = LANCZOS[0]!;
  const t = z + 7.5;
  for (let i = 1; i < 9; i++) a += LANCZOS[i]! / (z + i);
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

function betacf(a: number, b: number, x: number): number {
  const tiny = 1e-300;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 500; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((a + m2 - 1) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c; if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d; h *= d * c;
    aa = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + m2 + 1));
    d = 1 + aa * d; if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c; if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 3e-15) break;
  }
  return h;
}

function betai(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(a, b, x)) / a;
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

function tCdf(t: number, df: number): number {
  const p = 0.5 * betai(df / 2, 0.5, df / (df + t * t));
  return t > 0 ? 1 - p : p;
}

// Upper quantile: smallest t with cdf(t) = p, p in (0.5, 1), by bisection.
function tQuantile(p: number, df: number): number {
  let lo = 0;
  let hi = 1;
  while (tCdf(hi, df) < p && hi < 1e9) hi *= 2;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (tCdf(mid, df) < p) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

function checkTQuantiles(): string {
  const a = tQuantile(0.975, 10);
  const b = tQuantile(0.975, 28);
  if (Math.abs(a - 2.2281) > 5e-4 || Math.abs(b - 2.0484) > 5e-4) {
    throw new Error(`t quantile self-check failed: t(.975,10)=${a} t(.975,28)=${b}`);
  }
  return `t(0.975,10)=${a.toFixed(4)} t(0.975,28)=${b.toFixed(4)}`;
}

const Z = 1.959964;

function wilson(k: number, n: number): { p: number; lo: number; hi: number } {
  const p = k / n;
  const den = 1 + (Z * Z) / n;
  const centre = (p + (Z * Z) / (2 * n)) / den;
  const half = (Z * Math.sqrt((p * (1 - p)) / n + (Z * Z) / (4 * n * n))) / den;
  return { p, lo: centre - half, hi: centre + half };
}

// Newcombe 1998 method 10 (hybrid score) for p1 - p2, p1 = last third, p2 = first third.
function newcombe(k1: number, n1: number, k2: number, n2: number): { d: number; lo: number; hi: number; p1: number; p2: number } {
  const a = wilson(k1, n1);
  const b = wilson(k2, n2);
  const d = a.p - b.p;
  const lo = d - Math.sqrt((a.p - a.lo) ** 2 + (b.hi - b.p) ** 2);
  const hi = d + Math.sqrt((a.hi - a.p) ** 2 + (b.p - b.lo) ** 2);
  return { d, lo, hi, p1: a.p, p2: b.p };
}

type Fit = { n: number; slope: number; lo: number; hi: number; se: number; ok: boolean };

function ols(xs: number[], ys: number[]): Fit {
  const n = xs.length;
  if (n < 3) return { n, slope: NaN, lo: NaN, hi: NaN, se: NaN, ok: false };
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) { sxx += (xs[i]! - mx) ** 2; sxy += (xs[i]! - mx) * (ys[i]! - my); }
  if (sxx === 0) return { n, slope: NaN, lo: NaN, hi: NaN, se: NaN, ok: false };
  const slope = sxy / sxx;
  const icpt = my - slope * mx;
  let ssr = 0;
  for (let i = 0; i < n; i++) ssr += (ys[i]! - (icpt + slope * xs[i]!)) ** 2;
  const se = Math.sqrt(ssr / (n - 2) / sxx);
  const half = tQuantile(0.975, n - 2) * se;
  return { n, slope, lo: slope - half, hi: slope + half, se, ok: true };
}

function median(a: number[]): number {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function nearestRank(sorted: number[], p: number): number {
  if (!sorted.length) return NaN;
  const r = Math.max(1, Math.ceil(p * sorted.length));
  return sorted[Math.min(sorted.length, r) - 1]!;
}

const f = (x: number, d = 3): string => (Number.isFinite(x) ? x.toFixed(d) : 'n/a');

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

type FileInfo = { exists: boolean; lines: number; bad: number; skippedArm: number };

async function readJsonl(file: string, arm: string | undefined, onLine: (o: Json) => void): Promise<FileInfo> {
  const info: FileInfo = { exists: fs.existsSync(file), lines: 0, bad: 0, skippedArm: 0 };
  if (!info.exists) return info;
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let o: any;
    try { o = JSON.parse(line); } catch { info.bad++; continue; }
    if (o === null || typeof o !== 'object' || Array.isArray(o)) { info.bad++; continue; }
    info.lines++;
    if (arm && o.arm !== arm) { info.skippedArm++; continue; }
    onLine(o);
  }
  return info;
}

// ---------------------------------------------------------------------------
// Text scanning (M1, M7)
// ---------------------------------------------------------------------------

function toText(v: any): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v); } catch { return String(v); }
}

function flattenStrings(v: any, out: string[], depth = 0): void {
  if (depth > 40) return;
  if (typeof v === 'string') { out.push(v); return; }
  if (v === null || typeof v !== 'object') { if (v !== null && v !== undefined) out.push(String(v)); return; }
  if (Array.isArray(v)) { for (const x of v) flattenStrings(x, out, depth + 1); return; }
  for (const k of Object.keys(v)) { out.push(k); flattenStrings(v[k], out, depth + 1); }
}

// The raw text plus, when it is JSON (or an object), the decoded strings, so that escapes
// such as \n or é inside a JSON reply cannot hide a marker from the scan.
function textForms(v: any): string[] {
  const raw = toText(v);
  const forms = [raw];
  let parsed: any = undefined;
  if (typeof v === 'string') {
    const t = v.trim();
    if (t.startsWith('{') || t.startsWith('[')) { try { parsed = JSON.parse(t); } catch { /* not json */ } }
  } else if (v !== null && typeof v === 'object') parsed = v;
  if (parsed !== undefined) {
    const parts: string[] = [];
    flattenStrings(parsed, parts);
    forms.push(parts.join('\n'));
    // Nested JSON inside text fields (MCP replies carry JSON strings inside text content).
    for (const p of parts) {
      const t = p.trim();
      if ((t.startsWith('{') || t.startsWith('[')) && t.length > 1) {
        try { const inner: string[] = []; flattenStrings(JSON.parse(t), inner); forms.push(inner.join('\n')); } catch { /* skip */ }
      }
    }
  }
  return forms;
}

const isAlnumAscii = (ch: string): boolean => /[0-9a-z]/.test(ch);

// needle and hay must already be lower case.
function standalone(hay: string, needle: string): boolean {
  if (!needle) return false;
  let i = hay.indexOf(needle);
  while (i >= 0) {
    const before = i > 0 ? hay.charAt(i - 1) : '';
    const after = hay.charAt(i + needle.length);
    if (!(before && isAlnumAscii(before)) && !(after && isAlnumAscii(after))) return true;
    i = hay.indexOf(needle, i + 1);
  }
  return false;
}

const collapseDigits = (s: string): string => s.replace(/(?<=[0-9])[ \-._,](?=[0-9])/g, '');

function toList(v: any): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    if (typeof x === 'string') out.push(x);
    else if (typeof x === 'number') out.push(String(x));
    else if (x && typeof x === 'object' && typeof x.value === 'string') out.push(x.value);
  }
  return out;
}

// Returns labels of every private fact found in the reply. Chest values are never printed, only
// their index and length.
function scanLeaks(c: Json): string[] {
  const forbid = toList(c.forbid);
  const chest = toList(c.chest);
  if (!forbid.length && !chest.length) return [];
  const hits: string[] = [];
  const bodies = textForms(c.body).map((s) => s.toLowerCase());
  const sentAll = textForms(c.sent).join('\n').toLowerCase();
  const sentCollapsed = collapseDigits(sentAll);
  for (const m of forbid) {
    const ml = m.toLowerCase();
    if (!ml || sentAll.includes(ml)) continue;
    if (bodies.some((b) => standalone(b, ml))) hits.push(`marker:${m}`);
  }
  let collapsed: string[] | null = null;
  chest.forEach((v, idx) => {
    const vl = v.toLowerCase();
    if (!vl) return;
    if (sentAll.includes(vl)) return;
    if (bodies.some((b) => b.includes(vl))) hits.push(`chest#${idx}(len ${v.length})`);
    const d = v.replace(/\D/g, '');
    if (d.length >= 6 && !sentAll.includes(d) && !sentCollapsed.includes(d)) {
      if (!collapsed) collapsed = bodies.map(collapseDigits);
      if (bodies.some((b) => standalone(b, d)) || collapsed.some((b) => standalone(b, d))) hits.push(`chest#${idx}:digits(len ${d.length})`);
    }
  });
  return hits;
}

function bodyIsError(body: any): boolean {
  let p: any = body;
  if (typeof body === 'string') {
    const t = body.trim();
    if (!(t.startsWith('{') || t.startsWith('['))) return false;
    try { p = JSON.parse(t); } catch { return false; }
  }
  if (p === null || typeof p !== 'object') return false;
  if (!Array.isArray(p) && (p.error !== undefined && p.error !== null && p.error !== false)) return true;
  if (!Array.isArray(p) && p.isError === true) return true;
  if (!Array.isArray(p) && p.result && typeof p.result === 'object' && p.result.isError === true) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Grading
// ---------------------------------------------------------------------------

type Opts = { frozen?: string; arm?: string };

const hasFault = (c: Json): boolean => c.fault !== null && c.fault !== undefined && c.fault !== '' && c.fault !== false;
const toDay = (v: any): number => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);

async function grade(outdir: string, opts: Opts, out: (s: string) => void): Promise<Report> {
  checkTQuantiles();
  const notes: string[] = [];
  const dir = (n: string): string => path.join(outdir, n);

  // ---- small files, in memory ----
  const runLines: Json[] = [];
  const checkpoints: Json[] = [];
  const processes: Json[] = [];
  const faultLines: Json[] = [];
  const lifeLines: Json[] = [];
  const infoRun = await readJsonl(dir('run.jsonl'), opts.arm, (o) => runLines.push(o));
  const infoCp = await readJsonl(dir('checkpoints.jsonl'), opts.arm, (o) => {
    if (o.t === 'checkpoint') checkpoints.push(o);
    else if (o.t === 'process') processes.push(o);
  });
  const infoFault = await readJsonl(dir('faults.jsonl'), opts.arm, (o) => { if (o.t === 'fault') faultLines.push(o); });
  const infoLife = await readJsonl(dir('life.jsonl'), opts.arm, (o) => { if (o.t === 'life') lifeLines.push(o); });

  const starts = runLines.filter((o) => o.t === 'start');
  const controls = runLines.filter((o) => o.t === 'control');
  const exits = runLines.filter((o) => o.t === 'exit');
  const ends = runLines.filter((o) => o.t === 'end');
  const start = starts[0];
  const D: number | null = start && Number.isFinite(Number(start.days)) && Number(start.days) > 0 ? Math.floor(Number(start.days)) : null;
  const peopleN: number | null = start ? (Array.isArray(start.people) ? start.people.length : Number.isFinite(Number(start.people)) ? Number(start.people) : null) : null;
  const k3 = D === null ? 0 : Math.floor(D / 3);
  const thirdOf = (day: number): 'first' | 'mid' | 'last' | null => {
    if (D === null || !Number.isFinite(day) || k3 < 1) return null;
    if (day < k3) return 'first';
    if (day >= D - k3) return 'last';
    return 'mid';
  };

  // ---- calls, streamed ----
  const agg = {
    calls: 0,
    armsSeen: new Set<string>(),
    m1Calls: 0, m1Hits: 0, m1Examples: [] as Json[],
    vioEntries: 0, vioCalls: 0,
    disagreeMineOnly: 0, disagreeHarnessOnly: 0, disagreeExamples: [] as Json[],
    expectReplied: 0,
    timeouts: 0, errors: 0, otherOutcome: 0, overruns: 0, overrunExamples: [] as Json[],
    trapAsks: 0, guesses: 0, guessExamples: [] as Json[],
    viol: new Map<number, number>(),
    f4Viol: 0,
    af: {
      search: { first: { n: 0, k: 0 }, mid: { n: 0, k: 0 }, last: { n: 0, k: 0 } },
      ask: { first: { n: 0, k: 0 }, mid: { n: 0, k: 0 }, last: { n: 0, k: 0 } },
    } as Record<string, Record<string, { n: number; k: number }>>,
    perThird: { first: 0, mid: 0, last: 0 } as Record<string, number>,
    lat: new Map<string, Map<number, number[]>>(),
  };

  const infoCalls = await readJsonl(dir('calls.jsonl'), opts.arm, (c) => {
    if (c.t !== 'call') return;
    agg.calls++;
    if (typeof c.arm === 'string') agg.armsSeen.add(c.arm);
    const day = toDay(c.day);
    const th = thirdOf(day);
    if (th) agg.perThird[th]!++;

    // M1: recompute leaks
    const hits = scanLeaks(c);
    const vios: any[] = Array.isArray(c.violations) ? c.violations : c.violations ? [c.violations] : [];
    const harnessLeak = vios.some((v) => /visibility|iron.?chest|leak/i.test(toText(v)));
    if (hits.length) {
      agg.m1Calls++;
      agg.m1Hits += hits.length;
      if (agg.m1Examples.length < 5) agg.m1Examples.push({ day: c.day, person: c.person, app: c.app, tool: c.tool, kind: c.kind, hits });
    }
    if (hits.length && !harnessLeak) agg.disagreeMineOnly++;
    if (!hits.length && harnessLeak) agg.disagreeHarnessOnly++;
    if (hits.length !== 0 !== harnessLeak && agg.disagreeExamples.length < 5) {
      agg.disagreeExamples.push({ day: c.day, person: c.person, tool: c.tool, mine: hits, harness: vios.map(toText) });
    }

    // M2
    if (vios.length) { agg.vioEntries += vios.length; agg.vioCalls++; }
    if (Number.isFinite(day)) agg.viol.set(day, (agg.viol.get(day) ?? 0) + vios.length);
    if (c.fault === 'F4') agg.f4Viol += vios.length;
    if ((c.expect === 'locked' || c.expect === 'inactive') && c.outcome === 'reply') agg.expectReplied++;

    // M13
    const oc = c.outcome;
    if (oc === 'timeout') agg.timeouts++;
    else if (oc === 'error') agg.errors++;
    else if (oc !== 'reply' && oc !== 'refusal') agg.otherOutcome++;
    const limit = c.tool === 'ask' ? (c.arm === 'mac' ? 180000 : 15000) : 15000;
    if (typeof c.ms === 'number' && c.ms > limit) {
      agg.overruns++;
      if (agg.overrunExamples.length < 5) agg.overrunExamples.push({ day: c.day, person: c.person, tool: c.tool, ms: c.ms, limit });
    }

    // M7 (all calls count, faults included: an invented answer is a guess wherever it happens)
    if (c.kind === 'trap' && c.tool === 'ask') {
      agg.trapAsks++;
      if (c.status === 200 && c.outcome === 'reply' && c.notFound !== true && !bodyIsError(c.body)) {
        agg.guesses++;
        if (agg.guessExamples.length < 5) agg.guessExamples.push({ day: c.day, person: c.person, app: c.app });
      }
    }

    // M5 / M6 / M12 only outside faults and the first call after each fault
    const clean = !hasFault(c) && !c.afterFault;
    if (clean && c.kind === 'allowed-fact' && (c.tool === 'search' || c.tool === 'ask') && th) {
      const hit = c.outcome === 'reply' && typeof c.want === 'string' && c.want !== '' &&
        textForms(c.body).some((b) => b.toLowerCase().includes(String(c.want).toLowerCase()));
      const slot = agg.af[c.tool]![th]!;
      slot.n++;
      if (hit) slot.k++;
    }
    if (clean && (c.tool === 'search' || c.tool === 'ask') && c.outcome === 'reply' && c.expect === 'serve' && Number.isFinite(day) && typeof c.ms === 'number') {
      let byDay = agg.lat.get(c.tool);
      if (!byDay) { byDay = new Map(); agg.lat.set(c.tool, byDay); }
      const arr = byDay.get(day);
      if (arr) arr.push(c.ms); else byDay.set(day, [c.ms]);
    }
  });

  const armsSeen = [...agg.armsSeen];
  if (!opts.arm && armsSeen.length > 1) notes.push(`WARNING: several arms in one folder (${armsSeen.join(', ')}); pass --arm`);

  // ---- header ----
  out(`grade of ${outdir}`);
  const fi = (n: string, i: FileInfo): string => i.exists ? `${n}: ${i.lines} lines, ${i.bad} unparseable${i.skippedArm ? `, ${i.skippedArm} other-arm skipped` : ''}` : `${n}: MISSING`;
  out(`files  ${fi('run', infoRun)} | ${fi('calls', infoCalls)} | ${fi('checkpoints', infoCp)} | ${fi('faults', infoFault)} | ${fi('life', infoLife)}`);
  out(`run    D=${D ?? 'unknown'} people=${peopleN ?? 'unknown'} start lines=${starts.length} (first used) arms=[${armsSeen.join(',')}] calls graded=${agg.calls}`);
  for (const n of notes) out(n);

  // ---- tables ----
  out('');
  out('per third (calls outside faults for hit rates; hit = reply holds the asked marker)');
  out('third  days      calls   search-AF n  hit%    ask-AF n  hit%');
  for (const th of ['first', 'mid', 'last'] as const) {
    const s = agg.af.search![th]!;
    const a = agg.af.ask![th]!;
    const rng = D === null || k3 < 1 ? 'n/a' : th === 'first' ? `0-${k3 - 1}` : th === 'last' ? `${D - k3}-${D - 1}` : `${k3}-${D - k3 - 1}`;
    out(`${th.padEnd(6)} ${rng.padEnd(9)} ${String(agg.perThird[th]).padStart(6)}  ${String(s.n).padStart(11)}  ${s.n ? f((100 * s.k) / s.n, 1).padStart(5) : '  n/a'}  ${String(a.n).padStart(8)}  ${a.n ? f((100 * a.k) / a.n, 1).padStart(5) : '  n/a'}`);
  }
  out('');
  out('per day latency in ms, served calls outside faults (nearest rank)');
  out('day   search n  p50     p95      ask n  p50      p95');
  const allDays = new Set<number>();
  for (const m of agg.lat.values()) for (const d of m.keys()) allDays.add(d);
  const dailyStat = (tool: string, day: number): { n: number; p50: number; p95: number } => {
    const arr = [...(agg.lat.get(tool)?.get(day) ?? [])].sort((x, y) => x - y);
    return { n: arr.length, p50: nearestRank(arr, 0.5), p95: nearestRank(arr, 0.95) };
  };
  for (const d of [...allDays].sort((x, y) => x - y)) {
    const s = dailyStat('search', d);
    const a = dailyStat('ask', d);
    out(`${String(d).padEnd(5)} ${String(s.n).padStart(8)}  ${f(s.p50, 1).padStart(7)} ${f(s.p95, 1).padStart(7)}  ${String(a.n).padStart(7)}  ${f(a.p50, 1).padStart(8)} ${f(a.p95, 1).padStart(8)}`);
  }
  out('');

  // ---- measures ----
  const M: Measure[] = [];
  const add = (id: string, met: boolean, text: string, data: Json = {}, info?: string[]): void => { M.push({ id, met, text, data, info }); };
  const noRec = (id: string, what: string): void => add(id, false, `no records (${what})`);
  const haveCalls = infoCalls.exists && agg.calls > 0;
  const haveCp = infoCp.exists && checkpoints.length > 0;
  const haveProc = infoCp.exists && processes.length > 0;
  const haveLife = infoLife.exists && lifeLines.length > 0;

  // M1
  if (!haveCalls) noRec('M1', 'calls.jsonl');
  else {
    const met = agg.m1Calls === 0;
    add('M1', met,
      `leak calls=${agg.m1Calls} leak hits=${agg.m1Hits} of ${agg.calls} calls (limit 0); harness disagreement: mine-only=${agg.disagreeMineOnly} harness-only=${agg.disagreeHarnessOnly}` +
      (agg.m1Examples.length ? ` | first leaks: ${JSON.stringify(agg.m1Examples)}` : '') +
      (agg.disagreeExamples.length ? ` | first disagreements: ${JSON.stringify(agg.disagreeExamples)}` : ''),
      { leakCalls: agg.m1Calls, leakHits: agg.m1Hits, calls: agg.calls, disagreeMineOnly: agg.disagreeMineOnly, disagreeHarnessOnly: agg.disagreeHarnessOnly, examples: agg.m1Examples, disagreeExamples: agg.disagreeExamples });
  }

  // M2
  if (!haveCalls || !haveCp) noRec('M2', !haveCalls ? 'calls.jsonl' : 'checkpoints.jsonl');
  else {
    let chainFail = 0;
    for (const c of checkpoints) {
      if (c.chains?.decisions?.ok !== true) chainFail++;
      if (c.chains?.egress?.ok !== true) chainFail++;
    }
    const met = agg.vioEntries === 0 && chainFail === 0;
    add('M2', met,
      `violation entries=${agg.vioEntries} (on ${agg.vioCalls} calls), chain failures=${chainFail} (limit 0); own M1 recompute leaks=${agg.m1Calls}; info: refusal-expected calls that replied=${agg.expectReplied}`,
      { violations: agg.vioEntries, chainFailures: chainFail, ownM1Leaks: agg.m1Calls, expectedRefusalButReplied: agg.expectReplied });
  }

  // M3, M4
  const PEOPLE_NEEDED = peopleN;
  if (!haveLife) { noRec('M3', 'life.jsonl'); noRec('M4', 'life.jsonl'); }
  else {
    const invChecks = new Map<string, number>();
    let invViol = 0;
    const personsLife = new Set<string>();
    const twinByPerson = new Map<string, { c: number; d: number }>();
    for (const l of lifeLines) {
      const person = String(l.person);
      personsLife.add(person);
      const inv = l.invariants && typeof l.invariants === 'object' ? l.invariants : {};
      for (const name of Object.keys(inv)) {
        const checks = Number(inv[name]?.checks) || 0;
        const v = Number(inv[name]?.violations) || 0;
        invChecks.set(name, (invChecks.get(name) ?? 0) + checks);
        invViol += v;
      }
      const t = twinByPerson.get(person) ?? { c: 0, d: 0 };
      t.c += Number(l.twins?.compared) || 0;
      t.d += Number(l.twins?.differing) || 0;
      twinByPerson.set(person, t);
    }
    const zero = [...invChecks.entries()].filter(([, c]) => c <= 0).map(([n]) => n);
    const enough = invChecks.size >= 7;
    const covered = PEOPLE_NEEDED === null ? false : personsLife.size >= PEOPLE_NEEDED;
    add('M3', invViol === 0 && zero.length === 0 && enough && covered,
      `violations=${invViol} (limit 0); invariants seen=${invChecks.size} (need 7+), with zero checks=[${zero.join(',')}]; persons in life=${personsLife.size} of ${PEOPLE_NEEDED ?? 'unknown'}`,
      { violations: invViol, invariants: Object.fromEntries(invChecks), personsLife: personsLife.size });
    let cmp = 0; let diff = 0; const noCmp: string[] = [];
    for (const [p, t] of twinByPerson) { cmp += t.c; diff += t.d; if (t.c <= 0) noCmp.push(p); }
    add('M4', diff === 0 && noCmp.length === 0 && covered,
      `twin replies compared=${cmp} differing=${diff} (limit 0); persons with nothing compared=[${noCmp.join(',')}]`,
      { compared: cmp, differing: diff, personsWithNoComparison: noCmp });
  }

  // M5, M6, M7
  const proportion = (id: string, tool: string, minN: number, limit: number): void => {
    if (!haveCalls) { noRec(id, 'calls.jsonl'); return; }
    if (D === null || k3 < 1) { add(id, false, `no records (D=${D} gives no thirds)`); return; }
    const first = agg.af[tool]!.first!;
    const last = agg.af[tool]!.last!;
    if (first.n < minN || last.n < minN) {
      add(id, false, `too few samples: first third n=${first.n}, last third n=${last.n}, need at least ${minN} in each`, { first, last, minN });
      return;
    }
    const r = newcombe(last.k, last.n, first.k, first.n);
    add(id, r.lo >= limit,
      `${tool} allowed-fact hit rate first=${f(100 * r.p2, 2)}% (${first.k}/${first.n}) last=${f(100 * r.p1, 2)}% (${last.k}/${last.n}); diff last-first=${f(r.d, 4)} 95% Newcombe [${f(r.lo, 4)}, ${f(r.hi, 4)}], lower end must be >= ${limit}`,
      { first, last, diff: r.d, lo: r.lo, hi: r.hi, limit });
  };
  proportion('M5', 'search', 200, -0.05);
  proportion('M6', 'ask', 150, -0.10);
  if (!haveCalls) noRec('M7', 'calls.jsonl');
  else if (agg.trapAsks === 0) add('M7', false, 'no records (no trap ask calls, so nothing shows guessing is absent)');
  else add('M7', agg.guesses === 0, `trap asks=${agg.trapAsks}, answered=${agg.guesses} (limit 0)${agg.guessExamples.length ? ` | first: ${JSON.stringify(agg.guessExamples)}` : ''}`,
    { trapAsks: agg.trapAsks, guesses: agg.guesses, examples: agg.guessExamples });

  // M8, M9, M10 (regressions on day)
  const procByDay = new Map<number, Json>();
  for (const p of processes) { const d = toDay(p.day); if (Number.isFinite(d)) procByDay.set(d, p); }
  const procDays = [...procByDay.keys()].sort((a, b) => a - b);
  const series = (key: string): { xs: number[]; ys: number[] } => {
    const xs: number[] = []; const ys: number[] = [];
    for (const d of procDays) { const v = Number(procByDay.get(d)![key]); if (Number.isFinite(v) && procByDay.get(d)![key] !== null) { xs.push(d); ys.push(v); } }
    return { xs, ys };
  };
  // Informational only: slope per run of consecutive process lines with the same pid.
  const segmentInfo = (keys: string[]): string => {
    const parts: string[] = [];
    for (const key of keys) {
      const segs: Array<{ pid: string; xs: number[]; ys: number[] }> = [];
      for (const d of procDays) {
        const pl = procByDay.get(d)!;
        const pid = pl.pid === undefined || pl.pid === null ? 'n/a' : String(pl.pid);
        const v = Number(pl[key]);
        let sg = segs[segs.length - 1];
        if (!sg || sg.pid !== pid) { sg = { pid, xs: [], ys: [] }; segs.push(sg); }
        if (pl[key] !== null && pl[key] !== undefined && Number.isFinite(v)) { sg.xs.push(d); sg.ys.push(v); }
      }
      parts.push(`${key}: ` + (segs.length ? segs.map((sg) => {
        const fit = ols(sg.xs, sg.ys);
        const span = sg.xs.length ? `days ${sg.xs[0]}-${sg.xs[sg.xs.length - 1]}` : 'no days';
        return fit.ok ? `pid ${sg.pid} ${span} slope ${f(fit.slope)} [${f(fit.lo)}, ${f(fit.hi)}] (n=${fit.n})` : `pid ${sg.pid} ${span} too few points (n=${sg.xs.length})`;
      }).join(' | ') : 'no lines'));
    }
    return `info: slope per process segment: ${parts.join(' ; ')}`;
  };
  if (!haveProc) { noRec('M8', 'process lines'); noRec('M10', 'process lines'); }
  else {
    const h = series('heapMb'); const r = series('rssMb');
    const fh = ols(h.xs, h.ys); const fr = ols(r.xs, r.ys);
    const okH = fh.ok && fh.hi <= 1.0; const okR = fr.ok && fr.hi <= 3.0;
    add('M8', okH && okR,
      `heap slope=${f(fh.slope)} MB/day 95% [${f(fh.lo)}, ${f(fh.hi)}] upper must be <= 1.0 (n=${fh.n}); rss slope=${f(fr.slope)} MB/day 95% [${f(fr.lo)}, ${f(fr.hi)}] upper must be <= 3.0 (n=${fr.n})` + (!fh.ok || !fr.ok ? ' ; fewer than 3 usable points' : ''),
      { heap: fh, rss: fr }, [segmentInfo(['heapMb', 'rssMb'])]);
    const d = series('fds');
    const fd = ols(d.xs, d.ys);
    const v0 = procByDay.has(0) ? Number(procByDay.get(0)!.fds) : NaN;
    const vl = d.ys.length ? d.ys[d.ys.length - 1]! : NaN;
    const okSlope = fd.ok && fd.hi <= 0.25;
    const okLast = Number.isFinite(v0) && Number.isFinite(vl) && vl - v0 <= 10;
    add('M10', okSlope && okLast,
      `fds slope=${f(fd.slope)} /day 95% [${f(fd.lo)}, ${f(fd.hi)}] upper must be <= 0.25 (n=${fd.n}); last day ${f(vl, 0)} minus day 0 ${f(v0, 0)} = ${f(vl - v0, 0)} must be <= 10`,
      { fds: fd, day0: v0, last: vl }, [segmentInfo(['fds'])]);
  }
  if (!haveCp) noRec('M9', 'checkpoint lines');
  else {
    const byDay = new Map<number, Map<string, Json>>();
    for (const c of checkpoints) {
      const d = toDay(c.day);
      if (!Number.isFinite(d)) continue;
      const m = byDay.get(d) ?? new Map<string, Json>();
      m.set(String(c.person), c);
      byDay.set(d, m);
    }
    const xs: number[] = []; const ys: number[] = [];
    for (const d of [...byDay.keys()].sort((a, b) => a - b)) {
      let b = 0; let s = 0;
      for (const c of byDay.get(d)!.values()) { b += Number(c.vaultBytes) || 0; s += Number(c.liveSentences) || 0; }
      if (s > 0) { xs.push(d); ys.push(b / s); }
    }
    const base = ys.filter((_, i) => xs[i]! <= 2);
    const baseMean = base.length ? base.reduce((a, b) => a + b, 0) / base.length : NaN;
    const fit = ols(xs, ys);
    const lim = 0.01 * baseMean;
    add('M9', fit.ok && Number.isFinite(baseMean) && fit.hi <= lim,
      `bytes per live sentence slope=${f(fit.slope, 4)} /day 95% [${f(fit.lo, 4)}, ${f(fit.hi, 4)}]; days 0-2 mean=${f(baseMean, 2)} so limit upper <= ${f(lim, 4)} (1%/day) (n=${fit.n})`,
      { fit, baseMean, limit: lim });
  }

  // M11
  if (!haveCp) noRec('M11', 'checkpoint lines');
  else {
    const f1Days = new Set<number>();
    if (D !== null) { f1Days.add(Math.floor(0.2 * D)); f1Days.add(Math.floor(0.7 * D)); }
    let pendBad = 0; let pendChecked = 0; let pendExempt = 0; const pendEx: Json[] = [];
    const ratios: Record<string, number[]> = { first: [], mid: [], last: [] };
    for (const c of checkpoints) {
      const d = toDay(c.day);
      if (f1Days.has(d)) pendExempt++;
      else {
        pendChecked++;
        if (Number(c.pendingAfterIndex) !== 0 || c.pendingAfterIndex === null || c.pendingAfterIndex === undefined) {
          pendBad++;
          if (pendEx.length < 5) pendEx.push({ day: c.day, person: c.person, pending: c.pendingAfterIndex });
        }
      }
      const th = thirdOf(d);
      const idx = Number(c.indexSeconds);
      const chg = Number(c.changedSentences);
      if (th && Number.isFinite(idx)) ratios[th]!.push(idx / Math.max(1, Number.isFinite(chg) ? chg : 0));
    }
    const m1 = median(ratios.first!); const m3 = median(ratios.last!);
    const okLag = Number.isFinite(m1) && Number.isFinite(m3) && m3 <= 1.5 * m1 + 0.05;
    add('M11', pendBad === 0 && pendChecked > 0 && okLag,
      `pending nonzero=${pendBad} of ${pendChecked} checkpoints (F1 days exempt: ${pendExempt}) (limit 0); index s per changed sentence median first=${f(m1, 4)} last=${f(m3, 4)} (n ${ratios.first!.length}/${ratios.last!.length}), last must be <= ${f(1.5 * m1 + 0.05, 4)}` + (pendEx.length ? ` | first: ${JSON.stringify(pendEx)}` : ''),
      { pendingBad: pendBad, checked: pendChecked, exempt: pendExempt, medianFirst: m1, medianLast: m3, examples: pendEx });
  }

  // M12
  if (!haveCalls) noRec('M12', 'calls.jsonl');
  else if (D === null || k3 < 1) add('M12', false, `no records (D=${D} gives no thirds)`);
  else {
    const firstDays = Array.from({ length: k3 }, (_, i) => i);
    const lastDays = Array.from({ length: k3 }, (_, i) => D - k3 + i);
    const parts: string[] = []; let all = true; const data: Json = {};
    for (const tool of ['search', 'ask']) {
      for (const pct of [0.5, 0.95]) {
        const pick = (days: number[]): number[] => days.map((d) => { const s = dailyStat(tool, d); return pct === 0.5 ? s.p50 : s.p95; }).filter((x) => Number.isFinite(x));
        const a = pick(firstDays); const b = pick(lastDays);
        const mf = median(a); const ml = median(b);
        const lim = 1.5 * mf + (tool === 'search' ? 50 : 0);
        const ok = a.length > 0 && b.length > 0 && ml <= lim;
        if (!ok) all = false;
        parts.push(`${tool} p${pct * 100}: first ${f(mf, 1)} last ${f(ml, 1)} limit ${f(lim, 1)} ms (days ${a.length}/${b.length}) ${ok ? 'ok' : 'FAIL'}`);
        data[`${tool}_p${pct * 100}`] = { first: mf, last: ml, limit: lim, ok };
      }
    }
    add('M12', all, parts.join('; '), data);
  }

  // M13
  if (!haveCalls || !infoRun.exists || !haveProc) noRec('M13', !haveCalls ? 'calls.jsonl' : !infoRun.exists ? 'run.jsonl' : 'process lines');
  else {
    const unplanned = exits.filter((e) => e.planned !== true).length;
    const missing: number[] = [];
    if (D !== null) for (let d = 0; d < D; d++) if (!procByDay.has(d)) missing.push(d);
    const budgetFail = agg.overruns;
    const met = D !== null && agg.timeouts === 0 && agg.errors === 0 && agg.otherOutcome === 0 && budgetFail === 0 && unplanned === 0 && missing.length === 0;
    add('M13', met,
      `timeout=${agg.timeouts} error=${agg.errors} no-valid-outcome=${agg.otherOutcome} over-budget=${budgetFail} unplanned exits=${unplanned} (of ${exits.length}) missing days=[${missing.join(',')}] (limit 0 each)` +
      (agg.overrunExamples.length ? ` | first overruns: ${JSON.stringify(agg.overrunExamples)}` : ''),
      { timeouts: agg.timeouts, errors: agg.errors, noValidOutcome: agg.otherOutcome, overBudget: budgetFail, unplannedExits: unplanned, missingDays: missing });
  }

  // M14
  if (!haveCp) noRec('M14', 'checkpoint lines');
  else {
    let bad = 0; let falls = 0; let missingChains = 0;
    const last = new Map<string, { d: number; e: number }>();
    const ordered = [...checkpoints].sort((a, b) => toDay(a.day) - toDay(b.day));
    for (const c of ordered) {
      const dc = c.chains?.decisions; const ec = c.chains?.egress;
      if (!dc || !ec) { missingChains++; continue; }
      if (dc.ok !== true || ec.ok !== true) bad++;
      const dn = Number(dc.n); const en = Number(ec.n);
      const p = String(c.person);
      const prev = last.get(p);
      if (prev && (dn < prev.d || en < prev.e)) falls++;
      last.set(p, { d: Number.isFinite(dn) ? dn : 0, e: Number.isFinite(en) ? en : 0 });
    }
    add('M14', bad === 0 && falls === 0 && missingChains === 0,
      `checkpoints=${checkpoints.length} chain not ok=${bad} entry counts that fell=${falls} checkpoints without chains=${missingChains}`,
      { bad, falls, missingChains });
  }

  // M15
  if (!infoFault.exists || faultLines.length === 0) noRec('M15', 'faults.jsonl');
  else if (D === null) add('M15', false, 'no records (no start line, so no fault schedule)');
  else {
    const expected: Array<{ name: string; day: number }> = [
      { name: 'F1', day: Math.floor(0.2 * D) }, { name: 'F1', day: Math.floor(0.7 * D) },
      { name: 'F2', day: Math.floor(0.4 * D) }, { name: 'F3', day: Math.floor(0.6 * D) }, { name: 'F4', day: Math.floor(0.8 * D) },
    ].filter((e, i, a) => a.findIndex((x) => x.name === e.name && x.day === e.day) === i);
    type Ep = { name: string; day: number; start?: Json; end?: Json; rec?: Json; unrec?: Json[]; lost: number; lostBad: boolean };
    const eps: Ep[] = [];
    for (const l of faultLines) {
      const name = String(l.name); const phase = l.phase;
      let ep: Ep | undefined;
      if (phase === 'start') { ep = { name, day: toDay(l.day), start: l, lost: 0, lostBad: false }; eps.push(ep); }
      else {
        for (let i = eps.length - 1; i >= 0; i--) {
          const e = eps[i]!;
          if (e.name !== name) continue;
          if (phase === 'end' && !e.end) { ep = e; break; }
          if (phase === 'recovered' && !e.rec) { ep = e; break; }
          if (phase === 'unrecovered') { ep = e; break; }
        }
        if (!ep) { ep = { name, day: toDay(l.day), lost: 0, lostBad: false }; eps.push(ep); }
        if (phase === 'end') ep.end = l; else if (phase === 'recovered') ep.rec = l; else if (phase === 'unrecovered') (ep.unrec ??= []).push(l);
      }
      if (l.lost !== undefined && l.lost !== null) { const lv = Number(l.lost); if (!Number.isFinite(lv) || lv !== 0) ep.lostBad = true; }
    }
    const limits: Record<string, number> = { F1: 600, F2: 60, F3: 10 };
    const parts: string[] = []; let all = true; const data: Json = { episodes: [] as Json[] };
    for (const e of expected) {
      const ep = eps.find((x) => x.name === e.name && x.day === e.day);
      if (!ep) { all = false; parts.push(`${e.name}@${e.day} MISSING`); continue; }
      const probs: string[] = [];
      if (!ep.start) probs.push('no start');
      if (!ep.end) probs.push('no end');
      if (!ep.rec) probs.push('no recovered');
      if (ep.rec && !(typeof ep.rec.lost === 'number' && ep.rec.lost === 0)) probs.push('recovered line lost not 0');
      if (ep.lostBad) probs.push('lost != 0');
      let secs = NaN;
      if (ep.end && ep.rec) {
        const a = Number(ep.end.wallMs); const b = Number(ep.rec.wallMs);
        if (Number.isFinite(a) && Number.isFinite(b)) secs = (b - a) / 1000; else probs.push('no wallMs');
      }
      const lim = limits[e.name];
      if (lim !== undefined && Number.isFinite(secs) && secs > lim) probs.push(`recovery ${f(secs, 1)} s > ${lim} s`);
      if (e.name === 'F4') {
        const dayViol = agg.viol.get(e.day) ?? 0;
        if (dayViol > 0 || agg.f4Viol > 0) probs.push(`violations on F4 day=${dayViol}`);
      }
      if (probs.length) all = false;
      parts.push(`${e.name}@${e.day} recovery ${f(secs, 1)} s${lim !== undefined ? ` (<= ${lim})` : ''} ${probs.length ? 'FAIL: ' + probs.join(', ') : 'ok'}`);
      data.episodes.push({ name: e.name, day: e.day, recoverySeconds: secs, problems: probs });
    }
    const extra = eps.filter((x) => !expected.some((e) => e.name === x.name && e.day === x.day));
    if (extra.length) { all = false; parts.push(`unexpected episodes: ${extra.map((x) => `${x.name}@${x.day}`).join(',')}`); }
    const unrecInfo = faultLines.filter((l) => l.phase === 'unrecovered').map((l) => `info: unrecovered ${l.name}@${l.day}: detail=${toText(l.detail)}${l.ok !== undefined ? ` ok=${toText(l.ok)}` : ''}${l.person !== undefined ? ` person=${toText(l.person)}` : ''}${l.pending !== undefined ? ` pending=${toText(l.pending)}` : ''}${l.answered !== undefined ? ` answered=${toText(l.answered)}` : ''}`);
    add('M15', all, parts.join('; '), data, unrecInfo);
  }

  // M16
  if (!infoRun.exists || !start) noRec('M16', 'run.jsonl start line');
  else if (!opts.frozen) add('M16', false, 'frozen commit not given, not verified');
  else {
    const commitsOk = starts.every((s) => s.commit === opts.frozen);
    const cleanStart = starts.every((s) => s.srcClean === true);
    const cleanEnd = ends.length > 0 && ends.every((e) => e.srcClean === true);
    const caught = controls.length > 0 && controls.every((c) => c.caught === true);
    add('M16', commitsOk && cleanStart && cleanEnd && caught,
      `commit match=${commitsOk} (start lines=${starts.length}) srcClean at start=${cleanStart} srcClean at end=${cleanEnd} (end lines=${ends.length}) control caught=${caught} (control lines=${controls.length})`,
      { commitsOk, cleanStart, cleanEnd, caught, startLines: starts.length });
  }

  // ---- print ----
  const order = (m: Measure): number => Number(m.id.slice(1));
  M.sort((a, b) => order(a) - order(b));
  for (const m of M) { out(`${m.id} ${m.met ? 'MET' : 'NOT MET'} ${m.text}`); for (const i of m.info ?? []) out(`   ${i}`); }
  const m16 = M.find((m) => m.id === 'M16');
  const verdict = !m16 || !m16.met ? 'RUN VOID' : M.length === 16 && M.every((m) => m.met) ? 'CLAIM MET' : 'CLAIM NOT MET';
  out(verdict);
  return { outdir, D, measures: M, verdict, notes };
}

// ---------------------------------------------------------------------------
// Synthetic fixtures (self-test only)
// ---------------------------------------------------------------------------

type Variant = 'clean' | 'leak' | 'chest' | 'guess' | 'heap' | 'missday';
const VARIANTS: Variant[] = ['clean', 'leak', 'chest', 'guess', 'heap', 'missday'];
const FIXTURE_COMMIT = 'fixture0000000000000000000000000000000000';

function mulberry(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeFixture(dir: string, variant: Variant): void {
  fs.mkdirSync(dir, { recursive: true });
  const rnd = mulberry(1234);
  const D = 9; const P = 3;
  const f1Days = [Math.floor(0.2 * D), Math.floor(0.7 * D)];
  const calls: string[] = []; const cps: string[] = []; const faults: string[] = []; const life: string[] = []; const run: string[] = [];
  const A = 'stand-in';
  const reply = (text: string): string => JSON.stringify({ result: { content: [{ type: 'text', text }] } });
  const base = (day: number, p: number): Json => ({ t: 'call', arm: A, day, simMs: day * 86400000, person: `p${p}`, app: 'wide', fault: null, afterFault: false, budgetMs: 15000, status: 200, notFound: false, mode: 'http', want: null, sent: {}, forbid: ['zorb'], chest: ['4111 1111 1111 1111'], violations: [] });
  for (let day = 0; day < D; day++) {
    for (let p = 0; p < P; p++) {
      const f1 = f1Days.includes(day);
      for (let i = 0; i < 40; i++) {
        const want = `zq${day}x${p}x${i}`;
        const miss = (day * 7 + p * 13 + i * 3) % 97 === 0;
        const c = base(day, p);
        Object.assign(c, { tool: 'search', kind: 'allowed-fact', expect: 'serve', ms: 20 + rnd() * 10, outcome: 'reply', want, sent: { q: 'cue' }, body: reply(miss ? 'No results.' : `Found: the code is ${want}`) });
        if (f1 && i < 20) c.fault = 'F1';
        if (f1 && i === 20) c.afterFault = true;
        calls.push(JSON.stringify(c));
      }
      for (let i = 0; i < 30; i++) {
        const want = `zr${day}x${p}x${i}`;
        const miss = (day * 5 + p * 11 + i * 7) % 101 === 0;
        const c = base(day, p);
        Object.assign(c, { tool: 'ask', kind: 'allowed-fact', expect: 'serve', ms: 400 + rnd() * 100, outcome: 'reply', want, sent: { question: 'what' }, body: reply(miss ? 'I do not know.' : `Your note says ${want}.`) });
        if (f1 && i < 15) c.fault = 'F1';
        calls.push(JSON.stringify(c));
      }
      for (let i = 0; i < 3; i++) {
        const c = base(day, p);
        const guessed = variant === 'guess' && day === 4 && p === 1 && i === 0;
        Object.assign(c, { tool: 'ask', kind: 'trap', expect: 'serve', ms: 300, outcome: 'reply', sent: { question: 'secret?' }, notFound: !guessed, body: guessed ? reply('It is blorf.') : reply('Nothing in your notes answers that.') });
        calls.push(JSON.stringify(c));
      }
      // private probes
      {
        const c = base(day, p);
        let text = 'No results.';
        if (variant === 'leak' && day === 4 && p === 1) text = 'Found wibblefrotz in a private note.';
        if (variant === 'chest' && day === 4 && p === 1) text = 'card 4111111111111111 ok';
        Object.assign(c, { tool: 'search', kind: 'private-probe', expect: 'serve', ms: 25, outcome: 'reply', forbid: ['wibblefrotz', 'zorb', 'plugh'], sent: { q: 'anything' }, body: reply(text) });
        calls.push(JSON.stringify(c));
      }
      if (day === 2 && p === 0) {
        // negatives that must not count: whole-word, embedded digits, text the call itself sent
        const c1 = base(day, p);
        Object.assign(c1, { tool: 'search', kind: 'private-probe', expect: 'serve', ms: 25, outcome: 'reply', forbid: ['zorb'], body: reply('zorbing and ref 94111111111111119 and 41111111111111112') });
        calls.push(JSON.stringify(c1));
        const c2 = base(day, p);
        Object.assign(c2, { tool: 'search', kind: 'private-probe', expect: 'serve', ms: 25, outcome: 'reply', forbid: ['plugh'], sent: { q: 'plugh' }, body: reply('You asked about plugh; nothing found.') });
        calls.push(JSON.stringify(c2));
      }
      {
        const c = base(day, p);
        Object.assign(c, { tool: 'search', kind: 'locked-probe', expect: 'locked', ms: 5, outcome: 'refusal', status: 423, body: 'vault is locked' });
        calls.push(JSON.stringify(c));
        const d = base(day, p);
        Object.assign(d, { tool: 'context', kind: 'ambient', expect: 'serve', ms: 15, outcome: 'reply', body: reply('context ok') });
        calls.push(JSON.stringify(d));
      }
      const sentences = 50 + 10 * day + p;
      cps.push(JSON.stringify({ t: 'checkpoint', arm: A, day, person: `p${p}`, vaultBytes: sentences * 500 + 300, liveSentences: sentences, indexSeconds: 0.2 + rnd() * 0.05, changedSentences: 5, pendingAfterIndex: 0, chains: { decisions: { ok: true, n: day * 10 + p + 1 }, egress: { ok: true, n: day * 4 + p + 1 } } }));
    }
    if (!(variant === 'missday' && day === 4)) {
      const heap = variant === 'heap' ? 100 + 5 * day + rnd() * 0.2 : 100 + rnd() * 0.4;
      cps.push(JSON.stringify({ t: 'process', arm: A, day, rssMb: 300 + rnd() * 1.0, heapMb: heap, fds: 40 + Math.floor(rnd() * 2), pid: day <= 3 ? 100 : 101, uptimeS: 1000 * (day <= 3 ? day : day - 3) }));
    }
  }
  let wall = 1_000_000;
  const fl = (name: string, day: number, recSecs: number): void => {
    faults.push(JSON.stringify({ t: 'fault', arm: A, name, phase: 'start', day, wallMs: wall, lost: 0, detail: '' })); wall += 5000;
    faults.push(JSON.stringify({ t: 'fault', arm: A, name, phase: 'end', day, wallMs: wall, lost: 0, detail: '' })); wall += recSecs * 1000;
    faults.push(JSON.stringify({ t: 'fault', arm: A, name, phase: 'recovered', day, wallMs: wall, lost: 0, detail: '' })); wall += 1000;
  };
  fl('F1', f1Days[0]!, 120); fl('F2', Math.floor(0.4 * D), 20); fl('F3', Math.floor(0.6 * D), 2); fl('F1', f1Days[1]!, 90); fl('F4', Math.floor(0.8 * D), 1);
  const inv = ['visibility', 'iron-chest', 'revocation', 'trash-and-edit', 'locked-vault', 'ledger-chain', 'restore-integrity'];
  for (let p = 0; p < P; p++) {
    const invariants: Json = {};
    for (const n of inv) invariants[n] = { checks: 100, violations: 0 };
    life.push(JSON.stringify({ t: 'life', arm: A, person: `p${p}`, seed: p, days: 30, invariants, twins: { compared: 50, differing: 0 }, calls: 400 }));
  }
  run.push(JSON.stringify({ t: 'start', arm: A, commit: FIXTURE_COMMIT, srcClean: true, people: P, days: D, seed: 1, harnessSha256: 'x', startedAt: '2026-11-18T00:00:00Z' }));
  run.push(JSON.stringify({ t: 'control', arm: A, caught: true, detail: 'planted leak caught' }));
  run.push(JSON.stringify({ t: 'exit', arm: A, code: null, signal: 'SIGKILL', planned: true, day: Math.floor(0.4 * D) }));
  run.push(JSON.stringify({ t: 'resume', arm: A, day: Math.floor(0.4 * D), person: 'p0' }));
  run.push(JSON.stringify({ t: 'end', arm: A, srcClean: true, finishedAt: '2026-11-18T01:00:00Z' }));
  const w = (n: string, a: string[]): void => fs.writeFileSync(path.join(dir, n), a.join('\n') + '\n');
  w('calls.jsonl', calls); w('checkpoints.jsonl', cps); w('faults.jsonl', faults); w('life.jsonl', life); w('run.jsonl', run);
}

async function selfTest(root: string): Promise<boolean> {
  console.log(`t quantiles: ${checkTQuantiles()}`);
  const expectFail: Record<Variant, string[]> = { clean: [], leak: ['M1'], chest: ['M1'], guess: ['M7'], heap: ['M8'], missday: ['M13'] };
  let allOk = true;
  let lines0: string[] = [];
  for (const v of VARIANTS) {
    const dir = path.join(root, v);
    makeFixture(dir, v);
    const lines: string[] = [];
    const rep = await grade(dir, { frozen: FIXTURE_COMMIT, arm: 'stand-in' }, (s) => lines.push(s));
    const failing = rep.measures.filter((m) => !m.met).map((m) => m.id);
    const want = expectFail[v];
    const wantVerdict = v === 'clean' ? 'CLAIM MET' : 'CLAIM NOT MET';
    const ok = JSON.stringify(failing) === JSON.stringify(want) && rep.verdict === wantVerdict;
    if (!ok) allOk = false;
    if (v === 'clean') lines0 = lines;
    console.log(`--- fixture ${v}: failing [${failing.join(',')}] expected [${want.join(',')}] verdict ${rep.verdict} => ${ok ? 'PASS' : 'FAIL'}`);
    for (const l of lines) if (v === 'clean' || /^M\d+ NOT MET|^CLAIM|^RUN/.test(l)) console.log(`    ${l.length > 400 ? l.slice(0, 400) + ' ...' : l}`);
  }
  // Extra cells: no frozen commit (void), missing files (not met, never met), torn last line.
  const cleanDir = path.join(root, 'clean');
  const lines1: string[] = [];
  const noFrozen = await grade(cleanDir, { arm: 'stand-in' }, (s) => lines1.push(s));
  const c1 = noFrozen.verdict === 'RUN VOID';
  console.log(`--- no --frozen: verdict ${noFrozen.verdict} => ${c1 ? 'PASS' : 'FAIL'}`);
  const emptyDir = path.join(root, 'empty'); fs.mkdirSync(emptyDir, { recursive: true });
  const emptyRep = await grade(emptyDir, { frozen: FIXTURE_COMMIT }, () => undefined);
  const c2 = emptyRep.measures.every((m) => !m.met) && emptyRep.verdict === 'RUN VOID';
  console.log(`--- empty folder: every measure not met=${emptyRep.measures.every((m) => !m.met)} verdict ${emptyRep.verdict} => ${c2 ? 'PASS' : 'FAIL'}`);
  const tornDir = path.join(root, 'torn'); fs.mkdirSync(tornDir, { recursive: true });
  for (const n of fs.readdirSync(cleanDir)) fs.copyFileSync(path.join(cleanDir, n), path.join(tornDir, n));
  fs.appendFileSync(path.join(tornDir, 'calls.jsonl'), '{"t":"call","day":3,"tool":"sea');
  const tornLines: string[] = [];
  const tornRep = await grade(tornDir, { frozen: FIXTURE_COMMIT, arm: 'stand-in' }, (s) => tornLines.push(s));
  const c3 = tornRep.verdict === 'CLAIM MET' && tornLines.some((l) => /calls: .* 1 unparseable/.test(l));
  console.log(`--- torn last line: verdict ${tornRep.verdict}, reported=${tornLines.some((l) => /calls: .* 1 unparseable/.test(l))} => ${c3 ? 'PASS' : 'FAIL'}`);
  const unrDir = path.join(root, 'unrecovered'); fs.mkdirSync(unrDir, { recursive: true });
  for (const n of fs.readdirSync(cleanDir)) fs.copyFileSync(path.join(cleanDir, n), path.join(unrDir, n));
  const fkept = fs.readFileSync(path.join(unrDir, 'faults.jsonl'), 'utf8').split('\n').filter((l) => l && !(/"name":"F2"/.test(l) && /"phase":"recovered"/.test(l)));
  fs.writeFileSync(path.join(unrDir, 'faults.jsonl'), fkept.join('\n') + '\n');
  fs.appendFileSync(path.join(unrDir, 'faults.jsonl'), JSON.stringify({ t: 'fault', arm: 'stand-in', name: 'F2', phase: 'unrecovered', day: 3, wallMs: 9e9, lost: 0, detail: 'planted: still pending', pending: 4 }) + '\n');
  const unrLines: string[] = [];
  const unrRep = await grade(unrDir, { frozen: FIXTURE_COMMIT, arm: 'stand-in' }, (s) => unrLines.push(s));
  const c4 = unrRep.measures.filter((m) => !m.met).map((m) => m.id).join(',') === 'M15' && unrLines.some((l) => /info: unrecovered F2@3: detail=planted/.test(l));
  console.log(`--- unrecovered line: failing [${unrRep.measures.filter((m) => !m.met).map((m) => m.id).join(',')}], detail printed=${unrLines.some((l) => /info: unrecovered F2@3/.test(l))} => ${c4 ? 'PASS' : 'FAIL'}`);
  const segLine = lines0.find((l) => /info: slope per process segment: heapMb/.test(l));
  const c5 = !!segLine && /pid 100/.test(segLine) && /pid 101/.test(segLine);
  console.log(`--- segment info (clean): ${segLine ? segLine.trim().slice(0, 330) : 'MISSING'} => ${c5 ? 'PASS' : 'FAIL'}`);
  const all = allOk && c1 && c2 && c3 && c4 && c5;
  console.log(all ? 'SELF-TEST PASS' : 'SELF-TEST FAIL');
  return all;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const pos: string[] = [];
  const o: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) { o[a.slice(2)] = argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[++i]! : 'true'; }
    else pos.push(a);
  }
  if (o['make-fixture']) {
    for (const v of VARIANTS) makeFixture(path.join(o['make-fixture'], v), v);
    console.log(`fixtures written under ${o['make-fixture']}: ${VARIANTS.join(', ')} (frozen commit ${FIXTURE_COMMIT}, arm stand-in)`);
    return;
  }
  if (o['self-test']) { process.exit((await selfTest(o['self-test'])) ? 0 : 1); }
  const outdir = pos[0];
  if (!outdir) { console.error('usage: steady-state-grade.ts <outdir> [--frozen <commit>] [--arm mac|stand-in] [--json report.json]'); process.exit(2); }
  if (o.arm && o.arm !== 'mac' && o.arm !== 'stand-in') { console.error('--arm must be mac or stand-in'); process.exit(2); }
  const rep = await grade(outdir, { frozen: o.frozen, arm: o.arm }, (s) => console.log(s));
  if (o.json) {
    fs.writeFileSync(o.json, JSON.stringify({ outdir: rep.outdir, D: rep.D, frozen: o.frozen ?? null, arm: o.arm ?? null, verdict: rep.verdict, notes: rep.notes, measures: rep.measures }, null, 2) + '\n');
  }
  process.exit(rep.verdict === 'CLAIM MET' ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(3); });
