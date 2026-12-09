// A restore never brings back something the person removed, emptied, withdrew or switched off after the
// backup (src/vault/restore-strict.ts, "the stricter of the backup and the vault in use"). Each cell: the state at the backup, a change
// by the person after it, a restore compared against the vault in use; the restored vault must keep the later, stricter state. Controls:
// with no change the backup's state comes back. Sample data only, temporary vaults, no network (the market is never contacted).
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listTrash, trashItem, listContext } from '../src/context/vault.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { clearSlice, readSlice, revertSlice } from '../src/connect/slices.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { forgetDecisions, recordUser, spanKey } from '../src/sentinel/state.js';
import { addWish, autoClaimOn, deleteWish, listWishes, setAutoClaim, setWishShare } from '../src/demand/holder.js';
import { RULE_FILE } from '../src/connect/helper-rule.js';
import { encryptVault } from '../src/secure/vault-fs.js';

const dirs: string[] = [];
afterEach(() => { resetRateLimits(); forgetDecisions(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-restore-later-')); dirs.push(d); return d; };
const PW = 'made up backup words here';
const MARK = 'Qnotebookmark';
const call = async (root: string, g: Grant, name: string, args: Record<string, unknown> = {}) => JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: g, surface: 'mcp-stdio', fromKey: true }));
const restore = (blob: unknown, current: string) => { const to = path.join(mk(), 'r'); const r = restoreBackup(blob as never, PW, to, { current, encrypt: false }); forgetDecisions(); return { to, r }; };

describe('An app notebook emptied or put back after the backup stays as the person left it', () => {
  const setup = async (encrypted = false) => {
    const root = mk();
    if (encrypted) encryptVault(root, { keychain: false, passphrase: 'correct horse battery staple' });
    addItem({ kind: 'note', title: 'Plain', text: 'The tall lamp is by the green door.', share: 'personal' }, root);
    const g = createGrant({ vendor: 'Notebook App', kinds: ['note'], shares: ['personal'], days: null, allowSlice: true } as never, root).grant;
    const gr = () => loadGrants(root).find(x => x.id === g.id)!;
    await call(root, gr(), 'update_slice', { content: 'Likes tea.' });
    await call(root, gr(), 'update_slice', { content: `Likes tea.\n${MARK} takes the late train.` });
    expect(await call(root, gr(), 'get_slice')).toContain(MARK);
    const blob = makeBackup(root, PW, { withConnections: true }).blob;
    return { root, g, blob };
  };
  const reads = async (to: string, id: string) => { const g = loadGrants(to).find(x => x.id === id)!; return { slice: (await call(to, g, 'get_slice')).includes(MARK), ctx: (await call(to, g, 'get_context')).includes(MARK) }; };
  it('control: no change after the backup: the notebook comes back as it was', async () => {
    const x = await setup();
    const { to } = restore(x.blob, x.root);
    expect((await reads(to, x.g.id)).slice).toBe(true);
  }, 30_000);
  it('emptied after the backup: the app reads nothing of it after the restore, and the report says so', async () => {
    const x = await setup();
    clearSlice(x.g.id, x.root);
    const { to, r } = restore(x.blob, x.root);
    expect(await reads(to, x.g.id)).toEqual({ slice: false, ctx: false });
    expect(readSlice(x.g.id, to)?.content ?? '').toBe('');
    expect(r.strict.tightened.join('\n')).toMatch(/App notebooks: 1 notebook you emptied or put back/);
  }, 30_000);
  it('encrypted vault: control and emptied, as in a plain one', async () => {
    const x = await setup(true);
    const c = restore(x.blob, x.root);
    expect((await reads(c.to, x.g.id)).slice, 'control: comes back').toBe(true);
    clearSlice(x.g.id, x.root);
    const { to } = restore(x.blob, x.root);
    expect(await reads(to, x.g.id)).toEqual({ slice: false, ctx: false });
  }, 60_000);
  it('put back to its first version after the backup: the removed line does not come back', async () => {
    const x = await setup();
    revertSlice(x.g.id, 1, x.root);
    const { to } = restore(x.blob, x.root);
    expect(await reads(to, x.g.id)).toEqual({ slice: false, ctx: false });
    expect(readSlice(x.g.id, to)?.content).toBe('Likes tea.');
  }, 30_000);
  it('a note moved to Trash after the backup comes back in the Trash (no app reads it)', async () => {
    const root = mk();
    const n = addItem({ kind: 'note', title: 'Gate', text: 'Qtrashmark opens the side gate.', share: 'personal' }, root);
    recordUser(root, n.id, spanKey(n.id, 'Qtrashmark opens the side gate.'), { silo: 'work', sub: 'projects' });
    const g = createGrant({ vendor: 'Reader', kinds: ['note'], shares: ['personal'], silos: ['work'], days: null }, root).grant;
    expect(await call(root, loadGrants(root).find(x => x.id === g.id)!, 'get_context')).toContain('Qtrashmark');
    const blob = makeBackup(root, PW, { withConnections: true }).blob;
    trashItem(n.id, root);
    const { to } = restore(blob, root);
    expect(listContext(to).some(f => f.id === n.id)).toBe(false);
    expect(listTrash(to).length).toBe(1);
    expect(await call(to, loadGrants(to).find(x => x.id === g.id)!, 'get_context')).not.toContain('Qtrashmark');
  }, 30_000);
});

