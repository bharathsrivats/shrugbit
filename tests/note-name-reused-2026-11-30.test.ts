// Referee N5c, N5d, and the attacks that broke two earlier fixes (F1, F2, H1, H2, H4; 2026-11-30): where a note's name was used by another
// note, its lines are kept private until the person files them. Only "keep private" is ever added. Made-up data.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, importFiles, listTrash, restoreItem, trashItem } from '../src/context/vault.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { forgetDecisions, loadState, recordModel, recordUserMany, sentinelPaths, spanKey } from '../src/sentinel/state.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { snapshotVault } from '../src/understand/retrieve.js';

const dirs: string[] = [];
afterEach(() => { resetRateLimits(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const PW = 'made up backup words here';
const LINE = 'Collect the parcel for Marta at the kiosk.';
const mk = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-name-')); dirs.push(d);
  createGrant({ vendor: 'App', kinds: ['note'], shares: ['personal'], silos: ['work'], days: null } as never, d);
  return d;
};
const add = (root: string, text = LINE) => addItem({ kind: 'note', share: 'personal', title: 'Errands', text }, root).id;
const file = (root: string, id: string, d: Parameters<typeof recordUserMany>[1][0]['d']) => { wait(); recordUserMany(root, [{ fileId: id, key: spanKey(id, LINE), d }]); };
const wait = () => { const t = Date.now(); while (Date.now() <= t + 2) { /* the next decision has a later time */ } };
const sort = (root: string, silo: 'work' | 'health') => { for (const a of snapshotVault(root).analyses) recordModel(root, a.file.id, a.spans.map(s => ({ key: s.key, silo, sub: silo === 'work' ? 'projects' : 'care', flag: 'ok' as const, margin: 1 })), { model: 'qwen', prompt: 'p' }); };
const sees = async (root: string) => { forgetDecisions(); return JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }, { root, grant: loadGrants(root)[0], surface: 'mcp-stdio', fromKey: true })).includes('parcel'); };
const WORK = { silo: 'work', sub: 'projects' } as const;
const trash = (root: string, id: string) => { wait(); trashItem(id, root); wait(); };
const oldest = (root: string) => restoreItem(listTrash(root).at(-1)!.name, root)!;

describe('a later note under a reused name', () => {
  it('control: the app reads the line when its own note is filed there', async () => {
    const root = mk(); const a = add(root); sort(root, 'health'); file(root, a, WORK);
    expect(await sees(root)).toBe(true);
  }, 30_000);
  it.each(['added', 'imported'] as const)('N5d: takes nothing looser (%s)', async how => {
    const root = mk(); const a = add(root); sort(root, 'health'); file(root, a, WORK);
    trash(root, a);
    if (how === 'imported') {
      const b = importFiles([{ name: `${a}.md`, data: new TextEncoder().encode(`---\nshrugbit:\n  share: personal\n---\n${LINE}\n`) }], { trustShare: true }, root).added[0];
      expect(b.id).toBe(a);
    } else {
      expect(add(root)).toBe(a);
    }
    sort(root, 'health');
    expect(await sees(root)).toBe(false);
  }, 30_000);
  it('N5d: a "share it after all" does not pass to it', async () => {
    const root = mk(); const a = add(root); sort(root, 'work'); file(root, a, { release: true });
    trash(root, a); add(root);
    expect(loadState(root).state.user[spanKey(a, LINE)]?.release).toBeUndefined();
    expect(await sees(root)).toBe(false);
  }, 30_000);
  it('F1: keeps the earlier "keep private"', async () => {
    const root = mk(); const a = add(root); file(root, a, { hold: true });
    trash(root, a); add(root); sort(root, 'work');
    expect(await sees(root)).toBe(false);
  }, 30_000);
  it('F1: keeps the earlier stricter filing private', async () => {
    const root = mk(); const a = add(root); file(root, a, { silo: 'health', sub: 'care' });
    trash(root, a); add(root); sort(root, 'work');
    expect(await sees(root)).toBe(false);
  }, 30_000);
});

