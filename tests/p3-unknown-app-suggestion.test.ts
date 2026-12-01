// E2 (2026-11-29): a suggestion whose app is in no list of connections was hidden and never removed, so it stayed on disk unseen for ever.
// Now it is listed with Discard only (its words are not shown and it cannot be kept). A list that cannot be read lists none and removes
// nothing. Made-up home folder and apps.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listProposals, proposeMemory, rejectProposal, approveProposal } from '../src/connect/inbox.js';
import { createGrant } from '../src/connect/grants.js';
import { ensureHome } from '../src/home.js';

const roots: string[] = [];
const fresh = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-p3-unknown-')); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const orphan = { id: 'p_00000000000000cc', grantId: 'g_nobody', vendor: 'Stranger', kind: 'memory', text: 'Stranger words.', created: '2026-11-01T00:00:00.000Z' };

describe('E2: a suggestion of an app in no list', () => {
  it('is listed with no words, cannot be kept, and Discard removes it', () => {
    const root = fresh();
    const h = ensureHome(root);
    const g = createGrant({ vendor: 'Live', kinds: ['memory'], shares: ['personal'], mode: 'read', allowProposals: true }, root).grant;
    proposeMemory(g, { text: 'Live suggests a thing.' }, root);
    fs.writeFileSync(path.join(h.inbox, `${orphan.id}.json`), JSON.stringify(orphan));
    const list = listProposals(root);
    const o = list.find(p => p.id === orphan.id);
    expect(o).toBeDefined();
    expect(o!.damaged).toBe(true);
    expect(o!.text).toBe('');
    expect(JSON.stringify(list)).not.toContain('Stranger words.');
    expect(() => approveProposal(orphan.id, 'personal', root)).toThrow();
    expect(rejectProposal(orphan.id, root)).toBe(true);
    expect(fs.existsSync(path.join(h.inbox, `${orphan.id}.json`))).toBe(false);
  });
  it('a list of apps that cannot be read lists none and removes nothing', () => {
    const root = fresh();
    const h = ensureHome(root);
    fs.writeFileSync(path.join(h.inbox, `${orphan.id}.json`), JSON.stringify(orphan));
    fs.writeFileSync(h.grants, '{oops');
    expect(listProposals(root)).toEqual([]);
    expect(fs.existsSync(path.join(h.inbox, `${orphan.id}.json`))).toBe(true);
  });
});
