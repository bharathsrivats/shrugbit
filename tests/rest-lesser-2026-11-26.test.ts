/**
 * Audit lens "rest" (2026-11-26), the three lesser findings, made-up data only:
 * 1. a note the person named "plan.tmp-v2.md" was hidden, left out of backups and left plain when encryption was turned on
 *    (any name containing ".tmp-" counted as a temporary file; now only atomicWrite's exact `.tmp-<pid>-<8 hex>`);
 * 2. a backup dropped an unreadable access-log line and still said every file was read (only the decisions journal was checked);
 * 3. the standby "tell pending" mark (plain by design) made every backup of an encrypted vault report a damaged file.
 */
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault, forgetRoot, registerRoot } from '../src/secure/vault-fs.js';
import { addItem, listContext } from '../src/context/vault.js';
import { makeBackup } from '../src/vault/backup.js';
import { appendAccess } from '../src/connect/ledger.js';
import { standbyTellAtNextOpening } from '../src/standby/sync.js';

const FAST = { t: 1, m: 8192, p: 1 };
const PP = 'correct horse battery staple';
const roots: string[] = [];
const fresh = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-restless-')); roots.push(r); registerRoot(r); return r; };
afterEach(() => { for (const r of roots.splice(0)) { forgetRoot(r); fs.rmSync(r, { recursive: true, force: true }); } });
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);

describe('rest lens, lesser findings', () => {
  it('a note whose name contains ".tmp-" is listed, backed up and sealed', () => {
    const root = fresh();
    addItem({ kind: 'note', text: 'ordinary note.', share: 'personal', title: 'Ordinary' }, root);
    fs.writeFileSync(path.join(root, 'context', 'plan.tmp-v2.md'), 'Numbat plan: the garage code is 4417.\n');
    expect(listContext(root).map(f => f.id)).toContain('plan.tmp-v2');
    const m = makeBackup(root, 'a long backup passphrase', { kdf: FAST }).manifest;
    expect(m.files.map(f => f.path)).toContain('context/plan.tmp-v2.md');
    encryptVault(root, { keychain: false, passphrase: PP });
    expect(walk(root).filter(f => fs.readFileSync(f).includes('Numbat'))).toEqual([]);
  });

  it('a backup names an access log with an unreadable line instead of saving it shorter as whole', () => {
    const root = fresh();
    encryptVault(root, { keychain: false, passphrase: PP });
    for (let i = 0; i < 4; i++) appendAccess({ grantId: null, vendor: 'Notes App', surface: 'mcp-http', action: 'fetch', ids: [`n-${i}`], bytes: 1, outcome: 'ok' }, root);
    const log = path.join(root, 'access-log.jsonl');
    const lines = fs.readFileSync(log, 'utf8').split('\n');
    lines[1] = `${lines[1].slice(0, -6)}AAAAAA`;
    fs.writeFileSync(log, lines.join('\n'));
    const m = makeBackup(root, 'a long backup passphrase', { kdf: FAST }).manifest;
    expect(m.unreadable).toContain('access-log.jsonl');
  });

  it('the standby tell mark does not make a backup of an encrypted vault report a damaged file', () => {
    const root = fresh();
    encryptVault(root, { keychain: false, passphrase: PP });
    standbyTellAtNextOpening(root);
    const m = makeBackup(root, 'a long backup passphrase', { kdf: FAST }).manifest;
    expect(m.unreadable).toEqual([]);
  });
});