describe('a note put back', () => {
  it('with nothing in between, exactly as it was, every kind of decision', () => {
    for (const d of [WORK, { hold: true }, { release: true }, { tags: ['misc'] }, { area: 'work' as const }]) {
      const root = mk(); const a = add(root); file(root, a, d);
      const was = loadState(root).state.user;
      trash(root, a); forgetDecisions();
      expect(oldest(root)).toBe(a); forgetDecisions();
      expect(loadState(root).state.user).toEqual(was);
    }
  }, 30_000);
  it('N5c: its keep-private stays after a newer note of that name was filed for an app and trashed', async () => {
    const root = mk(); const a = add(root); file(root, a, { hold: true }); trash(root, a);
    const b = add(root); file(root, b, WORK); sort(root, 'work');
    expect(await sees(root)).toBe(true); // the newer note is read, on the person's own filing of it
    trash(root, b);
    expect(oldest(root)).toBe(a); sort(root, 'work');
    expect(await sees(root)).toBe(false);
  }, 30_000);
  it('N5c: a note with no decision of its own takes none made about the newer one', async () => {
    for (const under of ['its own name', 'another']) {
      const root = mk(); const a = add(root); sort(root, 'health'); trash(root, a);
      const b = add(root); file(root, b, WORK); 
      if (under === 'its own name') trash(root, b);
      const back = oldest(root);
      expect(back === a).toBe(under === 'its own name');
      if (under === 'another') trash(root, b);
      sort(root, 'health');
      expect(await sees(root)).toBe(false);
    }
  }, 30_000);
  it('H2: beside a newer note of its name, a decision made meanwhile keeps its line private; the newer note keeps its own', async () => {
    const root = mk(); const a = add(root); file(root, a, WORK); sort(root, 'work'); trash(root, a);
    const b = add(root); file(root, b, { hold: true });
    const back = oldest(root);
    expect(back).toBe(`${a}-2`);
    expect(loadState(root).state.user[spanKey(back, LINE)]?.hold).toBe(true);
    expect(loadState(root).state.user[spanKey(b, LINE)]?.hold).toBe(true);
    expect(await sees(root)).toBe(false);
  }, 30_000);
  it('a keep-private on it taken off for a newer note of that name: private again', async () => {
    const root = mk(); const a = add(root); file(root, a, { hold: true }); sort(root, 'work'); trash(root, a);
    const b = add(root); file(root, b, null); trash(root, b);
    expect(oldest(root)).toBe(a);
    expect(await sees(root)).toBe(false);
  }, 30_000);
  it('H1: a keep-private made since a backup survives the restore and the put-back', async () => {
    for (const encrypt of [false]) {
      const root = mk(); const a = add(root); file(root, a, WORK); sort(root, 'work'); trash(root, a);
      const blob = makeBackup(root, PW, { withConnections: true }).blob;
      expect(oldest(root)).toBe(a);
      file(root, a, { hold: true });
      const to = path.join(mk(), 'r');
      restoreBackup(blob as never, PW, to, { current: root, encrypt });
      forgetDecisions();
      for (const t of listTrash(to)) restoreItem(t.name, to);
      createGrant({ vendor: 'App', kinds: ['note'], shares: ['personal'], silos: ['work'], days: null } as never, to);
      expect(loadState(to).state.user[spanKey(a, LINE)]?.hold).toBe(true);
    }
  }, 30_000);
  it('H4: a decision merged by a restore is not taken by a new note of that name', () => {
    const root = mk(); addItem({ kind: 'note', share: 'personal', title: 'Other', text: 'The tall lamp is by the green door.' }, root);
    const blob = makeBackup(root, PW, {}).blob;
    const a = add(root); file(root, a, WORK);
    const to = path.join(mk(), 'r');
    restoreBackup(blob as never, PW, to, { current: root, encrypt: false });
    forgetDecisions();
    expect(add(to)).toBe(a);
    expect(loadState(to).state.user[spanKey(a, LINE)]?.hold).toBe(true);
  }, 30_000);
  it('F2: a note back under a name another Trash note has, filed for an app: that other note is still private when it comes back', async () => {
    const root = mk(); const a = add(root);
    // Written as a file, so the name counter of this process does not step over the name.
    fs.writeFileSync(path.join(root, 'context', `${a}-2.md`), `---\nshrugbit:\n  kind: note\n  share: personal\n---\n# Errands\n\n${LINE}\n`);
    const b = `${a}-2`;
    file(root, a, WORK); file(root, b, { hold: true });
    trash(root, a); trash(root, b);
    fs.writeFileSync(path.join(root, 'context', `${a}.md`), '# Errands\n\nBy hand.\n');
    const bName = listTrash(root)[0].name;
    expect(oldest(root)).toBe(b);
    expect(loadState(root).state.user[spanKey(b, LINE)]?.hold).toBe(true);
    file(root, b, WORK); sort(root, 'work');
    expect(await sees(root)).toBe(true); // the person filed it under its new name
    trash(root, b);
    expect(restoreItem(bName, root)).toBe(b);
    expect(await sees(root)).toBe(false);
  }, 30_000);
});

describe('when something fails', () => {
  it('damaged decisions: the note still goes to Trash and nothing is shared', async () => {
    const root = mk(); const a = add(root); file(root, a, WORK);
    fs.writeFileSync(sentinelPaths(root).state, '{ not json'); forgetDecisions();
    expect(trashItem(a, root)).toBe(true);
    expect(await sees(root)).toBe(false);
  }, 30_000);
  it('the decisions log cannot be written: a new note that would inherit is not added, a note put back stays in Trash, nothing is shared', async () => {
    const root = mk(); const a = add(root); file(root, a, WORK); sort(root, 'work'); trash(root, a);
    const log = sentinelPaths(root).decisions; const kept = fs.readFileSync(log);
    fs.rmSync(log); fs.mkdirSync(log);
    expect(() => add(root)).toThrow();
    fs.rmdirSync(log); fs.writeFileSync(log, kept); forgetDecisions();
    expect(fs.existsSync(path.join(root, 'context', `${a}.md`))).toBe(false);
    expect(await sees(root)).toBe(false);
  }, 30_000);
});
