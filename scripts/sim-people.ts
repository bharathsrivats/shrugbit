/**
 * The people simulator: regular and advanced people live with Shrugbit for D simulated days, through its real entry points,
 * and every answer they or their apps get is graded.
 *
 * Who: Maya (a desktop AI reading her mail and files through Guard; buys wine; applies for a flat), Sam (a developer with
 * Cursor and Claude Code), Rosa (a retiree who imports her ChatGPT history and uses the Iron Chest), Dev (a nurse with
 * health-heavy notes), Lee (a parent, with a second vault for work on the same Mac), Ana (a small business: invoices,
 * clients, tax), Kai (four agents, one remote through the phone door, 2,000 notes, every feature), Zoe (a security
 * researcher attacking her own vault) and Omar (travels: the phone door, time zones, a day offline).
 *
 * How: each person's Shrugbit is its own process (`shrugbit serve`, or for phone access the same with a stand-in for Tailscale,
 * scripts/sim-people/serve-phone.ts), on a vault of their own, all on one simulated clock (scripts/stress/probe.ts moves
 * each process's clock). The person uses the pages' own calls with the browser key and the page's Origin; their apps use
 * the official MCP SDK client over HTTP (a Share-tab token, or OAuth through the phone door) and over stdio through
 * Shrugbit Guard to a stand-in mail and files server; shops ask for proofs (src/demo/store.ts); wishes go to a demand board
 * (src/demand/board.ts). The model is the stand-in (tests/helpers/fake-ollama.ts). Graded on the answer: planted lines
 * arrive or never do, a held send never reaches the mail server, a proof verifies at the shop and reveals nothing else;
 * latency budgets (local reads p95 under 300 ms, Guard per message p95 under 50 ms, a proof under 2 s); any server error,
 * crash or call that never answers is a failure.
 *
 *./node_modules/.bin/tsx scripts/sim-people.ts [--days 5] [--seed 7] [--people maya,sam] [--quick] [--kai-notes 2000]
 * [--concurrency 3] [--per-day 1] [--stress all|clients50,notes20k,verify1000,wishes500] [--out <folder>] [--keep]
 *
 * Writes results.json and summary.md into --out (default../shrugbit-runs/people-sim/<date>/, beside the checkout). Every vault
 * and temporary file lives in a run folder under --base (default the same people-sim folder) and is removed at the end.
 * Ports 4400 to 4499 only. Nothing leaves this computer.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DEFAULT_BASE, pct, realNow, setClock, simNow } from './sim-people/lib.js';
import { World, makePeople, filler, type Person } from './sim-people/people.js';
import {
  Ctx, DAY, START, probeSummary, connectApps, dayStart, evening, morning, morningReads, openApps, setupPerson, startEnv, stopEnv, summarizeLatency, waitSorted, writeNotes,
  type Cell, type RunOptions,
} from './sim-people/run.js';
import { SCENARIOS, firstNotes } from './sim-people/scenarios.js';
import { phoneMorning } from './sim-people/phone-day.js';
import { fileURLToPath } from 'node:url';

/** Scenarios that move the shared clock, or need two people at once: run alone, after everyone's day. */
const ALONE = new Set(['midnight', 'dst', 'two-vaults']);
/** Days a person spends without Shrugbit running (the Mac closed). */
const OFF = new Set(['offline']);

const WEIGHTS: Record<string, Parameters<typeof filler>[3]> = {
  maya: { other: 2, interests: 1, work: 1, shopping: 1, style: 1 }, sam: { work: 3, style: 1 }, rosa: { family: 2, interests: 2, other: 1 },
  dev: { health: 2, work: 2, other: 1 }, lee: { family: 3, other: 1 }, 'lee-work': { work: 2, style: 1 }, ana: { work: 2, money: 1, shopping: 1 },
  kai: { work: 2, interests: 1, shopping: 1, health: 1 }, zoe: { work: 2, style: 1 }, omar: { other: 2, style: 1 },
};

export interface Report {
  started: string; seconds: number; commit: string; node: string; machine: { cpus: number; memGb: number; loadStart: number[]; loadEnd: number[] };
  options: RunOptions; days: number; people: string[];
  cells: Cell[]; matrix: Record<string, Record<string, { pass: number; fail: number }>>;
  latency: ReturnType<typeof summarizeLatency>; budgets: Array<{ person: string; what: string; p95: number; budget: number; n: number; pass: boolean }>;
  approvals: Record<string, Record<string, Record<string, number>>>;
  errors5xx: string[]; timeouts: string[]; internalErrors: string[]; gaps: string[]; notes: string[];
  stress: Record<string, unknown>;
  probes: ReturnType<typeof probeSummary>;
  slow: Ctx['slow'];
  totals: { cells: number; failed: number; leaks: number };
}

