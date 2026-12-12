// The Recall page ("Private now, but these apps got it first") dropped a delivery as soon as the note
// was moved to Trash or the line was edited out of it, so a person who removed a line because it should never have left was told
// nothing had. The person must still see what went to which app and when; the page must not show the removed words again.
// Deliveries go through the real app handler; the page is read through the real server route.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem, listContext, trashItem } from '../src/context/vault.js';
import { KINDS } from '../src/context/doc.js';
import { DEFAULT_SILOS } from '../src/context/silo.js';
import { analyzeFile, analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordUser } from '../src/sentinel/state.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, publicId, resetRateLimits } from '../src/connect/mcp.js';
import { recallView } from '../src/connect/recall.js';
import { createUiServer } from '../src/server.js';
import { letBrowserIn, ownOriginOf } from './helpers/own-host-open.js';
import { freePort } from './helpers/ports.js';
import { strictOff } from './helpers/strict-off.js';

const TRASHED = ['Trashed line one: the allotment plot number is twelve.', 'Trashed line two: QUARRY-5521 is the gate word.'];
// 2026-12-08 (control 302): "MARSH-8840 is the locker code." is now held as a code written before its word, so it never left and
// Recall could not list it; the line names the locker another way and still leaves.
const EDITED = ['Kept line: the bus leaves at nine.', 'Edited out line: MARSH-8840 is painted on the locker door.'];

let root = '';
let server: http.Server | null = null;
let page = async (): Promise<string> => '';
let helper: Grant;
afterAll(() => { server?.close(); });

beforeAll(async () => {
  root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-recall-removed-')));
  const trashed = addItem({ kind: 'note', title: 'Allotment gate', text: TRASHED.join('\n'), share: 'personal' }, root);
  const edited = addItem({ kind: 'note', title: 'Bus and locker', text: EDITED.join('\n'), share: 'personal' }, root);
  for (const a of analyzeVault(root)) recordModel(root, a.file.id, a.spans.map(s => ({ key: s.key, silo: 'other' as const, sub: 'misc', flag: 'ok' as const })), { model: 'test-sorter', prompt: 'p' });
  helper = createGrant({ vendor: 'Pocket Helper', kinds: [...KINDS], shares: ['personal'], silos: [...DEFAULT_SILOS] }, root).grant;
  resetRateLimits();
  for (const f of [trashed, edited]) {
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'fetch', arguments: { id: publicId(helper, f.id, root) } } }, { root, grant: loadGrants(root).find(x => x.id === helper.id)!, surface: 'mcp-stdio' }) as { result?: { isError?: boolean } };
    expect(r.result?.isError ?? false).toBe(false);
  }
  // After it left, the person keeps both lines private: Recall lists them.
  const keyOf = (id: string, text: string) => analyzeFile(listContext(root).find(x => x.id === id)!, root).spans.find(s => s.text === text)!.key;
  recordUser(root, trashed.id, keyOf(trashed.id, TRASHED[1]), { hold: true });
  recordUser(root, edited.id, keyOf(edited.id, EDITED[1]), { hold: true });
  const before = recallView(root);
  expect(before.notes.map(n => n.lines.length).sort()).toEqual([1, 1]);
  // Then the person removes them: one note to the Trash, one line edited out in their own editor.
  expect(trashItem(trashed.id, root)).toBe(true);
  const file = path.join(root, 'context', edited.file);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(`${EDITED[1]}`, ''));
  expect(listContext(root).find(x => x.id === edited.id)!.body).not.toContain('MARSH');

  const port = await freePort();
  server = createUiServer({ port, mcpPort: port + 1, root, localAuth: true });
  await new Promise<void>(r => server!.listen(port, '127.0.0.1', () => r()));
  const origin = ownOriginOf(root, port);
  const cookie = await letBrowserIn(port, root, '/'); // own host only; plain localhost gets no cookie
  page = async () => { const r = await fetch(`${origin}/recall`, { headers: { Cookie: cookie }, redirect: 'manual' }); expect(r.status).toBe(200); return r.text(); };
});

describe('Recall keeps a delivery after the note is trashed or the line edited out', () => {
  it('a note moved to Trash: its delivery is still listed, by app and time, without the note\'s words or title', async () => {
    const v = recallView(root);
    const gone = v.notes.filter(n => n.gone === 'trash');
    expect.soft(gone.length, 'trashed note listed').toBe(1);
    expect.soft(gone[0]?.lines[0]?.deliveries.map(d => d.app), 'who received it').toEqual(['Pocket Helper']);
    expect.soft(v.apps.map(a => a.app), 'a request to Pocket Helper').toContain('Pocket Helper');
    // Everything the view holds, the ids included: a note's id is made from its title, so a trashed one gets an opaque id.
    const text = JSON.stringify(v);
    expect.soft(gone[0]?.noteId, 'opaque id').toMatch(/^trashed-\d+$/);
    for (const w of ['QUARRY', 'allotment', 'Allotment gate']) expect.soft(text, `view holds "${w}"`).not.toContain(w);
  });

  it('a line edited out: the delivery is still counted, by app and time, without the line\'s words', async () => {
    const v = recallView(root);
    const helperRemoved = v.removed.find(r => r.app === 'Pocket Helper');
    expect.soft(helperRemoved?.lines, 'lines no longer in the notes').toBeGreaterThanOrEqual(1);
    expect.soft(helperRemoved?.deliveries, 'deliveries').toBeGreaterThanOrEqual(1);
    expect.soft(JSON.stringify(v), 'view holds the edited-out words').not.toContain('MARSH');
  });

  it('the page says both, and holds none of the removed words', async () => {
    const html = await page();
    expect.soft(html, 'nothing-to-recall line').not.toContain('Nothing to recall');
    expect.soft(html, 'trashed note named as such').toContain('A note you moved to Trash');
    expect.soft(html, 'removed lines section').toContain('No longer in your notes');
    for (const w of ['QUARRY', 'MARSH', 'allotment', 'Allotment gate']) expect.soft(html, `page holds "${w}"`).not.toContain(w);
  });
});
