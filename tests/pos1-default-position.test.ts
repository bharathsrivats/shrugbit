// POS-1 and D-CORE1 (2026-11-22): the product position is that Shrugbit decides what an AI may see and hands it the right notes, a connected app
// reading with search is the default, and no answer is written with a local model unless the person turns on "On-device answers (experimental)"
// in Advanced settings (off by default, fail closed). This pins it twice. In the code: a connection made from any of the
// recommended presets reads with get_context, search and fetch and is offered no ask tool; only the research preset (answers only) asks, and
// then it has no way to read a note. In the words: no document or page says the small model alone is what a new connection gets by default.
// It reads source files and builds connections in a temporary folder; it starts no server and runs no model.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { PRESETS, presetInput, type PresetId } from '../src/connect/presets.js';

const ROOT = path.join(__dirname, '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-pos1-'));
const toolsOf = async (g: Grant): Promise<string[]> => {
  resetRateLimits();
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as { result: { tools: Array<{ name: string }> } };
  return r.result.tools.map(t => t.name);
};
const READING: PresetId[] = ['assistant', 'coding', 'memory', 'shopping'];

describe('POS-1 in the code: a new connection reads with search and has no ask tool', () => {
  for (const id of READING) {
    it(`the ${id} preset: reads with get_context, search and fetch, and is offered no ask tool`, async () => {
      const g = createGrant(presetInput(id, `App from ${id}`), root).grant;
      expect(g.mode).toBe('read');
      expect(g.allowAnswers).toBe(false);
      const tools = await toolsOf(g);
      for (const t of ['get_context', 'search', 'fetch']) expect(tools, `${id} lacks ${t}`).toContain(t);
      expect(tools, `${id} must not be offered ask`).not.toContain('ask');
    });
  }
  it('the research preset reads no note, keeps the yes-or-no proof tools and is offered no ask tool (D-CORE1)', async () => {
    const g = createGrant(presetInput('research', 'Research app'), root).grant;
    expect(g.mode).toBe('answers');
    expect(g.allowAnswers).toBe(false);
    const tools = await toolsOf(g);
    for (const t of ['get_offer', 'request_proof', 'get_proof']) expect(tools, `research keeps ${t}`).toContain(t);
    for (const t of ['ask', 'get_context', 'search', 'fetch']) expect(tools, `research must not be offered ${t}`).not.toContain(t);
  });
  it('no preset sets allowAnswers, and the setting that lets a small model write answers is off by default and fails closed', async () => {
    expect(Object.fromEntries(PRESETS.map(p => [p.id, presetInput(p.id, 'x').allowAnswers]))).toEqual({ assistant: false, coding: false, memory: false, shopping: false, research: false });
    const { onDeviceAnswersOn, setOnDeviceAnswers } = await import('../src/connect/answers-setting.js');
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-pos1-home-'));
    expect(onDeviceAnswersOn(home)).toBe(false);
    setOnDeviceAnswers(true, home);
    expect(onDeviceAnswersOn(home)).toBe(true);
    setOnDeviceAnswers(false, home);
    expect(onDeviceAnswersOn(home)).toBe(false);
  });
  it('the preset the approval page pre-selects is a reading one (the first in the list)', () => {
    expect(PRESETS[0]!.id).toBe('assistant');
    expect(presetInput('assistant', 'x').allowAnswers).toBe(false);
  });
});

