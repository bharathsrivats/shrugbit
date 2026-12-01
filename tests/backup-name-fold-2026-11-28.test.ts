// BK-1 and BK-2 (2026-11-28): a crafted backup that spells a protected file another way (Grants.json, Standby/Pack-Key,
// Backup-Server/state.json, Vault.json) skipped the never-in-a-backup list and the stricter-of-both merge, because both compared
// exact names while a Mac's disk ignores case. Graded by what is on the disk after the restore and by loadGrants, not by a return value.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { sealPayload } from '../src/vault/seal.js';
import { makeBackup, restoreBackup, verifyBackup } from '../src/vault/backup.js';
import { planStrictRestore } from '../src/vault/restore-strict.js';
import { loadGrants } from '../src/connect/grants.js';
import { addItem, listContext, forgetParsed } from '../src/context/vault.js';
import { forgetRoot, registerRoot } from '../src/secure/vault-fs.js';

const FAST = { t: 1, m: 8192, p: 1 };
const PASS = 'made up backup passphrase 1';
const tmp = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-fold-${tag}-`));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const grant = (id: string) => ({ id, vendor: 'MadeUpApp', tokenHash: sha(Buffer.from(`made-up-token-${id}`)), tokenHint: 'mad', scope: { kinds: ['note'], shares: ['personal'] }, terms: { noTraining: true, retentionDays: 0, noResale: true }, allowProposals: false, maxTokens: 1000, created: '2026-11-01T00:00:00.000Z', expires: null, revoked: null });

function crafted(files: Array<[string, string]>): Uint8Array {
  const fs2 = files.map(([p, t]) => ({ p, b: Buffer.from(t) }));
  const manifest = { format: 'shrugbit-backup', version: 2, created: '2026-11-01T00:00:00.000Z', sourceEncrypted: false, withConnections: true, files: fs2.map(f => ({ path: f.p, bytes: f.b.length, sha256: sha(f.b) })), unreadable: [] };
  return sealPayload({ version: 2, manifest, files: fs2.map(f => ({ path: f.p, b64: f.b.toString('base64') })) }, PASS, FAST);
}
const walk = (dir: string): string[] => fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String) : [];

describe('a backup spelling a protected file another way is refused, and writes nothing (BK-1, BK-2)', () => {
  const NOTE: [string, string] = ['context/hello.md', 'made up note'];
  const cases: Array<[string, string]> = [
    ['Grants.json', JSON.stringify([grant('g_aaaaaaaaaaaa')])],
    ['GRANTS.JSON', JSON.stringify([grant('g_bbbbbbbbbbbb')])],
    ['Standby/Pack-Key', 'made-up-pack-key'],
    ['standby/Pack-Key', 'made-up-pack-key'],
    ['Backup-Server/state.json', JSON.stringify({ host: '203.0.113.9' })],
    ['backup-server/Id_ed25519', 'made-up ssh key'],
    ['Backup-Server/id_ed25519', 'made-up ssh key'],
    ['Vault.json', JSON.stringify({ v: 1, encrypted: false })],
    ['vault.json\u200b', '{}'],
    ['Local-Key', 'made-up'],
    ['Grants.Pause-All', ''],
    ['Chest/chest.json', JSON.stringify({ v: 1, items: [] })],
    ['Closed-Areas.json', JSON.stringify({ v: 1, closed: [] })],
    ['On-Device-Answers.json', JSON.stringify({ on: true })],
    ['Phone-Ask-Link.json', JSON.stringify({ on: true })],
    ['Tags.json', JSON.stringify({ v: 1, strictness: 'relaxed', secondOpinion: false, tags: [] })],
    ['Guard/settings.json', JSON.stringify({ v: 1, perTool: false })],
    ['Standby/state.json', JSON.stringify({ on: true })],
    ['Verify/wallet.json', '{}'],
    ['grants.json.', '[]'],
    ['grants.json ', '[]'],
    ['\uff47rants.json', '[]'],
    ['standby/pack-key\u00ad', 'k'],
    ['grants\u0000.json', '[]'],
  ];
  it.each(cases)('%j', (evil, body) => {
    const target = path.join(tmp('evil'), 'restored');
    expect(() => verifyBackup(crafted([NOTE, [evil, body]]), PASS)).toThrow(/cannot be restored|damaged/);
    expect(() => restoreBackup(crafted([NOTE, [evil, body]]), PASS, target, { encrypt: false, current: null })).toThrow(/cannot be restored|damaged/);
    expect(walk(target)).toEqual([]);
  });

  it('the auditor\'s backup with all four together is refused; nothing is written and no app is let in', () => {
    const target = path.join(tmp('four'), 'restored');
    const blob = crafted([NOTE, ['Grants.json', JSON.stringify([grant('g_cccccccccccc')])], ['Standby/Pack-Key', 'k'], ['Backup-Server/state.json', '{"host":"203.0.113.9"}'], ['Vault.json', '{}']]);
    expect(() => restoreBackup(blob, PASS, target, { encrypt: false, current: null })).toThrow(/damaged, or was changed/);
    expect(walk(target)).toEqual([]);
    expect(fs.existsSync(target) ? loadGrants(target) : []).toEqual([]);
  });

  it('two paths that are one file on a Mac are refused, in notes too', () => {
    for (const pair of [['context/Note.md', 'context/note.md'], ['context/caf\u00e9.md', 'context/cafe\u0301.md'], ['context/a.md', 'context/A.MD']]) {
      const target = path.join(tmp('dup'), 'restored');
      expect(() => restoreBackup(crafted([[pair[0], 'one'], [pair[1], 'two']]), PASS, target, { encrypt: false, current: null })).toThrow(/same file on a Mac/);
      expect(walk(target)).toEqual([]);
    }
  });

  it('the strict planner refuses such a name itself, whoever calls it', () => {
    const files = new Map([['Grants.json', Buffer.from(JSON.stringify([grant('g_dddddddddddd')]))]]);
    expect(() => planStrictRestore(files, null, 'none', '2026-11-28T00:00:00.000Z', false)).toThrow(/not a name Shrugbit writes/);
  });

  it('control: the same file spelled right restores, with every connection paused', () => {
    const target = path.join(tmp('ok'), 'restored');
    const r = restoreBackup(crafted([NOTE, ['context/Caf\u00e9 Notes.md', 'mixed case note names are the person\'s own'], ['grants.json', JSON.stringify([grant('g_eeeeeeeeeeee')])]]), PASS, target, { encrypt: false, current: null });
    expect(r.written).toBeGreaterThanOrEqual(3);
    const gs = loadGrants(target);
    expect(gs.length).toBe(1);
    expect(gs.every(g => !!g.paused)).toBe(true);
    expect(fs.readFileSync(path.join(target, 'context', 'Caf\u00e9 Notes.md'), 'utf8')).toContain('the person\'s own');
    forgetRoot(target);
  });

  it('control: a real vault backs up and restores, and a file put in the vault folder under an odd name is left out and named', () => {
    const root = tmp('real');
    registerRoot(root);
    addItem({ kind: 'note', text: 'Pelican quartet meets on Tuesdays.', share: 'personal', title: 'Birding Club' }, root);
    fs.writeFileSync(path.join(root, 'Icon\r'), 'finder icon');
    fs.writeFileSync(path.join(root, 'My Stray File.txt'), 'put here by hand');
    const { blob, leftOut } = makeBackup(root, PASS, { kdf: FAST });
    expect(leftOut.sort()).toEqual(['Icon\r', 'My Stray File.txt']);
    const target = path.join(tmp('real-r'), 'restored');
    restoreBackup(blob, PASS, target, { encrypt: false, current: null });
    forgetParsed(target);
    expect(listContext(target).map(f => f.body).join(' ')).toContain('Pelican quartet');
    forgetRoot(root); forgetRoot(target);
  });
});
