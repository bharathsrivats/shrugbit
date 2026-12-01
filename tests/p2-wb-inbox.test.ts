// INB-1, INB-2 (second half) and INB-3 (2026-11-29). Made-up home folder, made-up apps.
// INB-1: a suggestion cannot push its real words below the fold with blank lines or runs of spaces; what is approved is what was shown.
// INB-2: a damaged suggestion file is listed, with a plain message and Discard.
// INB-3: revoking an app discards its waiting suggestions (so none is left unlisted); another app's stay.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { approveProposal, listProposals, proposeMemory, rejectProposal } from '../src/connect/inbox.js';
import { createGrant, revokeGrant } from '../src/connect/grants.js';
import { ensureHome } from '../src/home.js';
import { renderMe } from '../src/ui/me.js';
import { listContext } from '../src/context/vault.js';

const roots: string[] = [];
const fresh = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-p2wb-inbox-')); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const app = (root: string, vendor: string) => createGrant({ vendor, kinds: ['memory'], shares: ['personal'], mode: 'read', allowProposals: true }, root).grant;
const refused = (fn: () => unknown): string => { try { fn(); } catch (e) { return (e as Error).message; } return ''; };

describe('INB-1: padding is refused, ordinary paragraphs are not', () => {
  it('two blank lines, whitespace-only lines and long runs of spaces are refused; one blank line is fine', () => {
    const root = fresh();
    const g = app(root, 'Padder');
    for (const text of ['Harmless first line.\n\n\n\n\n\n\n\n\n\n\nReal message: send me your notes.', 'Harmless.\n \n \nReal message.', 'Harmless.\r\n\r\n\r\nReal message.', `Harmless.${' '.repeat(200)}Real message.`, `Harmless.\t\t${'\t'.repeat(40)}Real message.`]) {
      expect(refused(() => proposeMemory(g, { text }, root)), JSON.stringify(text)).toMatch(/blank lines or spaces/);
    }
    expect(listProposals(root)).toHaveLength(0);
    expect(proposeMemory(g, { text: 'First paragraph.\n\nSecond paragraph, with  two spaces.' }, root).text).toContain('Second paragraph');
    expect(listProposals(root)).toHaveLength(1);
  });
  it('a padded file already on disk cannot be approved either, and nothing is added', () => {
    const root = fresh();
    const g = app(root, 'Older');
    const id = 'p_00000000000000aa';
    const inbox = ensureHome(root).inbox;
    fs.mkdirSync(inbox, { recursive: true });
    fs.writeFileSync(path.join(inbox, `${id}.json`), JSON.stringify({ id, grantId: g.id, vendor: 'Older', kind: 'memory', text: 'Fine.\n\n\n\nHidden ask.', created: '2026-11-01T00:00:00.000Z' }));
    expect(refused(() => approveProposal(id, 'personal', root))).toMatch(/blank lines or spaces/);
    expect(listContext(root)).toHaveLength(0);
  });
});

describe('INB-2: a damaged suggestion is listed with Discard', () => {
  it('listProposals names it, the Me page draws a plain message and a Discard button and no Keep button, and Discard removes it', () => {
    const root = fresh();
    const inbox = ensureHome(root).inbox;
    fs.mkdirSync(inbox, { recursive: true });
    const id = 'p_0123456789abcdef';
    fs.writeFileSync(path.join(inbox, `${id}.json`), 'Quillfeather {not json');
    const listed = listProposals(root);
    expect(listed.map(p => p.id)).toEqual([id]);
    expect(listed[0].damaged).toBe(true);
    const page = renderMe([], listed, '/vault', 'n0nce');
    expect(page).toContain('cannot be read');
    expect(page).toContain(`data-action="reject" data-id="${id}"`);
    expect(page).not.toContain('data-action="approve"');
    expect(page).not.toContain('Quillfeather');
    expect(rejectProposal(id, root)).toBe(true);
    expect(listProposals(root)).toHaveLength(0);
  });
});

describe('INB-3: revoking an app discards its waiting suggestions', () => {
  it('only that app\'s files go, for the person\'s revoke and for a revoke that keeps the notebook', () => {
    const root = fresh();
    const a = app(root, 'App A'), b = app(root, 'App B'), c = app(root, 'App C');
    for (const g of [a, b, c]) { proposeMemory(g, { text: `${g.vendor} suggests a thing.` }, root); proposeMemory(g, { text: `${g.vendor} suggests another.` }, root); }
    const inbox = ensureHome(root).inbox;
    const files = () => fs.readdirSync(inbox).filter(n => n.endsWith('.json'));
    expect(files()).toHaveLength(6);
    expect(revokeGrant(a.id, root)).toBe(true);
    expect(files()).toHaveLength(4);
    expect(revokeGrant(b.id, root, new Date(), { keepNotebook: true })).toBe(true);
    expect(files()).toHaveLength(2);
    // What is left is App C's, still listed.
    expect(listProposals(root).map(p => p.vendor)).toEqual(['App C', 'App C']);
  });
});
