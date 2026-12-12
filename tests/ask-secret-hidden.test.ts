// "What it read" on the Ask page printed a sentence that looks like a password in clear, while the Notes page shows it as dots and
// says it is never shared. A passage is made only of sentences of one kind (src/understand/chunk.ts), so a passage marked secret
// is shown as the same dots and the same label; every other passage is shown as before.
import { describe, it, expect } from 'vitest';
import { renderAsk } from '../src/ui/ask.js';
import { runPage } from './helpers/page-vm.js';

const view = { reachable: true, endpointUrl: 'http://127.0.0.1:11434', endpointLocal: true, embedModel: 'e', notesModel: 'n', installed: [], loaded: [], chunks: 2, noted: 0, files: 2, lastRun: null, running: false, sampleLoaded: false, practice: true, sensitive: [] };
const hit = (text: string, state: string, heading: string) => ({ chunk: { heading, text, state }, keywordRank: 1, meaningRank: 0, note: null });

async function ask(hits: unknown[]) {
  const page = runPage(renderAsk(view, 'n'), { path: '/ask', api: p => (p === '/api/ask' ? { answer: 'Done.', citations: [], notFound: false, model: 'n', ms: 100, hits } : {}) });
  await page.el('ask').listeners.submit[0]({ preventDefault() {}, target: { q: { value: 'what is my password' } } });
  await page.settle();
  return page.el('answer').innerHTML as string;
}

describe('Ask page, what it read', () => {
  it('a passage of secret sentences is shown as dots with the same label as the Notes page; the password text is not on the page', async () => {
    const out = await ask([hit('My password is hunter2horse.', 'secret', 'Logins')]);
    expect(out).not.toContain('hunter2horse');
    expect(out).toContain('secret: never shared');
    expect(out).toContain('••••••••');
  });
  it('an ordinary passage is shown in full, next to a masked one', async () => {
    const out = await ask([hit('Preferred editor: Helix.', 'shareable', 'Tools'), hit('My password is hunter2horse.', 'secret', 'Logins')]);
    expect(out).toContain('Preferred editor: Helix.');
    expect(out).not.toContain('hunter2horse');
  });
});
