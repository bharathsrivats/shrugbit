// INB-1 (2026-11-29, second pass): filler lines cannot push an app's words out of view, and the page shows the whole suggestion with its
// line count above and Keep after its end. Made-up home folder and apps.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { approveProposal, listProposals, proposeMemory } from '../src/connect/inbox.js';
import { createGrant } from '../src/connect/grants.js';
import { ensureHome } from '../src/home.js';
import { renderMe } from '../src/ui/me.js';
import { listContext } from '../src/context/vault.js';

const roots: string[] = [];
const fresh = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-p2x-filler-')); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const app = (root: string) => createGrant({ vendor: 'Made-up app', kinds: ['memory'], shares: ['personal'], mode: 'read', allowProposals: true }, root).grant;
const refused = (fn: () => unknown): string => { try { fn(); } catch (e) { return (e as Error).message; } return ''; };

describe('INB-1: filler lines', () => {
  const bad: Record<string, string> = {
    dots: `Fine.\n${'.\n'.repeat(40)}Hidden ask.`,
    'dots with a blank line between': `Fine.\n\n${'.\n\n'.repeat(40)}Hidden ask.`,
    'musical mark that may draw as blank': `Fine.\n${'\u{1D159}\n'.repeat(20)}Hidden ask.`,
    'mixed marks': `Fine.\n.\n-\n*\n~\n_\nHidden ask.`,
    'the same line': `Fine.\n${'ok\n'.repeat(40)}Hidden ask.`,
    'the same line dressed differently': `Fine.\nok.\n- OK\n\n* ok!\nHidden ask.`,
    'two lines taking turns': `Fine.\n${'ok\nyes\n'.repeat(20)}Hidden ask.`,
    'one long line of dots': `Fine. ${'. '.repeat(200)}Hidden ask.`,
  };
  for (const [name, text] of Object.entries(bad)) it(`${name}: refused when sent, and when an older file holding it is kept`, () => {
    const root = fresh();
    const g = app(root);
    expect(refused(() => proposeMemory(g, { text }, root))).toMatch(/filler/);
    expect(listProposals(root)).toHaveLength(0);
    const id = 'p_00000000000000ab';
    fs.writeFileSync(path.join(ensureHome(root).inbox, `${id}.json`), JSON.stringify({ id, grantId: g.id, vendor: 'Made-up app', kind: 'memory', text, created: '2026-11-01T00:00:00.000Z' }));
    expect(refused(() => approveProposal(id, 'personal', root))).toMatch(/filler/);
    expect(listContext(root)).toHaveLength(0);
  });
  it('ordinary writing passes: a rule between paragraphs, a list, a line said twice, other scripts', () => {
    const root = fresh();
    const g = app(root);
    for (const text of ['One.\n\n---\n\nTwo.', '- tea\n- coffee\n- water', 'Yes.\nYes.\nNo.', 'मुझे चाय पसंद है।\nहाँ।', '私はお茶が好きです。', 'I like tea \u{1F375}\u{1F375}\u{1F375}']) expect(refused(() => proposeMemory(g, { text }, root)), text).toBe('');
  });
  it('the page: line count above, every word of a many-line suggestion, then the Keep buttons; nothing clips it', () => {
    const root = fresh();
    const g = app(root);
    const lines = Array.from({ length: 60 }, (_, i) => `made-up line ${i}`);
    proposeMemory(g, { text: lines.join('\n') }, root);
    const page = renderMe([], listProposals(root), '/vault', 'n0nce');
    const at = (s: string) => { const i = page.indexOf(s); expect(i, s).toBeGreaterThan(-1); return i; };
    expect(at('60 lines. Read to the end')).toBeLessThan(at('made-up line 0'));
    expect(at('made-up line 59')).toBeLessThan(at('data-action="approve"'));
    expect(page).toContain('.proposal .v-full { max-height: none; overflow: visible; }');
  });
});
