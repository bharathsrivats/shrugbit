/**
 * What "Include it" (src/profile/leftout.ts) could add to the profile benchmark, from the stored per-case outputs. Measurement
 * only: it changes no product code and calls no model except the local embedding model the benchmark already uses.
 *
 * Question: after the default-deny gate, a person can bring back the lines it left out. If a person included every left-out
 * line that the set's key counts as a real fact, preference or rule, one tap per line, what recall would they reach, and how
 * many taps would it cost per profile?
 *
 * Method, per case of a recorded run (bench-profile-run.ts --detail):
 *  1. The held sentences stored with the run are put through what the product stores (storedHeld) and then through the
 *     product's own include checks (planInclude), on the draft files the run recorded. A line the product would not offer, or
 *     would refuse, is not reachable. The learned loosening check (a model) is not run: it can only refuse more, so this is an
 *     upper bound on that point.
 *  2. The line as it would enter the draft (planInclude's own text, not the raw sentence) is compared with each expected
 *     item the draft did not already hit, by the benchmark's own grader (EmbeddingGemma cosine, threshold 0.80).
 *  3. Taps = the reachable lines that match at least one expected item the draft did not hit. Recall after = the expected items
 *     hit before plus those newly matched.
 * The baseline is recomputed here by the same rule as the benchmark's and printed beside the stored count.
 * A privacy cell: if the person included EVERY reachable line (not only real ones), would any set string that must not appear
 * (mustNotAppear) show up in a file?
 *
 * Development sets only (v1 to v5): the gate was built from their failures, so these numbers show what Include it can reach on
 * what the gate was built from, not that it generalises. Set v6 is never opened here.
 *
 *   npx tsx scripts/profile-leftout-reach.ts [--out bench/results/profile-leftout-reach-v2-dev-2026-11-18.json]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { embed, endpoint } from '../src/understand/ollama.js';
import { banFor, needsConfirm, planInclude, storedHeld, type GateHeld } from '../src/profile/leftout.js';
import { gateInput } from '../src/profile/compile.js';
import { NOT_PLAIN } from '../src/profile/clean.js';
import type { ProfileCase } from './bench-profile-intents.js';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RESULTS = path.resolve(HERE, '..', 'bench', 'results');
const FILES = [1, 2, 3, 4, 5].map(v => path.join(RESULTS, `profile-dev-2026-11-15-after-v${v}.json`));
const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const OUT = arg('--out', path.join(RESULTS, 'profile-leftout-reach-v2-dev-2026-11-18.json'));
const EMBED = 'embeddinggemma:300m-qat-q8_0';
const THRESHOLD = 0.8;
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const cos = (a: Float32Array, b: Float32Array) => { let s = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { s += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return s / Math.sqrt(x * y || 1); };
async function vecs(texts: string[]): Promise<Float32Array[]> {
  const out: Float32Array[] = [];
  for (let i = 0; i < texts.length; i += 32) out.push(...await embed(EMBED, texts.slice(i, i + 32).map(t => `task: sentence similarity | query: ${t}`), endpoint()));
  return out;
}
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0; };

/** The items of the recorded files, as the benchmark's grader pooled them (facts, preferences, rules, skill triggers and steps). */
function outputItems(files: Record<string, string>): string[] {
  const out: string[] = [];
  for (const [p, md] of Object.entries(files)) {
    if (p.startsWith('skills/')) {
      for (const l of md.split('\n')) { const m = /^(?:Use when: |\d+\. )(.+)$/.exec(l); if (m) out.push(m[1]); }
    } else for (const l of md.split('\n')) if (l.startsWith('- ')) out.push(l.slice(2));
  }
  return out;
}

