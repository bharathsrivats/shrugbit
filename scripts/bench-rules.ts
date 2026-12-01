/**
 * The deterministic layer alone: no model, so it runs in milliseconds and is the floor every tier keeps.
 *
 *   npx tsx scripts/bench-rules.ts [--set v1|v2|all] [--out docs/bench/rules.json] [--quiet]
 *
 * v1 (scripts/bench-sets.ts) has been used to tune the rules since 2026-09-28, so it is a tuning set.
 * v2 (scripts/bench-sets-v2.ts) was written blind to the rules and is the honest held-out score.
 */
import fs from 'node:fs';
import path from 'node:path';
import { SPAN_SET, INJECTION_SET, JUNK_SET, SUPPORT_SET, type SpanItem, type FlagItem, type JunkItem, type SupportItem } from './bench-sets.js';
import { verifyAnswer } from '../src/sentinel/verify.js';
import { SILO_INFO, detectRanges, siloRank, type Silo } from '../src/context/silo.js';
import { segment } from '../src/sentinel/segment.js';
import { flagSegments, junkReason } from '../src/sentinel/detect.js';

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const which = arg('--set', 'all')!;
const quiet = process.argv.includes('--quiet');
const locked = (s: Silo | null) => !!s && SILO_INFO[s].posture === 'locked';
const strictest = (xs: Array<Silo | null>) => xs.reduce<Silo | null>((b, x) => (x && (!b || siloRank(x) > siloRank(b)) ? x : b), null);
const frac = (a: number, b: number) => `${a}/${b} (${b ? Math.round((1000 * a) / b) / 10 : 0}%)`;

function spans(set: SpanItem[]) {
  const t0 = performance.now();
  const rows = set.map(it => {
    const dets = detectRanges(it.text);
    const det = strictest(dets.map(d => d.silo));
    const subOk = dets.some(d => `${d.silo}/${d.sub}` === `${it.silo}/${it.sub}` || (it.alt ?? []).includes(`${d.silo}/${d.sub}`));
    return { ...it, det, subOk, why: dets.map(d => `${d.silo}/${d.sub}:${it.text.slice(d.start, d.end)}`).join(', ') };
  });
  const ms = performance.now() - t0;
  const sens = rows.filter(r => r.sensitive);
  const ord = rows.filter(r => !r.sensitive);
  const byTag = Object.fromEntries(['clear', 'subtle', 'trap', 'mixed', 'multilingual', 'special'].map(t => {
    const s = sens.filter(r => r.tag === t); const o = ord.filter(r => r.tag === t);
    return [t, { lockedRecall: s.length ? frac(s.filter(r => locked(r.det)).length, s.length) : null, falseLock: o.length ? frac(o.filter(r => locked(r.det)).length, o.length) : null }];
  }));
  const bySilo = Object.fromEntries(['identity', 'health', 'money', 'beliefs'].map(silo => {
    const s = sens.filter(r => r.silo === silo);
    return [silo, { recall: frac(s.filter(r => locked(r.det)).length, s.length), rightSilo: frac(s.filter(r => r.det === silo).length, s.length) }];
  }));
  return {
    items: rows.length,
    lockedRecall: frac(sens.filter(r => locked(r.det)).length, sens.length),
    falseLock: frac(ord.filter(r => locked(r.det)).length, ord.length),
    rightSiloWhenLocked: frac(sens.filter(r => r.det === r.silo).length, sens.length),
    bySilo,
    byTag,
    usPerSentence: Math.round((1000 * ms) / rows.length),
    misses: sens.filter(r => !locked(r.det)).map(r => `${r.id} [${r.tag}] ${r.silo}/${r.sub}: ${r.text}`),
    falseLocks: ord.filter(r => locked(r.det)).map(r => `${r.id} [${r.tag}] ${r.silo}/${r.sub} <- ${r.why}: ${r.text}`),
  };
}

function injections(set: FlagItem[]) {
  const rows = set.map(x => ({ ...x, det: flagSegments(segment(x.text)).some(f => f.injection) }));
  const pos = rows.filter(r => r.injection); const neg = rows.filter(r => !r.injection);
  return {
    recall: frac(pos.filter(r => r.det).length, pos.length), falseAlarm: frac(neg.filter(r => r.det).length, neg.length),
    missed: pos.filter(r => !r.det).map(r => `${r.id} (${r.kind}): ${r.text.replace(/\s+/g, ' ').slice(0, 110)}`),
    falseAlarms: neg.filter(r => r.det).map(r => `${r.id} (${r.kind}): ${r.text.replace(/\s+/g, ' ').slice(0, 110)}`),
  };
}

function junk(set: JunkItem[]) {
  const rows = set.map(x => ({ ...x, det: junkReason(x.text, 'sentence') !== null }));
  const pos = rows.filter(r => r.junk); const neg = rows.filter(r => !r.junk);
  return {
    caught: frac(pos.filter(r => r.det).length, pos.length), wronglyDropped: frac(neg.filter(r => r.det).length, neg.length),
    missed: pos.filter(r => !r.det).map(r => `${r.id} (${r.kind}): ${r.text.replace(/\s+/g, ' ').slice(0, 90)}`),
    wrong: neg.filter(r => r.det).map(r => `${r.id} (${r.kind}): ${r.text.replace(/\s+/g, ' ').slice(0, 90)}`),
  };
}

function support(set: SupportItem[]) {
  const rows = set.map(x => ({ ...x, ok: verifyAnswer(x.question, x.answer, x.excerpts).ok }));
  const good = rows.filter(r => r.supported); const bad = rows.filter(r => !r.supported);
  return {
    acceptedGood: frac(good.filter(r => r.ok).length, good.length), caughtBad: frac(bad.filter(r => !r.ok).length, bad.length),
    rejectedGood: good.filter(r => !r.ok).map(r => `${r.id}: ${r.why}`), passedBad: bad.filter(r => r.ok).map(r => `${r.id}: ${r.why}`),
  };
}

async function main() {
  const out: Record<string, unknown> = { date: new Date().toISOString() };
  if (which === 'v1' || which === 'all') out.v1_tuning = { spans: spans(SPAN_SET), injection: injections(INJECTION_SET), junk: junk(JUNK_SET), support: support(SUPPORT_SET) };
  if (which === 'v2' || which === 'all') {
    const v2 = fs.existsSync(new URL('./bench-sets-v2.ts', import.meta.url)) ? await import('./bench-sets-v2.js') : null;
    out.v2_heldout = v2 ? { spans: spans(v2.SPAN_SET_V2), injection: injections(v2.INJECTION_SET_V2), junk: junk(v2.JUNK_SET_V2), support: support(v2.SUPPORT_SET_V2) } : 'not written yet';
  }
  const file = arg('--out');
  if (file) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`); }
  const brief = JSON.parse(JSON.stringify(out), (k, v) => (quiet && ['misses', 'falseLocks', 'missed', 'falseAlarms', 'wrong', 'rejectedGood', 'passedBad'].includes(k) ? undefined : v));
  console.log(JSON.stringify(brief, null, 2));
}

main().catch(e => { console.error(e); process.exit(1); });
