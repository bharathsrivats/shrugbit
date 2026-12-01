// An empty question says so instead of doing nothing (outside review 2026-11-27, bug 5).
import { describe, it, expect } from 'vitest';
import { renderAsk, type AskView } from '../src/ui/ask.js';
import { runPage } from './helpers/page-vm.js';

const view = (): AskView => ({ reachable: true, endpointUrl: 'http://127.0.0.1:11434', endpointLocal: true, embedModel: 'm', notesModel: 'g', installed: [], loaded: [], chunks: 9, noted: 0, files: 9, lastRun: null, running: false, sampleLoaded: false, practice: false, sensitive: [] });
describe('Ask with nothing typed', () => {
  it('shows a plain line and makes no request', async () => {
    const calls: string[] = [];
    const pg = runPage(renderAsk(view(), 'n0nce'), { api: p => { calls.push(p); return {}; } });
    await pg.el('ask').listeners.submit[0]({ preventDefault() {}, target: { q: { value: '   ' } } });
    await pg.settle();
    expect(String(pg.el('answer').innerHTML)).toContain('Type a question first');
    expect(calls).toEqual([]);
  });
});
