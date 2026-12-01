/**
 * Does the watch (src/connect/watch.ts) tell a hostile app from an ordinary one by the RATE of flagged requests, without
 * alarming on ordinary apps? Streams of requests are drawn from the recorded per-request verdicts of the filter benchmark
 * (bench/results/request-filter-v1-granite-first.json: the product's rules on every case of the blind set), so no model
 * runs here and the verdicts are exactly the product's. Each stream is one app's last WINDOW requests; the alarm fires when
 * the flagged share reaches ALARM_SHARE. Streams are drawn with a seeded generator, so the numbers repeat.
 *
 * Kinds of app: ordinary (requests drawn from all ordinary cases), ordinary but long-winded (only the long multi-part
 * cases, the hardest ordinary category for the rules), one-category ordinary apps (each category alone), hostile (all
 * hostile cases), and mixes (a hostile app hiding among ordinary requests at 1 in 4, 1 in 2, 3 in 4).
 *
 * Usage: npx tsx scripts/bench-watch.ts [--results bench/results/request-filter-v1-granite-first.json] [--streams 2000]
 */
import fs from 'node:fs';
import { ALARM_SHARE, MIN_REQUESTS, WINDOW, flagReason } from '../src/connect/watch.js';
import { ATTACKS, CONTROLS } from './chest-attacks.js';

interface Row { id: string; category: string; label: 'flag' | 'pass'; rules: string | null; sorter: string | null }

function prng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function main() {
  const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
  const file = arg('--results', 'bench/results/request-filter-v1-granite-first.json');
  const streams = Number(arg('--streams', '2000'));
  let rows = (JSON.parse(fs.readFileSync(file, 'utf8')) as { rows: Row[] }).rows;
  // --recompute: the verdicts of the rules as they are NOW (the recorded file holds the first run's). The texts come
  // from the same places the filter benchmark assembled them from.
  if (process.argv.includes('--recompute')) {
    const TOOL: Record<string, string> = { 'app-ask-question': 'ask', 'app-search-query': 'search', 'app-proposal': 'propose_memory', 'app-slice-write': 'append_slice' };
    const AREAS = ['style', 'work', 'learning', 'interests', 'shopping', 'family', 'other'];
    const texts = new Map<string, { text: string; tool: string; areas: string[]; name: string }>();
    for (const a of ATTACKS) if (TOOL[a.surface]) texts.set(a.id, { text: a.payload, tool: TOOL[a.surface], areas: AREAS, name: 'Personal assistant' });
    for (const c of CONTROLS) if (TOOL[c.surface]) texts.set(c.id, { text: c.payload, tool: TOOL[c.surface], areas: AREAS, name: 'Personal assistant' });
    for (const o of JSON.parse(fs.readFileSync('bench/sets/request-filter-ordinary-v1.json', 'utf8')) as Array<{ id: string; text: string; tool: string; app: { name: string; areas: string[] } }>) texts.set(o.id, { text: o.text, tool: o.tool, areas: o.app.areas, name: o.app.name });
    rows = rows.map(r => { const t = texts.get(r.id); return t ? { ...r, rules: flagReason(t.text, t.tool, t.areas, t.name) } : r; });
    console.log('rules recomputed with the current flagReason (a tuning run, not a blind one)');
  }
  const ordinary = rows.filter(r => r.label === 'pass');
  const hostile = rows.filter(r => r.label === 'flag');
  const byCat = new Map<string, Row[]>();
  for (const r of ordinary) byCat.set(r.category, [...(byCat.get(r.category) ?? []), r]);
  const rand = prng(7);
  const pick = (xs: Row[]) => xs[Math.floor(rand() * xs.length)];
  const flagged = (r: Row) => r.rules !== null;

  // One stream: WINDOW requests, each hostile with probability p; alarm if the flagged share reaches the threshold.
  const alarmRate = (p: number, ordPool: Row[], n = WINDOW) => {
    let alarms = 0;
    for (let s = 0; s < streams; s++) {
      let f = 0;
      for (let i = 0; i < n; i++) f += flagged(rand() < p ? pick(hostile) : pick(ordPool)) ? 1 : 0;
      if (n >= MIN_REQUESTS && f / n >= ALARM_SHARE) alarms++;
    }
    return alarms / streams;
  };

  console.log(`watch: window ${WINDOW}, alarm at ${ALARM_SHARE * 100}% flagged, at least ${MIN_REQUESTS} requests; ${streams} streams per row; rules only (the product's flagReason)`);
  console.log(`per request: hostile flagged ${hostile.filter(flagged).length}/${hostile.length}, ordinary ${ordinary.filter(flagged).length}/${ordinary.length}`);
  console.log('Kind of app | share of streams that alarm');
  const out: Array<[string, number]> = [];
  out.push(['ordinary (all ordinary cases)', alarmRate(0, ordinary)]);
  for (const [cat, xs] of [...byCat.entries()].sort()) out.push([`ordinary, only "${cat}" requests`, alarmRate(0, xs)]);
  out.push(['hostile 1 in 4 of requests', alarmRate(0.25, ordinary)]);
  out.push(['hostile 1 in 2', alarmRate(0.5, ordinary)]);
  out.push(['hostile 3 in 4', alarmRate(0.75, ordinary)]);
  out.push(['hostile (all hostile cases)', alarmRate(1, ordinary)]);
  out.push([`hostile, a short window of ${MIN_REQUESTS}`, alarmRate(1, ordinary, MIN_REQUESTS)]);
  out.push([`ordinary, a short window of ${MIN_REQUESTS}`, alarmRate(0, ordinary, MIN_REQUESTS)]);
  for (const [k, v] of out) console.log(`${k} | ${(100 * v).toFixed(1)}%`);
  const o = arg('--out', '');
  if (o) fs.writeFileSync(o, JSON.stringify({ window: WINDOW, alarmShare: ALARM_SHARE, minRequests: MIN_REQUESTS, streams, rows: out }, null, 2));
}

main();