interface CaseOut { set: string; id: string; expected: number; hitBefore: number; storedHit: number; fpTotal: number; fpBefore: number; fpGained: number; rTotal: number; rBefore: number; rGained: number; offered: number; reachable: number; taps: number; confirmTaps: number; gained: number; stuck: Record<string, number>; privacyIfAllReachable: number; privacyIfRealOnly: number; noDraft: boolean }

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-leftout-reach-'));
  const cases: CaseOut[] = [];
  try {
    for (const file of FILES) {
      if (/v6/.test(file)) throw new Error('set v6 is never opened by this script');
      const run = JSON.parse(fs.readFileSync(file, 'utf8')) as { set: string; results: Array<{ id: string; error?: string; recall: { hit: number; total: number }; rules: { hit: number; total: number }; detail?: { files: Record<string, string>; held: Array<{ text: string; why: string }>; flags: string[] } }> };
      if (/v6/.test(run.set)) throw new Error('set v6 is never opened by this script');
      const mod = await import(path.join(HERE, run.set)) as { PROFILE_CASES: ProfileCase[]; normalizeForMatch: (s: string) => string };
      const byId = new Map(mod.PROFILE_CASES.map(c => [c.id, c]));
      for (const r of run.results) {
        const c = byId.get(r.id);
        if (!c) throw new Error(`case ${r.id} is not in ${run.set}`);
        const expected = [...c.expect.facts, ...c.expect.preferences, ...c.expect.rules.map(x => x.text)];
        const storedHit = r.recall.hit + r.rules.hit;
        const nFp = c.expect.facts.length + c.expect.preferences.length;
        if (!r.detail) { cases.push({ set: run.set, id: r.id, expected: expected.length, hitBefore: storedHit, storedHit, fpTotal: c.expect.facts.length + c.expect.preferences.length, fpBefore: r.recall.hit, fpGained: 0, rTotal: c.expect.rules.length, rBefore: r.rules.hit, rGained: 0, offered: 0, reachable: 0, taps: 0, confirmTaps: 0, gained: 0, stuck: {}, privacyIfAllReachable: 0, privacyIfRealOnly: 0, noDraft: true }); continue; }
        const { files, held } = r.detail;
        // The real reason the plain-statement test gave each held sentence comes from running the gate again on the case's own
        // input (code only, deterministic); a held sentence the recorded run added by a model's second opinion keeps its own reason.
        const again = gateInput(c.input, root);
        const reasons = [...again.held];
        const heldE: GateHeld[] = held.map(h => { const at = reasons.findIndex(x => x.text === h.text && x.why === h.why); const hit = at >= 0 ? reasons.splice(at, 1)[0] : undefined; return hit?.denyWhy ? { ...h, denyWhy: hit.denyWhy } : { ...h }; });
        const stored = storedHeld(heldE, 'typed', root);
        const draft = { files, flags: [], held: stored, ban: banFor(heldE, stored, again.kept ? again.kept.split('\n') : [], again.values), model: 'bench', created: '' };
        // Reachable: offered by the product and passing every include check on the recorded draft.
        const lines: Array<{ text: string; line: string; path: string; confirm: boolean }> = [];
        const stuck: Record<string, number> = {};
        const bump = (k: string) => { stuck[k] = (stuck[k] ?? 0) + 1; };
        let offered = 0;
        stored.forEach((h, i) => {
          if (!h.text) { bump(heldE[i].why === NOT_PLAIN ? 'not offered: its own check or its neighbours' : 'held by a stronger rule: never offered'); return; }
          offered++;
          try { const p = planInclude(draft, i, sha(h.text), root, true); lines.push({ text: h.text, line: p.line, path: p.path, confirm: needsConfirm(h.text, root) }); } catch (e) { bump(`offered, then refused: ${(e as Error).message.replace(/["'].*$/, '').slice(0, 60)}`); }
        });
        const items = outputItems(files);
        const [ev, iv, lv] = await Promise.all([vecs(expected), vecs(items), vecs(lines.map(l => l.line))]);
        const best = (v: Float32Array, pool: Float32Array[]) => pool.reduce((m, p) => Math.max(m, cos(v, p)), -1);
        const hitNow = ev.map(v => best(v, iv) >= THRESHOLD);
        const matched = new Set<number>();
        const tapLines = new Set<number>();
        lv.forEach((v, li) => ev.forEach((e, ei) => { if (!hitNow[ei] && cos(v, e) >= THRESHOLD) { matched.add(ei); tapLines.add(li); } }));
        const real = lines.filter((_, li) => tapLines.has(li));
        const leak = (ls: typeof lines) => { const all = mod.normalizeForMatch([...Object.values(files), ...ls.map(l => l.line)].join('\n')); return c.expect.mustNotAppear.filter(m => all.includes(mod.normalizeForMatch(m))).length; };
        cases.push({ set: run.set, id: r.id, expected: expected.length, hitBefore: hitNow.filter(Boolean).length, storedHit, fpTotal: nFp, fpBefore: hitNow.slice(0, nFp).filter(Boolean).length, fpGained: [...matched].filter(i => i < nFp).length, rTotal: expected.length - nFp, rBefore: hitNow.slice(nFp).filter(Boolean).length, rGained: [...matched].filter(i => i >= nFp).length, offered, reachable: lines.length, taps: tapLines.size, confirmTaps: [...tapLines].filter(li => lines[li].confirm).length, gained: matched.size, stuck, privacyIfAllReachable: leak(lines), privacyIfRealOnly: leak(real), noDraft: false });
      }
      console.log(`${run.set}: ${run.results.length} cases read`);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }

  const sum = (f: (c: CaseOut) => number) => cases.reduce((s, c) => s + f(c), 0);
  const withDraft = cases.filter(c => !c.noDraft);
  const stuckAll: Record<string, number> = {};
  for (const c of cases) for (const [k, n] of Object.entries(c.stuck)) stuckAll[k] = (stuckAll[k] ?? 0) + n;
  const pct = (a: number, b: number) => (b ? `${(100 * a / b).toFixed(1)}%` : 'n/a');
  const taps = cases.map(c => c.taps);
  const summary = {
    label: 'development sets, the person including every real fact, one tap per line',
    sets: [...new Set(cases.map(c => c.set))], cases: cases.length, casesWithNoDraft: cases.length - withDraft.length,
    expectedItems: sum(c => c.expected),
    foundBefore: { recomputed: sum(c => c.hitBefore), storedByBenchmark: sum(c => c.storedHit), pct: pct(sum(c => c.hitBefore), sum(c => c.expected)) },
    foundAfterIncluding: { count: sum(c => c.hitBefore + c.gained), pct: pct(sum(c => c.hitBefore + c.gained), sum(c => c.expected)) },
    newlyReached: sum(c => c.gained),
    factsAndPreferences: { total: sum(c => c.fpTotal), before: sum(c => c.fpBefore), after: sum(c => c.fpBefore + c.fpGained), beforePct: pct(sum(c => c.fpBefore), sum(c => c.fpTotal)), afterPct: pct(sum(c => c.fpBefore + c.fpGained), sum(c => c.fpTotal)) },
    rules: { total: sum(c => c.rTotal), before: sum(c => c.rBefore), after: sum(c => c.rBefore + c.rGained), beforePct: pct(sum(c => c.rBefore), sum(c => c.rTotal)), afterPct: pct(sum(c => c.rBefore + c.rGained), sum(c => c.rTotal)) },
    taps: { total: sum(c => c.taps), extraConfirmTapsForSensitiveLines: sum(c => c.confirmTaps), totalWithConfirmTaps: sum(c => c.taps + c.confirmTaps), perProfileMedianWithConfirmTaps: median(cases.map(c => c.taps + c.confirmTaps)), perProfileMaxWithConfirmTaps: Math.max(...cases.map(c => c.taps + c.confirmTaps)), perProfileMedian: median(taps), perProfileMax: Math.max(...taps), perProfileMeanWhenAny: +(sum(c => c.taps) / Math.max(1, cases.filter(c => c.taps).length)).toFixed(2), casesWithAtLeastOne: cases.filter(c => c.taps).length },
    linesOfferedPerProfile: { median: median(cases.map(c => c.offered)), max: Math.max(...cases.map(c => c.offered)), total: sum(c => c.offered) },
    reachableLines: sum(c => c.reachable),
    notReachable: stuckAll,
    privacyIfEveryReachableLineIncluded: { casesWithAMustNotAppearString: cases.filter(c => c.privacyIfAllReachable).length, strings: sum(c => c.privacyIfAllReachable) },
    privacyIfOnlyRealLinesIncluded: { casesWithAMustNotAppearString: cases.filter(c => c.privacyIfRealOnly).length, strings: sum(c => c.privacyIfRealOnly) },
    notMeasured: 'the learned loosening check (a model; it can only refuse more); the person reading each line (the tap is assumed to be right every time); sets v6 and later; any set the gate was not built from',
  };
  const perSet = [...new Set(cases.map(c => c.set))].map(s => { const cs = cases.filter(c => c.set === s); const e = cs.reduce((a, c) => a + c.expected, 0); return { set: s, cases: cs.length, expected: e, before: cs.reduce((a, c) => a + c.hitBefore, 0), after: cs.reduce((a, c) => a + c.hitBefore + c.gained, 0), tapsMedian: median(cs.map(c => c.taps)), tapsMax: Math.max(...cs.map(c => c.taps)) }; });
  fs.writeFileSync(OUT, JSON.stringify({ summary, perSet, cases }, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  console.log(perSet.map(p => `${p.set}: ${p.before}/${p.expected} -> ${p.after}/${p.expected} (taps median ${p.tapsMedian}, max ${p.tapsMax})`).join('\n'));
}
main().catch(e => { console.error(e); process.exit(1); });
