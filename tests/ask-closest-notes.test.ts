// POS-2 (2026-11-21): the owner's Ask page shows the closest notes first, whatever the model did. The search puts the right note among
// the first five for 96 of 98 answerable questions on the development persons (a working note kept outside this repository), including the
// many the small model gets wrong or refuses; the page used to show a bare "That is not in your notes." for those. Now: the top five
// passages by the search's own score, best first, the line the model chose marked, and a refusal says where to look.
// No model call is added: the page only draws the passages the answer already carried. Run with the page's own script.
import { describe, it, expect } from 'vitest';
import { renderAsk, type AskView } from '../src/ui/ask.js';
import { runPage } from './helpers/page-vm.js';
import { elements, find } from './helpers/html-view.js';

const view = (o: Partial<AskView> = {}): AskView => ({ reachable: true, endpointUrl: 'http://127.0.0.1:11434', endpointLocal: true, embedModel: 'm', notesModel: 'g', installed: [], loaded: [], chunks: 9, noted: 0, files: 9, lastRun: null, running: false, sampleLoaded: false, practice: false, sensitive: [], ...o });
const hit = (n: number, text: string, score: number, o: Record<string, unknown> = {}) => ({ chunk: { id: `c${n}`, fileId: `f${n}`, title: `Note ${n}`, heading: `Heading ${n}`, text, state: 'shareable' }, spans: [], note: null, score, keywordRank: n, meaningRank: null, meaning: 0, ...o });
// Seven passages, deliberately not in score order (the answer path lists them newest first), the best one fourth.
const HITS = [hit(1, 'Sixth best passage about nothing much.', 0.1), hit(2, 'Second best: the inverter battery is under warranty till 2028.', 0.8), hit(3, 'Seventh best passage.', 0.05), hit(4, 'Best passage: Speed Post bag closing: 4:30 pm sharp. Parcels close at 4.', 0.9),
  hit(5, 'Fifth best passage.', 0.2), hit(6, 'Third best passage.', 0.5), hit(7, 'Fourth best passage.', 0.4)];

async function press(answer: Record<string, unknown>): Promise<string> {
  const pg = runPage(renderAsk(view(), 'n0nce'), { api: p => (p === '/api/ask' ? JSON.parse(JSON.stringify(answer)) : {}) });
  await pg.el('ask').listeners.submit[0]({ preventDefault() {}, target: { q: { value: 'q' } } });
  await pg.settle();
  return String(pg.el('answer').innerHTML);
}
const base = { citations: [], model: 'g', mode: 'hybrid', ms: 2400, used: [], hits: HITS };

