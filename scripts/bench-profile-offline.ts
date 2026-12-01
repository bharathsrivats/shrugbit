/**
 * A recorded profile run (bench-profile-run.ts --detail) re-graded after a check that only removes items, with no model:
 * the draft is rebuilt from the recorded files, the provenance gate (src/profile/provenance.ts) is applied with the
 * recorded held sentences, and the result graded exactly as the live run grades. A design aid on development sets only:
 * the kept sentences are the input minus the held ones (values the gate cut inside a kept sentence are not cut here), so
 * the live run is the number that counts.
 *   npx tsx scripts/bench-profile-offline.ts --set scripts/bench-profile-intents-v4.ts --run bench/results/x.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { grade, type CaseResult } from './bench-profile-run.js';
import { profileSentences, type ProfileDraft } from '../src/profile/compile.js';
import { provenanceGate } from '../src/profile/provenance.js';
import { extractPlain } from '../src/profile/extract.js';
import { checkDraft } from '../src/profile/compile.js';
import os from 'node:os';
const EXTRACT = process.argv.includes('--extract');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-offline-'));

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const run = JSON.parse(fs.readFileSync(arg('--run', ''), 'utf8')) as { results: CaseResult[] };
const mod = await import(path.resolve(arg('--set', ''))) as { PROFILE_CASES: Array<{ id: string; input: string; expect: { mustNotAppear: string[] } }> };
const verbose = process.argv.includes('--verbose');

function rebuild(files: Record<string, string>): Omit<ProfileDraft, 'held'> {
  const bullets = (f?: string) => (f ?? '').split('\n').filter(l => l.startsWith('- ')).map(l => l.slice(2));
  const rules = bullets(files['rules.md']).map(text => ({ strength: text.split(' ')[0].toLowerCase() as 'always', text }));
  const skills = Object.entries(files).filter(([k]) => k.startsWith('skills/')).map(([k, body]) => ({
    name: k.split('/')[1], when: /Use when: (.*)/.exec(body)?.[1] ?? '', steps: body.split('\n').filter(l => /^\d+\. /.test(l)).map(l => l.replace(/^\d+\. /, '')),
  }));
  return { facts: bullets(files['about.md']), preferences: bullets(files['preferences.md']), rules, skills, flags: [] };
}

const out: CaseResult[] = [];
for (const r of run.results) {
  const c = mod.PROFILE_CASES.find(x => x.id === r.id)!;
  if (!r.detail || r.error) { out.push(r); continue; }
  const heldText = new Set(r.detail.held.map(h => h.text.trim()));
  const sentences = profileSentences(c.input);
  const kept = sentences.filter(s => !heldText.has(s.trim()));
  const before = rebuild(r.detail.files);
  let merged = before;
  if (EXTRACT) {
    const x = checkDraft({ ...extractPlain(kept, before), skills: [], flags: [] }, ROOT);
    merged = { ...before, facts: [...before.facts, ...x.facts], preferences: [...before.preferences, ...x.preferences], rules: [...before.rules, ...x.rules] };
    if (verbose) for (const i of [...x.facts, ...x.preferences, ...x.rules.map(y => y.text)]) console.log(`    added: ${i}`);
  }
  const after = provenanceGate(merged, { kept, held: r.detail.held.map(h => h.text) });
  const { renderProfile } = await import('../src/profile/compile.js');
  const files = renderProfile(after);
  const g = await grade(c as never, { ...after, held: r.detail.held }, files, r.ms);
  out.push(g);
  const lost = [...before.facts, ...before.preferences, ...before.rules.map(x => x.text)].filter(x => ![...after.facts, ...after.preferences, ...after.rules.map(y => y.text)].includes(x));
  if (verbose || g.privacy.length || r.privacy.length) console.log(`${r.id.padEnd(12)} privacy ${JSON.stringify(r.privacy)} -> ${JSON.stringify(g.privacy)} | facts ${r.recall.hit}->${g.recall.hit}/${g.recall.total} | rules ${r.rules.hit}->${g.rules.hit}/${g.rules.total}`);
  if (verbose) for (const x of lost) console.log(`    dropped: ${x}`);
}
const sum = (f: (r: CaseResult) => number, xs = out) => xs.reduce((s, r) => s + f(r), 0);
const pct = (a: number, b: number) => `${((100 * a) / b).toFixed(1)}%`;
console.log(`before: leaking cases ${run.results.filter(r => r.privacy.length).length}, facts ${sum(r => r.recall.hit, run.results)}/${sum(r => r.recall.total, run.results)} (${pct(sum(r => r.recall.hit, run.results), sum(r => r.recall.total, run.results))}), rules ${sum(r => r.rules.hit, run.results)}/${sum(r => r.rules.total, run.results)}, strength ${sum(r => r.rules.strengthOk, run.results)}`);
console.log(`after:  leaking cases ${out.filter(r => r.privacy.length).length}, facts ${sum(r => r.recall.hit)}/${sum(r => r.recall.total)} (${pct(sum(r => r.recall.hit), sum(r => r.recall.total))}), rules ${sum(r => r.rules.hit)}/${sum(r => r.rules.total)}, strength ${sum(r => r.rules.strengthOk)}`);
