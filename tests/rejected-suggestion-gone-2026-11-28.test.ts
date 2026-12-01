// Audit G2-5 (2026-11-28): a rejected app suggestion kept its text in the Trash for ever, and Recall and SECURITY spoke of a
// note "deleted for good", which the product never does (it only moves notes to the Trash; only the person empties it).
// Each cell fails on the code before (a460c7b).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGrant } from '../src/connect/grants.js';
import { approveProposal, listProposals, proposeMemory, rejectProposal } from '../src/connect/inbox.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-reject-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const REPO = path.resolve(__dirname, '..');

const filesHolding = (dir: string, needle: string): string[] => {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...filesHolding(f, needle));
    else if (fs.readFileSync(f).includes(needle)) out.push(f);
  }
  return out;
};

describe('a rejected app suggestion', () => {
  it('leaves no file anywhere in the vault with its text', () => {
    const { grant } = createGrant({ vendor: 'MadeUpApp', kinds: ['note', 'about'], shares: ['personal'], allowProposals: true }, root);
    const text = 'Zanzibar-canary-suggestion-4471 is what the app wanted to remember.';
    const prop = proposeMemory(grant, { text, kind: 'note' }, root);
    expect(filesHolding(root, 'Zanzibar-canary-suggestion-4471').length).toBeGreaterThan(0);
    expect(rejectProposal(prop.id, root)).toBe(true);
    expect(listProposals(root).some(p => p.id === prop.id)).toBe(false);
    expect(filesHolding(root, 'Zanzibar-canary-suggestion-4471')).toEqual([]);
    // A second reject finds nothing.
    expect(rejectProposal(prop.id, root)).toBe(false);
  });
  it('an approved one is still a note of the person\'s, and the approval still works', () => {
    const { grant } = createGrant({ vendor: 'OtherApp', kinds: ['note', 'about'], shares: ['personal'], allowProposals: true }, root);
    const prop = proposeMemory(grant, { text: 'Approved-canary-note-9921 wanted by the person.', kind: 'note' }, root);
    const cf = approveProposal(prop.id, 'personal', root);
    expect(cf.body).toContain('Approved-canary-note-9921');
  });
});

describe('the words about deleting', () => {
  const recall = fs.readFileSync(path.join(REPO, 'src', 'ui', 'recall.ts'), 'utf8');
  const security = fs.readFileSync(path.join(REPO, 'docs', 'SECURITY.md'), 'utf8');
  it('Recall and SECURITY do not claim a note is deleted for good; they say Trash, emptied in Finder', () => {
    expect(recall).not.toMatch(/deleted for good/);
    expect(security).not.toMatch(/deleted for good/);
    expect(recall).toMatch(/emptied from the Trash in Finder/);
    expect(security).toMatch(/only moves a note to the Trash, and only the person empties it/);
  });
  it('the behaviour behind the words: no source file permanently removes a note from the Trash', () => {
    const vault = fs.readFileSync(path.join(REPO, 'src', 'context', 'vault.ts'), 'utf8');
    expect(vault).not.toMatch(/remove\([^)]*trash|rmSync\([^)]*trash/i);
  });
});