async function pool<T>(xs: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.max(1, n) }, async () => { while (i < xs.length) await fn(xs[i++]); }));
}

async function personDay(ctx: Ctx, p: Person, day: number, todays: string[]): Promise<void> {
  const log = ctx.log;
  if (day === 0) {
    const L = await setupPerson(ctx, p);
    const notes = firstNotes(ctx, p);
    await writeNotes(ctx, L, notes);
    await connectApps(ctx, L);
    await waitSorted(ctx, L);
    await openApps(ctx, L);
    await morningReads(ctx, L, notes.flat());
  } else {
    const L = ctx.lives.get(p.id)!;
    if (todays.some(s => OFF.has(s))) {
      for (const s of todays) await runScenario(ctx, L, s);
      return;
    }
    // A travel day starts with the trip itself: Shrugbit restarted in the new time zone, then the day as usual.
    if (todays.includes('tz-trip')) await runScenario(ctx, L, 'tz-trip');
    else {
      await morning(ctx, L);
      if (p.phone) await phoneMorning(ctx, L);
    }
    const fresh = filler(ctx.w, p, 2, WEIGHTS[p.id] ?? { other: 1 });
    await writeNotes(ctx, L, fresh);
    await waitSorted(ctx, L);
    await morningReads(ctx, L, fresh.flat());
  }
  const L = ctx.lives.get(p.id)!;
  for (const s of todays.filter(x => !ALONE.has(x) && x !== 'tz-trip')) await runScenario(ctx, L, s);
  await evening(ctx, L);
  log(`  ${p.id} day ${day} done (${ctx.cells.filter(c => c.person === p.id && c.day === day && !c.pass).length} failed cells)`);
}

async function runScenario(ctx: Ctx, L: ReturnType<Ctx['lives']['get']> & object, s: string): Promise<void> {
  const fn = SCENARIOS[s];
  if (!fn) { ctx.notes.push(`unknown scenario ${s}`); return; }
  const t0 = realNow();
  try { await fn(ctx, L); } catch (e) {
    ctx.cell({ person: L.p.id, feature: 'harness', cell: `${s} ran to the end`, pass: false, detail: `${(e as Error).message}\n${((e as Error).stack ?? '').split('\n').slice(1, 4).join(' | ')}` });
  }
  ctx.time(L.p.id, `scenario:${s}`, realNow() - t0);
}

/** Today's scenarios for a person: the ones fixed to this day, then `perDay` more drawn by the seed from their repertoire. */
function plan(ctx: Ctx, p: Person, day: number, perDay: number, only: string[] | null): string[] {
  const fixed = p.fixed[day] ?? [];
  // A day without Shrugbit running (the Mac closed) has nothing else in it.
  if (fixed.some(s => OFF.has(s))) return only ? fixed.filter(s => only.includes(s)) : fixed;
  const pool = p.repertoire.filter(s => !fixed.includes(s) && !OFF.has(s) && !ALONE.has(s) && s !== 'tz-trip' && s !== 'lost-phone' && s !== 'bulk-import' && s !== 'phone-connect');
  const drawn: string[] = [];
  for (let k = 0; k < perDay && pool.length; k++) drawn.push(pool.splice(Math.floor(ctx.w.rng() * pool.length), 1)[0]);
  // The flood of searches goes last: afterwards that app is over its hourly limit for the rest of the day.
  const all = [...fixed, ...drawn].sort((a, b) => (a === 'thousand-searches' ? 1 : 0) - (b === 'thousand-searches' ? 1 : 0));
  return only ? all.filter(s => only.includes(s)) : all;
}

