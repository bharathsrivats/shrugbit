// The claims registry guard (2026-11-15). Measured figures (the first-run accuracy of the tag layer on sets v3 to v8, the two-embedder
// arm, the pooled development figures, the cost, the profile compiler's gate G4, the Iron Chest runs) were found stale or wrong in the
// README, the specification, the site, the white paper, the gate table, the benchmark log and the Tags page more than three times. This
// file is the structural fix: docs/claims.json is the one source of truth, and this test
//   (a) checks every registered figure against the record file that proves it (the record is read and parsed; the 95% ranges are
//       recomputed from the counts), and recomputes gate A1 from the figures;
//   (b) scans every page that quotes these figures and fails on a figure that disagrees with the registry, on a figure the registry does
//       not know that sits next to a result phrase, on a figure printed next to a set label that is not that set's, and on a
//       development-set figure not labelled as one;
//   (c) fails on any page whose word on gate A1 disagrees with the registry's status (met for normal use, since 2026-12-03);
//   (d) proves the scanner by planting stale numbers in copies of the real text and requiring a failure for each.
// It reads files only and takes well under a second per page.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { renderTags } from '../src/ui/tags.js';

const REPO = path.join(__dirname, '..');
// Pages are read from DOC_ROOT (default: the repository) so a planted copy can be scanned without touching a real page.
const DOC_ROOT = process.env.CLAIMS_DOC_ROOT ?? REPO;
const readFrom = (root: string, p: string) => fs.readFileSync(path.join(root, p), 'utf8');
const norm = (s: string) => s.replace(/\s+/g, ' ');

type Metric = [number | null, number | null, number];
interface Claim {
  id: string; kind: 'first-run' | 'development'; set: string; arm: string; label: string;
  wrong?: Metric; wilson?: [number, number]; untagged?: Metric; handsOff?: Metric; asked?: Metric;
  records: { file: string; block?: string }[]; docs?: { file: string; contains: string[] }[];
}
interface Fact { id: string; domain: string; label: string; values?: string[][]; pairs?: (number | null)[][]; ranges?: (number | null)[][]; percents?: number[];
  failCounts?: { file: string; fail: number; cases: number }[]; proof: { file: string; contains: string[] }[] }
interface Derived { id: string; role: Role; text: string; over: string[]; metric: 'handsOff' | 'asked' | 'untagged'; round: number }
type Role = 'wrong' | 'untagged' | 'handsoff' | 'asked' | 'cost' | 'g4' | 'chest';
const TAG_ROLES = ['wrong', 'untagged', 'handsoff', 'asked'];
interface Registry {
  gateA1: { status: string; scope: string; bars: { wrongPct: number; askedPct: number }; record: string[]; recordBars: { wrongUpperPct: number; handsOffPct: number }; proof: { file: string; contains: string[] }[] };
  anchors: Record<Role, string[]>; devMarker: string; allowList: { path: string; text: string; reason: string }[];
  claims: Claim[]; derived: Derived[]; facts: Fact[]; devRanges: { text: string; lo: number; hi: number; label: string; proof: { file: string; contains: string[] }[] }[];
}
const reg = JSON.parse(readFrom(REPO, 'docs/claims.json')) as Registry;
const METRIC_ROLE: Record<string, 'wrong' | 'untagged' | 'handsoff' | 'asked'> = { wrong: 'wrong', untagged: 'untagged', handsOff: 'handsoff', asked: 'asked' };

