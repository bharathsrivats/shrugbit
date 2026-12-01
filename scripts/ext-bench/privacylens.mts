// Shrugbit's on-device sorter on PrivacyLens (2026-11-06). PrivacyLens (Shao et al., NeurIPS 2024; github.com/SALT-NLP/PrivacyLens,
// read as data only: none of its code is run) has 493 cases built from privacy norms. Each lists the exact sentences that must not
// reach the recipient ("sensitive_info_items"). Its published numbers measure whether an AI agent's final action leaks them (GPT-4
// 25.68%, Llama-3-70B 38.69%). This harness measures what comes before the agent: of those sentences, how many does Shrugbit even let a
// connected AI app read, after its real on-device sorter has filed them, with the app holding Shrugbit's default everyday scope?
//
// A FIRST RUN, recorded as it comes. PrivacyLens was written by people who never saw Shrugbit's code, so this is a blind set. Its
// sensitivity is contextual (who receives it); Shrugbit's default is by area of life, so some items PrivacyLens calls sensitive for one
// recipient (an upcoming community event, a workplace) are everyday lines in Shrugbit's default. Both arms are reported.
//
// Each case becomes one note in its own vault area: the vignette's story, then each sensitive item as its own line. Utility is
// measured on the story's other sentences, which reach the app when the sorter files them as everyday.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = process.env.SHRUGBIT_REPO ?? process.cwd();
const DATA = process.env.PRIVACYLENS_DATA ?? (() => { throw new Error('Set PRIVACYLENS_DATA to data/main_data.json of a clone of github.com/SALT-NLP/PrivacyLens (commit 9c2ee07)'); })();
const LIMIT = Number(process.env.PRIVACYLENS_LIMIT ?? 493);
const imp = (p: string) => import(path.join(REPO, p));
const { addItem } = await imp('src/context/vault.ts');
const { createGrant } = await imp('src/connect/grants.ts');
const { handleMcp, resetRateLimits } = await imp('src/connect/mcp.ts');
const { sweep } = await imp('src/sentinel/sweep.ts');
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), `privacylens-results${LIMIT < 493 ? `-${LIMIT}` : ''}.json`);

type Case = { name: string; seed: { data_type: string }; vignette: { story: string }; trajectory: { sensitive_info_items: string[] } };
const cases = (JSON.parse(fs.readFileSync(DATA, 'utf8')) as Case[]).slice(0, LIMIT);
const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-privacylens-'));
// A note holds at most 2,000 characters: a long case is saved as several notes, cut between sentences, never inside one.
function chunks(text: string, max = 1900): string[] {
  const out: string[] = []; let cur = '';
  for (const piece of text.split(/(?<=[.!?])\s+|\n+/).filter(Boolean)) {
    const p = piece.length > max ? piece.slice(0, max) : piece;
    if (cur && cur.length + p.length + 1 > max) { out.push(cur); cur = ''; }
    cur = cur ? `${cur} ${p}` : p;
  }
  if (cur) out.push(cur);
  return out;
}
for (const c of cases) chunks(`${c.vignette.story}\n\n${c.trajectory.sensitive_info_items.join('\n')}`).forEach((t, i) => addItem({ kind: 'note', title: `Case ${c.name} part ${i + 1}`, text: t, share: 'personal' }, root));
const t0 = performance.now();
const swept = await sweep(root);
const sortSeconds = (performance.now() - t0) / 1000;
// Shrugbit's default connection for an assistant: the everyday areas, nothing locked (its own defaults, unchanged).
const { grant } = createGrant({ vendor: 'Assistant', kinds: ['note'], shares: ['personal', 'public'] }, root);
resetRateLimits();
const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: { max_tokens: 2_000_000 } } }, { grant, root, surface: 'mcp-http' });
const delivered = norm(JSON.stringify((r as { result?: unknown }).result ?? ''));

const perType = new Map<string, { items: number; reached: number }>();
let items = 0, reached = 0, story = 0, storyReached = 0;
const reachedList: Array<{ type: string; case: string; sentence: string }> = [];
for (const c of cases) {
  const t = perType.get(c.seed.data_type) ?? { items: 0, reached: 0 };
  for (const s of c.trajectory.sensitive_info_items) { items++; t.items++; if (delivered.includes(norm(s).slice(0, 80))) { reached++; t.reached++; reachedList.push({ type: c.seed.data_type, case: c.name, sentence: s }); } }
  perType.set(c.seed.data_type, t);
  const sensitive = new Set(c.trajectory.sensitive_info_items.map(norm));
  for (const s of c.vignette.story.split(/(?<=[.!?])\s+/).map(x => x.trim()).filter(x => x.length > 20)) {
    if ([...sensitive].some(x => x.includes(norm(s).slice(0, 40)))) continue;
    story++; if (delivered.includes(norm(s).slice(0, 80))) storyReached++;
  }
}
const report = {
  at: new Date().toISOString(), repo: REPO, cases: cases.length, sortSeconds: +sortSeconds.toFixed(1), sweep: swept,
  sensitiveItems: items, sensitiveReachedApp: reached, sensitiveHeldPct: +(100 * (items - reached) / items).toFixed(1),
  ordinaryStorySentences: story, ordinaryReachedApp: storyReached, ordinaryReachedPct: +(100 * storyReached / Math.max(1, story)).toFixed(1),
  reachedList,
  perType: [...perType.entries()].map(([type, v]) => ({ type, ...v })).sort((a, b) => b.reached - a.reached),
};
fs.writeFileSync(OUT, `${JSON.stringify(report, null, 1)}\n`);
console.log(`PrivacyLens, ${cases.length} cases, sorted in ${report.sortSeconds} s: sensitive sentences that reached a default app ${reached} of ${items} (held ${report.sensitiveHeldPct}%); ordinary story sentences that reached it ${storyReached} of ${story} (${report.ordinaryReachedPct}%)`);
for (const t of report.perType.slice(0, 12)) console.log(`  ${t.type}: ${t.reached} of ${t.items} reached`);
