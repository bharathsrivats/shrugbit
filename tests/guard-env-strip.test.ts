// The tool server behind Guard is someone else's code and gets none of Shrugbit's settings (tokens, folders, key files).
// Found 2026-11-10 by a red-team read of src/guard/guard.ts and src/guard/via-vault.ts: both places
// removed only variables starting with a hand-typed prefix that was not the program's, so every SHRUGBIT_* setting
// (SHRUGBIT_TOKEN, SHRUGBIT_VAULT_KEY_FILE ...) went to the wrapped server. The prefix now comes from src/brand.ts.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { runGuard } from '../src/guard/guard.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { BRAND, LEGACY, isOwnSetting } from '../src/brand.js';

const FIXTURE = path.resolve('tests/fixtures/env-dump-server.mjs');
const roots: string[] = [];
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-env-strip-')); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

describe('which settings are the program\'s own', () => {
  it('today\'s prefix and every earlier one count, a lookalike does not', () => {
    expect(isOwnSetting(`${BRAND.envPrefix}_TOKEN`)).toBe(true);
    for (const old of LEGACY) expect(isOwnSetting(`${old.envPrefix}_HOME`)).toBe(true);
    // The earlier-name path stays proven whatever LEGACY holds today (it is empty after the old name was retired).
    const earlier = { name: 'Earlier', slug: 'earlier', envPrefix: 'EARLIER' };
    expect(isOwnSetting('EARLIER_TOKEN', BRAND, [earlier])).toBe(true);
    expect(isOwnSetting('EARLIER_TOKEN')).toBe(LEGACY.some(l => l.envPrefix === 'EARLIER'));
    expect(isOwnSetting('PATH')).toBe(false);
    expect(isOwnSetting(`${BRAND.envPrefix}X_TOKEN`)).toBe(false);
    expect(isOwnSetting(BRAND.envPrefix)).toBe(false);
  });
});

describe('no place spells the settings prefix by hand', () => {
  it('only src/brand.ts holds a bare settings prefix; every other place asks isOwnSetting (the old literal in two places was the defect)', () => {
    const hits: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (/\.(ts|mts|js|mjs)$/.test(e.name) && f !== path.resolve('src/brand.ts')) {
        const src = fs.readFileSync(f, 'utf8');
        for (const p of [BRAND, ...LEGACY].map(b => b.envPrefix)) if (new RegExp(`['"\`]${p}_['"\`]`).test(src)) hits.push(`${f} spells '${p}_'`);
      } } };
    walk(path.resolve('src'));
    expect(hits).toEqual([]);
  });
});

describe('the server behind Guard', () => {
  it('starts without any Shrugbit setting, under today\'s name or an earlier one, and keeps the ordinary ones', async () => {
    const root = tmp();
    encryptVault(root, { keychain: false, passphrase: 'env strip test passphrase, long enough' });
    const dump = path.join(tmp(), 'env.json');
    const planted: Record<string, string> = {
      [`${BRAND.envPrefix}_TOKEN`]: 'planted-token', [`${BRAND.envPrefix}_VAULT_KEY_FILE`]: '/planted/key', ...Object.fromEntries(LEGACY.map(l => [`${l.envPrefix}_TOKEN`, 'planted-old'])),
      ENV_DUMP: dump, ORDINARY_SETTING: 'kept',
    };
    const before: Record<string, string | undefined> = {};
    for (const k of Object.keys(planted)) { before[k] = process.env[k]; process.env[k] = planted[k]; }
    const input = new PassThrough(); const output = new PassThrough();
    try {
      const done = runGuard({ root, name: 'Notes', command: process.execPath, args: [FIXTURE], input, output });
      const t0 = Date.now();
      while (!fs.existsSync(dump) && Date.now() - t0 < 8000) await new Promise(r => setTimeout(r, 25));
      input.end();
      await done;
      const keys = JSON.parse(fs.readFileSync(dump, 'utf8')) as string[];
      expect(keys).toContain('ORDINARY_SETTING');
      expect(keys.filter(k => isOwnSetting(k))).toEqual([]);
    } finally {
      for (const k of Object.keys(planted)) { if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; }
    }
  });
});
