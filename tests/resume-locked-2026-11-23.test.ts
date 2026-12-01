// `shrugbit resume` on a passphrase vault (2026-11-23, PER-13): the command runs in its own process, where a passphrase vault is locked, so it
// refused with only "Shrugbit is locked. Unlock it to continue." and no way forward (3 of 16 persona runs). It still refuses (every app stays
// paused: nothing is let back in without the person), but now says what happened to the apps and the way that works. Real command, real vault.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { encryptVault } from '../src/secure/vault-fs.js';
import { createGrant, loadGrants, pauseAllGrants } from '../src/connect/grants.js';
import { lock, registerRoot } from '../src/secure/vault-fs.js';
import { resumeLockedText } from '../src/cli-args.js';
import { ensureHome } from '../src/home.js';
import { createHash } from 'node:crypto';

const REPO = path.resolve(__dirname, '..');
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };
const cli = (args: string[], vault: string): Promise<{ out: string; err: string; code: number | null }> => new Promise(res => {
  const env = { ...process.env, HOME: tmp('shrugbit-resume-home-'), SHRUGBIT_HOME: vault, SHRUGBIT_APP_CONFIGS: tmp('shrugbit-resume-apps-') };
  delete env.SHRUGBIT_VAULT_KEY_FILE;
  const c = spawn(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), ...args], { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  c.stdout.on('data', d => { out += String(d); }); c.stderr.on('data', d => { err += String(d); });
  const t = setTimeout(() => c.kill('SIGKILL'), 40_000);
  c.on('exit', code => { clearTimeout(t); res({ out, err, code }); });
});

describe('shrugbit resume on a locked passphrase vault', () => {
  it('refuses, keeps every app paused, and says how to let them back in (the Share page after unlocking), not just "unlock it"', async () => {
    const root = tmp('shrugbit-resume-vault-');
    registerRoot(root);
    encryptVault(root, { passphrase: 'resume test passphrase long' });
    const { grant: g } = createGrant({ vendor: 'App one', kinds: ['about'], shares: ['personal'] }, root);
    pauseAllGrants(root);
    expect(loadGrants(root).find(x => x.id === g.id)?.paused).toBeTruthy();
    lock(root);
    // "Nothing resumed", measured directly: the connections file is byte for byte the same after the command.
    const file = ensureHome(root).grants;
    const hash = () => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    const before = hash();
    const r = await cli(['resume'], root);
    expect(hash()).toBe(before);
    expect(r.code).toBe(1);
    expect(r.out).not.toMatch(/resumed/);
    expect(r.err).toContain('Shrugbit is locked');
    expect(r.err).toContain('every paused app stays paused');
    expect(r.err).toContain('shrugbit open');
    expect(r.err).toContain('Resume');
    expect(r.err).toContain('Share page');
    expect(r.err).not.toMatch(/Unlock it to continue\.\s*$/);
  }, 120_000);

  it('the sentence names the apps, the command that opens the page, the page and the button, and never offers to type the passphrase here', () => {
    const t = resumeLockedText();
    for (const w of ['locked', 'every paused app stays paused', 'shrugbit open', 'passphrase', 'Share page', 'Resume']) expect(t).toContain(w);
    expect(t).not.toMatch(/—/);
  });
});
