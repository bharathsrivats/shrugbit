// The first step on a cloud server, through the real command: the vault is encrypted with a passphrase typed twice (piped here),
// the recovery key is printed once, a weak or mistyped passphrase changes nothing, and running it again changes nothing.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { vaultStatus } from '../src/secure/vault-fs.js';
import { weakPassphrase } from '../src/secure/passphrase.js';

const run = (home: string, input: string) => spawnSync('npx', ['tsx', 'src/index.ts', 'vault-init'], { input, encoding: 'utf8', env: { ...process.env, SHRUGBIT_HOME: home }, timeout: 120_000 });

describe('vault-init', () => {
  it('encrypts with the passphrase and prints the recovery key once; a second run changes nothing', () => {
    // A folder that does not exist yet, as on a new server.
    const home = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-init-')), 'data', 'vault');
    const pass = 'correct horse battery staple';
    const r = run(home, `${pass}\n${pass}\n`);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/recovery key/i);
    expect(r.stdout).not.toContain(pass);
    const st = vaultStatus(home);
    expect(st.encrypted).toBe(true);
    expect(st.methods).toContain('passphrase');
    const again = run(home, `${pass}\n${pass}\n`);
    expect(again.status).toBe(0);
    expect(again.stdout).toMatch(/already encrypted/);
  }, 120_000);
  it('a mistyped or weak passphrase changes nothing', () => {
    for (const input of ['first passphrase long enough\nsecond passphrase different\n', 'short\nshort\n', 'abababababababab\nabababababababab\n']) {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-init-'));
      const r = run(home, input);
      expect(r.status, input).not.toBe(0);
      expect(r.stderr + r.stdout).toMatch(/Nothing changed/);
      expect(vaultStatus(home).encrypted).toBe(false);
    }
  }, 180_000);
  it('the strength rule', () => {
    expect(weakPassphrase('short')).toMatch(/12/);
    expect(weakPassphrase('aaaaaaaaaaaaaaaa')).toMatch(/too few/);
    expect(weakPassphrase('abcabcabcabcabc')).toMatch(/too few|repeated/);
    expect(weakPassphrase('correct horse battery staple')).toBeNull();
    // Common roots and keyboard or number runs are what an offline guesser tries first (scripts/crack-cost.ts).
    for (const p of ['password1234', 'Qwerty123456!', 'iloveyou2024!!', '1234567890ab', 'Admin_asdf_2026']) expect(weakPassphrase(p), p).toMatch(/common password/);
    for (const p of ['lantern pebble orbit meadow', 'remote mode test passphrase, long', 'password-blue-kettle-orbit']) expect(weakPassphrase(p), p).toBeNull();
  });
});
