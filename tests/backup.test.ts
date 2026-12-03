// Whole-vault backup and restore, graded by what comes back: the same notes word for word, the same Iron Chest, the
// same tags, the same logs (and the tamper-evident one still verifies), connections only when asked for, nothing in
// plain text on the disk of an encrypted restore, and every way a backup can be wrong refused before anything is
// written.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault, forgetRoot, lock, registerRoot } from '../src/secure/vault-fs.js';
import { sqliteSnapshot } from '../src/understand/store.js';
import { addItem, forgetParsed, listContext, trashItem } from '../src/context/vault.js';
import { addChestItem, listChest } from '../src/chest/chest.js';
import { createTag, listTags } from '../src/context/tags.js';
import { authenticate, createGrant, loadGrants } from '../src/connect/grants.js';
import { appendAccess, readAccess } from '../src/connect/ledger.js';
import { appendChained, readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { readSlice, writeSlice } from '../src/connect/slices.js';
import { makeBackup, restoreBackup, verifyBackup } from '../src/vault/backup.js';
import { sealPayload, openPayload, sealBundle } from '../src/vault/seal.js';
import { ensureLocalKey } from '../src/secure/local-key.js';

const FAST = { t: 1, m: 8192, p: 1 };
const PASS = 'a long backup passphrase';
const tmp = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-bk-${tag}-`));
const newFolder = (tag: string) => path.join(tmp(tag), 'restored');

const PLANTED = ['Zanzibar pelican quartet', 'Marigold invoice 7731', 'Cormorant ledger sunrise'];

function seed(kind: 'plain' | 'encrypted') {
  const root = tmp(kind);
  registerRoot(root);
  if (kind === 'encrypted') encryptVault(root, { keychain: false, passphrase: 'correct horse battery', snapshot: sqliteSnapshot });
  addItem({ kind: 'note', text: `${PLANTED[0]} meets on Tuesdays.`, share: 'personal', title: 'Birding club' }, root);
  addItem({ kind: 'preference', text: `Prefers answers in short lists. ${PLANTED[1]}.`, share: 'personal', title: 'Café notes · été' }, root);
  const gone = addItem({ kind: 'note', text: `${PLANTED[2]} was a draft.`, share: 'private', title: 'Old draft' }, root);
  trashItem(gone.id, root);
  if (kind === 'encrypted') addChestItem({ label: 'Passport', kind: 'id', value: 'X12345678' }, root);
  createTag({ name: 'Birding', description: 'birds', silo: 'interests', examples: ['saw a heron at the lake this morning'] }, root);
  const { grant, token } = createGrant({ vendor: 'Notes App', kinds: ['note'], shares: ['personal'], allowSlice: true }, root);
  writeSlice(grant, { content: 'the app keeps its own list here' }, root);
  appendAccess({ grantId: grant.id, vendor: 'Notes App', surface: 'mcp-http', action: 'fetch', ids: ['birding-club'], bytes: 10, outcome: 'ok' }, root);
  for (let i = 1; i <= 3; i++) appendChained(sentinelPaths(root).egress, 'test', { i });
  return { root, grant, token };
}

function snapshot(root: string) {
  forgetParsed(root);
  return {
    notes: listContext(root).map(f => ({ id: f.id, title: f.title, body: f.body, kind: f.kind, share: f.share })).sort((a, b) => a.id.localeCompare(b.id)),
    tags: listTags(root).map(t => t.name).sort(),
    access: readAccess(root).map(a => a.ids.join(',')),
    chain: readChain(sentinelPaths(root).egress),
  };
}

function allBytes(dir: string): Buffer[] {
  const out: Buffer[] = [];
  for (const n of fs.readdirSync(dir, { recursive: true })) {
    const f = path.join(dir, String(n));
    if (fs.statSync(f).isFile()) out.push(Buffer.concat([fs.readFileSync(f), Buffer.from(String(n))]));
  }
  return out;
}

describe.each(['plain', 'encrypted'] as const)('backup and restore of a %s vault', kind => {
  it('restores the same notes, trash, tags, logs and chest; connections stay behind; the log still verifies', () => {
    const { root } = seed(kind);
    const before = snapshot(root);
    // Not vacuous: there is something to lose.
    expect(before.notes.length).toBe(2);
    expect(before.tags).toContain('Birding');
    expect(before.access.length).toBe(1);
    expect(before.chain.entries.length).toBe(3);
    const { blob, manifest } = makeBackup(root, PASS, { kdf: FAST });
    expect(manifest.unreadable).toEqual([]);
    expect(manifest.files.some(f => f.path === 'grants.json')).toBe(false);
    expect(manifest.files.some(f => f.path.startsWith('slices/'))).toBe(false);
    expect(manifest.files.some(f => f.path === 'vault.json')).toBe(false);
    // The sealed file holds no planted words, titles or note names.
    for (const p of [...PLANTED, 'Birding club']) expect(Buffer.from(blob).includes(Buffer.from(p))).toBe(false);

    const target = newFolder(kind);
    const r = restoreBackup(blob, PASS, target, { passphrase: kind === 'encrypted' ? 'new vault passphrase' : undefined });
    expect(r.encrypted).toBe(kind === 'encrypted');
    expect(r.recoveryKey !== null).toBe(kind === 'encrypted');
    // Plus the helper's switch, saved as off when the backup holds no choice: a restore never turns it on (connect/helper.ts).
    expect(r.written).toBe(manifest.files.length + (manifest.files.some((f: { path: string }) => f.path === 'helper.json') ? 0 : 1));

    const after = snapshot(target);
    expect(after.notes).toEqual(before.notes);
    expect(after.tags).toEqual(before.tags);
    expect(after.access).toEqual(before.access);
    expect(after.chain.ok).toBe(true);
    expect(after.chain.entries.map(e => e.h)).toEqual(before.chain.entries.map(e => e.h));
    expect(fs.readdirSync(path.join(target, 'trash')).length).toBe(1);
    if (kind === 'encrypted') {
      expect(listChest(target).map(c => [c.label, c.value])).toEqual([['Passport', 'X12345678']]);
      // Nothing in plain text on the restored disk: not the planted words, not a title, not a file name.
      // Exactly the restored files plus the new vault's own key file (vault.json): none skipped by the scan.
      // Plus this process's own presence entry (2026-11-26): exactly one, empty, named for this process, so it hides nothing.
      const presence = fs.readdirSync(path.join(target, 'presence.lock'));
      expect(presence).toHaveLength(1);
      expect(presence[0]).toMatch(new RegExp(`^${process.pid}-\\d+$`));
      expect(fs.statSync(path.join(target, 'presence.lock', presence[0])).size).toBe(0);
      // Plus the new vault's own sealed signature copy (sentinel/vault-meta.json, 2026-11-28): made by the restore for the new vault.json, never
      // carried in the backup (the manifest has neither it nor vault.json), so the old vault's signature cannot come back with it.
      const seal = path.join(target, 'sentinel', 'vault-meta.json');
      expect(fs.existsSync(seal)).toBe(true);
      expect(manifest.files.some(f => f.path === 'sentinel/vault-meta.json')).toBe(false);
      expect(allBytes(target).length).toBe(r.written + 1 + 1 + presence.length);
      for (const b of allBytes(target)) for (const p of [...PLANTED, 'Birding club', 'X12345678', 'Passport']) expect(b.includes(Buffer.from(p))).toBe(false);
    }
    expect(loadGrants(target)).toEqual([]);
    forgetRoot(root); forgetRoot(target);
  });

  it('with connections asked for, the apps come back and their tokens and own notes still work', () => {
    const { root, grant, token } = seed(kind);
    const { blob } = makeBackup(root, PASS, { kdf: FAST, withConnections: true });
    // Compared with the vault in use, where the app is still connected (restore-strict.ts, 2026-11-21): it comes back as it was.
    const target = newFolder(`${kind}-conn`);
    restoreBackup(blob, PASS, target, { current: root });
    expect(authenticate(token, target)?.id).toBe(grant.id);
    expect(readSlice(grant.id, target)?.content).toBe('the app keeps its own list here');
    forgetRoot(root); forgetRoot(target);
  });
});

describe('what a restore refuses, before writing anything', () => {
  const { root } = seed('plain');
  const { blob } = makeBackup(root, PASS, { kdf: FAST });

  it('a folder that is not empty, or a file in the way', () => {
    const t = tmp('full');
    fs.writeFileSync(path.join(t, 'something.md'), 'mine');
    expect(() => restoreBackup(blob, PASS, t)).toThrow(/new, empty folder/);
    expect(fs.readdirSync(t)).toEqual(['something.md']);
    const f = path.join(tmp('file'), 'a-file');
    fs.writeFileSync(f, 'x');
    expect(() => restoreBackup(blob, PASS, f)).toThrow(/taken by a file/);
  });

  it('the wrong passphrase, and any changed byte', () => {
    const t = newFolder('wrong');
    expect(() => restoreBackup(blob, 'not the passphrase', t)).toThrow(/wrong passphrase or damaged/);
    for (const i of [0, 10, 60, blob.length - 1]) {
      const bad = new Uint8Array(blob); bad[i] ^= 0x01;
      expect(() => restoreBackup(bad, PASS, newFolder('flip'))).toThrow();
    }
    expect(fs.existsSync(t)).toBe(false);
  });

  it('a backup whose contents do not match its own checksums, or that names a path outside the vault', () => {
    const payload = openPayload(blob, PASS) as { manifest: { files: Array<{ path: string; sha256: string; bytes: number }> }; files: Array<{ path: string; b64: string }> };
    // Changed content, honest container: the per-file checksum catches it.
    const changed = structuredClone(payload);
    changed.files[0].b64 = Buffer.from('replaced').toString('base64');
    expect(() => restoreBackup(sealPayload(changed, PASS, FAST), PASS, newFolder('sum'))).toThrow(/checksum/);
    // A path that climbs out of the folder, even with a matching checksum.
    for (const evil of ['../outside.md', 'context/../../x', '/etc/passwd', 'vault.json', 'a\\b']) {
      const p = structuredClone(payload);
      p.files[0].path = evil; p.manifest.files[0].path = evil;
      expect(() => restoreBackup(sealPayload(p, PASS, FAST), PASS, newFolder('path'))).toThrow(/damaged/);
    }
    // A notes-only bundle from the Share page is not a whole-vault backup, and says where it opens.
    expect(() => restoreBackup(sealBundle([{ name: 'a.md', content: 'x' }], PASS, FAST), PASS, newFolder('v1'))).toThrow(/notes-only bundle/);
  });

  it('a backup of a locked vault', () => {
    const r = seed('encrypted').root;
    lock(r);
    expect(() => makeBackup(r, PASS, { kdf: FAST })).toThrow(/Unlock/);
    forgetRoot(r);
  });
});

describe('checking a backup without restoring it', () => {
  it('names what it holds, by area, and writes nothing', () => {
    const { root } = seed('encrypted');
    const { blob, manifest } = makeBackup(root, PASS, { kdf: FAST });
    const c = verifyBackup(blob, PASS);
    expect(c.counts.notes).toBe(2);
    expect(c.counts.trash).toBe(1);
    expect(c.counts['iron chest']).toBe(1);
    expect(c.manifest.files.length).toBe(manifest.files.length);
    forgetRoot(root);
  });

  it('opens with the passphrase typed either way an accented letter can be written', () => {
    const { root } = seed('plain');
    const composed = 'mot de passe été fort'.normalize('NFC');
    const decomposed = composed.normalize('NFD');
    expect(composed).not.toBe(decomposed);
    const { blob } = makeBackup(root, composed, { kdf: FAST });
    expect(verifyBackup(blob, decomposed).counts.notes).toBe(2);
    forgetRoot(root);
  });
});

describe('an empty vault', () => {
  it('backs up and checks as zero notes, not as a missing count', () => {
    const root = tmp('empty');
    registerRoot(root);
    const { blob } = makeBackup(root, PASS, { kdf: FAST });
    const c = verifyBackup(blob, PASS);
    expect(c.counts.notes).toBe(0);
    expect(c.manifest.files).toEqual([]);
    const r = restoreBackup(blob, PASS, newFolder('empty'));
    // Only the helper's switch, saved as off (a restore never turns it on).
    expect(r.written).toBe(1);
    forgetRoot(root);
  });
});

describe('the browser key of an encrypted vault', () => {
  it('is never in a backup, and is not listed as a file that could not be read (2026-10-27: 5 of 5 backups listed it)', () => {
    const { root } = seed('encrypted');
    // `shrugbit serve` makes the key (plain by design: it is what lets a browser in), and a damaged copy may lie beside it.
    const key = ensureLocalKey(root);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    fs.writeFileSync(path.join(root, 'local-key.damaged-2026-10-27T00-00-00-000Z'), 'not a key\n');
    const { blob, manifest } = makeBackup(root, PASS, { kdf: FAST });
    expect(manifest.unreadable).toEqual([]);
    expect(manifest.files.map(f => f.path).filter(p => p.startsWith('local-key'))).toEqual([]);
    expect(Buffer.from(blob).includes(Buffer.from(key))).toBe(false);
    // A restore makes no key file: the new Shrugbit makes its own on first start.
    const target = newFolder('local-key');
    restoreBackup(blob, PASS, target, { passphrase: 'new vault passphrase' });
    expect(fs.readdirSync(target).filter(n => n.startsWith('local-key'))).toEqual([]);
    forgetRoot(root); forgetRoot(target);
  });
});
