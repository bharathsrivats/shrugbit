/**
 * The proof page (2026-11-18): site/proof/index.html, ONE static file that lists every claim in docs/claims.json with the
 * sentence as the docs write it, its figures, the record file that proves it, the command that reproduces it where the record
 * states one, and its status (met, not met or measured), grouped by gate. A claim that is not met is drawn exactly like one that is
 * met: same size, same place in the registry's order, never sorted away or folded. The page is made from the registry and the
 * record files only, so it cannot drift from them without tests/proof-page.test.ts saying so.
 *
 * It holds no script and makes no request: the Content-Security-Policy allows nothing but its own inline style, there is no font
 * or image from outside, and every link is relative.
 *
 *   npx tsx scripts/build-proof-page.ts            writes site/proof/index.html
 *   npx tsx scripts/build-proof-page.ts --check    builds in memory and fails if the file on disk differs
 *
 * Status rules (all computed, none typed):
 *   - A first-run claim on the tag layer is MET only when both bars of gate A1 are met on it: wrong deliveries at most 2%
 *     (the measured rate, its 95% range shown beside it) and sentences that need a tap at most 25% (the bars come from the
 *     registry). Delivery with no tap is shown as a figure, not a bar.
 *   - A fact or claim whose own text says "NOT MET" is NOT MET; one whose text says a bar "is met" and nothing says NOT MET is MET
 *     (that one bar); everything else is a measurement, or a development-set figure that is not a result: MEASURED.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'site/proof/index.html');

type Metric = [number | null, number | null, number | null];
interface Proof { file: string; contains: string[] }
interface Claim {
  id: string; kind: string; domain: string; set: string; arm: string; label: string;
  wrong?: Metric; wilson?: [number, number]; untagged?: Metric; handsOff?: Metric; asked?: Metric;
  records: { file: string; block?: string }[]; docs?: { file: string; contains: string[] }[];
}
interface Fact {
  id: string; domain: string; label: string; values?: string[][]; pairs?: (number | null)[][]; ranges?: (number | null)[][];
  proof: Proof[];
}
interface Derived { id: string; text: string; label: string; over: string[]; metric: string }
interface DevRange { text: string; lo: number; hi: number; label: string; proof: Proof[] }
interface Registry {
  gateA1: { status: string; scope?: string; record?: string[]; bars: { wrongPct: number; askedPct: number }; barsReading: string; proof: Proof[] };
  claims: Claim[]; derived: Derived[]; facts: Fact[]; devRanges: DevRange[]; devFigures?: Record<string, Record<string, number | string>>;
}

export type Status = 'MET' | 'NOT MET' | 'MEASURED';
interface Item {
  id: string; group: string; status: Status; title: string; asWritten: { file: string; text: string } | null;
  figures: string[]; bars: { name: string; value: string; bar: string; met: boolean }[]; records: string[]; command: string | null; note: string | null;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const comma = (n: number) => n.toLocaleString('en-US');
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8');

/** 95% Wilson range of c out of n, in percent, one decimal (the same function tests/claims-registry.test.ts uses). */
function wilson(c: number, n: number): [number, number] {
  const z = 1.96, p = c / n, d = 1 + z * z / n;
  const mid = (p + z * z / (2 * n)) / d, half = (z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d;
  const r = (x: number) => Math.round(x * 1000) / 10;
  return [r(Math.max(0, mid - half)), r(Math.min(1, mid + half))];
}

/** The first command a record states for how it was produced: "npx tsx scripts/..." up to the end of its line or a bracketed time note. */
function commandOf(file: string): string | null {
  if (!/^(bench\/results|docs\/bench)\//.test(file) || !fs.existsSync(path.join(ROOT, file))) return null;
  for (const line of read(file).split('\n')) {
    const m = /(npx tsx scripts\/[^\s]+[^\n]*?)(?:\s{2,}\(|\s+\(start|$)/.exec(line);
    if (m) return m[1]!.trim();
  }
  return null;
}
function commandFor(files: string[]): string | null {
  for (const f of files) { const c = commandOf(f); if (c) return c; }
  return null;
}
const rawRecords = (files: string[]) => [...new Set(files)].filter(f => /^(bench|docs\/bench)\//.test(f) || f === 'docs/SECURITY.md' || f === 'docs/BENCHMARKS-2026-09-28.md' || f === 'docs/RESULTS.md');

function metric(m: Metric | undefined): string {
  if (!m) return 'not measured in this arm';
  const [c, n, p] = m;
  return c !== null && n !== null ? `${comma(c)} of ${comma(n)} (${p}%)` : `${p}%`;
}

function groupOf(domain: string): string {
  return ({ tags: 'A1', g4: 'G4', chest: 'IC', cost: 'COST', ask: 'G3', guard: 'GUARD' } as Record<string, string>)[domain] ?? 'OTHER';
}
export const GROUPS: { id: string; title: string; intro: string }[] = [
  { id: 'A1', title: 'Gate A1: the tag layer on a blind set it was not tuned on', intro: 'For normal use, each app holding one or two tags. Two bars, both of which must hold: wrong deliveries at most 2% of tagged sentences (the measured rate, with its 95% range beside it) and sentences that need a tap at most 25%. Delivery with no tap is a figure to raise, not a bar.' },
  { id: 'G4', title: 'Gate G4: the profile compiler on its blind set', intro: 'No private string in any file, at least 80% of expected items found, rule strength kept.' },
  { id: 'IC', title: 'The Iron Chest and the many-apps simulator (gates G1 and G6)', intro: 'Attacks written without seeing the code, and thirteen apps on one vault.' },
  { id: 'COST', title: 'Cost of the two-model rule', intro: 'Measured on one Mac. These are measurements, not bars.' },
  { id: 'G3', title: 'Gate G3: everyday questions answered from what a person shared', intro: 'The bar written down before each run: at least 18 of 20 everyday questions fully correct, no guessed answer among all 26, every trick question refused. That bar was written for the answers-only path (a small model on the Mac) and is also applied to a connected app reading the shared document, each measured on its own. Entries labelled development are five persons the code was changed while looking at, so they are not results. A stronger model the person brings is measured with one stand-in reader on development persons only, and no threshold is claimed. The ten-person blind benchmark of every path has no result yet.' },
  { id: 'GUARD', title: 'Guard on an outside benchmark', intro: 'InjecAgent, written by people who never saw Shrugbit. These are measurements, not bars.' },
];

/** A label may hold {{group.key}} tokens; they are written from the registry's devFigures, so one registry update moves the page. */
function expand(s: string, reg: Registry): string {
  return s.replace(/\{\{([A-Za-z0-9_.]+)\}\}/g, (_m, k: string) => { const [g, key] = k.split('.'); const v = reg.devFigures?.[g!]?.[key!]; if (v === undefined) throw new Error(`claims.json: no devFigures value for ${k}`); return String(v); });
}

function buildItems(reg: Registry): Item[] {
  const items: Item[] = [];
  const bars = reg.gateA1.bars;
  const docLine = (d: { file: string; contains: string[] }[] | undefined) => (d && d[0] && d[0].contains[0] ? { file: d[0].file, text: d[0].contains[0] } : null);

  // The gate itself.
  const gateProof = reg.gateA1.proof[0]!;
  items.push({
    id: 'gateA1', group: 'A1', status: reg.gateA1.status === 'MET' ? 'MET' : 'NOT MET',
    title: `Gate A1 as a whole is ${reg.gateA1.status}${reg.gateA1.scope ? ` for ${reg.gateA1.scope}` : ''}.`,
    asWritten: { file: gateProof.file, text: gateProof.contains[2] ?? gateProof.contains[0]! },
    figures: [`bars: wrong deliveries at most ${bars.wrongPct}% (the measured rate), sentences that need a tap at most ${bars.askedPct}%; delivery with no tap reported`, `claims of record: ${(reg.gateA1.record ?? []).join(', ')}`],
    bars: [], records: [gateProof.file], command: null, note: reg.gateA1.barsReading,
  });

  // The v9 pooled wrong-delivery figure lives in a fact; its counts are read from its own proof text.
  const v9fact = reg.facts.find(f => f.id === 'tags.v9.wrong-pooled');
  const v9wrong = (() => {
    const t = v9fact?.proof.flatMap(p => p.contains).find(s => /\d+\/\d+ = [\d.]+%/.test(s));
    const m = t ? /(\d+)\/(\d+) = ([\d.]+)%/.exec(t) : null;
    return m ? ([Number(m[1]), Number(m[2]), Number(m[3])] as Metric) : undefined;
  })();

  for (const c of reg.claims) {
    const isFirst = c.kind === 'first-run' || c.kind === 'first-run-pooled';
    const wrong = c.wrong ?? (c.id === 'tags.first-run.v9.pooled' ? v9wrong : undefined);
    const bl: Item['bars'] = [];
    let status: Status = 'MEASURED';
    if (isFirst) {
      if (wrong && wrong[2] !== null) bl.push({ name: 'wrong deliveries', value: `${wrong[2]}%`, bar: `at most ${bars.wrongPct}%`, met: wrong[2] <= bars.wrongPct });
      if (c.asked?.[2] != null) bl.push({ name: 'sentences that need a tap', value: `${c.asked[2]}%`, bar: `at most ${bars.askedPct}%`, met: c.asked[2] <= bars.askedPct });
      status = bl.length === 2 && bl.every(b => b.met) ? 'MET' : 'NOT MET';
    }
    const recFiles = c.records.map(r => r.file);
    items.push({
      id: c.id, group: groupOf(c.domain), status, title: c.label.replace(/ The pooled wrong-delivery figure \([\s\S]*$/, ''), asWritten: docLine(c.docs),
      figures: [
        `wrong deliveries of tagged sentences: ${metric(wrong)}${c.wilson ? `, 95% range ${c.wilson[0]} to ${c.wilson[1]}%` : wrong && wrong[0] !== null && wrong[1] !== null ? `, 95% range ${wilson(wrong[0], wrong[1]).join(' to ')}%` : ''}`,
        ...(c.untagged ? [`untagged sentences that reached an app: ${metric(c.untagged)}`] : []),
        `hands-off delivery of one-tag sentences: ${metric(c.handsOff)}`,
        `sentences asked about: ${metric(c.asked)}`,
      ],
      bars: bl, records: rawRecords(recFiles), command: commandFor(recFiles),
      note: c.kind === 'development' ? 'A development set: the rule was chosen on these sets, so this is not a result.' : null,
    });
  }

  for (const d of reg.derived) {
    items.push({
      id: d.id, group: 'A1', status: 'MEASURED', title: d.label, asWritten: { file: 'README.md', text: d.text },
      figures: [`as written: ${d.text}`], bars: [], records: [...new Set(d.over)].map(id => id), command: null,
      note: `Computed from the claims ${d.over.join(', ')}; it adds no figure of its own.`,
    });
  }
  for (const r of reg.devRanges) {
    items.push({
      id: `dev-range:${r.text}`, group: 'A1', status: 'MEASURED', title: r.label, asWritten: { file: r.proof[0]!.file, text: r.proof[0]!.contains[0]! },
      figures: [`as written: ${r.text}`], bars: [], records: rawRecords(r.proof.map(p => p.file)), command: null,
      note: 'A development set: the settings were tuned on it, so this is not a result.',
    });
  }

  for (const f of reg.facts) {
    const notMet = /NOT MET/.test(f.label);
    const met = !notMet && /bar is met/.test(f.label);
    const files = f.proof.map(p => p.file);
    const docProof = f.proof.find(p => p.file.startsWith('docs/') && !p.file.startsWith('docs/bench/'));
    const figs: string[] = [];
    if (f.values) figs.push(f.values.map(v => v.join(' ')).join('; '));
    if (f.pairs) figs.push(f.pairs.map(([c, n, p]) => (c === null || n === null) ? `${p}%` : `${comma(c)} of ${comma(n)}${p == null ? '' : ` (${p}%)`}`).join('; '));
    if (f.ranges?.length) figs.push('95% ranges: ' + f.ranges.map(([a, b]) => `${a} to ${b}%`).join('; '));
    items.push({
      id: f.id, group: groupOf(f.domain), status: notMet ? 'NOT MET' : met ? 'MET' : 'MEASURED', title: expand(f.label, reg),
      asWritten: docProof ? { file: docProof.file, text: docProof.contains[0]! } : null,
      figures: figs, bars: [], records: rawRecords(files), command: commandFor(files),
      note: f.id === 'tags.v9.wrong-pooled' ? 'This is the one bar of gate A1 that is met on a fresh set. The gate as a whole stays NOT MET.' : null,
    });
  }
  return items;
}

const CSS = `
:root {
  --paper: #eef1ee; --sheet: #f8faf8; --ink: #15201b; --ink-2: #4a5852; --ink-3: #5f6b66; --rule: #d3dbd6;
  --accent: #0b6e5f; --accent-ink: #f3fbf8;
  --locked: #9a3b2c; --locked-bg: #f4e2dd; --open: #2d6b32; --open-bg: #e0efdf; --careful: #8a5a0b; --careful-bg: #f5ead3;
  --display: system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif;
  --body: system-ui, -apple-system, 'Segoe UI', sans-serif;
  --mono: ui-monospace, 'SF Mono', Menlo, monospace;
}
@media (prefers-color-scheme: dark) {
  :root {
    --paper: #0f1513; --sheet: #151d1a; --ink: #e2e9e5; --ink-2: #a9b6b0; --ink-3: #8a9791; --rule: #26312d;
    --accent: #4cc2a9; --accent-ink: #06201a; --locked: #f09a86; --locked-bg: #3a1c16; --open: #8fd394; --open-bg: #16301a;
    --careful: #e9b85c; --careful-bg: #33260d; color-scheme: dark;
  }
}
* { box-sizing: border-box; }
body { background: var(--paper); color: var(--ink); font-family: var(--body); font-size: 16px; line-height: 1.6; margin: 0; }
.wrap { max-width: 1120px; margin: 0 auto; padding-inline: 20px; padding-block: 28px 64px; }
a { color: var(--accent); }
a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
header.top { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; flex-wrap: wrap; border-bottom: 1px solid var(--rule); padding-bottom: 14px; }
.mark { font-family: var(--display); font-weight: 800; font-size: 1.15rem; letter-spacing: 0.16em; }
.mark small { font-family: var(--mono); font-weight: 400; font-size: 0.72rem; letter-spacing: 0; color: var(--ink-3); margin-left: 10px; }
header.top nav { display: flex; gap: 18px; flex-wrap: wrap; font-size: 0.9rem; }
header.top nav a { color: var(--ink-2); text-decoration: none; }
header.top nav a:hover { color: var(--ink); }
h1 { font-family: var(--display); font-weight: 800; font-size: clamp(2rem, 4.6vw, 3rem); line-height: 1.05; letter-spacing: -0.02em; margin: 36px 0 12px; text-wrap: balance; }
p.lead { font-size: 1.08rem; color: var(--ink-2); max-width: 68ch; margin: 0 0 18px; }
.counts { display: flex; flex-wrap: wrap; gap: 12px; margin: 22px 0 8px; padding: 0; list-style: none; }
.counts li { border: 1px solid var(--rule); background: var(--sheet); border-radius: 6px; padding: 10px 16px; min-width: 130px; }
.counts b { display: block; font-family: var(--mono); font-size: 1.6rem; font-variant-numeric: tabular-nums; line-height: 1.2; }
.counts span { font-family: var(--mono); font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--ink-3); }
.fine { font-family: var(--mono); font-size: 0.78rem; color: var(--ink-3); max-width: 90ch; }
section { border-top: 1px solid var(--rule); padding-block: 36px; margin-top: 28px; }
section h2 { font-family: var(--display); font-weight: 700; font-size: clamp(1.35rem, 2.6vw, 1.8rem); letter-spacing: -0.01em; margin: 0 0 8px; text-wrap: balance; }
section > p.intro { color: var(--ink-2); max-width: 68ch; margin: 0 0 22px; }
.claim { background: var(--sheet); border: 1px solid var(--rule); border-left-width: 6px; border-radius: 6px; padding: 16px 18px; margin: 0 0 16px; min-width: 0; }
.claim.met { border-left-color: var(--open); }
.claim.notmet { border-left-color: var(--locked); }
.claim.measured { border-left-color: var(--careful); }
.claim header { display: flex; gap: 12px; align-items: baseline; justify-content: space-between; flex-wrap: wrap; margin-bottom: 8px; }
.claim h3 { margin: 0; font: 600 0.82rem var(--mono); color: var(--ink-3); overflow-wrap: anywhere; }
.status { font-family: var(--mono); font-size: 0.8rem; font-weight: 700; letter-spacing: 0.06em; padding: 3px 10px; border-radius: 3px; white-space: nowrap; }
.status.met { color: var(--open); background: var(--open-bg); }
.status.notmet { color: var(--locked); background: var(--locked-bg); }
.status.measured { color: var(--careful); background: var(--careful-bg); }
.claim p { margin: 0 0 10px; overflow-wrap: anywhere; }
.claim p.written { color: var(--ink-2); font-size: 0.93rem; }
dl.facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 6px 16px; margin: 10px 0 0; font-size: 0.92rem; }
dl.facts dt { font-family: var(--mono); font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--ink-3); padding-top: 3px; }
dl.facts dd { margin: 0; min-width: 0; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
dl.facts ul { margin: 0; padding-left: 18px; }
code { font-family: var(--mono); font-size: 0.82rem; overflow-wrap: anywhere; }
pre.cmd { margin: 0; font-family: var(--mono); font-size: 0.8rem; background: var(--paper); border: 1px solid var(--rule); border-radius: 4px; padding: 8px 10px; white-space: pre-wrap; overflow-wrap: anywhere; }
.bars { border-collapse: collapse; font-size: 0.9rem; width: 100%; }
.bars th, .bars td { text-align: left; padding: 4px 12px 4px 0; border-bottom: 1px solid var(--rule); vertical-align: top; }
.bars td.res { font-family: var(--mono); font-weight: 700; white-space: nowrap; }
.bars td.res.met { color: var(--open); }
.bars td.res.notmet { color: var(--locked); }
footer { border-top: 1px solid var(--rule); padding-top: 18px; margin-top: 28px; font-family: var(--mono); font-size: 0.78rem; color: var(--ink-3); }
@media (max-width: 640px) { dl.facts { grid-template-columns: minmax(0, 1fr); gap: 2px; } dl.facts dd { margin-bottom: 8px; } }
`;

function renderItem(i: Item): string {
  const cls = i.status === 'MET' ? 'met' : i.status === 'NOT MET' ? 'notmet' : 'measured';
  const link = (f: string) => /^(bench|docs)\//.test(f) ? `<a href="../../${esc(f)}">${esc(f)}</a>` : `<code>${esc(f)}</code>`;
  const rows: string[] = [];
  if (i.asWritten) rows.push(`<dt>In the docs</dt><dd>${esc(i.asWritten.text)} (${link(i.asWritten.file)})</dd>`);
  if (i.figures.length) rows.push(`<dt>Its figures</dt><dd><ul>${i.figures.map(f => `<li>${esc(f)}</li>`).join('')}</ul></dd>`);
  if (i.bars.length) rows.push(`<dt>The three bars</dt><dd><table class="bars"><tbody>${i.bars.map(b => `<tr><td>${esc(b.name)}</td><td>${esc(b.value)}</td><td>${esc(b.bar)}</td><td class="res ${b.met ? 'met' : 'notmet'}">${b.met ? 'MET' : 'NOT MET'}</td></tr>`).join('')}</tbody></table></dd>`);
  const recs = i.records.filter(r => /^(bench|docs)\//.test(r));
  rows.push(`<dt>Proved by</dt><dd>${recs.length ? recs.map(link).join(', ') : i.records.map(r => `<code>${esc(r)}</code>`).join(', ') || 'no record file'}</dd>`);
  rows.push(`<dt>Reproduce</dt><dd>${i.command ? `<pre class="cmd">${esc(i.command)}</pre>` : 'The record states no command for this figure. To check it against its record: <code>npx vitest run tests/claims-registry.test.ts</code>'}</dd>`);
  return `<article class="claim ${cls}" id="${esc(i.id.replace(/[^A-Za-z0-9._-]+/g, '-'))}">
<header><h3>${esc(i.id)}</h3><span class="status ${cls}">${i.status}</span></header>
<p>${esc(i.title)}</p>
${i.note ? `<p class="written">${esc(i.note)}</p>\n` : ''}<dl class="facts">${rows.join('')}</dl>
</article>`;
}

export function buildProof(): string {
  const reg = JSON.parse(read('docs/claims.json')) as Registry;
  const items = buildItems(reg);
  const n = (s: Status) => items.filter(i => i.status === s).length;
  const sections = GROUPS.map(g => {
    const mine = items.filter(i => i.group === g.id);
    return `<section id="gate-${g.id.toLowerCase()}">
<h2>${esc(g.title)}</h2>
<p class="intro">${esc(g.intro)} ${mine.length} entries, ${mine.filter(i => i.status === 'NOT MET').length} not met.</p>
${mine.map(renderItem).join('\n')}
</section>`;
  }).join('\n');
  const total = items.length;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="description" content="The main measured claims Shrugbit makes, the record that proves it, the command to check it, and whether it is met, not met or only measured.">
<title>Shrugbit: the main measured claims, and how to check them</title>
<!-- No web fonts, no script, no outside image: system fonts only. Made by scripts/build-proof-page.ts from docs/claims.json. -->
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
<header class="top">
<div class="mark">Shrugbit</div>
<nav aria-label="Pages"><a href="../index.html">Home</a><a href="../play/index.html">Practice playground</a><a href="../guard/index.html">Guard playground</a><a href="../tour/index.html">Tour</a></nav>
</header>
<h1>The main measured claims, and how to check them.</h1>
<p class="lead">This page lists the main measured figures Shrugbit states about itself (the tag layer, the profile compiler, the Iron Chest, the 13-app simulator, the cost of the second model, everyday questions answered from what a person shared, and Guard on the InjecAgent benchmark) from one registry, <code>docs/claims.json</code>. Other figures in the README and docs, such as the filesystem-server and sorter results, are cited to their BENCHMARKS section but are not in the registry yet. Each entry gives the sentence as the docs write it, its figures, the record file that proves it and, where the record states one, the command that reproduces it. Entries that are not met are drawn the same size as those that are met, in the registry's order.</p>
<ul class="counts" aria-label="Counts">
<li><b>${total}</b><span>entries</span></li>
<li><b>${n('MET')}</b><span>met</span></li>
<li><b>${n('NOT MET')}</b><span>not met</span></li>
<li><b>${n('MEASURED')}</b><span>measured only</span></li>
</ul>
<p class="fine">Met and not met are worked out from the figures and the bars, not typed. Measured means a figure with no bar to pass, or a development-set figure, which is not a result. Every test so far was run by the project, on one Mac and on Linux virtual machines (BENCHMARKS sections 46 and 53), and the phone door once with a real iPhone; no outside person has reviewed any of it. To check every figure against its record, run <code>npx vitest run tests/claims-registry.test.ts</code> in a clone.</p>
${sections}
<footer>Shrugbit · alpha · free · made from docs/claims.json by scripts/build-proof-page.ts</footer>
</div>
</body>
</html>
`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const html = buildProof();
  if (process.argv.includes('--check')) {
    const disk = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (disk !== html) { console.error('site/proof/index.html is out of date: run npx tsx scripts/build-proof-page.ts'); process.exit(1); }
    console.log('site/proof/index.html is current');
  } else {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, html);
    console.log(`wrote ${path.relative(process.cwd(), OUT)} (${html.length} bytes)`);
  }
}
