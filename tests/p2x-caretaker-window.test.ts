// The two-process window between a caretaker's hold and the person's decision (2026-11-29). Each looked at the decisions, then saved
// under the lock without looking again, so a save by another process in between was written over. Here another process is a save made
// at the very moment the lock on the decisions file is asked for. Made-up data, temp vaults, no network.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const gate = vi.hoisted(() => ({ other: null as null | (() => void) }));
vi.mock('../src/sentinel/chain.js', async orig => {
  const real = await orig<typeof import('../src/sentinel/chain.js')>();
  return { ...real, withFileLock: ((lock: string, fn: () => unknown, busy?: string) => {
    if (gate.other && lock.endsWith('state.json.lock')) { const f = gate.other; gate.other = null; f(); }
    return real.withFileLock(lock, fn, busy);
  }) as typeof real.withFileLock };
});
import { addItem } from '../src/context/vault.js';
import { loadState, recordUser, sentinelPaths } from '../src/sentinel/state.js';
import { snapshotVault } from '../src/understand/retrieve.js';
import * as ct from '../src/connect/caretaker.js';

const dirs: string[] = [];
afterEach(() => { gate.other = null; for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
function vault() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-p2x-ct-')); dirs.push(root);
  addItem({ kind: 'note', text: 'CLEAN-4471 the tall ladder stands behind the shed.', share: 'public' }, root);
  const a = snapshotVault(root).analyses[0];
  ct.setCaretaker(true, root);
  const { grant } = ct.createCaretaker({ vendor: 'My agent', days: null }, root);
  // The decisions file is there already, as in any vault in use.
  recordUser(root, 'another-note', 'another-key', { silo: 'work', sub: 'projects' });
  const line = ct.caretakerList(grant, root).sentences.find(s => s.text.includes('CLEAN-4471'))!;
  const key = a.spans.find(s => s.text.includes('CLEAN-4471'))!.key;
  expect(sentinelPaths(root).state.endsWith('state.json')).toBe(true);
  return { root, grant, id: line.id, fileId: a.file.id, key, user: () => loadState(root).state.user[key] };
}

describe('a caretaker hold and the person\'s decision never overwrite each other', () => {
  it('the person files the sentence while the hold is being saved: theirs stands, and the caretaker\'s list names no change', () => {
    const v = vault();
    gate.other = () => recordUser(v.root, v.fileId, v.key, { silo: 'work', sub: 'projects' });
    const r = ct.caretakerDecide(v.grant, v.id, { keep_private: true }, v.root);
    expect(gate.other).toBeNull();
    expect(r).toEqual({ applied: false, refused: 'the person changed this sentence just now; nothing was changed' });
    expect(v.user()).toMatchObject({ silo: 'work', sub: 'projects' });
    expect(v.user()!.hold).toBeUndefined();
    expect(ct.readRecord(v.root).changes).toEqual([]);
  });

  it('the caretaker holds the sentence while the person\'s filing is being saved: the hold stands and the person is told', () => {
    const v = vault();
    gate.other = () => { expect(ct.caretakerDecide(v.grant, v.id, { keep_private: true }, v.root)).toMatchObject({ applied: true }); };
    expect(() => recordUser(v.root, v.fileId, v.key, { silo: 'work', sub: 'projects' })).toThrow(/Nothing was changed/);
    expect(v.user()!.hold).toBe(true);
    recordUser(v.root, v.fileId, v.key, { silo: 'work', sub: 'projects' });
    expect(v.user(), 'tried again, the person decides').toMatchObject({ silo: 'work' });
    expect(v.user()!.hold).toBeUndefined();
  });

  it('the person keeps it private while an Undo is being saved: it stays private', () => {
    const v = vault();
    const r = ct.caretakerDecide(v.grant, v.id, { keep_private: true }, v.root);
    if (!r.applied) throw new Error('not applied');
    gate.other = () => recordUser(v.root, v.fileId, v.key, { hold: true }, new Date(Date.now() + 5_000));
    expect(ct.undoCaretakerChange(r.change.id, v.root)).toEqual({ ok: false, why: 'you changed this sentence since; nothing was undone' });
    expect(v.user()!.hold).toBe(true);
    expect(ct.readRecord(v.root).changes[0].undone).toBeUndefined();
  });

  it('with no save in between, hold and Undo work as before', () => {
    const v = vault();
    const r = ct.caretakerDecide(v.grant, v.id, { keep_private: true }, v.root);
    if (!r.applied) throw new Error('not applied');
    expect(v.user()!.hold).toBe(true);
    expect(ct.undoCaretakerChange(r.change.id, v.root)).toEqual({ ok: true });
    expect(v.user()).toBeUndefined();
  });
});
