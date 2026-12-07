// R8J-1: after a backup the person teaches, changes or deletes a tag, so a line leaves tag A. A restore brought back the
// backup's tag teaching and the tag layer's verdicts, so an app limited to tag A read the line again. Now, when the tags differ between
// the backup and the Shrugbit in use (or the tags in use cannot be read), every restored connection limited to tags comes back paused,
// with a sentence saying why. A connection given areas is not paused: tags never decide what it reads, and it reads the same as in use. Real backup, restore and get_context; sample data.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import type { Silo } from '../src/context/silo.js';
import { createTag, deleteTag, teachTag } from '../src/context/tags.js';
import { createGrant, loadGrants, pauseAllGrants, revokeGrant, updateGrantScope, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { forgetDecisions, recordModel, recordTags } from '../src/sentinel/state.js';
import { snapshotVault } from '../src/understand/retrieve.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { writeText } from '../src/secure/vault-fs.js';
import { strictOff } from './helpers/strict-off.js';

const dirs: string[] = [];
afterEach(() => { resetRateLimits(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const mk = () => { const d = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-r8j-'))); dirs.push(d); return d; };
const PW = 'made up backup words here';
const LAMP = 'The tall lamp is by the green door.';
const said = async (root: string, grant: Grant) => JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }, { root, grant, surface: 'mcp-stdio', fromKey: true }));
const PAUSED_WHY = /tags were taught, made, changed or deleted after the backup|tags of the Shrugbit you use now could not be read/;

function make(kind: 'custom' | 'starter') {
  const root = mk();
  const id = addItem({ kind: 'note', share: 'public', title: 'Plain', text: LAMP }, root).id;
  const a = snapshotVault(root).analyses.find(x => x.file.id === id)!;
  recordModel(root, id, a.spans.map(s => ({ key: s.key, silo: 'work' as Silo, sub: 'projects', flag: 'ok' as const, margin: 1 })), { model: 'qwen', prompt: 'p' });
  const key = a.spans.find(s => s.text.includes('tall lamp'))!.key;
  const mkTag = (name: string) => createTag({ name, description: 'a kind of thing', silo: 'work', examples: ['one example here', 'another example here'] }, root).id;
  const A = kind === 'custom' ? mkTag('Rex') : 'work';
  const B = mkTag('Vet bills');
  recordTags(root, id, [{ key, tag: A, top: [A, B], margin: 1 }], 'sig-1');
  const g = createGrant({ vendor: 'TagApp', kinds: ['note'], shares: ['public'], days: null }, root).grant;
  const tagApp = updateGrantScope(g.id, { silos: ['work'], tags: [A] }, root);
  const areaApp = createGrant({ vendor: 'AreaApp', kinds: ['note'], shares: ['public'], silos: ['work'], days: null }, root).grant;
  return { root, id, key, A, B, tagApp, areaApp };
}
type M = ReturnType<typeof make>;
const restore = (blob: Uint8Array, current: string) => {
  const to = path.join(mk(), 'r');
  const r = restoreBackup(blob as never, PW, to, { current, encrypt: false });
  forgetDecisions();
  return { to, strict: r.strict };
};
const lines = (s: { tightened: string[]; mayLoosen: string[] }) => [...s.tightened, ...s.mayLoosen].join('\n');

/** The line moves from tag A to tag B in the vault in use; the tag app no longer reads it there. After the restore it must not either. */
async function moved(m: M, change: () => void) {
  expect(await said(m.root, m.tagApp)).toContain('tall lamp');
  const blob = makeBackup(m.root, PW, { withConnections: true }).blob;
  change();
  recordTags(m.root, m.id, [{ key: m.key, tag: m.B, top: [m.B, m.A], margin: 1 }], 'sig-2');
  expect(await said(m.root, m.tagApp), 'withheld in the vault in use').not.toContain('tall lamp');
  const { to, strict } = restore(blob, m.root);
  const g2 = loadGrants(to).find(x => x.id === m.tagApp.id)!;
  if (!g2.paused) expect(await said(to, g2), 'served again after the restore').not.toContain('tall lamp');
  expect(g2.paused, 'the tag app comes back paused').toBeTruthy();
  expect(strict.paused).toContain('TagApp');
  // The area app: tags never gate it, so it is left live and reads exactly what it reads in the vault in use (never more).
  const area2 = loadGrants(to).find(x => x.id === m.areaApp.id)!;
  expect(area2.paused).toBeFalsy();
  expect((await said(to, area2)).includes('tall lamp')).toBe((await said(m.root, m.areaApp)).includes('tall lamp'));
  expect(lines(strict)).toMatch(PAUSED_WHY);
  expect(lines(strict)).not.toContain('tall lamp');
  return { to, strict };
}

describe('R8J-1: a tag taught or changed since the backup does not let a tag-limited app read again', () => {
  it('custom tags: tag B taught with the line since the backup', async () => {
    const m = make('custom');
    await moved(m, () => teachTag(m.B, [LAMP], m.root));
  }, 30_000);

  it('starter tag A (work): tag B taught since the backup', async () => {
    const m = make('starter');
    await moved(m, () => teachTag(m.B, [LAMP], m.root));
  }, 30_000);

  it('a starter tag taught since the backup (teach), the same', async () => {
    const m = make('starter');
    await moved(m, () => teachTag('work', ['The roadmap deck has four parts.'], m.root));
  }, 30_000);

  it('tag A deleted since the backup: paused', async () => {
    const m = make('custom');
    const blob = makeBackup(m.root, PW, { withConnections: true }).blob;
    deleteTag(m.A, m.root);
    const { to, strict } = restore(blob, m.root);
    expect(loadGrants(to).find(x => x.id === m.tagApp.id)!.paused).toBeTruthy();
    expect(lines(strict)).toMatch(PAUSED_WHY);
  }, 30_000);

  it('the tags in use cannot be read: every connection paused, and the result says so', async () => {
    const m = make('custom');
    const blob = makeBackup(m.root, PW, { withConnections: true }).blob;
    writeText(path.join(m.root, 'tags.json'), '{ not json');
    const { to, strict } = restore(blob, m.root);
    expect(loadGrants(to).find(x => x.id === m.tagApp.id)!.paused).toBeTruthy();
    expect(lines(strict)).toMatch(/tags of the Shrugbit you use now could not be read/);
  }, 30_000);

  it('tags unchanged: connections stay live (no needless pause), and the tag app reads as before', async () => {
    const m = make('custom');
    const blob = makeBackup(m.root, PW, { withConnections: true }).blob;
    const { to, strict } = restore(blob, m.root);
    const g2 = loadGrants(to).find(x => x.id === m.tagApp.id)!;
    expect(g2.paused).toBeFalsy();
    expect(await said(to, g2)).toContain('tall lamp');
    expect(lines(strict)).not.toMatch(PAUSED_WHY);
  }, 30_000);

  it('a tag made since the backup moves the line: the tag app paused', async () => {
    const m = make('custom');
    expect(await said(m.root, m.tagApp)).toContain('tall lamp');
    const blob = makeBackup(m.root, PW, { withConnections: true }).blob;
    const C = createTag({ name: 'Lamps', description: 'lamps', silo: 'work', examples: [LAMP, 'a lamp by the door'] }, m.root).id;
    recordTags(m.root, m.id, [{ key: m.key, tag: C, top: [C, m.A], margin: 1 }], 'sig-3');
    expect(await said(m.root, m.tagApp)).not.toContain('tall lamp');
    const { to } = restore(blob, m.root);
    const g2 = loadGrants(to).find(x => x.id === m.tagApp.id)!;
    if (!g2.paused) expect(await said(to, g2)).not.toContain('tall lamp');
    expect(g2.paused).toBeTruthy();
  }, 30_000);

  it('a stricter row stays stricter: an ended connection stays ended, a paused one keeps its own pause', async () => {
    const m = make('custom');
    const two = updateGrantScope(createGrant({ vendor: 'TagApp2', kinds: ['note'], shares: ['public'], days: null }, m.root).grant.id, { silos: ['work'], tags: [m.A] }, m.root);
    const blob2 = makeBackup(m.root, PW, { withConnections: true }).blob;
    teachTag(m.B, [LAMP], m.root);
    revokeGrant(two.id, m.root);
    pauseAllGrants(m.root, new Date('2026-11-01T00:00:00Z'));
    const before = loadGrants(m.root).find(x => x.id === m.tagApp.id)!.paused;
    const { to } = restore(blob2, m.root);
    const after = loadGrants(to);
    expect(after.find(x => x.id === two.id)!.revoked).toBeTruthy();
    expect(after.find(x => x.id === two.id)!.paused).toBeFalsy();
    expect(after.find(x => x.id === m.tagApp.id)!.paused).toBe(before);
  }, 30_000);
});
