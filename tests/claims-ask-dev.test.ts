// The five-person accuracy figures (2026-11-21). tests/claims-registry.test.ts only checks a figure that sits next to a tag-layer, Iron Chest
// or cost phrase, so "95 of 100 everyday questions" on a page was held to nothing. This file holds those figures: every "N of 100" a page
// states about everyday questions must be a pair registered in docs/claims.json under domain "ask" with a record file; the registered
// development figures must be named as development figures wherever a page states them; and a planted wrong number must fail.
// It reads files only.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const reg = JSON.parse(read('docs/claims.json')) as { devFigures: { app: { right: number }; small: { right: number; prevRight: number; firstRight: number }; strong: { right: number; prevRight: number } }; facts: { id: string; domain: string; pairs?: (number | null)[][]; proof: { file: string; contains: string[] }[] }[] };
const askFacts = reg.facts.filter(f => f.domain === 'ask' && f.id.startsWith('ask.dev5.'));
const registered = new Set(askFacts.flatMap(f => (f.pairs ?? []).filter(p => p[1] === 100).map(p => p[0] as number)));
const PAGES = ['README.md', 'docs/TECHNICAL.md', 'docs/START-HERE.md', 'docs/WHITEPAPER.md', 'docs/FOR-APP-MAKERS.md', 'site/index.html'];
const norm = (s: string) => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

/** Every "N of 100" (or "N/100") in a text, with a little context. */
function outOf100(text: string): { n: number; ctx: string }[] {
  const out: { n: number; ctx: string }[] = [];
  for (const m of text.matchAll(/\b(\d{1,3}) (?:of|\/) ?100\b/g)) {
    const wide = text.slice(Math.max(0, m.index! - 160), m.index! + 120), near = text.slice(Math.max(0, m.index! - 60), m.index! + 60);
    // only the figures about everyday questions (the sorter's "0 of 100 sensitive lines" and the profile guard's "74 of 100 wordings" are other claims)
    if (/everyday|development persons|stand-in|answers? (?:only|alone)|small (?:on-device )?model|standing in|stronger model|on-device/i.test(wide) && !/sensitive lines|wordings|caught/i.test(near)) out.push({ n: Number(m[1]), ctx: near });
  }
  return out;
}
const unregistered = (text: string) => outOf100(norm(text)).filter(h => !registered.has(h.n));

describe('the five-person accuracy figures a page states are registered, with a record', () => {
  it('three figures are registered (reading with search, on-device alone, a stronger reader), each with a record file that holds the line it cites', () => {
    expect(askFacts.map(f => f.id).sort()).toEqual(['ask.dev5.app-search', 'ask.dev5.on-device', 'ask.dev5.stronger-reader']);
    for (const f of askFacts) for (const p of f.proof) { const t = norm(read(p.file)); for (const s of p.contains) expect(t, `${p.file} lacks: ${s}`).toContain(norm(s)); }
    // the registered figures are exactly the ones devFigures names (the pairs are written from it by scripts/sync-dev-figures.mjs)
    const f = reg.devFigures;
    expect([...registered].sort((a, b) => a - b)).toEqual([...new Set([f.app.right, f.small.right, f.small.prevRight, f.small.firstRight, f.strong.right, f.strong.prevRight])].sort((a, b) => a - b));
  });
  for (const page of PAGES) {
    it(`${page}: every "N of 100" is a registered figure`, () => { expect(unregistered(read(page)).map(h => `${page}: ${h.ctx}`)).toEqual([]); });
  }
  it('the pages that state a development figure say it is a development figure (not blind)', () => {
    for (const page of PAGES) {
      const t = norm(read(page));
      if (!outOf100(t).length) continue;
      expect(t, `${page} states a five-person figure without saying development`).toMatch(/development/i);
      expect(t, `${page} states a five-person figure without saying it is not blind`).toMatch(/not (?:a )?blind|not blind|isn't blind/i);
    }
  });
  it('the record names itself an extract, development only, with the source hashes, and holds no model-family name', () => {
    const rec = read('bench/results/ask-dev5-2026-11-21.md');
    expect(rec).toMatch(/This file is an extract/);
    expect(rec).toMatch(/SHA-256 1962fc5a343f5be626a02ff3cbcb94b80d1bbe351c27065cf9d5cd14e76a6eb9/);
    expect(rec).toMatch(/SHA-256 fb6eb5781a34f9469818087122a3f03b79b919151c0d157c5fee28523e302329/);
    expect(rec).not.toMatch(/sonn[e]t|o[p]us|c[l]aude|g[p]t/i);
  });
  it('no page quotes the 83 of 100 (code that is not in this build), and none says "6 answered wrongly by fact" (the raw answers give 4)', () => {
    for (const page of PAGES) {
      const t = norm(read(page));
      expect(t, page).not.toMatch(/\b83 (?:of|\/) ?100\b/);
      expect(t, page).not.toMatch(/\b6 (?:answered )?wrongly by fact\b/);
    }
    expect(askFacts.flatMap(f => f.pairs ?? []).map(p => p[0])).not.toContain(83);
  });
  it('a stronger model is never given a threshold: no page says a size, a parameter count or a "from N billion" for it', () => {
    for (const page of PAGES) expect(norm(read(page)), page).not.toMatch(/stronger (?:model|reader)[^.]{0,120}\b(?:at least|from|above|over) \d+ ?(?:b\b|billion)/i);
  });
  it('the scanner bites: a planted 94 of 100, a 96 of 100, or a figure with no registry entry each fail on a copy of the real text', () => {
    const real = norm(read('docs/TECHNICAL.md'));
    expect(unregistered(real)).toEqual([]);
    for (const [from, to] of [[`${reg.devFigures.app.right} of 100`, '94 of 100'], [`${reg.devFigures.small.right} of 100`, '71 of 100'], [`${reg.devFigures.strong.right} of 100`, '99 of 100']] as const) {
      expect(real, `${from} is not in the README`).toContain(from);
      const planted = real.split(from).join(to);
      expect(planted).not.toBe(real);
      expect(unregistered(planted).length, `${to} was not caught`).toBeGreaterThan(0);
    }
  });
});
