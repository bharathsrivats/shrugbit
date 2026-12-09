// Moving a tag to
// Health, or deleting it, held only the lines of notes outside Trash; after Put back an app without Health (or limited to the area's
// starter tag) read the line. Fixed as a class: the per-line holds reach the Trash (sentinel/tag-area.ts), and Put back re-judges every
// filing against the tags as they are now (context/vault.ts restoreItem, state.ts holdStaleTagFilings). Matrix: each owner action that
// changes who may read a line x {not trashed (control), Trash then Put back}. Each cell checks
// the line through the real MCP get_context call, and that the line WAS read before the change. Sample data only, temporary vaults.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listTrash, restoreItem, trashItem } from '../src/context/vault.js';
import { createTag, setStrictFiling, setStrictness } from '../src/context/tags.js';
import { createGrant, loadGrants, pauseAllGrants, updateGrantScope } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordTags, recordUser } from '../src/sentinel/state.js';
import { changeTagArea, deleteOwnTag } from '../src/sentinel/tag-area.js';
import { closeAreas } from '../src/context/closed.js';
import { addChestItem } from '../src/chest/chest.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { spanKey } from '../src/sentinel/state.js';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const TEXT = 'Water the fern beside Qzorvanta on Fridays.';
const EVERYDAY = ['family', 'work', 'shopping', 'learning', 'interests', 'style', 'other'] as const;

type Filing = 'span-set' | 'answer names tag' | 'tag layer';
function world(filing: Filing, opts: { encrypted?: boolean } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-trash-rejudge-')); dirs.push(root);
  if (opts.encrypted) encryptVault(root, { keychain: false, passphrase: 'correct horse battery staple' });
  const note = addItem({ kind: 'note', text: TEXT, share: 'personal' }, root);
  const tag = createTag({ name: 'Bin vornak', description: 'things in this bin', silo: 'interests', examples: ['A fern by the window'] }, root);
  const key = analyzeVault(root).find(a => a.file.id === note.id)!.spans.find(s => s.text === TEXT)!.key;
  if (filing === 'span-set') recordUser(root, note.id, key, { silo: 'interests', sub: tag.id });
  else if (filing === 'answer names tag') recordUser(root, note.id, key, { silo: 'interests', tags: [tag.id] });
  else {
    setStrictFiling(false, root);
    setStrictness('relaxed', root);
    recordModel(root, note.id, [{ key, silo: 'interests', sub: 'hobbies', flag: 'ok', margin: 0.9 }], { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, note.id, [{ key, tag: tag.id, top: [tag.id], margin: 0.4, second: 0.28 }], 'sample-signature');
  }
  const mk = (vendor: string) => createGrant({ vendor, kinds: ['note'], shares: ['personal'], silos: [...EVERYDAY], mode: 'read' }, root).grant;
  const area = mk('AreaApp');
  const byTag = mk('TagApp');
  updateGrantScope(byTag.id, { silos: ['interests'], tags: [tag.id] }, root);
  const reads = async (id: string): Promise<boolean> => {
    resetRateLimits();
    const g = loadGrants(root).find(x => x.id === id)!;
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }, { root, grant: g, surface: 'mcp', fromKey: true } as never);
    return JSON.stringify(r).includes('Qzorvanta');
  };
  const trash = () => { expect(trashItem(note.id, root)).toBe(true); return listTrash(root)[0].name; };
  return { root, note, tag, key, area, byTag, reads, trash };
}
type W = ReturnType<typeof world>;

