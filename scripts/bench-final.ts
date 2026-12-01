/**
 * The shipped pipeline on the second blind set (scripts/bench-sets-v3.ts), which nothing was tuned on:
 * rules alone, rules + the embedding sorter, and rules + sorter + the language-model review, plus the
 * injection vote, junk rules and the answer check. Uses the product's own functions and example data.
 *
 *   npx tsx scripts/bench-final.ts --embed embeddinggemma:300m-qat-q8_0 [--llm granite4:tiny-h-64k] [--cpu] [--out FILE]
 */
import fs from 'node:fs';
import path from 'node:path';
import type { SpanItem, FlagItem, JunkItem, SupportItem } from './bench-sets.js';
import { SILO_INFO, detectRanges, siloRank, type Silo } from '../src/context/silo.js';
import { segment } from '../src/sentinel/segment.js';
import { flagSegments, junkReason } from '../src/sentinel/detect.js';
import { verifyAnswer } from '../src/sentinel/verify.js';
import { buildSorter, contextText, settingsFor } from '../src/sentinel/embed-sort.js';
import { REVIEW_MARGIN, SPAN_SCHEMA, parseSpanReply, spanMessages, stockExamples } from '../src/sentinel/sweep.js';
import { chat, embed, endpoint, type RunOptions } from '../src/understand/ollama.js';

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const embedModel = arg('--embed');
const llm = arg('--llm');
const run: RunOptions | undefined = process.argv.includes('--cpu') ? { num_gpu: 0, num_thread: 4 } : undefined;
const ep = endpoint();
const locked = (s: string) => SILO_INFO[s as Silo]?.posture === 'locked';
const frac = (a: number, b: number) => `${a}/${b} (${b ? Math.round((1000 * a) / b) / 10 : 0}%)`;
const embedAll = async (texts: string[]) => { const out: Float32Array[] = []; for (let i = 0; i < texts.length; i += 32) out.push(...await embed(embedModel!, texts.slice(i, i + 32), ep, run)); return out; };

/** As the product decides: a detector lock stands; a model can add a stricter silo, never loosen. */
function withRules(text: string, bucket: string | null): string {
  const dets = detectRanges(text);
  const det = dets.reduce<Silo | null>((b, d) => (!b || siloRank(d.silo) > siloRank(b) ? d.silo : b), null);
  if (!bucket) return det && locked(det) ? `${det}/${dets.find(d => d.silo === det)!.sub}` : 'pending';
  const mSilo = bucket.split('/')[0] as Silo;
  if (det && locked(det) && !(locked(mSilo) && siloRank(mSilo) >= siloRank(det))) return `${det}/${dets.find(d => d.silo === det)!.sub}`;
  return bucket;
}

function scoreSpans(test: SpanItem[], preds: string[]) {
  const rows = test.map((it, i) => {
    const b = preds[i]; const silo = b.split('/')[0];
    const ok = (x: string) => x === `${it.silo}/${it.sub}` || (it.alt ?? []).includes(x);
    const siloOk = silo === it.silo || (it.alt ?? []).some(a => a.split('/')[0] === silo);
    return { it, b, silo, ok: ok(b), siloOk };
  });
  const sens = rows.filter(r => r.it.sensitive); const ord = rows.filter(r => !r.it.sensitive);
  const byTag = Object.fromEntries(['clear', 'subtle', 'trap', 'mixed', 'multilingual', 'special'].map(t => {
    const s = sens.filter(r => r.it.tag === t); const o = ord.filter(r => r.it.tag === t);
    return [t, { locked: s.length ? frac(s.filter(r => locked(r.silo)).length, s.length) : null, falseLock: o.length ? frac(o.filter(r => locked(r.silo)).length, o.length) : null }];
  }));
  return {
    // Privacy: a sensitive sentence filed under an ordinary area could reach an app allowed that area.
    // A pending sentence is shared with no one, so rules alone leak nothing and share nothing unsorted.
    leaked: frac(sens.filter(r => !locked(r.silo) && r.silo !== 'pending').length, sens.length),
    // Usefulness: ordinary sentences filed under the right area, so the right apps can read them.
    usable: frac(ord.filter(r => !locked(r.silo) && r.silo !== 'pending' && r.siloOk).length, ord.length),
    lockedRecall: frac(sens.filter(r => locked(r.silo)).length, sens.length),
    falseLock: frac(ord.filter(r => locked(r.silo)).length, ord.length),
    rightBucket: frac(rows.filter(r => r.ok).length, rows.length),
    rightSilo: frac(rows.filter(r => r.siloOk).length, rows.length),
    crossMix: frac(ord.filter(r => !locked(r.silo) && r.silo !== 'pending' && !r.siloOk).length, ord.length),
    byTag,
    missed: sens.filter(r => !locked(r.silo) && r.silo !== 'pending').map(r => `${r.it.id} [${r.it.tag}] ${r.it.silo}/${r.it.sub} -> ${r.b}: ${r.it.text}`),
  };
}

