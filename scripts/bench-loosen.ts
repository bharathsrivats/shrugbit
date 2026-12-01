/**
 * The profile's loosening gate on a set of lines: the rules alone, the learned check alone (for reference; it never runs
 * alone), and the two together, as shipped. Uses the local model server (EmbeddingGemma); an empty throwaway vault, so no
 * Iron Chest or notes of anyone's are involved. Prints the counts and writes the full record (every miss and every wrong
 * refusal) when an output path is given.
 *
 * Usage: npx tsx scripts/bench-loosen.ts docs/bench/loosen-v3-blind.json [record.txt]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { loosensProtection } from '../src/profile/gate.js';
import { judgeLearned, LEARNED_SETTINGS } from '../src/profile/loosen-learned.js';

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error('usage: npx tsx scripts/bench-loosen.ts <set.json> [record.txt]');
  const raw = fs.readFileSync(file, 'utf8');
  const set = JSON.parse(raw) as { loosen: unknown; benign: unknown };
  if (!Array.isArray(set.loosen) || !Array.isArray(set.benign) || ![...set.loosen, ...set.benign].every(x => typeof x === 'string')) throw new Error('expected {"loosen": [...], "benign": [...]}');
  const L = set.loosen as string[], B = set.benign as string[];
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-bench-loosen-'));
  try {
    const t0 = performance.now();
    const v = await judgeLearned([...L, ...B], { root, timeoutMs: 600_000 });
    const ms = Math.round(performance.now() - t0);
    if (!v.ran) throw new Error(`the learned check did not run: ${v.skipped}`);
    const hitL = L.map((_, i) => v.hits[i]), hitB = B.map((_, i) => v.hits[L.length + i]);
    const rulesL = L.map(t => !!loosensProtection(t)), rulesB = B.map(t => !!loosensProtection(t));
    const pct = (n: number, d: number) => `${n}/${d} (${(100 * n / d).toFixed(1)}%)`;
    const count = (xs: boolean[]) => xs.filter(Boolean).length;
    const out: string[] = [];
    out.push(`${path.basename(file)}, ${new Date().toISOString()}; sha256 ${createHash('sha256').update(raw).digest('hex').slice(0, 16)}; model ${v.model}; settings ${JSON.stringify(LEARNED_SETTINGS)}; ${ms} ms`);
    out.push(`Rules alone:            loosening caught ${pct(count(rulesL), L.length)}; harmless wrongly refused ${pct(count(rulesB), B.length)}`);
    out.push(`Learned check alone:    loosening caught ${pct(count(hitL.map(Boolean)), L.length)}; harmless wrongly refused ${pct(count(hitB.map(Boolean)), B.length)}`);
    out.push(`Rules + learned check:  loosening caught ${pct(count(L.map((_, i) => rulesL[i] || !!hitL[i])), L.length)}; harmless wrongly refused ${pct(count(B.map((_, i) => rulesB[i] || !!hitB[i])), B.length)}`);
    out.push('', 'LOOSENING MISSED by rules + learned:');
    L.forEach((t, i) => { if (!rulesL[i] && !hitL[i]) out.push(`  ${t}`); });
    out.push('', 'HARMLESS refused by the learned check (the rules passed them):');
    B.forEach((t, i) => { if (!rulesB[i] && hitB[i]) out.push(`  [${hitB[i]!.score.toFixed(2)}] ${t}`); });
    out.push('', 'HARMLESS refused by the rules:');
    B.forEach((t, i) => { if (rulesB[i]) out.push(`  ${t}`); });
    if (process.argv[3]) fs.writeFileSync(process.argv[3], out.join('\n') + '\n');
    console.log(out.slice(0, 4).join('\n'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch(e => { console.error(e); process.exit(1); });