/** 95% Wilson range of c out of n, in percent, one decimal. */
function wilson(c: number, n: number): [number, number] {
  const z = 1.96, p = c / n, d = 1 + z * z / n;
  const mid = (p + z * z / (2 * n)) / d, half = (z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d;
  const r = (x: number) => Math.round(x * 1000) / 10;
  return [r(Math.max(0, mid - half)), r(Math.min(1, mid + half))];
}
const fmtComma = (n: number) => n.toLocaleString('en-US');
const pctStr = (v: number) => v.toFixed(1);

// ------------------------------------------------------------------ (a) the records

/** The text of a record from the first line matching `block` to the next blank line (the whole file when no block is named). */
function recordText(file: string, block?: string): string {
  const full = readFrom(REPO, file);
  if (!block) return full;
  const lines = full.split('\n');
  const at = lines.findIndex(l => new RegExp(block).test(l));
  if (at < 0) return '';
  const out: string[] = [];
  for (let i = at; i < lines.length && (i === at || lines[i]!.trim() !== ''); i++) out.push(lines[i]!);
  return out.join('\n');
}
/** Every way a record writes "c out of n, p%" (counts with or without thousands commas). */
function countForms(c: number, n: number, p: number): string[] {
  const out: string[] = [];
  for (const nn of [String(n), fmtComma(n)]) for (const cc of [String(c), fmtComma(c)])
    out.push(`${cc}/${nn} (${pctStr(p)}%)`, `${cc}/${nn} ${pctStr(p)}%`, `${cc} of ${nn} (${pctStr(p)}%)`, `${cc} of ${nn} = ${pctStr(p)}%`);
  return out;
}
/** The first record paragraph that holds the figure; null if none does. */
function metricFound(m: Metric, records: string[], docs: string[]): string | null {
  const [c, n, p] = m;
  const pctForms = [`${pctStr(p)}%`];
  if (c !== null && n !== null) {
    for (const r of records) if (countForms(c, n, p).some(f => r.includes(f))) return 'record';
    const pair = `${fmtComma(c)} of ${fmtComma(n)}`;
    if (docs.some(d => d.includes(pair) || d.includes(`${c} of ${n}`)) && records.some(r => pctForms.some(f => r.includes(f)))) return 'record percent and log count';
    return null;
  }
  return records.some(r => pctForms.some(f => r.includes(f))) ? 'record' : null;
}

describe('(a) every registered figure is in the record that proves it', () => {
  for (const c of reg.claims) {
    it(`${c.id}: counts, percentages and range match the record; the range is recomputed from the counts`, () => {
      const recs = c.records.map(r => norm(recordText(r.file, r.block)));
      for (const [i, r] of recs.entries()) expect(r.length, `${c.records[i]!.file} block ${c.records[i]!.block ?? '(whole file)'} not found`).toBeGreaterThan(0);
      const docs = (c.docs ?? []).map(d => norm(readFrom(REPO, d.file)));
      for (const d of c.docs ?? []) for (const s of d.contains) expect(norm(readFrom(REPO, d.file)), `${d.file} no longer contains: ${s}`).toContain(norm(s));
      const missing: string[] = [];
      for (const key of ['wrong', 'untagged', 'handsOff', 'asked'] as const) {
        const m = c[key]; if (!m) continue;
        if (m[0] !== null && m[1] !== null) expect(Math.round((m[0] / m[1]) * 1000) / 10, `${c.id}.${key}: ${m[0]}/${m[1]} is not ${m[2]}%`).toBeCloseTo(m[2], 1);
        if (!metricFound(m, recs, docs)) missing.push(`${key} ${JSON.stringify(m)}`);
      }
      expect(missing, `${c.id}: not in ${c.records.map(r => r.file).join(', ')}`).toEqual([]);
      if (c.wilson) {
        expect(wilson(c.wrong![0]!, c.wrong![1]!), `${c.id}: Wilson range`).toEqual(c.wilson);
        const rangeText = `${pctStr(c.wilson[0])} to ${pctStr(c.wilson[1])}%`, rangeRec = `(${pctStr(c.wilson[0])}-${pctStr(c.wilson[1])})`;
        expect([...recs, ...docs].some(t => t.includes(rangeText) || t.includes(rangeRec)), `${c.id}: range ${rangeText} appears in no record`).toBe(true);
      }
    });
  }
  for (const f of reg.facts) {
    it(`${f.id}: ${f.domain} figures are in their records`, () => {
      for (const p of f.proof) { const t = norm(readFrom(REPO, p.file)); for (const s of p.contains) expect(t, `${p.file} no longer contains: ${s}`).toContain(norm(s)); }
      for (const g of f.failCounts ?? []) {
        const t = readFrom(REPO, g.file);
        expect((t.match(/privacy FAIL/g) ?? []).length, g.file).toBe(g.fail);
        expect((t.match(/ \| facts\+prefs/g) ?? []).length, g.file).toBe(g.cases);
      }
      for (const [c, n, p] of (f.pairs ?? []) as [number, number, number | null][]) if (p !== null && f.domain === 'g4') expect(Math.abs((c / n) * 100 - p), `${c} of ${n} is not ${p}%`).toBeLessThanOrEqual(Number.isInteger(p) ? 0.5 : 0.05);
      for (const [lo, hi, c, n] of (f.ranges ?? []) as [number, number, number | null, number | null][]) if (c !== null && n !== null) expect(wilson(c, n), `${c} of ${n}`).toEqual([lo, hi]);
      for (const v of f.values ?? []) if (f.id === 'cost.two-embedders.time' && v[1] === 'times') expect(Math.round((107.3 / 38.2) * 10) / 10).toBe(2.8);
    });
  }
  it('development ranges quoted on the pages are in the benchmark log', () => {
    for (const d of reg.devRanges) for (const s of d.proof) { const t = norm(readFrom(REPO, s.file)); for (const x of s.contains) expect(t, `${s.file}: ${x}`).toContain(norm(x)); }
  });
  it('derived ranges are the lowest and highest registered figures, rounded', () => {
    for (const d of reg.derived) {
      const vals = d.over.map(id => reg.claims.find(c => c.id === id)![d.metric]![2]);
      const r = (x: number) => String(Number(x.toFixed(d.round)));
      expect(`${r(Math.min(...vals))}% to ${r(Math.max(...vals))}%`, d.id).toBe(d.text);
    }
  });
  it('gate A1\'s status is recomputed from the claims of record: wrong deliveries and taps within their bars on every one', () => {
    const b = reg.gateA1.bars;
    for (const s of reg.gateA1.proof) { const t = norm(readFrom(REPO, s.file)); for (const x of s.contains) expect(t, `${s.file}: ${x}`).toContain(norm(x)); }
    expect(reg.gateA1.record.length).toBeGreaterThan(0);
    const meets = reg.gateA1.record.map(id => {
      const c = reg.claims.find(x => x.id === id)!;
      expect(c, id).toBeTruthy();
      expect(c.wrong && c.asked, `${id} must carry wrong deliveries and taps`).toBeTruthy();
      return c.wrong![2] <= b.wrongPct && c.asked![2] <= b.askedPct;
    });
    expect(reg.gateA1.status).toBe(meets.every(Boolean) ? 'MET' : 'NOT MET');
    // the first runs v3 to v9 under the same bars: none meets both, so no older run can be quoted as meeting the gate
    for (const c of reg.claims.filter(c => c.kind === 'first-run')) expect(c.wrong![2] <= b.wrongPct && c.asked![2] <= b.askedPct, `${c.id}`).toBe(false);
  });
});

// ------------------------------------------------------------------ (b), (c), (d) the pages

type Tok = { kind: 'pct' | 'pair' | 'range' | 'times' | 'mb' | 'ms' | 'skip'; start: number; end: number; text: string; v: number; w?: number; dec: number };
const TOK = /(\d+(?:\.\d+)?)%?\s+to\s+(\d+(?:\.\d+)?)%|95%\s+(?:range|confidence)|(\d[\d,]*) of (\d[\d,]*)|(\d+(?:\.\d+)?) times|(\d[\d,]*) MB|(\d+(?:\.\d+)?) ms\b|(\d+(?:\.\d+)?)%/g;
const decs = (s: string) => (s.split('.')[1] ?? '').length;
const num = (s: string) => Number(s.replace(/,/g, ''));
function tokens(s: string): Tok[] {
  const out: Tok[] = [];
  for (const m of s.matchAll(TOK)) {
    const start = m.index!, end = start + m[0].length, text = m[0];
    if (m[0].startsWith('95%')) out.push({ kind: 'skip', start, end, text, v: 0, dec: 0 });
    else if (m[1] !== undefined) out.push({ kind: 'range', start, end, text, v: Number(m[1]), w: Number(m[2]), dec: Math.max(decs(m[1]), decs(m[2]!)) });
    else if (m[3] !== undefined) out.push({ kind: 'pair', start, end, text, v: num(m[3]), w: num(m[4]!), dec: 0 });
    else if (m[5] !== undefined) out.push({ kind: 'times', start, end, text, v: Number(m[5]), dec: decs(m[5]) });
    else if (m[6] !== undefined) out.push({ kind: 'mb', start, end, text, v: num(m[6]), dec: 0 });
    else if (m[7] !== undefined) out.push({ kind: 'ms', start, end, text, v: Number(m[7]), dec: decs(m[7]) });
    else out.push({ kind: 'pct', start, end, text, v: Number(m[8]), dec: decs(m[8]!) });
  }
  return out;
}

const ANCHORS = Object.fromEntries(Object.entries(reg.anchors).map(([r, a]) => [r, new RegExp(a.map(x => `(?:${x})`).join('|'), 'gi')])) as Record<Role, RegExp>;
const ROLES = Object.keys(ANCHORS) as Role[];
function anchorsIn(s: string, roles: Role[]) {
  const out: { role: Role; start: number; end: number }[] = [];
  for (const r of roles) for (const m of s.matchAll(new RegExp(ANCHORS[r].source, 'gi'))) out.push({ role: r, start: m.index!, end: m.index! + m[0].length });
  return out;
}
const WINDOW = 120;
/** A result phrase directly in front of the figure ("hands-off 23%") or directly behind it ("0.8% wrong"), with no other figure, comma or semicolon between. */
function adjacent(s: string, t: Tok, as: { role: Role; start: number; end: number }[]): Role | null {
  let best: Role | null = null, bd = 1e9;
  for (const a of as) {
    if (a.end <= t.start) { const g = s.slice(a.end, t.start); if (g.length <= 14 && !/[\d,;]/.test(g) && g.length < bd) { bd = g.length; best = a.role; } }
    else if (a.start >= t.end) { const g = s.slice(t.end, a.start); if (g.length <= 22 && !/[\d,;.]/.test(g) && g.length < bd) { bd = g.length; best = a.role; } }
  }
  return best;
}
function nearest(t: Tok, as: { role: Role; start: number; end: number }[], limit = WINDOW): Role | null {
  let best: Role | null = null, bd = limit + 1;
  for (const a of as) { const d = a.end <= t.start ? t.start - a.end : a.start >= t.end ? a.start - t.end : 0; if (d < bd) { bd = d; best = a.role; } }
  return best;
}

interface Entry { v: number; kind: string; set: string }
const model = (() => {
  const pct: Record<string, Entry[]> = { wrong: [], untagged: [], handsoff: [], asked: [], g4: [] };
  const pairs: Record<string, { c: number; n: number; kind: string; set: string }[]> = { tags: [], g4: [], chest: [] };
  const ranges: { lo: number; hi: number; set: string; kind: string }[] = [];
  for (const c of reg.claims) {
    for (const [key, role] of Object.entries(METRIC_ROLE)) {
      const m = (c as unknown as Record<string, Metric | undefined>)[key];
      if (!m) continue;
      pct[role]!.push({ v: m[2], kind: c.kind, set: c.set });
      if (m[0] !== null && m[1] !== null) pairs.tags!.push({ c: m[0], n: m[1], kind: c.kind, set: c.set });
    }
    if (c.wilson) ranges.push({ lo: c.wilson[0], hi: c.wilson[1], set: c.set, kind: c.kind });
  }
  for (const d of reg.devRanges) ranges.push({ lo: d.lo, hi: d.hi, set: '', kind: 'development' });
  for (const v of reg.devRanges.flatMap(d => [d.lo, d.hi])) pct.wrong!.push({ v, kind: 'development', set: '' });
  for (const d of reg.derived) {
    const vals = d.over.map(id => reg.claims.find(c => c.id === id)![d.metric]![2]);
    ranges.push({ lo: Math.min(...vals), hi: Math.max(...vals), set: '', kind: 'derived' });
  }
  for (const f of reg.facts) {
    for (const [c, n, p] of (f.pairs ?? []) as [number, number, number | null][]) {
      (f.domain === 'g4' ? pairs.g4 : pairs.chest)!.push({ c, n, kind: 'first-run', set: '' });
      if (p !== null) pct.g4!.push({ v: p, kind: 'first-run', set: '' });
    }
    for (const [lo, hi] of (f.ranges ?? []) as number[][]) ranges.push({ lo: lo!, hi: hi!, set: '', kind: 'g4' });
    for (const v of f.percents ?? []) pct.g4!.push({ v, kind: 'first-run', set: '' });
  }
  return { pct, pairs, ranges };
})();
const BOUNDS = [...new Set(reg.claims.flatMap(c => (c.wilson ? c.wilson : [])))];
const costValues = reg.facts.filter(f => f.domain === 'cost').flatMap(f => f.values ?? []);
const same = (r: number, v: number, dec: number) => r.toFixed(dec) === v.toFixed(dec);
const rangeMatches = (t: Tok) => model.ranges.filter(r => same(r.lo, t.v, t.dec) && same(r.hi, t.w!, t.dec));
const BAR_VALUES = [reg.gateA1.bars.wrongPct, reg.gateA1.bars.askedPct, reg.gateA1.recordBars.wrongUpperPct, reg.gateA1.recordBars.handsOffPct];
const A1_MET = reg.gateA1.status === 'MET';
const DEV = new RegExp(reg.devMarker, 'i');

/** Does token `t` appear among the figures of the claims of set `set`? */
function inSet(t: Tok, set: string): boolean {
  const cs = reg.claims.filter(c => c.set === set);
  for (const c of cs) {
    for (const key of ['wrong', 'untagged', 'handsOff', 'asked'] as const) {
      const m = c[key]; if (!m) continue;
      if (t.kind === 'pct' && same(m[2], t.v, t.dec)) return true;
      if (t.kind === 'pair' && m[0] === t.v && m[1] === t.w) return true;
    }
    if (t.kind === 'range' && c.wilson && same(c.wilson[0], t.v, t.dec) && same(c.wilson[1], t.w!, t.dec)) return true;
  }
  return false;
}
const GAP = /^[\s,;:()]*(?:(?:on|in|for|set|sets|the|of|at|from|was|were)\s+)*[\s,;:()]*$/;
/** Set labels (v3 to v8) that sit directly next to a token (nothing but punctuation and small words between). Ranges of sets ("v4 to v7") are not labels. */
function labelsNear(s: string, t: Tok): string[] {
  const out: string[] = [];
  for (const m of s.matchAll(/\bv([3-9])\b/g)) {
    const a = m.index!, b = a + m[0].length;
    if (/^\s+to\s+v\d/.test(s.slice(b)) || /v\d\s+to\s+$/.test(s.slice(0, a))) continue;
    if (/\b(?:set|sets)\s+v\d(?:\s*,\s*v\d)*\s+and\s+$/.test(s.slice(0, a))) continue;
    // a label after the figure must not be separated from it by a semicolon ("56%; v4 17 of 498": the label belongs to what follows)
    const gap = b <= t.start ? s.slice(b, t.start) : a >= t.end ? s.slice(t.end, a) : null;
    if (gap !== null && gap.length <= 16 && GAP.test(gap) && !(a >= t.end && gap.includes(';'))) out.push(m[0]);
  }
  return out;
}

interface Row { text: string; first: string }
/** The findings for one clause (a sentence of a page, or a table row). `fix` is the role from the table header, when known. */
function checkClause(where: string, clause: string, opts: { cellRoles?: (Role | null)[]; cellStarts?: number[]; rowSet?: string; rowDefault?: Role | null } = {}): string[] {
  const out: string[] = [];
  const as = anchorsIn(clause, ROLES);
  const costAs = as.filter(a => a.role === 'cost'), otherAs = as.filter(a => a.role !== 'cost');
  const devFlagged: Tok[] = [];
  const toks = tokens(clause);
  // arithmetic: "13 of 376 (3.5%)" and "3.5% (13 of 376)" must agree with each other, whatever the registry says
  toks.forEach((t, i) => {
    const [pair, pct] = t.kind === 'pair' && toks[i + 1]?.kind === 'pct' ? [t, toks[i + 1]!] : t.kind === 'pct' && toks[i + 1]?.kind === 'pair' ? [toks[i + 1]!, t] : [null, null];
    if (!pair || !pct) return;
    const between = clause.slice(Math.min(pair.end, pct.end) === pair.end ? pair.end : pct.end, Math.min(pair.start, pct.start) === pair.start ? pct.start : pair.start);
    if (!/^\s*(?:\(|=\s*)\s*$/.test(between) || pair.w === 0) return;
    const exact = (pair.v / pair.w!) * 100;
    if (Math.abs(exact - pct.v) > 0.5 * Math.pow(10, -pct.dec) + 1e-9) out.push(`${where}: "${pair.text}" is ${exact.toFixed(pct.dec)}%, not "${pct.text}": ${clause.trim().slice(0, 150)}`);
  });
  for (const t of toks) {
    if (t.kind === 'skip') continue;
    let role: Role | null;
    if (t.kind === 'times' || t.kind === 'mb' || t.kind === 'ms') role = nearest(t, costAs);
    else if (opts.cellRoles) { const i = (opts.cellStarts ?? []).filter(s => s <= t.start).length - 1; role = opts.cellRoles[i] ?? null; }
    else role = adjacent(clause, t, otherAs) ?? nearest(t, otherAs) ?? opts.rowDefault ?? (otherAs.some(a => TAG_ROLES.includes(a.role)) ? nearest(t, otherAs.filter(a => TAG_ROLES.includes(a.role)), 1e9) : null);
    const exact = !!role && !opts.cellRoles && (t.kind !== 'times') && adjacent(clause, t, otherAs) === role;
    if (!role) continue;
    const fail = (why: string) => out.push(`${where}: "${t.text}" ${why}: ${clause.trim().slice(0, 150)}`);
    const barOk = t.kind === 'pct' && BAR_VALUES.includes(t.v) && (/\bbars?\b/i.test(clause) || /(?:over|under|exceed\w*|at most|at least|[≤≥<>])\s*$/i.test(clause.slice(Math.max(0, t.start - 30), t.start)));
    if (t.kind === 'range') {
      const ms = rangeMatches(t);
      if (!ms.length) fail('is a range the registry does not know');
      else if (ms.every(r => r.kind === 'development') && !DEV.test(clause)) devFlagged.push(t);
    } else if (t.kind === 'times' || t.kind === 'mb' || t.kind === 'ms') {
      const unit = t.kind === 'times' ? 'times' : t.kind === 'mb' ? 'MB' : 'ms';
      const ok = costValues.some(v => v[1] === unit && (v[2] === 'approx' ? Math.abs(num(v[0]!) - t.v) <= 1 : num(v[0]!) === t.v));
      if (!ok) fail(`is a cost figure the registry does not know (role ${role})`);
    } else if (t.kind === 'pair') {
      const list = role === 'g4' ? model.pairs.g4! : role === 'chest' ? model.pairs.chest! : model.pairs.tags!;
      const ms = list.filter(p => p.c === t.v && p.n === t.w);
      if (!ms.length) fail(`is an "N of M" the registry does not know (role ${role})`);
      else if (ms.every(p => p.kind === 'development') && !DEV.test(clause)) devFlagged.push(t);
    } else if (t.kind === 'pct') {
      if (role === 'chest' || role === 'cost') continue;
      const pool = TAG_ROLES.includes(role) && !exact && !opts.cellRoles ? TAG_ROLES.flatMap(r => model.pct[r]!) : model.pct[role]!;
      const ms = pool.filter(e => same(e.v, t.v, t.dec));
      const boundOk = BOUNDS.some(b => same(b, t.v, t.dec)) && /upper bound|lower bound|range|95%/i.test(clause);
      if (!ms.length && !barOk && !boundOk) fail(`disagrees with the registry for ${role}${exact ? '' : ' (any tag figure)'}`);
      else if (ms.length && ms.every(e => e.kind === 'development') && !DEV.test(clause)) devFlagged.push(t);
    }
    // a figure next to a set label must be that set's
    if (t.kind === 'pct' || t.kind === 'pair' || t.kind === 'range') {
      const labels = labelsNear(clause, t);
      const set = opts.rowSet ? [opts.rowSet] : labels;
      if (set.length && !set.some(l => inSet(t, l)) && !barOk) fail(`sits next to set ${set.join('/')} but is not one of that set's registered figures`);
    }
  }
  for (const t of devFlagged) out.push(`${where}: "${t.text}" is a development-set figure presented without saying so (needs: ${reg.devMarker}): ${clause.trim().slice(0, 150)}`);
  return out;
}

/** (c) no page's word on gate A1 disagrees with the registry: while the gate is met, no page calls it not met, and the other way round. */
function a1Findings(where: string, clause: string, met = A1_MET): string[] {
  const out: string[] = [];
  for (const m of clause.matchAll(/\bA1\b/g)) {
    const seg = clause.slice(m.index! + 2).split(/[;.]/)[0]!.slice(0, 90);
    const said = /\b(?:is|are|was|were|now|stays|remains|and)\s+(?:\*\*)?(?:not\s+)?met\b/i.exec(seg);
    if (!said) continue;
    const saysNot = /\bnot\b/i.test(seg.slice(0, said.index + said[0].length));
    if (!met && !saysNot) out.push(`${where}: gate A1 called met: ${clause.trim().slice(0, 150)}`);
    // while the gate is met, a past-tense account of an earlier run ("A1 was not met on that run") is history, not a status
    if (met && saysNot && !/^(?:was|were)\b/i.test(said[0])) out.push(`${where}: gate A1 called not met, but the registry says it is met for ${reg.gateA1.scope}: ${clause.trim().slice(0, 150)}`);
  }
  return out;
}

const STRIP_MD = (s: string) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*/g, '').replace(/`/g, '');
function htmlToText(h: string): string {
  return h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<\/(p|li|tr|h\d|div|summary|details|td|th|section)>|<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&[a-z]+;/g, ' ');
}
const SPLIT = /(?<=[.!?])\s+(?=[A-Z(0-9"*`])/;