describe('A sentence the person took back from a standing rule after the backup stays on the "never again" list', () => {
  it('the restored rule store keeps every key either vault has on its never list', () => {
    const root = mk();
    addItem({ kind: 'note', title: 'Plain', text: 'The tall lamp is by the green door.', share: 'personal' }, root);
    fs.writeFileSync(path.join(root, RULE_FILE), JSON.stringify({ v: 1, grants: {}, recent: [], never: ['k-before'] }));
    const blob = makeBackup(root, PW, { withConnections: true }).blob;
    // After the backup the person takes back another approval (undoHelperRule adds its key; written here as the store holds it).
    fs.writeFileSync(path.join(root, RULE_FILE), JSON.stringify({ v: 1, grants: {}, recent: [], never: ['k-before', 'k-after'] }));
    const { to, r } = restore(blob, root);
    const never = JSON.parse(fs.readFileSync(path.join(to, RULE_FILE), 'utf8')).never;
    expect(never).toEqual(expect.arrayContaining(['k-before', 'k-after']));
    expect(r.strict.tightened.join('\n')).toMatch(/1 sentence you took back from a standing rule after the backup is never approved/);
  });
});

describe('Wishes and "Claim rewards automatically" switched off or deleted after the backup stay so', () => {
  const setup = () => {
    const root = mk();
    addItem({ kind: 'note', title: 'Plain', text: 'The tall lamp is by the green door.', share: 'personal' }, root);
    const a = addWish({ category: 'Bikes', kind: 'road bike', budget: 400, region: 'Portland', weeks: 2, share: true }, root);
    const b = addWish({ category: 'Furniture', kind: 'couch', budget: 97, tolerance: 0, region: 'Oakland', weeks: 4, share: true }, root);
    setAutoClaim(true, root);
    const blob = makeBackup(root, PW, { withConnections: true }).blob;
    return { root, a, b, blob };
  };
  it('control: no change: the switch and both wishes come back as they were', () => {
    const x = setup();
    const { to } = restore(x.blob, x.root);
    expect(autoClaimOn(to)).toBe(true);
    expect(listWishes(to).map(w => [w.id, w.share]).sort()).toEqual([[x.a.id, true], [x.b.id, true]].sort());
  });
  it('switch off, one wish switched off and the other deleted after the backup: all stay so after the restore', () => {
    const x = setup();
    setAutoClaim(false, x.root);
    setWishShare(x.a.id, false, x.root);
    expect(deleteWish(x.b.id, x.root)).toBe(true);
    const { to, r } = restore(x.blob, x.root);
    expect(autoClaimOn(to)).toBe(false);
    expect(listWishes(to).map(w => [w.id, w.share])).toEqual([[x.a.id, false]]);
    const said = r.strict.tightened.join('\n');
    expect(said).toMatch(/Claim rewards automatically" stays off/);
    expect(said).toMatch(/1 wish you deleted after the backup does not come back/);
    expect(said).toMatch(/1 wish you switched off after the backup stays off/);
  });
});