/** Each owner action: what it does, the filing that lets an app read the line first, and which apps must not read it afterwards. */
const ACTIONS: Array<{ what: string; filing: Filing; act: (w: W) => void; mustNot: Array<'area' | 'byTag'>; encrypted?: boolean }> = [
  { what: 'tag moved to Health (F2, P0)', filing: 'span-set', act: w => { const r = changeTagArea(w.root, w.tag.id, 'health'); if (!r.done) changeTagArea(w.root, w.tag.id, 'health', { moveLines: r.confirm.lines }); }, mustNot: ['area', 'byTag'] },
  { what: 'tag moved to Health, line filed by naming the tag', filing: 'answer names tag', act: w => { const r = changeTagArea(w.root, w.tag.id, 'health'); if (!r.done) changeTagArea(w.root, w.tag.id, 'health', { moveLines: r.confirm.lines }); }, mustNot: ['area', 'byTag'] },
  { what: 'tag deleted (F1, P1)', filing: 'span-set', act: w => { expect(deleteOwnTag(w.root, w.tag.id).deleted).toBe(true); }, mustNot: ['area', 'byTag'] },
  { what: 'tag deleted, line filed by naming the tag', filing: 'answer names tag', act: w => { expect(deleteOwnTag(w.root, w.tag.id).deleted).toBe(true); }, mustNot: ['byTag'] },
  { what: 'area closed', filing: 'span-set', act: w => { closeAreas(['interests'], 'nothing about my hobbies', w.root); }, mustNot: ['area', 'byTag'] },
  { what: 'strict filing turned on', filing: 'tag layer', act: w => setStrictFiling(true, w.root), mustNot: ['byTag'] },
  { what: 'the area taken off the connection', filing: 'span-set', act: w => { updateGrantScope(w.area.id, { silos: EVERYDAY.filter(s => s !== 'interests') }, w.root); }, mustNot: ['area'] },
  { what: 'every connection paused', filing: 'span-set', act: w => { pauseAllGrants(w.root); }, mustNot: ['area', 'byTag'] },
  { what: 'an Iron Chest value in the line', filing: 'span-set', act: w => { addChestItem({ label: 'Plant', kind: 'text', value: 'Qzorvanta' }, w.root); }, mustNot: ['area', 'byTag'], encrypted: true },
];

describe('an owner change made while a note is in Trash holds after Put back', () => {
  for (const a of ACTIONS) for (const cell of ['not trashed (control)', 'Trash, then Put back'] as const) {
    it(`${a.what}: ${cell}`, async () => {
      const w = world(a.filing, { encrypted: a.encrypted });
      // The line is read before the change, by every app the cell then checks: the probe can see a delivery.
      for (const app of a.mustNot) expect(await w.reads(w[app].id), `${app} reads the line before the change`).toBe(true);
      let name: string | null = null;
      if (cell !== 'not trashed (control)') name = w.trash();
      a.act(w);
      if (name) expect(restoreItem(name, w.root)).not.toBeNull();
      for (const app of a.mustNot) expect(await w.reads(w[app].id), `${app} must not read the line after: ${a.what}, ${cell}`).toBe(false);
    }, 60_000);
  }
});

describe('Put back holds nothing that did not change', () => {
  for (const filing of ['span-set', 'answer names tag'] as const) {
    it(`${filing}: Trash and Put back with no change in between: the line is read as before`, async () => {
      const w = world(filing);
      expect(await w.reads(w.byTag.id)).toBe(true);
      const name = w.trash();
      expect(restoreItem(name, w.root)).toBe(w.note.id);
      expect(await w.reads(w.byTag.id)).toBe(true);
      expect(await w.reads(w.area.id)).toBe(true);
    }, 60_000);
  }
  it('a tag moved to another everyday area while the note was away: held (stricter), and filing it again delivers it', async () => {
    const w = world('span-set');
    const name = w.trash();
    const r = changeTagArea(w.root, w.tag.id, 'style');
    if (!r.done) changeTagArea(w.root, w.tag.id, 'style', { moveLines: r.confirm.lines });
    expect(restoreItem(name, w.root)).toBe(w.note.id);
    expect(await w.reads(w.area.id)).toBe(false);
    recordUser(w.root, w.note.id, spanKey(w.note.id, TEXT), { silo: 'style', sub: w.tag.id });
    expect(await w.reads(w.area.id)).toBe(true);
  }, 60_000);
});
