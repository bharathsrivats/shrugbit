// The documents stay true to the repository (2026-11-07). A read of every doc against the code found 33 places where a page said
// something the code or the records no longer supported: "ten areas" when there are eleven, "five time zones" when the matrix
// runs six, a benchmark number nobody measured, a privacy promise the code did not keep, an AI credited with a decision, a broken
// link. Each was corrected by hand; this file makes the classes that can be checked by a machine fail the suite instead, so the
// next drift is caught when it is written, not by a reader. It reads files only.
//
// The checks are kept deliberately narrow: each one fails only on a mistake a machine can be sure of (a count the code decides, a
// dead link, a claim a decision forbids). A looser check (does every "N of M" in a page appear word for word in a record?) was
// tried and dropped: records write the same number many ways (counts, percentages), so it cried wolf. docs/BENCHMARKS is an
// append-only log of past runs, each naming its own commit, so a count inside it describes that run, not today, and the count
// checks skip it.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { SILOS } from '../src/context/silo.js';

const ROOT = path.join(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const BENCH = 'docs/BENCHMARKS-2026-09-28.md';
const DOCS = [
  ...['README.md', 'SECURITY.md', 'CONTRIBUTING.md', 'CLA.md', 'CODE_OF_CONDUCT.md', 'CHANGELOG.md'].filter(f => fs.existsSync(path.join(ROOT, f))),
  ...fs.readdirSync(path.join(ROOT, 'docs')).filter(f => f.endsWith('.md')).map(f => `docs/${f}`),
  ...(fs.existsSync(path.join(ROOT, 'deploy/README.md')) ? ['deploy/README.md'] : []),
];
const text = new Map(DOCS.map(d => [d, read(d)]));
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen'];
const asNumber = (w: string) => (/^\d+$/.test(w) ? Number(w) : WORDS.indexOf(w.toLowerCase()));

interface Hit { doc: string; n: number; line: string; m: RegExpMatchArray }
/** Every match of `re`, with the whole line kept for context (display truncates; filters read the full line). */
function hits(re: RegExp, docs: string[] = DOCS): Hit[] {
  const out: Hit[] = [];
  for (const d of docs) {
    text.get(d)!.split('\n').forEach((line, i) => { for (const m of line.matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`))) out.push({ doc: d, n: i + 1, line, m }); });
  }
  return out;
}
const show = (h: Hit) => `${h.doc}:${h.n}: ${h.line.trim().slice(0, 100)}`;
/** A line that negates the claim nearby (not, no, never, un-, or "replaced" for the audit gates). */
const negated = (line: string) => /\bnot\b|\bno\b|\bnever\b|\bun[a-z]|\breplaced\b/i.test(line);

describe('house style', () => {
  it('no em dashes in any document', () => {
    expect(hits(/—/).map(show)).toEqual([]);
  });
  it('every relative link between documents points at a file that exists', () => {
    const broken: string[] = [];
    for (const d of DOCS) {
      for (const m of text.get(d)!.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
        const target = m[1];
        if (/^[a-z]+:/i.test(target) || target.startsWith('mailto:')) continue;
        if (!fs.existsSync(path.join(ROOT, path.dirname(d), target))) broken.push(`${d}: ${target}`);
      }
    }
    expect(broken).toEqual([]);
  });
});

describe('numbers a page states and the repository decides (the benchmark log, which records past runs, is left out)', () => {
  const live = DOCS.filter(d => d !== BENCH);
  it(`the number of areas of life is ${SILOS.length}, wherever a page counts them`, () => {
    const wrong = hits(/\b(\w+) (?:life areas|areas of (?:your |a person's |their )?life)\b/i, live).filter(h => asNumber(h.m[1]) >= 0 && asNumber(h.m[1]) !== SILOS.length);
    expect(wrong.map(show)).toEqual([]);
  });
  it('the number of time zones is what scripts/determinism-matrix.sh runs, wherever a page counts them', () => {
    const zones = (read('scripts/determinism-matrix.sh').match(/^cell tz-/gm) ?? []).length;
    expect(zones).toBeGreaterThan(0);
    const wrong = hits(/\b(\w+) time zones\b/i, live).filter(h => asNumber(h.m[1]) >= 0 && asNumber(h.m[1]) !== zones);
    expect(wrong.map(show)).toEqual([]);
  });
  it('the highest control number a page names exists in docs/SECURITY.md', () => {
    const top = Math.max(...[...read('docs/SECURITY.md').matchAll(/^\| (\d+) \|/gm)].map(m => Number(m[1])));
    const named = hits(/\bcontrols? (?:run )?(?:to|up to) (\d+)\b/i, live).filter(h => Number(h.m[1]) > top);
    expect(named.map(show)).toEqual([]);
  });
});

describe('claims a page may not make', () => {
  it('no page says Guard or Shrugbit stops prompt injection (decision D5: it does not)', () => {
    const bad = hits(/\b(?:stops?|blocks?|prevents?|defeats?) (?:all |every )?prompt[- ]injections?\b/i).filter(h => !negated(h.line));
    expect(bad.map(show)).toEqual([]);
  });
  it('no page credits an AI with a decision, a design or an invention: they are the maintainer\'s', () => {
    const bad = hits(/\b(?:decided|designed|invented|conceived|proposed) by (?:Claude|an AI|the AI|a model|GPT|ChatGPT)\b|\b(?:Claude|the AI|a model) (?:decided|invented|conceived)\b/i);
    expect(bad.map(show)).toEqual([]);
  });
  it('no page calls Shrugbit audited: there has been no outside audit', () => {
    const bad = hits(/\b(?:externally|independently|fully|professionally) audited\b|\baudited by\b/i).filter(h => !negated(h.line));
    expect(bad.map(show)).toEqual([]);
  });
});

// T25 (2026-11-12): no document and no page claims an outside audit or review that did not happen. There was no outside party
// (decisions of 2026-10-22 and 2026-11-08), and the pages say so. Two classes a machine
// can be sure of:
//   (a) an affirmative claim of an outside audit, review, certification or attestation (not negated within the phrase's own words);
//   (b) the word "independent" with "red team", "reviewer", "pre-audit", "audit" or "confirmation", unless the same line says AI,
//       agent or model (a reader takes "independent reviewers" for people).
describe('no claim of an outside audit or review that did not happen', () => {
  const CLAIM = new RegExp([
    '(?:audited|reviewed|verified|certified|assessed|tested|penetration[- ]tested) by (?:an? |the )?(?:independent|outside|external|third[- ]party|professional|security (?:firm|researcher|consultancy)|expert|cryptographer|auditor)',
    'independently (?:audited|reviewed|verified|certified|tested)',
    'externally (?:audited|reviewed|verified|certified)',
    '(?:passed|completed|received|underwent|had|has had|have had) (?:an? |the )?(?:independent|outside|external|third[- ]party) (?:security )?(?:audit|review|assessment|pen[- ]?test)',
    '(?:SOC ?2|ISO[ /]?(?:IEC )?27001)[ -](?:certified|compliant|attested)',
    'peer[- ]reviewed',
    'audited by [A-Z]',
    '(?:an? |the )?(?:independent|outside|external|third[- ]party) (?:security )?(?:audit|review|assessment) (?:found|confirmed|showed|concluded|verified|passed)',
  ].join('|'), 'gi');
  const before = (line: string, at: number) => line.slice(Math.max(0, at - 40), at);
  const NEG_BEFORE = /\b(?:not|no|never|without|nor|neither)\b|n't|\bun[a-z]+/i;
  const pages = [...DOCS.filter(d => d !== BENCH), ...['site/index.html', ...fs.readdirSync(path.join(ROOT, 'site')).filter(d => fs.existsSync(path.join(ROOT, 'site', d, 'index.html'))).map(d => `site/${d}/index.html`)].filter(f => fs.existsSync(path.join(ROOT, f)))];
  const lines = (f: string) => (text.get(f) ?? read(f)).split('\n').map((l, i) => ({ f, n: i + 1, l })).filter(x => !/<script/.test(x.l) && x.l.length < 4000);

  it('no affirmative claim of an outside audit, review, certification or attestation', () => {
    const bad: string[] = [];
    for (const f of pages) for (const { n, l } of lines(f)) for (const m of l.matchAll(CLAIM)) if (!(NEG_BEFORE.test(before(l, m.index!)) || NEG_BEFORE.test(m[0]))) bad.push(`${f}:${n}: ${l.trim().slice(0, 100)}`);
    expect(bad).toEqual([]);
  });
  it('"independent red team", "independent reviewers", "independent pre-audit", "independent confirmations" say AI or agent in the same line', () => {
    const bad: string[] = [];
    for (const f of pages.filter(p => !p.startsWith('site/'))) for (const { n, l } of lines(f)) {
      if (/\bindependent(?:ly)? (?:second )?(?:red[- ]team|reviewers?|pre-audit|confirmations?|audit)\b/i.test(l) && !/\b(?:AI|agents?|model)\b/.test(l)) bad.push(`${f}:${n}: ${l.trim().slice(0, 100)}`);
    }
    expect(bad).toEqual([]);
  });
  it('the honest labels are still there: README and ENTERPRISE say there was no outside audit', () => {
    expect(text.get('README.md')).toMatch(/no outside audit/i);
    expect(text.get('docs/ENTERPRISE.md')).toMatch(/no outside audit/i);
  });
});

describe('the tag layer\'s blind-set figures a page states are the records\'', () => {
  // Every first run on a blind set is a file in bench/results (tags-vN-DATE-run1-first.txt). A page that states the tag layer's result must
  // state each one's strict-setting figure (wrong deliveries of tagged sentences), so a better old number can never stand alone.
  const dir = path.join(ROOT, 'bench/results');
  const firsts = fs.readdirSync(dir).filter(f => /^tags-v\d+-.*run1-first\.txt$/.test(f)).sort();
  const strict = (f: string) => { const m = /\| strict \(tag rule[^\n]*\n[\s\S]*?tagged sentences that reached an app they should not: (\d+)\/(\d+) \(([\d.]+)%\)/.exec(fs.readFileSync(path.join(dir, f), 'utf8')); return m ? { k: m[1], n: m[2], pct: m[3] } : null; };
  it('there are first runs on record, and each has a strict figure', () => {
    expect(firsts.length).toBeGreaterThanOrEqual(2);
    for (const f of firsts) expect(strict(f), f).not.toBeNull();
  });
  it.each(['README.md', 'docs/RELEASE-GATES.md', 'docs/SPEC.md', 'site/index.html'])('%s states every first run\'s figure', (page) => {
    for (const f of firsts) { const s = strict(f)!; expect(text.get(page) ?? read(page), `${page} lacks ${f}: ${s.pct}%`).toContain(`${s.pct}%`); }
  });
});