export async function runPeople(opts: RunOptions): Promise<Report> {
  const t0 = realNow();
  const log = opts.log ?? ((s: string) => console.log(s));
  const loadStart = os.loadavg();
  const w = new World(opts.seed);
  const all = makePeople(w, { kaiNotes: opts.kaiNotes ?? 2000 });
  const people = opts.people?.length ? all.filter(p => opts.people!.includes(p.id) || (p.id === 'lee-work' && opts.people!.includes('lee'))) : all;
  const ctx = await startEnv(w, opts, log);
  const stress: Record<string, unknown> = {};
  let probes: ReturnType<typeof probeSummary> = {};
  try {
    for (let day = 0; day < opts.days; day++) {
      ctx.day = day;
      await setClock(dayStart(day));
      log(`day ${day} (${new Date(simNow()).toISOString().slice(0, 16)}Z)`);
      const plans = new Map(people.map(p => [p.id, plan(ctx, p, day, day === 0 ? 0 : opts.perDay ?? 1, opts.scenarios ?? null)]));
      // The heavy setups first, so they overlap the light ones.
      const order = [...people].sort((a, b) => (b.id === 'kai' ? 1 : 0) - (a.id === 'kai' ? 1 : 0));
      await pool(order, opts.concurrency ?? 3, p => personDay(ctx, p, day, plans.get(p.id)!).catch(e => { ctx.cell({ person: p.id, feature: 'harness', cell: `day ${day} ran to the end`, pass: false, detail: `${(e as Error).message} ${((e as Error).stack ?? '').split('\n').slice(1, 3).join(' | ')}` }); }));
      for (const p of people) for (const s of plans.get(p.id)!.filter(x => ALONE.has(x))) { const L = ctx.lives.get(p.id); if (L?.serve?.alive()) await runScenario(ctx, L, s); }
    }
    if (opts.stress?.length) {
      const { runStress } = await import('./sim-people/stress.js');
      Object.assign(stress, await runStress(ctx, opts.stress));
    }
  } finally {
    for (const L of ctx.lives.values()) for (const e of L.serve?.internalErrors ?? []) ctx.errors5xx.push(`${L.p.id}: ${e}`);
    probes = probeSummary(ctx);
    await stopEnv(ctx);
  }
  return buildReport(ctx, opts, people, stress, t0, loadStart, probes);
}

function buildReport(ctx: Ctx, opts: RunOptions, people: Person[], stress: Record<string, unknown>, t0: number, loadStart: number[], probes: ReturnType<typeof probeSummary>): Report {
  const latency = summarizeLatency(ctx);
  const budgets: Report['budgets'] = [];
  for (const p of people) {
    for (const [cls, budget, what] of [['read', 300, 'local reads by apps (MCP search, fetch, context)'], ['page', 300, 'pages the person opens'], ['guard', 50, 'Guard, per message once running (round trip through Guard)'], ['guard-first', 1000, 'Guard, the first message after it starts'], ['proof', 2000, 'a proof, from Allow to the answer']] as const) {
      const l = latency[`${p.id}|${cls}`];
      if (!l) continue;
      const v = cls === 'proof' ? l.max : l.p95;
      budgets.push({ person: p.id, what, p95: v, budget, n: l.n, pass: v < budget });
      ctx.cells.push({ person: p.id, day: -1, feature: 'latency', cell: `${what}: ${cls === 'proof' ? 'slowest' : 'p95'} under ${budget} ms`, pass: v < budget, detail: `${cls === 'proof' ? 'slowest' : 'p95'} ${v} ms over ${l.n} (p50 ${l.p50}, p99 ${l.p99}, max ${l.max})` });
    }
  }
  ctx.cells.push({ person: 'all', day: -1, feature: 'errors', cell: 'no server error, no crash, no call that never answered', pass: !ctx.errors5xx.length && !ctx.timeouts.length, detail: [...ctx.errors5xx, ...ctx.timeouts].slice(0, 10).join(' | ') || 'none' });
  const matrix: Report['matrix'] = {};
  for (const c of ctx.cells) {
    const row = (matrix[c.person] ??= {});
    const x = (row[c.feature] ??= { pass: 0, fail: 0 });
    if (c.pass) x.pass++; else x.fail++;
  }
  const approvals: Report['approvals'] = {};
  for (const [k, v] of ctx.approvals) { const [person, day] = k.split('|'); (approvals[person] ??= {})[day] = v; }
  let commit = '';
  try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), encoding: 'utf8' }).trim(); } catch { commit = '?'; }
  return {
    started: new Date(t0).toISOString(), seconds: Math.round((realNow() - t0) / 1000), commit, node: process.version,
    machine: { cpus: os.cpus().length, memGb: Math.round(os.totalmem() / 1e9), loadStart: loadStart.map(x => +x.toFixed(2)), loadEnd: os.loadavg().map(x => +x.toFixed(2)) },
    options: { ...opts, log: undefined }, days: opts.days, people: people.map(p => p.id),
    cells: ctx.cells, matrix, latency, budgets, approvals,
    errors5xx: ctx.errors5xx, timeouts: ctx.timeouts, internalErrors: [], gaps: [...new Set(ctx.gaps)], notes: [...new Set(ctx.notes)], stress, probes, slow: ctx.slow.sort((a, b) => b.ms - a.ms).slice(0, 200),
    totals: { cells: ctx.cells.length, failed: ctx.cells.filter(c => !c.pass).length, leaks: ctx.cells.filter(c => !c.pass && c.severity === 'P0').length },
  };
}