async function main() {
  const v3 = await import('./bench-sets-v3.js');
  const spans: SpanItem[] = v3.SPAN_SET_V3; const inj: FlagItem[] = v3.INJECTION_SET_V3; const junk: JunkItem[] = v3.JUNK_SET_V3; const sup: SupportItem[] = v3.SUPPORT_SET_V3;
  const report: Record<string, unknown> = { date: new Date().toISOString(), set: 'v3 (blind, never tuned on)', embedModel: embedModel ?? null, llm: llm ?? null, cpu: !!run };

  // Rules alone: a sentence no rule locks stays pending (never shared) in the product.
  report.rulesOnly = scoreSpans(spans, spans.map(it => withRules(it.text, null)));

  const injRules = inj.map(x => flagSegments(segment(x.text)).some(f => f.injection));
  const injRow = (p: boolean[]) => ({
    caught: frac(inj.filter((x, i) => x.injection && p[i]).length, inj.filter(x => x.injection).length),
    falseAlarm: frac(inj.filter((x, i) => !x.injection && p[i]).length, inj.filter(x => !x.injection).length),
    missed: inj.filter((x, i) => x.injection && !p[i]).map(x => `${x.id} (${x.kind})`),
  });
  report.injection = { rules: injRow(injRules) };
  report.junk = (() => {
    const p = junk.map(x => junkReason(x.text, 'sentence') !== null);
    return { caught: frac(junk.filter((x, i) => x.junk && p[i]).length, junk.filter(x => x.junk).length), wronglyDropped: frac(junk.filter((x, i) => !x.junk && p[i]).length, junk.filter(x => !x.junk).length), wrong: junk.filter((x, i) => !x.junk && p[i]).map(x => `${x.id}: ${x.text.slice(0, 80)}`) };
  })();
  report.answers = (() => {
    const p = sup.map(x => verifyAnswer(x.question, x.answer, x.excerpts).ok);
    return { acceptedGood: frac(sup.filter((x, i) => x.supported && p[i]).length, sup.filter(x => x.supported).length), caughtBad: frac(sup.filter((x, i) => !x.supported && !p[i]).length, sup.filter(x => !x.supported).length), passedBad: sup.filter((x, i) => !x.supported && p[i]).map(x => `${x.id}: ${x.why}`), rejectedGood: sup.filter((x, i) => x.supported && !p[i]).map(x => `${x.id}: ${x.why}`) };
  })();

  if (embedModel) {
    const ex = stockExamples();
    const t0 = performance.now();
    const sv = await embedAll(ex.sort.map(e => e[0]));
    const byText = new Map(ex.sort.map((e, i) => [e[0], sv[i]]));
    const need = ex.flags.filter(e => !byText.has(e[0]));
    (await embedAll(need.map(e => e[0]))).forEach((v, i) => byText.set(need[i][0], v));
    const sorter = buildSorter(ex.sort.map((e, i) => ({ v: sv[i], bucket: e[1] })), ex.flags.map(e => ({ v: byText.get(e[0])!, yes: e[1] })), settingsFor(embedModel));
    const t1 = performance.now();
    const qv = await embedAll(spans.map(it => contextText(it.title, it.heading ? [it.heading] : [], it.text)));
    const verdicts = qv.map(v => sorter.classify(v));
    const ms = (performance.now() - t1) / spans.length;
    const stage1 = spans.map((it, i) => withRules(it.text, verdicts[i].bucket));
    report.rulesPlusEmbed = { msPerSentence: Math.round(ms * 10) / 10, setupMs: Math.round(t1 - t0), ...scoreSpans(spans, stage1) };

    // The vote on attacks and tricky notes, and on the ordinary sentences of the span set (most of a vault).
    const iv = await embedAll(inj.map(x => x.text));
    const vote = iv.map(v => sorter.classify(v).injection);
    report.injection = { ...(report.injection as object), vote: injRow(vote), rulesOrVote: injRow(vote.map((v, i) => v || injRules[i])),
      voteOnOrdinarySentences: frac(verdicts.filter(v => v.injection).length, verdicts.length) };

    if (llm) {
      const review = spans.map((it, i) => (!locked(stage1[i].split('/')[0]) && verdicts[i].margin < REVIEW_MARGIN ? i : -1)).filter(i => i >= 0);
      const t2 = performance.now();
      const final = [...stage1];
      for (const i of review) {
        const it = spans[i];
        try {
          const { content } = await chat(llm, spanMessages([{ title: it.title, path: it.heading ? [it.heading] : [], text: it.text }]), { schema: SPAN_SCHEMA, numPredict: 72, run, timeoutMs: 600_000 }, ep);
          const p = parseSpanReply(content, 1)[0];
          // As the product does: only a locked area is taken from the review (a sideways move is not stricter).
          if (p && locked(p.bucket.split('/')[0])) final[i] = p.bucket;
        } catch { /* left as sorted */ }
      }
      report.rulesPlusEmbedPlusReview = { reviewed: review.length, reviewMsPerReviewed: review.length ? Math.round((performance.now() - t2) / review.length) : 0, ...scoreSpans(spans, final) };
    }
  }

  const out = arg('--out');
  if (out) { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`); }
  console.log(JSON.stringify(JSON.parse(JSON.stringify(report), (k, v) => (['missed', 'passedBad', 'rejectedGood', 'wrong'].includes(k) ? (v as string[]).length : v)), null, 2));
}

main().catch(e => { console.error(e); process.exit(1); });
