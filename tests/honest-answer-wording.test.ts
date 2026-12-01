// POS-3 (2026-11-21, audit a working note kept outside this repository sections 2 and 3): wording that said the notes hold no answer, when the
// small model on this Mac had only failed to find it, and wording that hid what the answers-only mode is. The default for a new
// app is reading with search and no `ask` tool; the small model is the only source only when the person picks answers only.
// No figure is written on a page here: the fresh-person numbers are not in docs/claims.json yet (claims.json first, then a page).
import { describe, it, expect } from 'vitest';
import { accessWords } from '../src/ui/access-words.js';
import { renderAsk, type AskView } from '../src/ui/ask.js';
import { renderConsent } from '../src/ui/oauth.js';
import { renderShare } from '../src/ui/share.js';
import { renderDemo } from '../src/ui/demo.js';
import { PRESETS } from '../src/connect/presets.js';
import { runPage } from './helpers/page-vm.js';

const entry = (o: Record<string, unknown> = {}) => ({ ts: '2026-11-18T10:00:00.000Z', grantId: 'g1', vendor: 'Example App', surface: 'mcp-http', action: 'ask', ids: [] as string[], bytes: 10, outcome: 'ok', ...o }) as never;

describe('the owner\'s log line for a question the on-device answer missed', () => {
  it('says Shrugbit could not answer it from the notes, never that nothing in the notes answered it', () => {
    const w = accessWords(entry(), () => null);
    expect(w.sentence).toBe('Example App asked a question. Shrugbit could not answer it from your notes.');
    expect(w.sentence).not.toMatch(/Nothing in your notes/);
  });
  it('a question that was answered still says from which notes', () => {
    expect(accessWords(entry({ ids: ['a1'] }), () => 'Book club').sentence).toBe('Example App asked a question and Shrugbit answered it from 1 note: Book club.');
  });
});

describe('the Ask page', () => {
  const view = (o: Partial<AskView> = {}): AskView => ({ reachable: true, endpointUrl: 'http://127.0.0.1:11434', endpointLocal: true, embedModel: 'm', notesModel: 'g', installed: [], loaded: [], chunks: 9, noted: 0, files: 9, lastRun: null, running: false, sampleLoaded: false, practice: false, sensitive: [], answersOn: true, ...o });
  const press = async (answer: Record<string, unknown>) => {
    const pg = runPage(renderAsk(view(), 'n'), { api: p => (p === '/api/ask' ? answer : {}) });
    await pg.el('ask').listeners.submit[0]({ preventDefault() {}, target: { q: { value: 'q' } } });
    await pg.settle();
    return String(pg.el('answer').innerHTML);
  };
  const hit = { chunk: { id: 'c1', fileId: 'f1', title: 't', heading: 'h', text: 'A passage.', state: 'shareable' }, spans: [], note: null, score: 1, keywordRank: 1, meaningRank: null, meaning: 0 };
  it('a miss never says "That is not in your notes": with passages it points at them, without any it says no note matched', async () => {
    const withHits = await press({ answer: 'NOT IN MY NOTES', notFound: true, citations: [], hits: [hit], used: [], model: 'g', ms: 1000 });
    expect(withHits).toContain('The on-device answer did not find it. The closest notes are below.');
    expect(withHits).not.toContain('not in your notes');
    const none = await press({ answer: 'NOT IN MY NOTES', notFound: true, citations: [], hits: [], used: [], model: 'g', ms: 1000 });
    expect(none).toContain('No note matched this question.');
    expect(none).not.toMatch(/not in your notes/i);
  });
  it('the full page says the on-device answer can miss', () => {
    expect(renderAsk(view(), 'n')).toContain('It can miss: when it does not find an answer, the closest notes are shown anyway.');
  });
});

