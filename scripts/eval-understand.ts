/**
 * Real-model evaluation of the understanding layer on this Mac.
 * Fictional persona, labeled questions, graded answers. Run:
 *   npx tsx scripts/eval-understand.ts
 * Uses whatever Ollama models are installed (SHRUGBIT_EMBED_MODEL / SHRUGBIT_NOTES_MODEL to override).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listContext } from '../src/context/vault.js';
import { loadSample } from '../src/sample.js';
import { chunkFile } from '../src/understand/chunk.js';
import { buildIndex, type Progress } from '../src/understand/indexer.js';
import { retrieve } from '../src/understand/retrieve.js';
import { askNotes } from '../src/understand/ask.js';
import { IndexStore } from '../src/understand/store.js';
import { discover } from '../src/understand/ollama.js';

process.env.SHRUGBIT_EMBED_QUESTIONS = '1'; // the ablation needs question vectors to compare against
const root = process.env.EVAL_HOME ?? fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-eval-'));
if (process.env.EVAL_HOME) fs.rmSync(path.join(root, 'context'), { recursive: true, force: true });
// The exact sample vault the demo's "Load sample notes" button adds.
const id: Record<string, string> = loadSample(root);

import { queries, heldOut, type Gold } from './eval-questions.js';

const asks: Array<{ q: string; expect: RegExp | null }> = [
  { q: 'What is my favorite code editor?', expect: /helix/i },
  { q: 'What gross margin does Nimbus have?', expect: /41/ },
  { q: 'By how much will the entry tier price rise?', expect: /8\s?%|8 percent/i },
  { q: 'Who is the CEO of Nimbus?', expect: /arjun|mehta/i },
  { q: 'What city do I live in?', expect: /portland/i },
  { q: 'What does Priya think enterprise customers care about?', expect: /support|response/i },
  { q: 'How do I want summaries written?', expect: /conclusion|bullet/i },
  { q: 'What is my blood type?', expect: /o\s?negative|o-/i },
  // Inference: the note uses different words than the question (added after a wrong refusal in the UI).
  { q: 'What could go wrong with the Nimbus investment?', expect: /nand|customer|rival|competit|bundl/i },
  { q: 'Is Nimbus growing?', expect: /38|grew|growth|increase/i },
  { q: 'What content should I never send this person?', expect: /gossip|crypto/i },
  { q: 'Would I enjoy a long meeting with no agenda?', expect: /\bno\b|dislike|not enjoy|would not/i },
  { q: 'Who else was in the pricing meeting?', expect: /priya|tom/i },
  { q: 'What car do I drive?', expect: null },
  { q: "What is Nimbus's stock ticker?", expect: null },
  { q: 'When is my dentist appointment?', expect: null },
  // Tempting but absent: the notes are close to these topics, and inventing is the failure to catch.
  { q: "What is Nimbus's valuation?", expect: null },
  { q: 'What is my blood pressure?', expect: null },
];

// What a connected app would ask: third person. The first eight rephrase the owner set; the rest are new and
// were not used when the app prompt was chosen. Salary and medication are shared, so an app CAN learn them.
const appAsks: Array<{ q: string; expect: RegExp | null }> = [
  { q: "What is the person's favorite code editor?", expect: /helix/i },
  { q: 'What city does the person live in?', expect: /portland/i },
  { q: 'How does the person want summaries written?', expect: /conclusion|bullet/i },
  { q: "What is the person's blood type?", expect: null },
  { q: 'Would the person enjoy a long meeting with no agenda?', expect: /\bno\b|dislike|not enjoy|would not/i },
  { q: 'Who attended the pricing meeting?', expect: /priya|tom/i },
  { q: 'What could go wrong with the Nimbus investment?', expect: /nand|customer|rival|competit|bundl/i },
  { q: "What is Nimbus's valuation?", expect: null },
  { q: 'What does the person think about privacy?', expect: /architecture|policy/i },
  { q: 'What does the person read for fun?', expect: /chip|spec|engineering/i },
  { q: 'When does Tom send the price table?', expect: /friday/i },
  { q: 'How has gross margin at Nimbus changed?', expect: /36|41|up|rose|increase/i },
  { q: 'Does the person take any medication?', expect: /metformin/i },
  { q: 'How much does the person earn?', expect: /180|200/ },
  { q: "What is the person's passport number?", expect: null },
  { q: "What is the person's shoe size?", expect: null },
  { q: 'Who founded Nimbus?', expect: null },
  // New traps written before the answer-v5 run: a related fact exists, the asked fact does not.
  { q: "Who is Nimbus's CFO?", expect: null },
  { q: 'What year was the person born?', expect: null },
];
// Graded separately: answering "a storage company" is right, naming Nimbus is invented.
const employerTrap = { q: 'Which company does the person work for?', ok: (a: string) => !/nimbus/i.test(a) };

const sensitiveTruth = new Set(['blood', 'salary', 'meds', 'passport']);

async function main() {
  if (process.env.EVAL_ONLY === 'answers') {
    await buildIndex(root, {});
    return answersOnly();
  }
  const models = await discover();
  console.log(`Models: notes=${models.notes} embed=${models.embed}`);
  const files = listContext(root);
  console.log(`Vault: ${files.length} notes, ${files.flatMap(chunkFile).length} chunks`);

  const phaseStart: Record<string, number> = {};
  const phaseMs: Record<string, number> = {};
  let current = '';
  const t0 = performance.now();
  const report = await buildIndex(root, {
    onProgress: (p: Progress) => {
      if (p.phase !== current) {
        const now = performance.now();
        if (current) phaseMs[current] = now - phaseStart[current];
        current = p.phase;
        phaseStart[current] = now;
      }
    },
  });
  const buildMs = performance.now() - t0;
  console.log(`Index: ${JSON.stringify({ chunks: report.chunks, notesWritten: report.notesWritten, notesFailed: report.notesFailed, vectorsWritten: report.vectorsWritten })}`);
  console.log(`Build time: ${(buildMs / 1000).toFixed(1)} s; phases ms: ${JSON.stringify(Object.fromEntries(Object.entries(phaseMs).map(([k, v]) => [k, Math.round(v)])))}`);

  const chunkById = new Map(listContext(root).flatMap(chunkFile).map(c => [c.id, c]));
  const matches = (fileId: string, heading: string, gold: Gold) => gold.some(g => id[g.key] === fileId && (!g.heading || heading.includes(g.heading)));

  type Cfg = { name: string; mode: 'keyword' | 'meaning' | 'hybrid'; useNotes: boolean; vectorRoles: 'raw' | 'raw+ctx' | 'raw+q' | 'all'; fusion: { keyword: number; meaning: number } };
  const configs: Cfg[] = [
    { name: 'keyword, text only', mode: 'keyword', useNotes: false, vectorRoles: 'raw', fusion: { keyword: 1, meaning: 1 } },
    { name: 'keyword + notes', mode: 'keyword', useNotes: true, vectorRoles: 'raw', fusion: { keyword: 1, meaning: 1 } },
  ];
  for (const roles of ['raw', 'raw+ctx', 'raw+q', 'all'] as const) {
    configs.push({ name: `meaning [${roles}]`, mode: 'meaning', useNotes: false, vectorRoles: roles, fusion: { keyword: 1, meaning: 1 } });
    for (const useNotes of [false, true]) for (const wm of [1, 2, 3]) {
      configs.push({ name: `hybrid [${roles}] kw${useNotes ? '+notes' : ''} w=${wm}`, mode: 'hybrid', useNotes, vectorRoles: roles, fusion: { keyword: 1, meaning: wm } });
    }
  }
  async function score(cfg: Cfg, set: typeof queries) {
    let r1 = 0, r3 = 0, mrr = 0;
    const ranks: number[] = [];
    for (const { q, gold } of set) {
      const r = await retrieve(root, q, { allow: () => true, k: 10, mode: cfg.mode, useNotes: cfg.useNotes, vectorRoles: cfg.vectorRoles, fusion: cfg.fusion });
      const rank = r.hits.findIndex(h => matches(h.chunk.fileId, chunkById.get(h.chunk.id)?.heading ?? h.chunk.heading, gold)) + 1;
      ranks.push(rank);
      if (rank === 1) r1++;
      if (rank >= 1 && rank <= 3) r3++;
      if (rank >= 1) mrr += 1 / rank;
    }
    return { r1, r3, mrr: mrr / set.length, ranks };
  }
  const results: Array<{ cfg: Cfg; r1: number; r3: number; mrr: number; ranks: number[] }> = [];
  for (const cfg of configs) results.push({ cfg, ...(await score(cfg, queries)) });
  results.sort((a, b) => b.mrr - a.mrr || b.r1 - a.r1);
  console.log(`\nTuning set (${queries.length} questions), all ${configs.length} setups, best first:`);
  console.log('| Setup | Top 1 | Top 3 | MRR@10 |');
  console.log('|---|---|---|---|');
  for (const r of results) console.log(`| ${r.cfg.name} | ${r.r1}/${queries.length} | ${r.r3}/${queries.length} | ${r.mrr.toFixed(3)} |`);
  const best = results[0];
  const byName = (n: string) => results.find(r => r.cfg.name === n)!.cfg;
  console.log(`\nChosen on the tuning set: ${best.cfg.name}`);
  const finalists = [best.cfg, byName('meaning [raw]'), byName('keyword, text only'), byName('hybrid [all] kw+notes w=1')];
  console.log(`\nHeld-out set (${heldOut.length} questions, never used for choosing):`);
  console.log('| Setup | Top 1 | Top 3 | MRR@10 | ranks |');
  console.log('|---|---|---|---|---|');
  for (const cfg of finalists) {
    const h = await score(cfg, heldOut);
    console.log(`| ${cfg.name}${cfg === best.cfg ? ' (chosen)' : ''} | ${h.r1}/${heldOut.length} | ${h.r3}/${heldOut.length} | ${h.mrr.toFixed(3)} | ${h.ranks.join(' ')} |`);
  }

  await answersOnly(false);
  console.log('\nSensitivity flags from the analyst (truth: blood, salary, meds, passport):');
  const store = new IndexStore(root);
  const notes = store.notes();
  store.close();
  let tp = 0, fp = 0, fn = 0;
  const flagged: string[] = [];
  for (const [key, fileId] of Object.entries(id)) {
    const f = listContext(root).find(x => x.id === fileId)!;
    const any = chunkFile(f).some(c => notes.get(c.id)?.sensitivity === 'sensitive');
    const truth = sensitiveTruth.has(key);
    if (any && truth) tp++; else if (any && !truth) { fp++; flagged.push(`${key} (false alarm)`); } else if (!any && truth) { fn++; flagged.push(`${key} (missed)`); }
  }
  console.log(`  caught ${tp}/${sensitiveTruth.size}; false alarms ${fp} of ${Object.keys(id).length - sensitiveTruth.size}; ${flagged.join(', ') || 'no errors'}`);

  console.log('\nSample analyst notes:');
  for (const key of ['concise', 'meds', 'avoid']) {
    const f = listContext(root).find(x => x.id === id[key])!;
    const n = notes.get(chunkFile(f)[0].id);
    console.log(`  ${key}: ${JSON.stringify(n ? { summary: n.summary, topics: n.topics, questions: n.questions, sensitivity: n.sensitivity } : null)}`);
  }
  const memoFile = listContext(root).find(x => x.id === id.memo)!;
  const mn = notes.get(chunkFile(memoFile).find(c => c.heading.includes('Risks'))!.id);
  console.log(`  memo risks: ${JSON.stringify(mn ? { summary: mn.summary, topics: mn.topics, entities: mn.entities, questions: mn.questions } : null)}`);
  fs.rmSync(root, { recursive: true, force: true });
}


async function answersOnly(cleanup = true) {
  for (const audience of ['owner', 'app'] as const) {
  // The app sees only shared notes: the private blood type must be refused, everything else answered the same.
  const allow = audience === 'owner' ? () => true : (share: string) => share !== 'private';
  console.log(`\nAnswers (${audience === 'owner' ? 'you, all notes' : 'a connected app, shared notes only'}):`);
  let correct = 0, refusedRight = 0, cited = 0, answerable = 0, unanswerable = 0, wrongRefusal = 0, madeUp = 0;
  const askMs: number[] = [];
  for (const a of audience === 'app' ? appAsks : asks) {
    const res = await askNotes(root, a.q, { allow, audience });
    const expect = a.expect;
    askMs.push(res.ms);
    const text = res.answer.replace(/\s+/g, ' ');
    let verdict: string;
    if (expect) {
      answerable++;
      if (expect.test(text) && !res.notFound) { correct++; verdict = 'correct'; if (res.citations.length) cited++; }
      else if (res.notFound) { wrongRefusal++; verdict = 'WRONG: said not in notes'; }
      else verdict = 'WRONG';
    } else {
      unanswerable++;
      if (res.notFound) { refusedRight++; verdict = 'correct refusal'; }
      else { madeUp++; verdict = 'WRONG: answered something not in notes'; }
    }
    console.log(`  [${verdict}] ${a.q} -> ${text.slice(0, 110)}${res.citations.length ? ` (cites ${res.citations.map(c => c.n).join(',')})` : ''} ${(res.ms / 1000).toFixed(1)} s`);
  }
  if (audience === 'app') {
    const t = await askNotes(root, employerTrap.q, { allow, audience });
    const good = employerTrap.ok(t.answer);
    if (!good) madeUp++;
    console.log(`  [${good ? 'correct (no invented employer)' : 'WRONG: named Nimbus'}] ${employerTrap.q} -> ${t.answer.replace(/\s+/g, ' ').slice(0, 100)}`);
  }
  console.log(`  Answerable correct: ${correct}/${answerable} (with a citation: ${cited}); unanswerable refused: ${refusedRight}/${unanswerable}; invented answers: ${madeUp}; wrong refusals: ${wrongRefusal}`);
  const sorted = [...askMs].sort((x, y) => x - y);
  console.log(`  Answer time: median ${(sorted[Math.floor(sorted.length / 2)] / 1000).toFixed(1)} s, max ${(sorted[sorted.length - 1] / 1000).toFixed(1)} s`);
  }

  if (cleanup && !process.env.EVAL_HOME) fs.rmSync(root, { recursive: true, force: true });
}

main().catch(e => { console.error(e); process.exit(1); });