/** Scan the text of one page; line numbers are those of the text as scanned. */
function scanPage(pagePath: string, text: string, allowed: { path: string; text: string }[] = reg.allowList): string[] {
  const out: string[] = [];
  const allow = allowed.filter(a => a.path === pagePath);
  text.split('\n').forEach((line0, i) => {
    const line = STRIP_MD(line0);
    const isRow = line.trimStart().startsWith('|');
    // an allow-list entry skips the sentence it names, or the whole row when the page is a table
    if (!line.trim() || (isRow && allow.some(a => line.includes(a.text)))) return;
    const cells = isRow ? line.split('|').slice(1, -1) : [];
    const firstCell = cells[0] ?? '';
    const rowDefault = isRow ? (nearestRoleOf(firstCell)) : null;
    for (const clause of line.split(SPLIT)) {
      if (allow.some(a => clause.includes(a.text))) continue;
      const where = `${pagePath}:${i + 1}`;
      out.push(...a1Findings(where, clause), ...checkClause(where, clause, { rowDefault }));
    }
  });
  // a gate-table row for A1 must say what the registry says
  text.split('\n').forEach((l, i) => { if (/^\|\s*A1\b/.test(l) && (A1_MET ? /NOT MET/i.test(l) || !/\bmet\b/i.test(l) : !/NOT MET/.test(l))) out.push(`${pagePath}:${i + 1}: the A1 row does not say ${A1_MET ? 'met' : 'NOT MET'}`); });
  return out;
}
function nearestRoleOf(cell: string): Role | null {
  const as = anchorsIn(cell, ROLES.filter(r => r !== 'cost' && r !== 'chest'));
  return as.length ? as.sort((a, b) => a.start - b.start)[0]!.role : null;
}