describe('answers only is described as what it is: a privacy mode, a small model that often says it does not know, and the more accurate default', () => {
  const research = PRESETS.find(p => p.id === 'research')!;
  const shareView = { grants: [], access: [], mcpUrl: 'http://127.0.0.1:1/mcp', projectDir: '/x', home: '/x', counts: { shareable: 1, privateCount: 0, unreviewed: 0 }, presets: PRESETS, slices: {} } as never;
  it('the research preset is the one that makes answers only (so the words below reach it)', () => {
    expect(research.mode).toBe('answers');
    expect(PRESETS.filter(p => p.mode === 'answers').map(p => p.id)).toEqual(['research']);
  });
  it('the Share page: the radio, the line under a chosen preset and the preview all say it', () => {
    const html = renderShare(shareView, 'n');
    expect(html).toContain('It only gets short answers to its questions, never my notes<span>. This is a privacy mode: a small model on this Mac writes the answers and often says it does not know. Reading with search is more accurate.</span>');
    expect(html).toContain("(p.mode === 'answers' ? ' <b>Privacy mode:</b> the app never gets your notes. As filled in here it gets no written answers either: it asks yes-or-no proof questions, and may ask you to open more areas, which you decide. Written answers need the box \"It may ask questions\" and On-device answers (experimental), both off unless you turn them on; a small model on this Mac writes them and often says it does not know. The default, reading with search, is more accurate.' : '')");
    expect(html).not.toContain('the app gets only short answers');
    // What the words say is what the preset allows: no written answers as filled in (mcp.ts offers `ask` only with allowAnswers).
    expect(research.allowAnswers).toBe(false);
    expect(html).toContain('The small model on this Mac often says it does not know; reading with search is more accurate.');
  });
  it('the preset line is drawn for the research preset only, by the page\'s own script', () => {
    const pg = runPage(renderShare(shareView, 'n'), { path: '/share' });
    const why = pg.el('preset-why');
    const form = pg.el('grant');
    const choose = (id: string) => { form.preset.value = id; for (const f of form.preset.listeners.change ?? []) f({}); };
    choose('research');
    expect(String(why.innerHTML)).toContain('Privacy mode:');
    expect(String(why.innerHTML)).toContain('is more accurate');
    choose('assistant');
    expect(String(why.innerHTML)).not.toContain('Privacy mode:');
  });
  it('the approval page an app\'s owner is sent to: the research radio says it, the first (default) option does not need to', () => {
    const html = renderConsent({ clientName: 'Some app', redirectHost: 'app.example', kind: 'dcr', clientId: 'c', params: {}, presets: PRESETS.filter(p => p.remote), phone: false } as never, 'n');
    const radios = [...html.matchAll(/<label class="check consent-option"><input type="radio" name="preset" value="([^"]+)"[^>]*> <b>[^<]*<\/b>: ([^<]*)<\/label>/g)].map(m => [m[1], m[2]]);
    expect(radios.length).toBeGreaterThan(1);
    const r = radios.find(x => x[0] === 'research');
    if (r) expect(r[1]).toContain('Privacy mode: no answer is written by a small model on this Mac for this app; it asks yes-or-no proof questions and may ask you to open more areas, which you decide. The first option, reading with search, is more accurate.');
    for (const [id, text] of radios) if (id !== 'research') expect(text, id).not.toContain('Privacy mode');
    expect(radios[0][0]).toBe('assistant');
  });
});

describe('the "See it work" demo', () => {
  const html = () => renderDemo({ loaded: true, notes: 22, memoId: null, summary: null, shopsUrl: 'http://127.0.0.1:1', encrypted: false, practice: true }, 'n');
  const show = async (calls: Array<Record<string, unknown>>, mode = 'answers') => {
    const runs = [{ app: 'Health Coach (demo)', role: 'Answers only.', token: 'abcd1234...', calls }];
    const pg = runPage(html(), { path: '/demo', api: p => (p === '/api/demo/apps' ? runs : {}) });
    await pg.handlers.apps(pg.el('x'));
    await pg.settle();
    void mode;
    return String(pg.el('apps').innerHTML);
  };
  it('a refusal to answer is not labelled "answered"; a real answer is; a refused call is "refused"', async () => {
    const out = await show([
      { tool: 'ask', args: {}, ok: true, summary: 'ok', text: 'NOT IN MY NOTES' },
      { tool: 'ask', args: {}, ok: true, summary: 'ok', text: 'Peanuts. [1]' },
      { tool: 'get_context', args: {}, ok: false, summary: 'This connection does not read notes.', text: '' },
    ]);
    expect(out).toMatch(/<code>ask<\/code> <span class="muted">no answer found<\/span> NOT IN MY NOTES/);
    expect(out).toMatch(/<code>ask<\/code> <span class="ok">answered<\/span> Peanuts/);
    expect(out).toMatch(/<code>get_context<\/code> <span class="bad">refused<\/span>/);
    expect(out.match(/<span class="ok">answered<\/span> NOT IN MY NOTES/)).toBeNull();
  });
  it('the terms sentence does not call questions to the on-device model "yes-or-no", and an answers-only app does not "may answers notes"', async () => {
    const offer = { app: 'Health Coach (demo)', mode: 'answers', silos: ['health'], sections: ['note'], sharing: ['personal'], slice: false, answers: true, expires: '2026-12-14T00:00:00Z' };
    const out = await show([{ tool: 'get_offer', args: {}, ok: true, summary: 'ok', text: JSON.stringify({ offer, offer_sha256: 'a'.repeat(64), questions: [] }) }]);
    expect(out).toContain('It may get short answers, never notes, drawn from these areas:');
    expect(out).not.toMatch(/may answers notes/);
    expect(out).toContain('may ask questions that Shrugbit answers on this computer.');
    expect(out).not.toMatch(/may (?:not )?ask yes-or-no questions/);
    expect(out).toContain('Yes-or-no questions you have opened to it: 0.');
  });
  it('a reading app keeps its sentence: it may read notes in these areas', async () => {
    const offer = { app: 'Code Helper (demo)', mode: 'read', silos: ['work'], sections: ['note'], sharing: ['personal'], slice: false, answers: false, expires: '2026-12-14T00:00:00Z' };
    const out = await show([{ tool: 'get_offer', args: {}, ok: true, summary: 'ok', text: JSON.stringify({ offer, offer_sha256: 'a'.repeat(64), questions: [] }) }]);
    expect(out).toMatch(/It may read notes in these areas: work/);
    expect(out).toContain('may not ask questions that Shrugbit answers on this computer.');
  });
});
