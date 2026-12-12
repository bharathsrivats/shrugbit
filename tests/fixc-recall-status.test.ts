// The Recall page said "still connected" for a connection the access rule refuses: one
// whose lane fields are damaged, and one revoked whose revoke was rolled back by copying the connections file back (this
// computer's own list of ended connections still has it). The page must say what the access rule decides.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { KINDS } from '../src/context/doc.js';
import { DEFAULT_SILOS } from '../src/context/silo.js';
import { analyzeFile, analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordUser } from '../src/sentinel/state.js';
import { createGrant, loadGrants, revokeGrant, type Grant } from '../src/connect/grants.js';
import { handleMcp, publicId, resetRateLimits } from '../src/connect/mcp.js';
import { recallView } from '../src/connect/recall.js';
import { renderRecall } from '../src/ui/recall.js';
import { strictOff } from './helpers/strict-off.js';

const LINES = ['Plain line: the market opens at eight.', 'Held line: STATUS-6612 is the shed code.'];
let root = '';
let html = '';
let view: ReturnType<typeof recallView>;
const apps: Record<string, Grant> = {};

beforeAll(async () => {
  root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-recall-status-')));
  const note = addItem({ kind: 'note', title: 'Market', text: LINES.join('\n'), share: 'personal' }, root);
  for (const a of analyzeVault(root)) recordModel(root, a.file.id, a.spans.map(s => ({ key: s.key, silo: 'other' as const, sub: 'misc', flag: 'ok' as const })), { model: 'test-sorter', prompt: 'p' });
  for (const v of ['Damaged app', 'Rolled back app', 'Live app']) apps[v] = createGrant({ vendor: v, kinds: [...KINDS], shares: ['personal'], silos: [...DEFAULT_SILOS] }, root).grant;
  for (const g of Object.values(apps)) {
    resetRateLimits();
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'fetch', arguments: { id: publicId(g, note.id, root) } } }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as { result?: { isError?: boolean } };
    expect(r.result?.isError ?? false).toBe(false);
  }
  const key = analyzeFile(listContext(root).find(x => x.id === note.id)!, root).spans.find(s => s.text === LINES[1])!.key;
  recordUser(root, note.id, key, { hold: true });
  const file = path.join(root, 'grants.json');
  // A revoke, then the connections file copied back from before it.
  const before = fs.readFileSync(file, 'utf8');
  expect(revokeGrant(apps['Rolled back app'].id, root)).toBe(true);
  fs.writeFileSync(file, before);
  // Lane fields damaged: made as several lanes, none left.
  fs.writeFileSync(file, JSON.stringify(loadGrants(root).map(g => (g.id === apps['Damaged app'].id ? { ...g, preset: 'lanes' } : g))));
  view = recallView(root);
  html = renderRecall({ ...view, refs: new Map() }, 'n');
});

/** The words the page puts next to one app's delivery line. */
const lineOf = (app: string) => html.split('<li>').map(l => l.split('</li>')[0]).find(l => l.startsWith(app) && l.includes('opened the note')) ?? '';

describe('Recall says what the access rule decides', () => {
  it('a connection with damaged lane fields: damaged and refused, never "still connected"', () => {
    expect.soft(view.apps.find(a => a.app === 'Damaged app')?.connections[0].status, 'status').toBe('damaged');
    expect.soft(lineOf('Damaged app'), 'page line').toContain('its connection is damaged, so Shrugbit refuses it');
    expect.soft(lineOf('Damaged app'), 'page line').not.toContain('still connected');
  });
  it('a revoke rolled back by copying the connections file: disconnected, never "still connected"', () => {
    expect.soft(view.apps.find(a => a.app === 'Rolled back app')?.connections[0].status, 'status').toBe('revoked');
    expect.soft(lineOf('Rolled back app'), 'page line').toContain('disconnected on a date Shrugbit did not record');
    expect.soft(lineOf('Rolled back app'), 'page line').not.toContain('still connected');
  });
  it('a live one still reads "still connected"', () => {
    expect(lineOf('Live app')).toContain('still connected');
  });
  it('this computer\'s list of ended connections cannot be read: "refused", never "disconnected", and no draft says "I have since disconnected it"', () => {
    const saved = process.env.SHRUGBIT_REVOKED_FILE;
    const dir = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-unreadable-list-')));
    process.env.SHRUGBIT_REVOKED_FILE = dir; // a folder where the file should be: there, and cannot be read
    try {
      const v = recallView(root);
      const page = renderRecall({ ...v, refs: new Map() }, 'n');
      const live = v.apps.find(a => a.app === 'Live app');
      expect.soft(live?.connections[0].status, 'status').toBe('refused');
      expect.soft(page.split('<li>').map(l => l.split('</li>')[0]).find(l => l.startsWith('Live app') && l.includes('opened the note')), 'page line').toContain("refused: this computer's list of ended connections cannot be read");
      expect.soft(live?.draft.text, 'a draft is shown').toBeTruthy();
      expect.soft(live?.draft.text ?? '', 'draft').not.toContain('I have since disconnected it');
    } finally { process.env.SHRUGBIT_REVOKED_FILE = saved; fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
