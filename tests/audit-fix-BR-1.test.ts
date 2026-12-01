// BR-1 (audit 2026-11-19): "Lock everything" that is still waiting for the vault to open leaves a plain mark (grants.pause-all) that
// the next load of the connections applies. A backup with connections copied grants.json as it stood and never the mark, so the restored
// vault let the app in: the person's stop was gone. The backup now applies the pending pause to its copy of the connections.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault, forgetRoot, registerRoot, unlock } from '../src/secure/vault-fs.js';
import { addItem } from '../src/context/vault.js';
import { authenticate, createGrant, loadGrants, pauseAllAtNextOpening, revokeGrant, resumeGrants } from '../src/connect/grants.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';

const FAST = { t: 1, m: 8192, p: 1 };
const PASS = 'made-up backup words for a test';
const made: string[] = [];
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `sb-fix-br1-${tag}-`)); made.push(d); return d; };
afterEach(() => { for (const d of made.splice(0)) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });

describe('BR-1: a pending "pause every app" survives a backup with connections', () => {
  it.each(['plain', 'encrypted'] as const)('%s vault: the restored app is refused, the revoked one stays revoked, the source is untouched by the backup, and Resume lets the app back', kind => {
    const root = tmp('src');
    registerRoot(root);
    addItem({ kind: 'note', text: 'A made-up note.', share: 'personal' }, root);
    const a = createGrant({ vendor: 'Made-up calendar', kinds: ['note'], shares: ['personal'] }, root);
    const b = createGrant({ vendor: 'Made-up mail', kinds: ['note'], shares: ['personal'] }, root);
    revokeGrant(b.grant.id, root);
    if (kind === 'encrypted') encryptVault(root, { keychain: false });
    pauseAllAtNextOpening(root);
    const { blob } = makeBackup(root, PASS, { kdf: FAST, withConnections: true });
    expect(fs.existsSync(path.join(root, 'grants.pause-all')), 'the backup does not apply the mark to the source itself').toBe(true);
    const target = path.join(tmp('to'), 'restored');
    const r = restoreBackup(blob, PASS, target);
    if (r.recoveryKey) unlock(target, r.recoveryKey);
    expect(authenticate(a.token, target), 'the paused app').toBeNull();
    expect(authenticate(b.token, target), 'the revoked app').toBeNull();
    const restored = loadGrants(target);
    expect(restored.find(g => g.id === a.grant.id)?.paused).toBeTruthy();
    expect(restored.find(g => g.id === b.grant.id)?.revoked).toBeTruthy();
    resumeGrants([a.grant.id], target);
    expect(authenticate(a.token, target), 'resume lets back the chosen app').not.toBeNull();
    expect(authenticate(b.token, target), 'resume never brings back a revoked app').toBeNull();
  });

  it('without a pending pause, connections come back as they were (control)', () => {
    const root = tmp('src2');
    registerRoot(root);
    const a = createGrant({ vendor: 'Made-up calendar', kinds: ['note'], shares: ['personal'] }, root);
    const { blob } = makeBackup(root, PASS, { kdf: FAST, withConnections: true });
    // Compared with the vault in use, where the connection is still live (as `shrugbit restore` does since 2026-11-21, restore-strict.ts).
    const target = path.join(tmp('to2'), 'restored');
    restoreBackup(blob, PASS, target, { current: root });
    expect(authenticate(a.token, target)).not.toBeNull();
    // With no vault to compare (a fresh computer), it comes back paused until the person resumes it: stricter, never looser.
    const fresh = path.join(tmp('to3'), 'restored');
    restoreBackup(blob, PASS, fresh, { current: null });
    expect(authenticate(a.token, fresh)).toBeNull();
  });
});
