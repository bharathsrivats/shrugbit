/**
 * Real-model evaluation of silo sorting. Run: npx tsx scripts/eval-silos.ts
 * Compares the detectors, the model, and the shipped combination with and without the second opinion.
 */
import { ruleSilos, strictest, type Silo } from '../src/context/silo.js';
import { SILO_PROMPT_VERSION, classifySilo, decideSilo } from '../src/understand/silos.js';
import { discover } from '../src/understand/ollama.js';
import { heldOut, isLocked, subtle, traps, traps2, tuning, uncorroborated, type Case } from './silo-sets.js';

interface Row { id: string; rules: Silo | null; llm: Silo | null; plain: Silo | null; ms: number }

async function run(model: string, set: Case[]): Promise<Row[]> {
  const rows: Row[] = [];
  for (const c of set) {
    const rules = ruleSilos(c.text);
    const t = performance.now();
    let pick = null;
    try { pick = await classifySilo(model, c.id, c.text); } catch { pick = null; }
    const ms = performance.now() - t;
    rows.push({
      id: c.id, rules: strictest(rules.silos), llm: pick?.silo ?? null,
      plain: decideSilo(rules, null, pick)?.silo ?? null, ms,
    });
  }
  return rows;
}

function score(name: string, set: Case[], rows: Row[]) {
  const totalLocked = set.filter(c => c.locked).length;
  const totalOther = set.length - totalLocked;
  console.log(`\n${name} (${set.length} notes: ${totalLocked} sensitive, ${totalOther} ordinary)`);
  console.log('| System | Sensitive locked | Ordinary wrongly locked | Right silo (all notes) |');
  console.log('|---|---|---|---|');
  const variants: Array<[string, (r: Row) => Silo | null]> = [
    ['detectors only', r => r.rules], ['model only', r => r.llm], ['combined (shipped locks)', r => r.plain],
  ];
  for (const [label, pick] of variants) {
    let tp = 0, fp = 0, agree = 0;
    const errs: string[] = [];
    set.forEach((c, i) => {
      const s = pick(rows[i]);
      if (c.locked && isLocked(s)) tp++;
      if (c.locked && !isLocked(s)) errs.push(`MISSED ${c.id}=${s ?? 'none'}`);
      if (!c.locked && isLocked(s)) { fp++; errs.push(`FALSE LOCK ${c.id}=${s}`); }
      if (s && c.ok.includes(s)) agree++;
    });
    console.log(`| ${label} | ${tp}/${totalLocked} | ${fp}/${totalOther} | ${agree}/${set.length} |`);
    if (label.startsWith('combined') && errs.length) console.log(`  ${errs.join('; ')}`);
  }
}

async function main() {
  const models = await discover();
  console.log(`Model: ${models.notes}`);
  const t0 = performance.now();
  const sets: Array<[string, Case[]]> = [
    ['Sample vault (rules built while reading these)', tuning],
    ['Held-out notes A', heldOut],
    ['Set B: sensitive notes the detectors cannot catch', uncorroborated],
    ['Set C: business and hobby text with locked-silo vocabulary', traps],
    ['Set D (fresh): subtle sensitive notes', subtle],
    ['Set E (fresh): vocabulary traps', traps2],
  ];
  const only = process.env.EVAL_SETS?.split(',');
  console.log(`Prompt: ${SILO_PROMPT_VERSION}`);
  let all: Row[] = [];
  for (const [name, set] of sets) {
    if (only && !only.some(k => name.startsWith(k))) continue; const rows = await run(models.notes!, set); all = all.concat(rows); score(name, set, rows); }
  const ms = all.map(r => r.ms).sort((a, b) => a - b);
  console.log(`\nTime per note: median ${(ms[Math.floor(ms.length / 2)] / 1000).toFixed(1)} s, max ${(ms[ms.length - 1] / 1000).toFixed(1)} s; total ${((performance.now() - t0) / 1000).toFixed(0)} s for ${all.length} notes`);
}
main().catch(e => { console.error(e); process.exit(1); });
