// IMP-FIRSTQ (2026-11-21): with the question box empty, the Ask page offers up to three questions built from the person's own everyday
// areas that hold filed lines. Built from area names and counts only: never a locked area, never the person's text, nothing for an empty
// vault. One click fills the box; it does not send.
import { describe, it, expect } from 'vitest';
import { renderAsk, suggestedQuestions, type AskView } from '../src/ui/ask.js';
import { runPage } from './helpers/page-vm.js';

const view = (o: Partial<AskView> = {}): AskView => ({ reachable: true, endpointUrl: 'http://127.0.0.1:11434', endpointLocal: true, embedModel: 'm', notesModel: 'g', installed: [], loaded: [], chunks: 9, noted: 0, files: 9, lastRun: null, running: false, sampleLoaded: false, practice: false, sensitive: [], ...o });
const buttons = (html: string) => [...html.matchAll(/<button type="button" class="link" data-action="starter" data-q="([^"]*)">([^<]*)<\/button>/g)].map(m => m[2]);

describe('suggested first questions', () => {
  it('offers the fullest everyday areas first, at most three', () => {
    const qs = suggestedQuestions([{ silo: 'interests', count: 2 }, { silo: 'work', count: 9 }, { silo: 'family', count: 5 }, { silo: 'learning', count: 4 }, { silo: 'style', count: 1 }]);
    expect(qs).toEqual(['What do I do at work?', 'Who is in my family?', 'What am I learning?']);
  });
  it('never offers a locked area, "other", an unknown name, or an empty area', () => {
    const qs = suggestedQuestions([{ silo: 'health', count: 50 }, { silo: 'money', count: 40 }, { silo: 'identity', count: 30 }, { silo: 'beliefs', count: 20 }, { silo: 'other', count: 10 }, { silo: 'toString', count: 9 }, { silo: '__proto__', count: 9 }, { silo: 'work', count: 0 }, { silo: 'style', count: Number.NaN }]);
    expect(qs).toEqual([]);
  });
  it('offers nothing when the vault is empty, locked or the list is missing', () => {
    expect(suggestedQuestions(undefined)).toEqual([]);
    expect(suggestedQuestions([])).toEqual([]);
  });
  it('draws the questions on the page as buttons, and none when there is nothing to offer', () => {
    expect(buttons(renderAsk(view({ areas: [{ silo: 'work', count: 3 }, { silo: 'shopping', count: 1 }] }), 'n'))).toEqual(['What do I do at work?', 'What do I plan to buy?']);
    expect(renderAsk(view({ areas: [] }), 'n')).not.toContain('id="starters"');
    expect(renderAsk(view(), 'n')).not.toContain('id="starters"');
  });
  it('the page carries no text from the notes: only the fixed sentences, whatever the areas hold', () => {
    const html = renderAsk(view({ areas: [{ silo: 'work', count: 3, text: 'SECRET-PLAN-77' } as never] }), 'n');
    expect(html).not.toContain('SECRET-PLAN-77');
  });
  it('a click fills the box and does not send the question', async () => {
    const html = renderAsk(view({ areas: [{ silo: 'work', count: 3 }] }), 'n0nce');
    const pg = runPage(html, { api: () => ({}) });
    const box = pg.el('ask-q');
    pg.handlers.starter({ dataset: { q: 'What do I do at work?' } });
    expect(box.value).toBe('What do I do at work?');
    await pg.settle();
    expect(pg.calls.filter(c => c.path === '/api/ask')).toEqual([]);
  });
});
