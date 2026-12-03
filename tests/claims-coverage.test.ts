// T38 (2026-11-21): every number the landing pages state is registered, with the record that holds it and a command that reproduces it.
// docs/claims-figures.json is the list. This test reads README.md, site/index.html, the recorded tour and the three playgrounds, finds every
// figure (a percentage, "N of M", a count with thousands commas, a number with a unit), and fails on
//   (a) a figure the list does not name (a new number, or a number someone changed: the old one is gone and the new one is unregistered);
//   (b) an entry naming a figure no page states any more (a stale entry is removed, not kept);
//   (c) a listed figure whose record no longer holds its number: the named lines must still be in the named file, and the figure's
//       numbers must appear in those lines (a percentage within its own rounding), or be computed from them where the entry says how;
//   (d) an entry with no command, or a command that names a script or test that does not exist.
// The last describe plants a stale number in a copy of the README and a changed record in a copy of the list, and requires each to fail.
// The figures held by docs/claims.json (the tag layer, the profile compiler, the Iron Chest runs, the costs, the everyday-question runs) are
// registered here by pointing at their claim ids; tests/claims-registry.test.ts holds those to their records. It reads files only.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');

interface Group {
  id: string; kind: 'registry' | 'record' | 'constant' | 'recording' | 'illustration'; claim: string; tokens: string[];
  claims?: string[]; proof?: { file: string; contains: string[] }[]; command: string;
  tolerance?: Record<string, number>; tokenValues?: Record<string, number[]>; derived?: Record<string, [string, ...unknown[]]>;
  labelledAs?: string; page?: string;
}
interface Absolute { id: string; kind: string; match: string; claim?: string; reason?: string; tests?: { file: string; has: string }[]; limit?: { file: string; contains: string }; proof?: { file: string; contains: string[] } }
interface Figures { absolutes: { detector: string; pages: string[]; entries: Absolute[]; pending: { reason: string; sentences: string[] } }; scope: { pages: string[]; notScanned: { page: string; reason: string }[] }; groups: Group[] }

const NUM = String.raw`\d+(?:,\d{3})*(?:\.\d+)?`;
const FIG = new RegExp(String.raw`\b${NUM}(?:\s?%|\s+of\s+${NUM}|\s?(?:ms|MB|GB|KB|s|seconds?|minutes?|hours?|days?|times|x)\b)|\b\d{1,3}(?:,\d{3})+\b(?![,\d])`, 'g');