describe('POS-1 and D-CORE1 in the words: Shrugbit hands the AI the right notes and the AI writes the answers; the on-device answer is an experimental setting, off by default', () => {
  const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
  const PAGES = ['README.md', 'docs/TECHNICAL.md', 'docs/START-HERE.md', 'docs/WHITEPAPER.md', 'docs/FOR-APP-MAKERS.md', 'docs/BENCHMARK-BOOK.md', 'site/index.html', 'docs/claims.json', 'scripts/build-proof-page.ts', 'site/proof/index.html'];
  it('no sentence of any page makes the small on-device model, the answers-only mode or quote mode the default (every sentence and table cell is checked, not one phrase)', () => {
    // A sentence or table cell is flagged when it names the small reader or the answers-only mode and also says "default" (or "gets" /
    // "starts with" in the sense of a new connection), unless it says plainly that this is NOT the default. A reworded old claim has
    // both ingredients whatever its wording, so it is caught; the honest sentences ("reading with search is the default") never name the reader.
    const READER = /small (?:on-device )?model|small reader|on-device (?:model|answer|mode)|answers[- ]only|quote mode|the ask tool/i;
    const DEFAULTISH = /\bdefault\b|a new (?:connection|app) (?:gets|starts|uses|is given|receives)|out of the box|by itself the person gets/i;
    const OK = /not the default|is not what a new|has no ask tool|no ask tool|a new (?:connection|app) reads with|reading with search[^.|]{0,40}\(the default|\(the default[^)]*\)[^|]{0,200}answers only|default-src|default-deny|default stays off|off unless|off by default|not on by default/i;
    const bad: string[] = [];
    for (const p of PAGES) {
      const text = read(p).replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ');
      for (const s of text.split(/(?<=[.!?;])\s+|\|\s*|\n/)) {
        if (READER.test(s) && DEFAULTISH.test(s) && !OK.test(s)) bad.push(`${p}: ${s.trim().slice(0, 140)}`);
      }
    }
    expect(bad).toEqual([]);
  });
  it('the check bites: the old sentence, reworded three ways, is flagged; the honest sentences are not', () => {
    const READER = /small (?:on-device )?model|small reader|on-device (?:model|answer|mode)|answers[- ]only|quote mode|the ask tool/i;
    const DEFAULTISH = /\bdefault\b|a new (?:connection|app) (?:gets|starts|uses|is given|receives)|out of the box|by itself the person gets/i;
    const OK = /not the default|is not what a new|has no ask tool|no ask tool|a new (?:connection|app) reads with|reading with search[^.|]{0,40}\(the default|\(the default[^)]*\)[^|]{0,200}answers only|default-src|default-deny|default stays off|off unless|off by default|not on by default/i;
    const flagged = (s: string) => READER.test(s) && DEFAULTISH.test(s) && !OK.test(s);
    for (const old of ['The small on-device model alone (what a new connection gets by default)', 'Out of the box a new app is given the small model answering alone', 'Quote mode is the default answer path for every connection', 'A new connection gets the answers-only mode']) expect(flagged(old), old).toBe(true);
    for (const fine of ['Reading with search is the default and the strong path.', 'A new connection reads with get_context, search and fetch and has no ask tool.', 'Answers only is a privacy mode and is not the default.']) expect(flagged(fine), fine).toBe(false);
  });
  it('the Share page: the connect sheet pre-selects the first card, which is the reading one ("Everyday notes, with search"); the fallback preset is assistant; answers only is the third card and never starts selected', () => {
    const src = read('src/ui/share.ts');
    expect(src).toContain("{ id: 'assistant', title: 'Everyday notes, with search', line: '', recommended: true }");
    expect(src).toContain("${i === 0 ? ' checked' : ''}");
    expect(src).toContain("return r ? r.value : 'assistant'");
    expect(src).toContain("(presetId || 'assistant')");
    expect(src).toContain("openSheet('assistant', '')");
    const cards = src.slice(src.indexOf('SHEET_CARDS: ReadonlyArray'), src.indexOf('];', src.indexOf('SHEET_CARDS: ReadonlyArray')));
    expect(cards.indexOf("id: 'assistant'")).toBeLessThan(cards.indexOf("id: 'research'"));
  });
  it('the Share page by hand: the radio for reading is the one that starts selected; the answers-only radio and the ask box start unselected', () => {
    const src = read('src/ui/share.ts');
    expect(src).toContain('<input type="radio" name="mode" value="read" checked>');
    expect(src).toContain('<input type="radio" name="mode" value="answers">');
    expect(src).not.toContain('<input type="radio" name="mode" value="answers" checked>');
    expect(src).toContain('<input type="checkbox" name="answers">');
    expect(src).not.toContain('<input type="checkbox" name="answers" checked>');
  });
  it('the README, the landing page, START-HERE, FOR-APP-MAKERS and the white paper say the on-device answer is an experimental setting in Advanced settings, off by default, and that the AI the person uses writes the answers', () => {
    for (const p of ['docs/TECHNICAL.md', 'site/index.html', 'docs/START-HERE.md', 'docs/FOR-APP-MAKERS.md', 'docs/WHITEPAPER.md']) {
      const t = read(p).replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      expect(t, `${p}: experimental`).toMatch(/On-device answers \(experimental\)|experimental/);
      expect(t, `${p}: off by default`).toMatch(/off by default/i);
      expect(t, `${p}: Advanced settings`).toMatch(/Advanced settings/);
      expect(t, `${p}: the AI writes the answers`).toMatch(/the AI (?:app )?(?:you|the person) already use|writes its own answers|writes the answers|write your own answers/i);
    }
  });
  it('the decisions are recorded (D-POS1, D-CORE1) and name their cost', () => {
    const d = read('docs/DECISIONS.md');
    for (const id of ['D-POS1', 'D-CORE1']) { expect(d).toContain(id); expect(d.slice(d.indexOf(id))).toMatch(/Cost, in plain words/); }
  });
  it('the first blind runs of the small reader are stated as measured, with an invisible placeholder (WAVE4-P1) for the connected-app runs that wait for the usage limit', () => {
    for (const p of ['docs/TECHNICAL.md', 'site/index.html']) {
      const r = read(p);
      expect(r, p).toMatch(/<!-- WAVE4-P1:/);
      expect(r.replace(/<!--[\s\S]*?-->/g, ''), p).not.toMatch(/\{\{WAVE4\}\}/);
    }
  });
  it('the ten-person outcomes are stated where the position is stated: the retrieval figure and its unmet bar, the on-device figure, the final-build commit, and that the connected-app claim is not decided', () => {
    for (const p of ['docs/TECHNICAL.md', 'site/index.html', 'docs/START-HERE.md', 'docs/SPEC.md']) {
      const t = read(p).replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      expect(t, `${p}: retrieval`).toContain('183 of 201');
      expect(t, `${p}: the bar is not met`).toMatch(/not met|NOT MET/);
      expect(t, `${p}: the on-device figure`).toContain('90 of 201');
    }
    for (const p of ['docs/TECHNICAL.md', 'site/index.html']) {
      const t = read(p).replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      expect(t, p).toMatch(/claim is not decided/);
      expect(t, p).toContain('66.7%');
    }
  });
  it('no page calls the on-device answer reliable or accurate', () => {
    for (const p of ['README.md', 'docs/TECHNICAL.md', 'site/index.html', 'docs/START-HERE.md', 'docs/WHITEPAPER.md', 'docs/FOR-APP-MAKERS.md', 'docs/BRIEF-TECHNICAL.md', 'docs/launch/LAUNCH-POST.md']) {
      const t = read(p).replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ');
      for (const s of t.split(/(?<=[.!?;])\s+|\n/)) if (/on-device|small (?:on-device )?model|answers[- ]only/i.test(s) && /\b(?:reliable|accurate|accurately|reliably)\b/i.test(s) && !/\bnot\b|no launch|nothing|never/i.test(s)) throw new Error(`${p}: ${s.trim().slice(0, 140)}`);
    }
  });
});