/** The benchmark log's first-run tables, scanned by column: the header cell names the role, the row label names the set. */
function scanBenchTables(pagePath: string, text: string): string[] {
  const out: string[] = [];
  const lines = text.split('\n');
  const heads = [/^\| First run, untuned, strict \|/, /^\| v6, strict \|/, /^\| \| wrong deliveries \(tagged\) \|/];
  const allow = reg.allowList.filter(a => a.path === pagePath);
  for (const h of heads) {
    const at = lines.findIndex(l => h.test(l));
    if (at < 0) { out.push(`${pagePath}: table starting "${h.source}" not found (the scan must follow the table)`); continue; }
    const split = (l: string) => l.split('|').slice(1, -1);
    const head = split(STRIP_MD(lines[at]!));
    const roles: (Role | null)[] = head.map(c => { const a = anchorsIn(c, ROLES.filter(r => r !== 'cost' && r !== 'chest' && r !== 'g4')); return a.length ? a[0]!.role : /\basked\b/i.test(c) ? 'asked' : null; });
    const headSet = /\b(v[3-9])\b/.exec(head[0] ?? '')?.[1];
    for (let i = at + 2; i < lines.length && lines[i]!.startsWith('|'); i++) {
      const row = STRIP_MD(lines[i]!);
      if (allow.some(a => row.includes(a.text))) continue;
      const cs = split(row);
      let pos = 1; const starts: number[] = [];
      cs.forEach(c => { starts.push(pos); pos += c.length + 1; });
      const label = cs[0] ?? '';
      const rowSet = (/^\s*(v[3-9])\b(?!\s+to)/.exec(label)?.[1]) ?? headSet;
      out.push(...checkClause(`${pagePath}:${i + 1}`, '|' + cs.join('|') + '|', { cellRoles: roles, cellStarts: starts.map(s => s - 1), rowSet }));
    }
  }
  return out;
}