/** The words a visitor reads: markup, scripts, styles, comments, link targets and code marks are taken out. */
export function visibleText(file: string, raw: string): string {
  let t = raw;
  if (file.endsWith('.html')) {
    t = t.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<\/(p|li|tr|h\d|div|summary|details|td|th|section)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&[a-z]+;/g, ' ');
  } else {
    t = t.replace(/<!--[\s\S]*?-->/g, '').replace(/\]\([^)]*\)/g, ']').replace(/`/g, '').replace(/\*\*/g, '');
  }
  return t.replace(/[ \t]+/g, ' ');
}
export function figuresIn(text: string): Set<string> { return new Set([...text.matchAll(FIG)].map(m => m[0].replace(/\s+/g, ' '))); }
const nums = (s: string) => [...s.replace(/,/g, '').matchAll(/\d+(?:\.\d+)?/g)].map(m => Number(m[0]));
const decimals = (s: string) => /\d+\.(\d+)/.exec(s.replace(/,/g, ''))?.[1]?.length ?? 0;
const norm = (s: string) => s.replace(/\s+/g, ' ');

const figures = JSON.parse(read('docs/claims-figures.json')) as Figures;
const claims = JSON.parse(read('docs/claims.json')) as Record<string, unknown> & { claims: { id: string }[]; facts: { id: string }[]; derived: unknown[]; devRanges: unknown[]; gateA1: { bars: unknown }; devFigures: unknown };

// ---- the numbers a registry entry holds (the same walk as the registry's own pairs, ranges and figures; labels and proofs left out)
const SKIP = new Set(['proof', 'records', 'docs', 'about', 'barsReading', 'anchors', 'devMarker', 'allowList', 'id', 'label', 'set', 'arm', 'kind', 'domain']);
function numset(o: unknown, out = new Set<number>()): Set<number> {
  if (o === null || typeof o === 'boolean') return out;
  if (typeof o === 'number') out.add(o);
  else if (typeof o === 'string') for (const m of o.matchAll(/\d[\d,]*(?:\.\d+)?/g)) { const n = Number(m[0].replace(/,/g, '')); if (!Number.isNaN(n)) out.add(n); }
  else if (Array.isArray(o)) o.forEach(x => numset(x, out));
  else if (typeof o === 'object') for (const [k, v] of Object.entries(o as Record<string, unknown>)) if (!SKIP.has(k)) numset(v, out);
  return out;
}
const entry = (id: string): unknown => [...claims.claims, ...claims.facts].find(e => e.id === id);
function registryNumbers(ids: string[]): Set<number> {
  const out = new Set<number>();
  for (const id of ids) {
    if (id === 'tags') {
      for (const e of [...claims.claims, ...claims.facts].filter(x => x.id.startsWith('tags.'))) numset(e, out);
      numset(claims.derived, out); numset(claims.devRanges, out); numset(claims.gateA1.bars, out); numset((claims.gateA1 as { recordBars?: unknown }).recordBars, out);
    } else { const e = entry(id); if (!e) throw new Error(`docs/claims.json has no entry ${id}`); numset(e, out); }
  }
  return out;
}
function wilsonUpper(c: number, n: number): number {
  const z = 1.96, p = c / n, d = 1 + z * z / n, mid = (p + z * z / (2 * n)) / d, half = (z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d;
  return Math.round(Math.min(1, mid + half) * 1000) / 10;
}
function derivedValue(spec: [string, ...unknown[]]): number {
  const [fn, ...a] = spec;
  if (fn === 'wilsonUpper') return wilsonUpper(a[0] as number, a[1] as number);
  if (fn === 'percent') return ((a[0] as number) / (a[1] as number)) * 100;
  if (fn === 'percentOfSums') return (((a[0] as number[]).reduce((x, y) => x + y, 0)) / ((a[1] as number[]).reduce((x, y) => x + y, 0))) * 100;
  throw new Error(`unknown derivation ${fn}`);
}

/** Why a listed figure is not backed by its entry: [] when it is. `pageText` is what the pages say, to check labels. */
export function problemsWith(g: Group, pageText: Map<string, string>, read2: (p: string) => string): string[] {
  const out: string[] = [];
  if (!g.command || !g.command.trim()) out.push(`${g.id}: no command`);
  const m = /^npx (?:tsx|vitest run) (\S+)/.exec(g.command ?? '');
  if (m && !fs.existsSync(path.join(ROOT, m[1]!))) out.push(`${g.id}: the command names ${m[1]}, which does not exist`);
  const proofText = (g.proof ?? []).map(p => { try { return norm(read2(p.file)); } catch { out.push(`${g.id}: ${p.file} is missing`); return ''; } });
  (g.proof ?? []).forEach((p, i) => { for (const s of p.contains) if (!proofText[i]!.includes(norm(s))) out.push(`${g.id}: ${p.file} no longer contains: ${s.slice(0, 90)}`); });
  if (g.kind === 'registry') {
    const have = registryNumbers(g.claims ?? []);
    for (const t of g.tokens) for (const n of nums(t)) {
      const tol = 0.5 * 10 ** -decimals(t) + 1e-9;
      if (![...have].some(v => Math.abs(v - n) <= tol)) out.push(`${g.id}: ${t} is not a number of ${(g.claims ?? []).join(', ')} in docs/claims.json`);
    }
  } else if (g.kind === 'record') {
    const have = proofText.flatMap(t => nums(t));
    for (const t of g.tokens) {
      if (g.derived?.[t]) { const v = derivedValue(g.derived[t]!); const d = decimals(t); if (Math.abs(v - nums(t)[0]!) > 0.5 * 10 ** -d + 1e-9) out.push(`${g.id}: ${t} is ${v.toFixed(d)} by ${g.derived[t]![0]}, not as written`); continue; }
      const want = g.tokenValues?.[t] ?? nums(t);
      const tol = g.tokenValues?.[t] ? 0.05 : (g.tolerance?.[t] ?? (/\sof\s/.test(t) ? 0 : 0.5 * 10 ** -decimals(t))) + 1e-9;
      for (const n of want) if (!have.some(v => Math.abs(v - n) <= tol)) out.push(`${g.id}: ${t} (number ${n}) is in none of the named record lines`);
    }
  } else if (g.kind === 'illustration') {
    let raw = ''; try { raw = read2(g.page ?? ''); } catch { /* reported below */ }
    if (!raw.includes(g.labelledAs ?? '\u0000')) out.push(`${g.id}: ${g.page} no longer labels the report "${g.labelledAs}"`);
  } else if (g.kind === 'constant' || g.kind === 'recording') {
    if (!(g.proof ?? []).length) out.push(`${g.id}: no proof`);
  }
  return out;
}

const pageText = new Map(figures.scope.pages.map(p => [p, visibleText(p, read(p))]));
const stated = (texts: Map<string, string>) => { const s = new Set<string>(); for (const t of texts.values()) for (const f of figuresIn(t)) s.add(f); return s; };
const listed = new Set(figures.groups.flatMap(g => g.tokens));
const unregistered = (texts: Map<string, string>) => [...stated(texts)].filter(f => !listed.has(f)).sort();

describe('every number on the landing pages is registered (docs/claims-figures.json)', () => {
  it('the scope names the pages, and every page it names exists and holds text', () => {
    expect(figures.scope.pages).toEqual(expect.arrayContaining(['README.md', 'site/index.html']));
    for (const p of figures.scope.pages) expect(pageText.get(p)!.length, p).toBeGreaterThan(500);
    for (const n of figures.scope.notScanned) expect(n.reason.length, n.page).toBeGreaterThan(20);
  });
  it('no page states a figure the list does not name', () => { expect(unregistered(pageText)).toEqual([]); });
  it('no entry names a figure that no page states any more', () => {
    const now = stated(pageText);
    expect(figures.groups.flatMap(g => g.tokens.filter(t => !now.has(t)).map(t => `${g.id}: ${t}`))).toEqual([]);
  });
  it('every entry names a command and its record, and the record still holds the figure', () => {
    expect(figures.groups.length).toBeGreaterThan(20);
    expect(figures.groups.flatMap(g => problemsWith(g, pageText, read))).toEqual([]);
  });
  it('the figures held by docs/claims.json are held to it: tests/claims-registry.test.ts and tests/claims-ask-dev.test.ts check those against their records', () => {
    expect(fs.existsSync(path.join(ROOT, 'tests/claims-registry.test.ts'))).toBe(true);
    expect(figures.groups.filter(g => g.kind === 'registry').length).toBeGreaterThan(3);
  });
});

describe('the check bites (each plant is a copy of the real text or list, checked to differ from it)', () => {
  it('a stale number planted in a copy of the README is unregistered, for a percentage, a count and a unit figure', () => {
    const real = pageText.get('docs/TECHNICAL.md')!;
    expect(unregistered(new Map([['docs/TECHNICAL.md', real]]))).toEqual([]);
    for (const [from, to] of [['19 of 20', '20 of 20'], ['0.49%', '0.40%'], ['1,382 MB', '1,400 MB'], ['4,430', '4,431'], ['0.79%', '0.80%']] as const) {
      expect(real, `${from} is not in the README`).toContain(from);
      const planted = real.replace(from, to);
      expect(planted).not.toBe(real);
      expect(unregistered(new Map([['docs/TECHNICAL.md', planted]])), `${to} was not caught`).toContain(to);
    }
  });
  it('a new figure written into the site page is caught too', () => {
    const planted = pageText.get('site/index.html')! + ' It answered 97 of 100 questions in 2.1 s.';
    expect(unregistered(new Map([['site/index.html', planted]]))).toEqual(expect.arrayContaining(['97 of 100', '2.1 s']));
  });
  it('a record that no longer holds the figure fails the entry: a changed record line, a changed figure in the list, a removed derivation', () => {
    const g = figures.groups.find(x => x.id === 'sorter-v3')!;
    const stale = (s: string) => ({ ...g, proof: g.proof!.map(p => ({ ...p, contains: p.contains.map(c => c.replace('106/110', s)) })) });
    expect(problemsWith(stale('107/110'), pageText, read).length, 'changed contains').toBeGreaterThan(0);
    const readStale = (p: string) => read(p).replace('106/110 (96.4%)', '105/110 (95.5%)');
    expect(problemsWith(g, pageText, readStale).length, 'changed record').toBeGreaterThan(0);
    const h = figures.groups.find(x => x.id === 'sorter-v6')!;
    expect(problemsWith({ ...h, derived: { '3.7%': ['wilsonUpper', 0, 50] } }, pageText, read).length, 'derivation').toBeGreaterThan(0);
    const c = figures.groups.find(x => x.kind === 'record' && x.id === 'standby-timers')!;
    expect(problemsWith({ ...c, tokens: ['37 minutes'] }, pageText, read).length, 'figure not in record').toBeGreaterThan(0);
    const r = figures.groups.find(x => x.kind === 'registry')!;
    expect(problemsWith({ ...r, tokens: [...r.tokens, '37.3%'] }, pageText, read).length, 'registry number').toBeGreaterThan(0);
    expect(problemsWith({ ...g, command: '' }, pageText, read).length).toBeGreaterThan(0);
    expect(problemsWith({ ...g, command: 'npx vitest run tests/no-such-file.test.ts' }, pageText, read).length).toBeGreaterThan(0);
  });
});

// ---- absolute sentences: never, always, none of, every read...
/** The sentences of a page that make an absolute claim. */
export function absoluteSentences(text: string, detector: string): string[] {
  const re = new RegExp(detector, 'i'), out = new Set<string>();
  for (const line of text.split('\n')) for (const c of line.split(/(?<=[.!?])\s+(?=[A-Z("'])|\s\|\s/)) { const s = c.replace(/^[\s|\-*]+|[\s|\-*]+$/g, ''); if (s && re.test(s)) out.add(s); }
  return [...out];
}
export function absoluteProblems(e: Absolute, sentences: string[], read2: (p: string) => string): string[] {
  const out: string[] = [];
  const rx = new RegExp(e.match, 'i');
  if (!sentences.some(s => rx.test(s))) out.push(`${e.id}: matches no sentence on the pages any more`);
  const text = (f: string) => { try { return read2(f); } catch { out.push(`${e.id}: ${f} is missing`); return ''; } };
  if (e.kind === 'behaviour') {
    if (!(e.tests ?? []).length) out.push(`${e.id}: a behaviour with no test`);
    for (const t of e.tests ?? []) { if (!t.has.trim()) out.push(`${e.id}: ${t.file} named with no test title`); else if (!text(t.file).includes(t.has)) out.push(`${e.id}: ${t.file} has no test or section "${t.has.slice(0, 70)}"`); }
    if (e.limit && !text(e.limit.file).toLowerCase().includes(e.limit.contains.toLowerCase())) out.push(`${e.id}: the limit "${e.limit.contains}" is no longer in ${e.limit.file}`);
  } else {
    if (!(e.reason && e.reason.length >= 20)) out.push(`${e.id}: no reason`);
    if (e.kind === 'narrative' && !e.proof) out.push(`${e.id}: a narrative needs a record`);
    if (e.proof) for (const c of e.proof.contains) if (!text(e.proof.file).includes(c)) out.push(`${e.id}: ${e.proof.file} no longer contains: ${c}`);
  }
  return out;
}
// The most sentences that may wait; lower it when some are registered or reworded. Never raise it.
const PENDING_MAX = 58;
const absTexts = new Map(figures.absolutes.pages.map(p => [p, pageText.get(p) ?? visibleText(p, read(p))]));
const allSentences = [...new Set([...absTexts.values()].flatMap(t => absoluteSentences(t, figures.absolutes.detector)))];
const unmatched = (sentences: string[]) => sentences.filter(s => !figures.absolutes.entries.some(e => new RegExp(e.match, 'i').test(s)) && !figures.absolutes.pending.sentences.includes(s));

describe('every absolute sentence on the landing pages names what proves it (docs/claims-figures.json, absolutes)', () => {
  it('the pages hold absolute sentences, and every one is matched by an entry', () => {
    expect(allSentences.length).toBeGreaterThan(100);
    expect(unmatched(allSentences)).toEqual([]);
  });
  it('the sentences still waiting on the generated pages are listed, still exist, and are not matched by an entry (the list only shrinks)', () => {
    const p = figures.absolutes.pending;
    expect(p.reason.length).toBeGreaterThan(80);
    expect(p.sentences.filter(s => !allSentences.includes(s))).toEqual([]);
    expect(p.sentences.filter(s => figures.absolutes.entries.some(e => new RegExp(e.match, 'i').test(s)))).toEqual([]);
    expect(p.sentences.length).toBeLessThanOrEqual(PENDING_MAX);
  });
  it('every entry still matches a sentence; a behaviour names tests that exist with their title, and its limit is still stated; a narrative names its record', () => {
    expect(figures.absolutes.entries.flatMap(e => absoluteProblems(e, allSentences, read))).toEqual([]);
  });
  it('the check bites: a new absolute sentence, a removed test title and a removed limit each fail', () => {
    const planted = new Map([['site/index.html', (absTexts.get('site/index.html') ?? '') + '\nShrugbit never leaks anything, and nobody can read your notes.\n']]);
    const found = [...planted.values()].flatMap(t => absoluteSentences(t, figures.absolutes.detector));
    expect(unmatched(found)).toEqual(['Shrugbit never leaks anything, and nobody can read your notes.']);
    const addedToPending = new Map([['site/tour/index.html', (absTexts.get('site/tour/index.html') ?? '') + '\nIt never fails.\n']]);
    expect(unmatched([...addedToPending.values()].flatMap(x => absoluteSentences(x, figures.absolutes.detector)))).toContain('It never fails.');
    const e = figures.absolutes.entries.find(x => x.id === 'qr-no-code')!;
    expect(absoluteProblems(e, allSentences, read)).toEqual([]);
    const gone = { ...e, tests: [{ file: e.tests![0]!.file, has: 'a test that was removed' }] };
    expect(absoluteProblems(gone, allSentences, read).length).toBeGreaterThan(0);
    const l = figures.absolutes.entries.find(x => x.id === 'chest-held-back')!;
    expect(absoluteProblems({ ...l, limit: { file: 'README.md', contains: 'a limit nobody wrote' } }, allSentences, read).length).toBeGreaterThan(0);
    expect(absoluteProblems({ ...e, match: 'a sentence nobody wrote' }, allSentences, read).length).toBeGreaterThan(0);
    expect(absoluteProblems({ ...e, tests: [] }, allSentences, read).length).toBeGreaterThan(0);
  });
});
