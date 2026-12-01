// Three small findings of the review of 2026-11-29: a refused save of a decision answered "internal error" on two pages (and kept the new
// tag); accepting a caretaker suggestion of an unknown kind marked it done with nothing changed; forgetting a workspace whose port was
// text made the list read as damaged. Made-up data, loopback only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { snapshotVault } from '../src/understand/retrieve.js';
import { listTags } from '../src/context/tags.js';
import { loadState, recordUser, sentinelPaths } from '../src/sentinel/state.js';
import { createWorkspace, findWorkspace, forgetWorkspace, listWorkspaces } from '../src/workspaces.js';
import { addItem } from '../src/context/vault.js';
import * as ct from '../src/connect/caretaker.js';
import { cleanup, hosted, req, signIn, tempDir } from './helpers/fix-hosted.js';

const kid = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' });
afterAll(() => { kid.kill(); cleanup(); });

it('/api/span/set clear and /api/tags/create answer 409 in words when the save is refused, and no tag stays', async () => {
  const { root, port } = await hosted('p2x409');
  const { cookie } = await signIn(port);
  const a = snapshotVault(root).analyses[0];
  const span = { fileId: a.file.id, key: a.spans[0].key };
  recordUser(root, span.fileId, span.key, { hold: true });
  const before = JSON.stringify(loadState(root).state.user);
  const tags = listTags(root).map(t => t.id);
  const lock = `${sentinelPaths(root).state}.lock`;
  fs.writeFileSync(lock, `${kid.pid}:0123456789abcdef`);
  const clear = await req(port, 'POST', '/api/span/set', { cookie, body: { ...span, clear: true } });
  expect([clear.status, clear.text]).toEqual([409, expect.stringMatching(/being saved by another Shrugbit process/)]);
  fs.rmSync(lock);
  expect(JSON.stringify(loadState(root).state.user)).toBe(before);
  addItem({ kind: 'note', text: 'The tall ladder stands behind the shed.', share: 'public' }, root);
  const free = snapshotVault(root).analyses.find(x => x.spans.some(s => s.text.includes('ladder')))!;
  fs.writeFileSync(lock, `${kid.pid}:0123456789abcdef`);
  const made = await req(port, 'POST', '/api/tags/create', { cookie, body: { name: 'Garden things', confirmed: [{ fileId: free.file.id, key: free.spans.find(s => s.text.includes('ladder'))!.key }] } });
  fs.rmSync(lock);
  expect([made.status, made.text]).toEqual([409, expect.stringMatching(/being saved by another Shrugbit process/)]);
  expect(listTags(root).some(t => t.name === 'Garden things')).toBe(false);
  expect(tags.every(id => listTags(root).some(t => t.id === id))).toBe(true);
}, 60_000);

it('accepting a caretaker suggestion of an unknown kind is refused and it stays open', () => {
  const root = tempDir('p2xkind');
  addItem({ kind: 'note', text: 'CLEAN-4471 the tall ladder stands behind the shed.', share: 'public' }, root);
  ct.setCaretaker(true, root);
  const { grant } = ct.createCaretaker({ vendor: 'My agent', days: null }, root);
  const id = ct.caretakerList(grant, root).sentences[0].id;
  ct.caretakerDecide(grant, id, { share_after_all: true }, root);
  const file = path.join(root, 'caretaker-record.json');
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  rec.suggestions[0].change = { kind: 'made-up-later-kind' };
  fs.writeFileSync(file, JSON.stringify(rec));
  const w = ct.waitingSuggestions(root)[0];
  expect(w.code).not.toBeNull();
  expect(ct.answerSuggestion(w.id, true, root, new Date(), w.code!)).toMatchObject({ ok: false });
  expect(ct.readRecord(root).suggestions[0].done).toBeUndefined();
  expect(ct.answerSuggestion(w.id, false, root), 'it can still be dismissed').toEqual({ ok: true });
});

describe('forgetting a workspace whose port was edited by hand', () => {
  it.each([['text', '3480'], ['missing', undefined], ['not whole', 3480.5]])('%s: it leaves the list, and the list still reads', (_n, port) => {
    const base = tempDir('p2xws');
    const env = { ...process.env, SHRUGBIT_WORKSPACES_FILE: path.join(base, 'w.json'), SHRUGBIT_WORKSPACES_DIR: path.join(base, 'spaces'), SHRUGBIT_HOME: path.join(base, 'personal') };
    createWorkspace('One', {}, env);
    const two = createWorkspace('Two', {}, env);
    const r = JSON.parse(fs.readFileSync(env.SHRUGBIT_WORKSPACES_FILE, 'utf8'));
    r.workspaces[0].port = port;
    fs.writeFileSync(env.SHRUGBIT_WORKSPACES_FILE, JSON.stringify(r));
    forgetWorkspace('One', env);
    expect(listWorkspaces(env).map(w => w.name)).toEqual(['Personal', 'Two']);
    forgetWorkspace('Two', env);
    expect(findWorkspace('Two', env)).toBeFalsy();
    expect(JSON.parse(fs.readFileSync(env.SHRUGBIT_WORKSPACES_FILE, 'utf8')).retired).toEqual([two.port]);
  });
});