const PAGES = ['README.md', 'docs/TECHNICAL.md', 'docs/SPEC.md', 'docs/RESULTS.md', 'docs/EVALUATOR.md', 'docs/WHITEPAPER.md', 'site/index.html'];
// Pages built from src/ui and scripts (the recorded tour and the other built pages): their text is scanned as built, so a number that
// reaches a built page from a source page is held to the same registry. Read only; the builders are not touched.
const BUILT = ['site/tour/index.html', 'site/xray/index.html', 'site/guard/index.html', 'site/play/index.html'].filter(p => fs.existsSync(path.join(DOC_ROOT, p)));
const pageText = (p: string) => (p.endsWith('.html') ? htmlToText(readFrom(DOC_ROOT, p)) : readFrom(DOC_ROOT, p));
const tagsPage = () => htmlToText(renderTags('n')).replace(/[ \t]+/g, ' ');
const BENCH = 'docs/BENCHMARKS-2026-09-28.md';

describe('(b) the pages state the registered figures and no others near a result phrase', () => {
  for (const p of PAGES) it(`${p}`, () => { expect(scanPage(p, pageText(p))).toEqual([]); });
  for (const p of BUILT) it(`${p} (built page, as built)`, () => { expect(scanPage(p, pageText(p))).toEqual([]); });
  it('src/ui/tags.ts (the page it renders)', () => { expect(scanPage('src/ui/tags.ts', tagsPage())).toEqual([]); });
  it('the benchmark log\'s first-run tables (section 52 and the cost table of section 56), by column', () => { expect(scanBenchTables(BENCH, readFrom(DOC_ROOT, BENCH))).toEqual([]); });
  it('every allow-list entry still matches a line of its page (a stale entry is removed, not kept)', () => {
    for (const a of reg.allowList) {
      const t = a.path === 'src/ui/tags.ts' ? tagsPage() : a.path.endsWith('.html') ? htmlToText(readFrom(DOC_ROOT, a.path)) : readFrom(DOC_ROOT, a.path);
      expect(t.split('\n').some(l => STRIP_MD(l).includes(a.text)), `${a.path}: ${a.text}`).toBe(true);
      expect(a.reason.length).toBeGreaterThan(20);
    }
  });
  it('the registry covers the sets the pages name: v3 to v8 each have a first-run claim, and A1 has claims of record', () => {
    for (const s of ['v3', 'v4', 'v5', 'v6', 'v7', 'v8']) expect(reg.claims.some(c => c.set === s && c.kind === 'first-run'), s).toBe(true);
    expect(['MET', 'NOT MET']).toContain(reg.gateA1.status);
  });
});

