// r3 A-3 (2026-11-28): a vault from before signatures whose turn-on was interrupted (unsigned, 'migrating'). Finishing at unlock sealed files
// with the "signed since" mark before the record was signed; if it failed once more, the next unlock found marked files beside an unsigned
// record and refused for good, with the right passphrase. Made-up notes, passphrase only, temporary folders.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as vf from '../src/secure/vault-fs.js';
import { ensureHome } from '../src/home.js';

const PASS = 'made up horse 4417 lantern';
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) { vf.forgetRoot(d); try { fs.chmodSync(path.join(d, 'zz'), 0o700); } catch { /* none */ } fs.rmSync(d, { recursive: true, force: true }); } });
const metaOf = (root: string) => JSON.parse(fs.readFileSync(path.join(root, 'vault.json'), 'utf8')) as { mac?: string; state: string };

/** The older vault, stopped part-way: its record unsigned, its files still plain. */
function stopped(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-a3-')); dirs.push(root);
  ensureHome(root); vf.encryptVault(root, { passphrase: PASS }); vf.lock(root); vf.forgetRoot(root);
  const mj = path.join(root, 'vault.json');
  const m = JSON.parse(fs.readFileSync(mj, 'utf8'));
  delete m.mac; delete m.signedSeals; delete m.holds; m.state = 'migrating';
  const rm = (d: string) => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.lstatSync(p).isDirectory()) rm(p); else if (p !== mj) fs.rmSync(p); } };
  rm(root);
  fs.writeFileSync(mj, JSON.stringify(m));
  fs.writeFileSync(path.join(root, 'aa.json'), '{"made":"up"}');
  fs.mkdirSync(path.join(root, 'zz'));
  fs.writeFileSync(path.join(root, 'zz', 'x.json'), '{"made":"up2"}');
  return root;
}

describe('an older vault whose turn-on was interrupted', () => {
  it('a second failure while finishing never locks the owner out', () => {
    const root = stopped();
    fs.chmodSync(path.join(root, 'zz'), 0o500);
    for (let i = 0; i < 2; i++) { vf.forgetRoot(root); vf.registerRoot(root); expect(() => vf.unlock(root, PASS)).toThrow(vf.MigrationUnfinished); }
    expect(vf.vaultStatus(root).unlocked).toBe(false);
    fs.chmodSync(path.join(root, 'zz'), 0o700);
    vf.forgetRoot(root); vf.registerRoot(root);
    expect(vf.unlock(root, 'the wrong made up passphrase')).toBe(false);
    expect(vf.unlock(root, PASS)).toBe(true);
    expect(metaOf(root)).toMatchObject({ state: 'ready' });
    expect(metaOf(root).mac).toBeTruthy();
    expect(vf.readText(path.join(root, 'zz', 'x.json'))).toBe('{"made":"up2"}');
    expect(fs.readFileSync(path.join(root, 'zz', 'x.json'), 'utf8')).not.toContain('up2');
  });
  it('a stop between the two writes of the signing is finished at the next unlock', () => {
    const root = stopped();
    fs.chmodSync(path.join(root, 'zz'), 0o500);
    vf.registerRoot(root);
    expect(() => vf.unlock(root, PASS)).toThrow(vf.MigrationUnfinished);
    // The sealed copy is there, vault.json not yet signed: the copy's one signature is the record's own.
    const { mac: _m, ...unsigned } = metaOf(root);
    fs.writeFileSync(path.join(root, 'vault.json'), JSON.stringify(unsigned));
    fs.chmodSync(path.join(root, 'zz'), 0o700);
    vf.forgetRoot(root); vf.registerRoot(root);
    expect(vf.unlock(root, PASS)).toBe(true);
    expect(metaOf(root).state).toBe('ready');
  });
  it('control: an unsigned record edited to say migrating beside marked files and no copy is still refused', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-a3c-')); dirs.push(root);
    ensureHome(root); fs.writeFileSync(path.join(root, 'aa.json'), '{"made":"up"}');
    vf.encryptVault(root, { passphrase: PASS }); vf.forgetRoot(root);
    const { mac: _m, signedSeals: _s, ...m } = metaOf(root) as Record<string, unknown>;
    fs.writeFileSync(path.join(root, 'vault.json'), JSON.stringify({ ...m, state: 'migrating' }));
    fs.rmSync(path.join(root, 'sentinel', 'vault-meta.json'), { force: true });
    vf.registerRoot(root);
    expect(() => vf.unlock(root, PASS)).toThrow(/signed/);
  });
});
