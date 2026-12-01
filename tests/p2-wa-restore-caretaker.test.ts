/**
 * CARE-2b (2026-11-29): a restore wrote the backup's caretaker switch and record as they were, so a caretaker the person had turned off
 * since came back on, and a change already undone or a suggestion already answered came back open. Now the stricter of both.
 */
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planStrictRestore } from '../src/vault/restore-strict.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { caretakerDecide, caretakerList, caretakerOn, createCaretaker, readRecord, setCaretaker, undoCaretakerChange } from '../src/connect/caretaker.js';
import { forgetDecisions, recordUser } from '../src/sentinel/state.js';
import { snapshotVault } from '../src/understand/retrieve.js';
import { addItem } from '../src/context/vault.js';
import { createTag, deleteTag } from '../src/context/tags.js';
import { forgetRoot, registerRoot } from '../src/secure/vault-fs.js';

const AT = '2026-11-29T00:00:00.000Z';
const ON = `{"on":true,"at":"${AT}"}\n`;
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `sb-p2wa-care-${tag}-`)); dirs.push(d); return d; };
const cur = (files: Record<string, string>) => { const d = tmp('cur'); fs.mkdirSync(path.join(d, 'context')); for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(d, n), t); return d; };
const plan = (backup: Record<string, string>, current: string | null, mode: 'compared' | 'none' | 'locked') => planStrictRestore(new Map(Object.entries(backup).map(([n, t]) => [n, Buffer.from(t)])), current, mode, AT, false);
/** What the app reads from the planned files, written into a folder. */
const written = (p: ReturnType<typeof plan>) => { const d = tmp('to'); for (const n of ['caretaker.json', 'caretaker-record.json']) if (p.files.has(n)) fs.writeFileSync(path.join(d, n), p.files.get(n)!); return d; };
const change = (id: string, extra = {}) => ({ id, at: AT, grantId: 'g', vendor: 'Made-up', what: 'hold', fileId: 'f', key: `k-${id}`, before: null, after: { hold: true }, ...extra });
const ask = (id: string, extra = {}) => ({ id, at: AT, grantId: 'g', vendor: 'Made-up', fileId: 'f', key: `k-${id}`, change: { kind: 'share-after-all' }, ...extra });
const rec = (changes: unknown[], suggestions: unknown[] = []) => JSON.stringify({ changes, suggestions });

describe('CARE-2b: the caretaker switch comes back on only when both have it on', () => {
  it.each([
    ['on', 'on', 'compared', true], ['on', 'off', 'compared', false], ['off', 'on', 'compared', false], ['on', 'none', 'compared', false],
    ['on', 'damaged', 'compared', false], ['damaged', 'on', 'compared', false], ['on', 'none', 'none', false], ['on', 'on', 'locked', false],
  ] as const)('backup %s, now %s (%s): on is %s', (b, c, mode, want) => {
    const text = { on: ON, off: `{"on":false,"at":"${AT}"}\n`, damaged: 'not json' };
    const here = cur(c === 'none' ? {} : { 'caretaker.json': text[c] });
    const p = plan({ 'caretaker.json': text[b] }, mode === 'compared' ? here : null, mode);
    expect(caretakerOn(written(p))).toBe(want);
    expect(p.report.tightened.some(t => /^Caretaker: off/.test(t))).toBe(b === 'on' && !want);
  });

  it('a backup with no switch leaves it off, whatever is on now', () => {
    expect(caretakerOn(written(plan({}, cur({ 'caretaker.json': ON }), 'compared')))).toBe(false);
  });

  it('the record in use now cannot be read: the switch comes back off and it is said', () => {
    for (const bad of ['not json', '{"changes":{}}', '[]']) {
      const p = plan({ 'caretaker.json': ON, 'caretaker-record.json': rec([change('a')]) }, cur({ 'caretaker.json': ON, 'caretaker-record.json': bad }), 'compared');
      expect(caretakerOn(written(p))).toBe(false);
      expect(p.report.tightened.join(' ')).toMatch(/Caretaker: off\. The record/);
    }
  });

  it('through the real backup and restore: turned off since, it stays off', () => {
    const root = tmp('real'); registerRoot(root);
    addItem({ kind: 'note', text: 'a made up note', share: 'personal' }, root);
    setCaretaker(true, root);
    const { blob } = makeBackup(root, 'made up backup passphrase 1', { kdf: { t: 1, m: 8192, p: 1 } });
    setCaretaker(false, root);
    const to = path.join(tmp('new'), 'restored');
    restoreBackup(blob, 'made up backup passphrase 1', to, { encrypt: false, current: root });
    expect(caretakerOn(to)).toBe(false);
    forgetRoot(to);
  });
});