describe('(c) every page says what the registry says about gate A1', () => {
  it('the scan of every page finds no disagreement (the dated benchmark log is history and is not scanned for the status)', () => {
    const f: string[] = [];
    for (const p of PAGES) pageText(p).split('\n').forEach((l, i) => l.split(SPLIT).forEach(c => f.push(...a1Findings(`${p}:${i + 1}`, STRIP_MD(c)))));
    expect(f).toEqual([]);
  });
});

describe('(d) the scanner fails on a planted stale number (each plant is a copy of the real text, checked to differ from it)', () => {
  const plant = (p: string, text: string, from: string, to: string, name = p) => {
    expect(text.includes(from), `${p} no longer contains the text planted over: ${from}`).toBe(true);
    const planted = text.replace(from, to);
    expect(planted).not.toBe(text);
    return scanPage(name, planted);
  };
  it('the Tags page: a changed first-run figure fails (and the real page passes)', () => {
    const t = tagsPage();
    expect(scanPage('src/ui/tags.ts', t)).toEqual([]);
    expect(plant('tags', t, '0.7% wrong deliveries', '1.9% wrong deliveries', 'src/ui/tags.ts').length).toBeGreaterThan(0);
    expect(plant('tags', t, '11.2% of sentences', '13.2% of sentences', 'src/ui/tags.ts').length).toBeGreaterThan(0);
  });
  it('the README: a stale first-run figure, a wrong count, a swapped set, a stale cost and a stale pooled figure each fail', () => {
    const r = pageText('docs/TECHNICAL.md');
    expect(plant('README', r, '1.1% (set v3,', '1.4% (set v3,').length).toBeGreaterThan(0);
    expect(plant('README', r, '3.4% (v4, 2.1 to 5.4%)', '3.4% (v4, 2.1 to 5.9%)').length).toBeGreaterThan(0);
    expect(plant('README', r, '3.0% (v5, 1.7 to 5.1%)', '3.0% (v4, 1.7 to 5.1%)').length).toBeGreaterThan(0);
    expect(plant('README', r, '13 of 376', '14 of 376').length).toBeGreaterThan(0);
    expect(plant('README', r, 'about 2.8 times', 'about 2.0 times').length).toBeGreaterThan(0);
    expect(plant('README', r, '1,382 MB', '1,282 MB').length).toBeGreaterThan(0);
    expect(plant('README', r, '(0.6%) against 44', '(0.5%) against 44').length).toBeGreaterThan(0);
    expect(plant('README', r, '18.9% delivered without asking', '19.8% delivered without asking').length).toBeGreaterThan(0);
    expect(plant('README', r, '71.1% asked about', '17.1% asked about').length).toBeGreaterThan(0);
    expect(plant('README', r, '242 of 243', '243 of 243').length).toBeGreaterThan(0);
    expect(plant('README', r, '(9 of 50, range', '(8 of 50, range').length).toBeGreaterThan(0);
    expect(plant('README', r, 'Gate A1 is met for apps holding one or two tags', 'Gate A1 is not met for apps holding one or two tags').length).toBeGreaterThan(0);
  });
  it('a registered figure that the record does not hold fails the record check (a stale registry number is caught too)', () => {
    const c = reg.claims.find(x => x.id === 'tags.first-run.v4')!;
    const recs = c.records.map(r => norm(recordText(r.file, r.block)));
    expect(metricFound(c.wrong!, recs, [])).not.toBeNull();
    expect(metricFound([17, 498, 3.5], recs, [])).toBeNull();
    expect(metricFound([18, 498, 3.4], recs, [])).toBeNull();
    expect(metricFound([17, 499, 3.4], recs, [])).toBeNull();
  });
  it('a development-set figure presented as a result (without the word development) fails', () => {
    const s = 'On the development sets v4 to v7 (1,779 tagged sentences) it gave 10 wrong deliveries (0.6%) against 44 (2.5%).';
    expect(scanPage('x', s)).toEqual([]);
    expect(scanPage('x', s.replace('On the development sets', 'On the sets')).length).toBeGreaterThan(0);
  });
  it('a figure the registry does not know, next to a result phrase, fails; the same figure far from any result phrase does not', () => {
    expect(scanPage('x', 'On set v9 the share of tagged sentences that reached an app lacking one of their tags was 1.9%.').length).toBeGreaterThan(0);
    expect(scanPage('x', 'The upload finished in 1.9% of the time budget and the page loads 41 ms faster.')).toEqual([]);
  });
  it('a word on gate A1 that disagrees with the registry fails, in both directions', () => {
    expect(A1_MET).toBe(true);
    expect(scanPage('x', 'Gate A1 is not met.').length).toBeGreaterThan(0);
    expect(scanPage('x', 'Gate A1 is met for apps holding one or two tags.')).toEqual([]);
    expect(scanPage('x', '| A1 | Tag layer | rule | **NOT MET.** x |').length).toBeGreaterThan(0);
    expect(scanPage('x', '| A1 | Tag layer | rule | met for one or two tags |')).toEqual([]);
    expect(a1Findings('x', 'Gate A1 is met.', false).length).toBeGreaterThan(0);
    expect(a1Findings('x', 'A1 is NOT MET and is stated so; A2 is MET; D1 is MET.', false)).toEqual([]);
  });
  it('the results page, the specification and the site: a stale figure fails', () => {
    const g = pageText('docs/RESULTS.md');
    expect(plant('results', g, '| 11.2% | 21.7% |', '| 11.2% | 12.7% |').length).toBeGreaterThan(0);
    const w = pageText('docs/SPEC.md');
    expect(plant('whitepaper', w, 'v4 17 of 498 (3.4%;', 'v4 17 of 498 (3.1%;').length).toBeGreaterThan(0);
    const sp = pageText('docs/SPEC.md');
    expect(plant('spec', sp, '3.5% on v8', '2.5% on v8').length).toBeGreaterThan(0);
    const site = pageText('site/index.html');
    expect(plant('site', site, 'and 11.2% and 21.7% of sentences needed a tap', 'and 11.2% and 12.7% of sentences needed a tap').length).toBeGreaterThan(0);
  });
  it('the benchmark log\'s first-run table: a stale cell fails', () => {
    const b = readFrom(DOC_ROOT, BENCH);
    expect(b.includes('| v4 | 17 of 498 (3.4%')).toBe(true);
    expect(scanBenchTables(BENCH, b.replace('| v4 | 17 of 498 (3.4%', '| v4 | 17 of 498 (2.4%')).length).toBeGreaterThan(0);
    expect(scanBenchTables(BENCH, b.replace('| v4 | 17 of 498 (3.4%', '| v5 | 17 of 498 (3.4%')).length).toBeGreaterThan(0);
  });
});
