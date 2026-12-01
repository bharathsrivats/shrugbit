// The Demo page printed what each app was told about its terms as raw data ("get_offer answered {"offer":{"app":...").
// It now says the same facts as a sentence, in the line and in the opened detail. Other calls print as before.
import { describe, it, expect } from 'vitest';
import { renderDemo } from '../src/ui/demo.js';
import { offerFor } from '../src/connect/mcp.js';
import { runPage } from './helpers/page-vm.js';

const grant = { id: 'g_demo', vendor: 'Code Helper (demo)', mode: 'read', scope: { silos: ['work', 'interests'], kinds: ['note', 'preference'], shares: ['public', 'personal'] }, allowSlice: false, allowAnswers: true, terms: { retentionDays: 30 }, created: '2026-11-14T10:00:00.000Z', expires: '2026-12-14T10:00:00.000Z', revoked: false } as never;

async function run() {
  const { offer, sha256 } = offerFor(grant, true);
  const text = JSON.stringify({ offer, offer_sha256: sha256, questions: [] });
  const runs = [{ app: 'Code Helper (demo)', role: 'A coding app', token: 'abcd1234...', calls: [
    { tool: 'get_offer', args: {}, ok: true, summary: 'ok', text },
    { tool: 'get_context', args: {}, ok: true, summary: 'ok', text: 'Preferred editor: Helix.' },
  ] }];
  const html = renderDemo({ loaded: true, notes: 22, memoId: null, summary: null, shopsUrl: 'http://127.0.0.1:1', encrypted: false, practice: true }, 'n');
  const page = runPage(html, { path: '/demo', api: p => (p === '/api/demo/apps' ? runs : {}) });
  await page.handlers.apps(page.el('x'));
  await page.settle();
  return { out: page.el('apps').innerHTML as string, text, sha256 };
}

describe('the Demo page, what an app was told about its terms', () => {
  it('shows a sentence with the facts, not the raw data', async () => {
    const { out, sha256 } = await run();
    expect(out).not.toContain('{&quot;offer&quot;');
    expect(out).not.toContain('{"offer"');
    expect(out).not.toMatch(/&quot;offer_sha256&quot;|"offer_sha256"/);
    expect(out).toContain('The terms of this connection. App: Code Helper (demo).');
    expect(out).toMatch(/may read notes in these areas: [^.;]*work/);
    expect(out).toContain('It ends 2026-12-14.');
    expect(out).toContain(`Fingerprint of these terms: ${sha256.slice(0, 16)}.`);
    expect(out).toMatch(/get_offer<\/code> <span class="ok">answered<\/span> The terms of this connection/);
  });
  it('other calls print exactly as before', async () => {
    const { out } = await run();
    expect(out).toContain('Preferred editor: Helix.');
  });
});