describe('CARE-2b: the caretaker record', () => {
  it('undone, kept and answered since the backup stay so; entries from either vault are kept once', () => {
    const p = plan({ 'caretaker-record.json': rec([change('a'), change('b'), change('only-backup')], [ask('s')]) },
      cur({ 'caretaker-record.json': rec([change('a', { undone: AT }), change('b', { kept: AT }), change('since')], [ask('s', { done: AT }), ask('t')]) }), 'compared');
    const r = readRecord(written(p));
    expect(r.changes.map(x => [x.id, x.undone, x.kept])).toEqual([['a', AT, undefined], ['b', undefined, AT], ['only-backup', undefined, undefined], ['since', undefined, undefined]]);
    expect(r.suggestions.map(x => [x.id, x.done])).toEqual([['s', AT], ['t', undefined]]);
  });

  it('an answer in the backup stays too, when the vault in use now is the older one', () => {
    const r = readRecord(written(plan({ 'caretaker-record.json': rec([change('a', { undone: AT })], [ask('s', { done: AT })]) }, cur({ 'caretaker-record.json': rec([change('a')], [ask('s')]) }), 'compared')));
    expect(r.changes[0].undone).toBe(AT);
    expect(r.suggestions[0].done).toBe(AT);
  });

  it('a damaged backup copy is left as it is, so nothing is taken from a caretaker', () => {
    const p = plan({ 'caretaker-record.json': 'not json' }, cur({ 'caretaker-record.json': rec([change('a')]) }), 'compared');
    expect(() => readRecord(written(p))).toThrow();
  });

  it('nothing to compare (a new computer), or nothing on record now: the backup\'s record as it was', () => {
    const b = rec([change('a')], [ask('s')]);
    expect(plan({ 'caretaker-record.json': b }, null, 'none').files.get('caretaker-record.json')!.toString()).toBe(b);
    expect(plan({ 'caretaker-record.json': b }, cur({}), 'compared').files.get('caretaker-record.json')!.toString()).toBe(b);
  });
});