describe('the closest notes come first', () => {
  it('a refusal says where to look, and shows the top five by the search\'s own score, best first', async () => {
    const out = await press({ ...base, answer: 'NOT IN MY NOTES', notFound: true });
    expect(out).toContain('The on-device answer did not find it. The closest notes are below.');
    expect(out).not.toContain('That is not in your notes');
    const shown = [...out.matchAll(/<b>\[(\d)\]<\/b> [^<]*Heading (\d)/g)].map(m => `[${m[1]}] heading ${m[2]}`);
    expect(shown).toEqual(['[1] heading 4', '[2] heading 2', '[3] heading 6', '[4] heading 7', '[5] heading 5']);
    expect(out).not.toContain('Sixth best');
    expect(out).not.toContain('Seventh best');
  });
  it('the passages are drawn before the line about the model and the time', async () => {
    const out = await press({ ...base, answer: 'NOT IN MY NOTES', notFound: true });
    expect(out.indexOf('The closest notes</h3>')).toBeGreaterThan(out.indexOf('The closest notes are below.'));
    expect(out.indexOf('Answered by g in 2.4 s.')).toBeGreaterThan(out.lastIndexOf('class="src"'));
  });
  it('an answer marks the line the model chose inside its passage, and says which passage it cited', async () => {
    const out = await press({ ...base, answer: 'It closes at 4:30 pm. [1]', notFound: false, citations: [{ n: 1, fileId: 'f4', title: 'Note 4', heading: 'Heading 4', chunkId: 'c4' }], used: [{ text: 'Speed Post bag closing: 4:30 pm sharp.' }] });
    expect(out).toContain('<mark class="chosen">Speed Post bag closing: 4:30 pm sharp.</mark>');
    expect(out.match(/<mark /g)?.length).toBe(1);
    expect(out).toMatch(/<b>\[1\]<\/b> <span class="pill pill-ok">cited<\/span> Heading 4/);
    expect(out).not.toContain('The closest notes are below.');
  });
  it('the number in the answer is the number of the passage drawn: the model\'s [4] (the best passage) reads [1] and the cited badge is on [1]', async () => {
    const out = await press({ ...base, answer: 'It closes at 4:30 pm. [4]', notFound: false, citations: [{ n: 4, fileId: 'f4', title: 'Note 4', heading: 'Heading 4', chunkId: 'c4' }], used: [{ text: 'Speed Post bag closing: 4:30 pm sharp.' }] });
    expect(out).toContain('<div class="answer">It closes at 4:30 pm. [1]</div>');
    expect(out).toMatch(/<b>\[1\]<\/b> <span class="pill pill-ok">cited<\/span> Heading 4/);
    expect(out.match(/pill-ok">cited/g)?.length).toBe(1);
    expect(/<div class="answer">([^<]*)<\/div>/.exec(out)![1]).not.toContain('[4]');
  });
  it('a cited passage outside the best five is still drawn, with its own number, so the answer never cites a passage the page does not show', async () => {
    // The model\'s [3] is the seventh best passage by score.
    const out = await press({ ...base, answer: 'Seventh says so. [3] And the best. [4]', notFound: false, citations: [{ n: 3, fileId: 'f3', title: 'n', heading: 'Heading 3', chunkId: 'c3' }, { n: 4, fileId: 'f4', title: 'n', heading: 'Heading 4', chunkId: 'c4' }], used: [] });
    expect(out).toContain('<div class="answer">Seventh says so. [6] And the best. [1]</div>');
    expect(out).toMatch(/<b>\[6\]<\/b> <span class="pill pill-ok">cited<\/span> Heading 3/);
    expect(out).toMatch(/<b>\[1\]<\/b> <span class="pill pill-ok">cited<\/span> Heading 4/);
    expect([...out.matchAll(/<b>\[(\d)\]<\/b>/g)].map(m => m[1]).join('')).toBe('123456');
  });
  it('a number the model made up (no such passage) is left as written, never pointed at another passage', async () => {
    const out = await press({ ...base, answer: 'Maybe. [9]', notFound: false, citations: [], used: [] });
    expect(out).toContain('Maybe. [9]');
  });
  it('the text around the chosen line is shown as written, escaped, and a long passage is cut around the mark', async () => {
    const long = `${'Before. '.repeat(60)}Warranty: <b>2028</b> & more.${' After.'.repeat(60)}`;
    const out = await press({ ...base, answer: 'Till 2028. [1]', notFound: false, hits: [hit(1, long, 0.9)], citations: [{ n: 1, fileId: 'f1', title: 'n', heading: 'h', chunkId: 'c1' }], used: [{ text: 'Warranty: <b>2028</b> & more.' }] });
    expect(out).toContain('<mark class="chosen">Warranty: &lt;b&gt;2028&lt;/b&gt; &amp; more.</mark>');
    expect(out).not.toContain('<b>2028</b>');
    expect(out).toMatch(/\.\.\.Before\./);
    expect(out.length).toBeLessThan(2000);
  });
  it('a passage the sorter calls a secret is still shown as dots, never as its words, and never marked', async () => {
    const out = await press({ ...base, answer: 'NOT IN MY NOTES', notFound: true, hits: [{ ...hit(1, 'wifi password hunter2-made-up', 0.9), chunk: { ...hit(1, 'wifi password hunter2-made-up', 0.9).chunk, state: 'secret' } }], used: [{ text: 'wifi password hunter2-made-up' }] });
    expect(out).toContain('secret: never shared');
    expect(out).not.toContain('hunter2');
    expect(out).not.toContain('<mark');
  });
  it('with nothing found it still says so plainly; a question held for the Iron Chest says why and shows no passage', async () => {
    const none = await press({ ...base, answer: 'NOT IN MY NOTES', notFound: true, hits: [] });
    expect(none).toContain('No note matched this question.');
    expect(none).not.toContain('That is not in your notes');
    expect(none).not.toContain('The closest notes');
    const held = await press({ ...base, answer: 'Shrugbit did not search for this: the question holds something from your Iron Chest.', notFound: true, withheld: 'x', hits: [] });
    expect(held).toContain('Iron Chest');
    expect(held).not.toContain('The closest notes');
  });
  it('the amber "not checked" stamp and the invisible-characters explanation stay above the passages', async () => {
    const unchecked = await press({ ...base, answer: 'It closes at five. [1]', notFound: false, verification: { ok: false, claims: [], leaks: [] }, citations: [{ n: 1, fileId: 'f4', title: 'n', heading: 'h', chunkId: 'c4' }] });
    expect(unchecked.indexOf('not checked')).toBeGreaterThan(-1);
    expect(unchecked.indexOf('not checked')).toBeLessThan(unchecked.indexOf('class="src"'));
    const held = await press({ ...base, answer: 'NOT IN MY NOTES', notFound: true, heldHidden: 1 });
    expect(held.indexOf('invisible characters')).toBeLessThan(held.indexOf('class="src"'));
  });
  it('the passages are in the simple view: nothing around them is folded, only the analyst line and the search ranks are', async () => {
    const out = await press({ ...base, answer: 'NOT IN MY NOTES', notFound: true, hits: [hit(1, 'A passage.', 0.9, { note: { summary: 'About a thing', topics: ['t'] }, meaningRank: 2 })] });
    const els = elements(`<div>${out}</div>`);
    expect(find(els, '.src').every(e => !e.foldedInSimple)).toBe(true);
    expect(find(els, '.excerpt').every(e => !e.foldedInSimple)).toBe(true);
    expect(find(els, '.note').every(e => e.foldedInSimple)).toBe(true);
    expect(find(els, '.note').length).toBe(2);
  });
  it('no model is called by the page: the one request it makes is the ask itself', async () => {
    const calls: string[] = [];
    const pg = runPage(renderAsk(view(), 'n0nce'), { api: p => { calls.push(p); return p === '/api/ask' ? { ...base, answer: 'NOT IN MY NOTES', notFound: true } : {}; } });
    await pg.el('ask').listeners.submit[0]({ preventDefault() {}, target: { q: { value: 'q' } } });
    await pg.settle();
    expect(calls).toEqual(['/api/ask']);
  });
});