export function summary(r: Report): string {
  const lines: string[] = [];
  lines.push(`# People simulation, ${r.started.slice(0, 10)}`, '');
  lines.push(`${r.people.length} people, ${r.days} simulated days, ${r.totals.cells} graded cells, ${r.totals.failed} failed (${r.totals.leaks} leaks). ${r.seconds} s on commit ${r.commit}; load ${r.machine.loadStart.join(' ')} at the start, ${r.machine.loadEnd.join(' ')} at the end.`, '');
  const feats = [...new Set(r.cells.map(c => c.feature))].sort();
  lines.push(`| person | ${feats.join(' | ')} |`, `|${'---|'.repeat(feats.length + 1)}`);
  for (const [p, row] of Object.entries(r.matrix)) lines.push(`| ${p} | ${feats.map(f => (row[f] ? `${row[f].pass}/${row[f].pass + row[f].fail}` : '')).join(' | ')} |`);
  lines.push('', '## Failed cells', '');
  for (const c of r.cells.filter(x => !x.pass)) lines.push(`- ${c.person} day ${c.day}, ${c.feature}: ${c.cell}. ${c.detail.slice(0, 300)}`);
  lines.push('', '## Approvals the person answered, per day', '');
  for (const [p, days] of Object.entries(r.approvals)) for (const [d, v] of Object.entries(days)) lines.push(`- ${p} day ${d}: ${Object.values(v).reduce((a, b) => a + b, 0)} (${Object.entries(v).map(([k, n]) => `${n} ${k}`).join(', ')})`);
  lines.push('', '## Latency budgets', '');
  lines.push('The budgets assume a quiet machine; see the load figures above.', '');
  for (const b of r.budgets) lines.push(`- ${b.pass ? 'PASS' : 'FAIL'} ${b.person}: ${b.what}: ${b.p95} ms (budget ${b.budget}, ${b.n} calls)`);
  if (r.gaps.length) { lines.push('', '## Gaps found', ''); for (const g of r.gaps) lines.push(`- ${g}`); }
  if (r.notes.length) { lines.push('', '## Notes', ''); for (const n of r.notes) lines.push(`- ${n}`); }
  lines.push('', '## The slowest calls (over 1 s)', '');
  for (const x of r.slow.slice(0, 25)) lines.push(`- ${x.ms} ms: ${x.person} day ${x.day}, ${x.what} (at ${x.at.slice(0, 19)})`);
  lines.push('', '## Inside each Shrugbit process (sampled every 2 s)', '');
  for (const [p, x] of Object.entries(r.probes)) lines.push(`- ${p}: event loop worst ${x.loopMaxMs} ms (p99 worst ${x.loopP99MaxMs} ms), memory up to ${x.rssMaxMb} MB${x.stalls.length ? `; stalls over 1 s: ${x.stalls.map(s => `${s.ms} ms at ${s.at.slice(11, 19)}`).join(', ')}` : ''}`);
  if (Object.keys(r.stress).length) { lines.push('', '## Stress', '', '```', JSON.stringify(r.stress, null, 1).slice(0, 6000), '```'); }
  return `${lines.join('\n')}\n`;
}

async function main(): Promise<void> {
  const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
  const quick = process.argv.includes('--quick');
  const stressArg = arg('--stress', '');
  const opts: RunOptions = {
    days: Number(arg('--days', quick ? '2' : '5')), seed: Number(arg('--seed', '7')),
    people: arg('--people', '').split(',').filter(Boolean), scenarios: arg('--scenarios', '') ? arg('--scenarios', '').split(',') : null,
    base: arg('--base', DEFAULT_BASE), keep: process.argv.includes('--keep'), concurrency: Number(arg('--concurrency', '3')),
    kaiNotes: Number(arg('--kai-notes', quick ? '200' : '2000')), perDay: Number(arg('--per-day', quick ? '0' : '1')),
    stress: stressArg === 'all' ? ['clients50', 'notes20k', 'verify1000', 'wishes500'] : stressArg.split(',').filter(Boolean),
  };
  const out = path.resolve(arg('--out', path.join(DEFAULT_BASE, new Date().toISOString().slice(0, 10))));
  fs.mkdirSync(out, { recursive: true });
  const logFile = path.join(out, 'run.log');
  const log = (s: string) => { console.log(s); fs.appendFileSync(logFile, `${s}\n`); };
  const r = await runPeople({ ...opts, log, outDir: out });
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(r, null, 1));
  fs.writeFileSync(path.join(out, 'summary.md'), summary(r));
  log(`\n${r.totals.cells - r.totals.failed} of ${r.totals.cells} cells passed (${r.totals.leaks} leaks) in ${r.seconds} s. Results: ${out}`);
  if (r.budgets.some(b => !b.pass)) log('Latency budgets assume a quiet machine: other work on this computer can fail them. Run again when it is idle before reading them as a fault.');
  process.exit(r.totals.failed ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch(e => { console.error(e); process.exit(2); });
}

void START; void DAY; void pct;