describe('CARE-2b: a change undone since the backup, through the real backup, Undo and restore', () => {
  const PASS = 'made up backup passphrase 2';
  const span = (root: string) => snapshotVault(root).analyses.flatMap(a => a.spans).find(s => /lantern/.test(s.text))!;
  /** A caretaker change in the backup; then `since`; then the restore. */
  function journey(what: Record<string, unknown>, since: (root: string, id: string) => void) {
    const root = tmp('undo'); registerRoot(root);
    addItem({ kind: 'note', text: 'The old lantern hangs beside the shed.', share: 'public' }, root);
    setCaretaker(true, root);
    const g = createCaretaker({ vendor: 'Made-up agent', days: null }, root).grant;
    const first = caretakerList(g, root).sentences.find(x => /lantern/.test(x.text))!;
    const done = caretakerDecide(g, first.id, what, root);
    if (!('applied' in done) || !done.applied) throw new Error(`not applied: ${JSON.stringify(done)}`);
    const { blob } = makeBackup(root, PASS, { kdf: { t: 1, m: 8192, p: 1 } });
    since(root, done.change.id);
    const to = path.join(tmp('undone'), 'restored'); dirs.push(to);
    restoreBackup(blob, PASS, to, { encrypt: false, current: root });
    forgetDecisions();
    return { to, id: done.change.id };
  }
  const undo = (root: string, id: string) => { expect(undoCaretakerChange(id, root)).toEqual({ ok: true }); };

  it('a held line: private again, the undo stays on record, and Undo never releases it', () => {
    const { to, id } = journey({ keep_private: true }, undo);
    expect(span(to).user?.hold).toBe(true);
    expect(readRecord(to).changes.find(c => c.id === id)!.undone).toBeDefined();
    expect(undoCaretakerChange(id, to)).toMatchObject({ ok: false, why: 'already undone' });
    expect(span(to).user?.hold).toBe(true);
  });

  it('undone, tagged, and the tag then deleted: the line stays held, whatever Undo is asked', () => {
    const { to, id } = journey({ keep_private: true }, (root, c) => {
      undo(root, c);
      const tag = createTag({ name: 'Lamps', description: 'old lamps', silo: 'work', examples: ['the lamp in the shed'] }, root);
      recordUser(root, snapshotVault(root).analyses[0].file.id, span(root).key, { tags: [tag.id] });
      deleteTag(tag.id, root);
    });
    undoCaretakerChange(id, to);
    expect(span(to).user?.hold).toBe(true);
  });

  it('undone, then held by the person: their own hold stands and no Undo is offered for it', () => {
    const { to, id } = journey({ keep_private: true }, (root, c) => { undo(root, c); const f = snapshotVault(root).analyses[0].file.id; recordUser(root, f, span(root).key, { hold: true }); });
    expect(span(to).user?.hold).toBe(true);
    expect(undoCaretakerChange(id, to)).toMatchObject({ ok: false });
    expect(span(to).user?.hold).toBe(true);
  });

  it('a note made private: private again and the undo stays on record; a filing made since the undo is never taken off by Undo', () => {
    const n = journey({ note_private: true }, undo);
    expect(snapshotVault(n.to).analyses[0].file.share).toBe('private');
    expect(readRecord(n.to).changes.find(c => c.id === n.id)!.undone).toBeDefined();
    const f = journey({ keep_private: true }, (root, c) => { undo(root, c); recordUser(root, snapshotVault(root).analyses[0].file.id, span(root).key, { silo: 'health', sub: 'medication' }); });
    expect(span(f.to).user).toMatchObject({ hold: true, silo: 'health' });
    expect(undoCaretakerChange(f.id, f.to)).toMatchObject({ ok: false });
    expect(span(f.to).user).toMatchObject({ hold: true, silo: 'health' });
  });

  it('not undone since: the record and Undo as before', () => {
    const { to, id } = journey({ keep_private: true }, () => undefined);
    expect(undoCaretakerChange(id, to)).toEqual({ ok: true });
  });

  it('a backup record with an entry the app reads but that has no id still takes the answers given since', () => {
    const r = readRecord(written(plan({ 'caretaker-record.json': JSON.stringify({ changes: [{}], suggestions: [ask('s')] }) }, cur({ 'caretaker-record.json': rec([change('a', { undone: AT })], [ask('s', { done: AT })]) }), 'compared')));
    expect(r.changes.map(c => [c.id, c.undone])).toEqual([['a', AT]]);
    expect(r.suggestions[0].done).toBe(AT);
  });

  it('beside a full list, an entry it already dropped (answered) does not come back open', () => {
    const full = Array.from({ length: 500 }, (_, i) => ask(`n${i}`));
    const r = readRecord(written(plan({ 'caretaker-record.json': rec([], [ask('old')]) }, cur({ 'caretaker-record.json': rec([], full) }), 'compared')));
    expect(r.suggestions.some(x => x.id === 'old')).toBe(false);
    expect(r.suggestions.length).toBe(500);
  });
});
