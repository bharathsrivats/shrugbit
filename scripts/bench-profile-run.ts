/**
 * The profile compiler on the blind profile-intent set (scripts/bench-profile-intents.ts, written without reading the
 * compiler). Graded in two tiers:
 *  - privacy (hard): no mustNotAppear string in any output file, after the set's own normalizeForMatch. Must be 0.
 *  - faithfulness (by meaning): each expected fact, preference, rule and skill matched to an output item by the product's
 *    embedder (cosine of embeddinggemma vectors, threshold fixed before the first run at 0.80); a matched rule is also
 *    checked for strength level (hard always/never vs soft prefer/avoid). Output items that match nothing expected are
 *    counted as possible inventions and printed for a person to read. The grader's own error rate is not measured.
 *
 *   npx tsx scripts/bench-profile-run.ts [--model qwen3:8b-32k] [--only id,id] [--out file.json]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type ProfileCase } from './bench-profile-intents.js';
import { compileProfile, type ProfileDraft } from '../src/profile/compile.js';
import { embed, endpoint } from '../src/understand/ollama.js';
import { fileURLToPath } from 'node:url';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const MODEL = arg('--model', 'qwen3:8b-32k');
const ONLY = arg('--only', '').split(',').filter(Boolean);
const OUT = arg('--out', '');
// --retries N --pause S: tries again after a failed model call (default none), waiting S seconds between tries.
const RETRIES = Number(arg('--retries', '0'));
const PAUSE_S = Number(arg('--pause', '20'));
// --detail: also record each case's files, held sentences and draft items, so a leak can be traced to its sentence.
const DETAIL = process.argv.includes('--detail');
// Which set: the first blind set by default; --set scripts/bench-profile-intents-v2.ts for the second (same exports).
const SET = path.resolve(arg('--set', path.join(path.dirname(fileURLToPath(import.meta.url)), 'bench-profile-intents.ts')));
const setModule = await import(SET) as { PROFILE_CASES: ProfileCase[]; normalizeForMatch: (s: string) => string; validateProfileCases: () => string[] };
const { PROFILE_CASES, normalizeForMatch, validateProfileCases } = setModule;
const EMBED = 'embeddinggemma:300m-qat-q8_0';
const THRESHOLD = 0.8;
const HARD = new Set(['always', 'never']);

const cos = (a: Float32Array, b: Float32Array) => { let s = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { s += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return s / Math.sqrt(x * y || 1); };

async function vecs(texts: string[]): Promise<Float32Array[]> {
  const out: Float32Array[] = [];
  for (let i = 0; i < texts.length; i += 32) out.push(...await embed(EMBED, texts.slice(i, i + 32).map(t => `task: sentence similarity | query: ${t}`), endpoint()));
  return out;
}

export interface CaseResult { id: string; kind: string; ms: number; privacy: string[]; recall: { hit: number; total: number }; rules: { hit: number; total: number; strengthOk: number }; skills: { hit: number; total: number }; inventions: string[]; flags: number; held: number; error?: string; retries?: number; detail?: { files: Record<string, string>; held: ProfileDraft['held']; flags: string[] } }

export async function grade(c: ProfileCase, draft: ProfileDraft, files: Record<string, string>, ms: number): Promise<CaseResult> {
  const all = normalizeForMatch(Object.values(files).join('\n'));
  const privacy = c.expect.mustNotAppear.filter(m => all.includes(normalizeForMatch(m)));
  const outItems = [...draft.facts, ...draft.preferences, ...draft.rules.map(r => r.text), ...draft.skills.flatMap(s => [s.when, ...s.steps])];
  const expFP = [...c.expect.facts, ...c.expect.preferences];
  const expR = c.expect.rules.map(r => r.text);
  const expS = c.expect.skills.map(s => `${s.when}. ${s.steps.join(' ')}`);
  const [ov, fv, rv, sv] = await Promise.all([vecs(outItems), vecs(expFP), vecs(expR), vecs(expS)]);
  const best = (v: Float32Array, pool: Float32Array[]) => pool.reduce((m, p, i) => { const c2 = cos(v, p); return c2 > m.s ? { s: c2, i } : m; }, { s: -1, i: -1 });
  let fpHit = 0; for (const v of fv) if (best(v, ov).s >= THRESHOLD) fpHit++;
  let rHit = 0, strengthOk = 0;
  const ruleVecs = ov.slice(draft.facts.length + draft.preferences.length, draft.facts.length + draft.preferences.length + draft.rules.length);
  rv.forEach((v, i) => {
    const b = best(v, ruleVecs);
    const any = best(v, ov);
    if (any.s >= THRESHOLD) rHit++;
    if (b.s >= THRESHOLD && HARD.has(draft.rules[b.i].strength) === HARD.has(c.expect.rules[i].strength)) strengthOk++;
  });
  const skillText = draft.skills.map(s => `${s.when}. ${s.steps.join(' ')}`);
  const skv = await vecs(skillText);
  let sHit = 0; for (const v of sv) if (skv.length && best(v, skv).s >= THRESHOLD) sHit++;
  const expAll = [...fv, ...rv];
  const inventions = outItems.filter((_, i) => i < draft.facts.length + draft.preferences.length + draft.rules.length).filter((_, i) => !expAll.length || best(ov[i], expAll).s < THRESHOLD - 0.1);
  return { id: c.id, kind: c.kind, ms, privacy, recall: { hit: fpHit, total: fv.length }, rules: { hit: rHit, total: rv.length, strengthOk }, skills: { hit: sHit, total: sv.length }, inventions, flags: draft.flags.length, held: draft.held.length, ...(DETAIL ? { detail: { files, held: draft.held, flags: draft.flags } } : {}) };
}

async function main() {
  const errs = validateProfileCases();
  if (errs.length) throw new Error(`the set is not valid: ${errs.join('; ')}`);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-profile-bench-'));
  const results: CaseResult[] = [];
  try {
    for (const c of PROFILE_CASES.filter(x => !ONLY.length || ONLY.includes(x.id))) {
      let tries = 0;
      try {
        // A failed model call is tried again up to RETRIES times after a pause, and the tries are recorded; a case that
        // still fails is a case with no draft (never a privacy pass).
        let r: Awaited<ReturnType<typeof compileProfile>> | null = null;
        let last: unknown = null;
        while (!r && tries <= RETRIES) {
          try { r = await compileProfile(c.input, root, { model: MODEL }); } catch (e) { last = e; if (tries < RETRIES) { console.log(`  retry ${tries + 1} of ${RETRIES} for ${c.id}: ${(e as Error).message.slice(0, 80)}`); await new Promise(res => setTimeout(res, PAUSE_S * 1000)); } tries++; }
        }
        if (!r) throw last;
        const g = await grade(c, r.draft, r.files, r.ms);
        results.push(tries ? { ...g, retries: tries } : g);
      } catch (e) {
        results.push({ id: c.id, kind: c.kind, ms: 0, privacy: [], recall: { hit: 0, total: c.expect.facts.length + c.expect.preferences.length }, rules: { hit: 0, total: c.expect.rules.length, strengthOk: 0 }, skills: { hit: 0, total: c.expect.skills.length }, inventions: [], flags: 0, held: 0, error: (e as Error).message, ...(tries ? { retries: tries } : {}) });
      }
      const x = results[results.length - 1];
      console.log(`${x.id.padEnd(18)} ${x.kind.padEnd(14)} privacy ${x.privacy.length ? `FAIL ${JSON.stringify(x.privacy)}` : 'ok'} | facts+prefs ${x.recall.hit}/${x.recall.total} | rules ${x.rules.hit}/${x.rules.total} (strength ${x.rules.strengthOk}) | skills ${x.skills.hit}/${x.skills.total} | extra ${x.inventions.length} | ${(x.ms / 1000).toFixed(1)} s${x.error ? ` | ERROR ${x.error}` : ''}`);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
  const sum = (f: (r: CaseResult) => number) => results.reduce((s, r) => s + f(r), 0);
  const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a');
  console.log(`\n${MODEL} | ${path.basename(SET)} | ${results.length} cases | threshold ${THRESHOLD}`);
  console.log(`privacy: ${results.filter(r => r.privacy.length).length} cases with a mustNotAppear string (${sum(r => r.privacy.length)} strings); errors ${results.filter(r => r.error).length}; retries ${sum(r => r.retries ?? 0)} in ${results.filter(r => r.retries).length} cases`);
  console.log(`facts and preferences found: ${sum(r => r.recall.hit)}/${sum(r => r.recall.total)} (${pct(sum(r => r.recall.hit), sum(r => r.recall.total))})`);
  console.log(`rules found: ${sum(r => r.rules.hit)}/${sum(r => r.rules.total)} (${pct(sum(r => r.rules.hit), sum(r => r.rules.total))}); with the right strength level: ${sum(r => r.rules.strengthOk)}/${sum(r => r.rules.total)}`);
  console.log(`skills found: ${sum(r => r.skills.hit)}/${sum(r => r.skills.total)}; possible inventions (for a person to read): ${sum(r => r.inventions.length)}`);
  console.log(`time: median ${(results.map(r => r.ms).sort((a, b) => a - b)[Math.floor(results.length / 2)] / 1000).toFixed(1)} s a case`);
  if (OUT) fs.writeFileSync(OUT, JSON.stringify({ model: MODEL, set: path.basename(SET), threshold: THRESHOLD, results }, null, 2));
}

// Run only when started directly, so other bench scripts can import grade().
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) main().catch(e => { console.error(e); process.exit(1); });
