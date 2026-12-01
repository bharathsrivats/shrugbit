// What keeps working after the product is renamed. This file plays the product after two renames: it is called Zorbex
// now, was called Nebra before that, and Iota first. The names are made up so that a real rename of the product never
// changes what this file checks (scripts/rename.ts rewrites every other mention of the name).
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const names = vi.hoisted(() => ({
  BRAND: { name: 'Zorbex', slug: 'zorbex', envPrefix: 'ZORBEX' },
  LEGACY: [{ name: 'Nebra', slug: 'nebra', envPrefix: 'NEBRA' }, { name: 'Iota', slug: 'iota', envPrefix: 'IOTA' }],
}));
vi.mock('../src/brand.js', async importOriginal => ({ ...(await importOriginal<typeof import('../src/brand.js')>()), BRAND: names.BRAND, LEGACY: names.LEGACY }));

import { applyLegacyEnv } from '../src/legacy-env.js';
import { shrugbitHome, defaultHome, legacyAwarePath } from '../src/home.js';
import { KEYCHAIN_SERVICE, LEGACY_KEYCHAIN_SERVICES, keychainAvailable, keychainDelete, keychainGet, keychainSet } from '../src/secure/keychain.js';
import { formatRecovery, newDataKey, parseRecovery, recoveryWrap, unwrapDataKey } from '../src/secure/crypto.js';

const repoFile = (rel: string) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const tmp = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `brand-compat-${tag}-`));

describe('settings saved under an earlier name', () => {
  it('fill in today\'s name, newest earlier name first, and never replace a value set under today\'s name', () => {
    const env: NodeJS.ProcessEnv = { NEBRA_HOME: '/from-nebra', IOTA_HOME: '/from-iota', IOTA_TOKEN: 'tok', ZORBEX_PORT: '1', NEBRA_PORT: '2', NEBRA_: 'no name', OTHER_HOME: 'x' };
    const filled = applyLegacyEnv(env);
    expect(env.ZORBEX_HOME).toBe('/from-nebra');
    expect(env.ZORBEX_TOKEN).toBe('tok');
    expect(env.ZORBEX_PORT).toBe('1');
    expect(env.NEBRA_HOME).toBe('/from-nebra'); // the earlier one stays for anything older that reads it
    expect(env.ZORBEX_).toBeUndefined();
    expect(filled.sort()).toEqual(['ZORBEX_HOME', 'ZORBEX_TOKEN']);
  });

  it('are filled in as soon as the module is loaded, with nothing called', async () => {
    process.env.NEBRA_BRAND_COMPAT_PROBE = 'set the old way';
    delete process.env.ZORBEX_BRAND_COMPAT_PROBE;
    try {
      vi.resetModules();
      await import('../src/legacy-env.js');
      expect(process.env.ZORBEX_BRAND_COMPAT_PROBE).toBe('set the old way');
    } finally {
      delete process.env.NEBRA_BRAND_COMPAT_PROBE;
      delete process.env.ZORBEX_BRAND_COMPAT_PROBE;
    }
  });

  it('are filled in before anything else runs: the command line and the data folder load it first', () => {
    const firstImport = (rel: string) => fs.readFileSync(repoFile(rel), 'utf8').split('\n').find(l => /^import\s/.test(l));
    expect(firstImport('src/index.ts')).toMatch(/^import '\.\/legacy-env\.js';/);
    expect(firstImport('src/home.ts')).toMatch(/^import '\.\/legacy-env\.js';/);
  });
});

describe('the data folder in the home folder', () => {
  let home: string;
  beforeEach(() => { home = tmp('home'); });
  const at = (slug: string) => path.join(home, `.${slug}`);
  const vaultIn = (slug: string, marker: 'context' | 'vault.json' = 'context') => {
    fs.mkdirSync(at(slug), { recursive: true });
    if (marker === 'context') fs.mkdirSync(path.join(at(slug), 'context'));
    else fs.writeFileSync(path.join(at(slug), 'vault.json'), '{}');
  };

  it('is today\'s folder on a computer that never had one', () => {
    expect(defaultHome(home)).toBe(at('zorbex'));
  });

  it('is an earlier folder that holds a vault while today\'s holds none, the newest such name first', () => {
    vaultIn('iota');
    expect(defaultHome(home)).toBe(at('iota'));
    vaultIn('nebra', 'vault.json');
    expect(defaultHome(home)).toBe(at('nebra'));
  });

  it('stays the earlier vault when today\'s folder exists with no vault in it (empty, or only the feed database)', () => {
    vaultIn('iota');
    fs.mkdirSync(at('zorbex'));
    expect(defaultHome(home)).toBe(at('iota'));
    fs.writeFileSync(path.join(at('zorbex'), 'vault.db'), '');
    expect(defaultHome(home)).toBe(at('iota'));
  });

  it('is today\'s folder once it holds a vault, and an earlier folder without a vault is never chosen', () => {
    fs.mkdirSync(at('nebra'));
    expect(defaultHome(home)).toBe(at('zorbex'));
    vaultIn('iota');
    vaultIn('zorbex');
    expect(defaultHome(home)).toBe(at('zorbex'));
  });

  it('is what the app uses when no folder is set: the old vault is found through the home folder', () => {
    vaultIn('nebra');
    const saved = { HOME: process.env.HOME, SHRUGBIT_HOME: process.env.SHRUGBIT_HOME };
    try {
      process.env.HOME = home;
      delete process.env.SHRUGBIT_HOME;
      expect(shrugbitHome()).toBe(at('nebra'));
      process.env.SHRUGBIT_HOME = path.join(home, 'chosen');
      expect(shrugbitHome()).toBe(path.join(home, 'chosen'));
    } finally {
      for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
  });

  it('other files named after the product: today\'s if it exists, else an earlier one that exists, else today\'s', () => {
    const list = (slug: string) => path.join(home, `.${slug}-list.json`);
    expect(legacyAwarePath(list)).toBe(list('zorbex'));
    fs.writeFileSync(list('iota'), '{}');
    expect(legacyAwarePath(list)).toBe(list('iota'));
    fs.writeFileSync(list('zorbex'), '{}');
    expect(legacyAwarePath(list)).toBe(list('zorbex'));
  });
});

describe('the Keychain item that holds the vault key', () => {
  it('is filed under today\'s name; the earlier names are known, newest first', () => {
    expect(KEYCHAIN_SERVICE).toBe('Zorbex vault key');
    expect(LEGACY_KEYCHAIN_SERVICES).toEqual(['Nebra vault key', 'Iota vault key']);
  });

  // Real Keychain, but only under these made-up services and a random account: the product's own items are never touched.
  // Only with the real home folder: under a temporary HOME there is no login Keychain and macOS puts a dialog on the screen (2026-11-26).
  describe.runIf(process.platform === 'darwin' && keychainAvailable() && !process.env.CI && process.env.HOME === os.userInfo().homedir)('on this Mac', () => {
    const account = `brand-compat-${randomUUID()}`;
    const services = ['Zorbex vault key', 'Nebra vault key', 'Iota vault key'];
    afterAll(() => { for (const s of services) keychainDelete(account, s, []); });

    it('is read under an earlier name, written only under today\'s, and removed under every name', () => {
      keychainSet(account, 'key-from-iota', 'Iota vault key');
      expect(keychainGet(account)).toBe('key-from-iota');
      keychainSet(account, 'key-from-nebra', 'Nebra vault key');
      expect(keychainGet(account)).toBe('key-from-nebra');
      keychainSet(account, 'key-today');
      expect(keychainGet(account)).toBe('key-today');
      expect(keychainGet(account, 'Zorbex vault key', [])).toBe('key-today');
      expect(keychainGet(account, 'Nebra vault key', [])).toBe('key-from-nebra'); // writing today's never touched it
      expect(keychainDelete(account)).toBe(true);
      for (const s of services) expect(keychainGet(account, s, [])).toBeNull();
    });

    it('a vault that names its own service gets exactly that one, never another name\'s item', () => {
      keychainSet(account, 'key-today');
      expect(keychainGet(account, 'Iota vault key')).toBeNull();
      keychainDelete(account);
    });
  });
});

describe('recovery keys', () => {
  const secret = new Uint8Array(Array.from({ length: 20 }, (_, i) => (i * 37 + 11) & 255));
  const body = formatRecovery(secret, '');

  it('new keys start with today\'s name', () => {
    expect(formatRecovery(secret)).toBe(`ZORBEX-${body}`);
    expect(body).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
  });

  it('are accepted with today\'s name, an earlier name or no name, in any case and spacing', () => {
    for (const p of ['ZORBEX-', 'NEBRA-', 'IOTA-', 'nebra ', 'Iota', '']) {
      for (const key of [`${p}${body}`, `${p}${body}`.toLowerCase(), `${p}${body}`.replace(/-/g, ' ')]) expect(parseRecovery(key), key).toEqual(secret);
    }
  });

  it('are refused under a name never used, and when one character is missing or extra', () => {
    expect(parseRecovery(`QUARTZ-${body}`)).toBeNull();
    expect(parseRecovery(`NEBRA-${body.slice(0, -1)}`)).toBeNull();
    expect(parseRecovery(`${body}A`)).toBeNull();
    expect(parseRecovery(body.slice(1))).toBeNull();
  });

  it('are decided by length: a key with no name that begins with the letters of a name is read whole', () => {
    // A key whose own first characters spell ZORBEX (with 0 for O), and one that spells IOTA (10TA), typed with letters.
    for (const [start, typed] of [['Z0RBEX', 'ZORBEX'], ['10TA', 'IOTA']]) {
      const raw = start + body.replace(/-/g, '').slice(start.length);
      const own = parseRecovery(raw)!;
      expect(own).not.toBeNull();
      expect(parseRecovery(typed + raw.slice(start.length)), `${typed} typed for ${start}`).toEqual(own);
      expect(parseRecovery(`${typed}-${raw}`), 'the same key with the name in front').toEqual(own);
    }
  });

  it('a vault key wrapped under today\'s name opens with the key written under an earlier name', () => {
    const dk = newDataKey();
    const { wrap, recoveryKey } = recoveryWrap(dk, 'vault-1');
    expect(recoveryKey.startsWith('ZORBEX-')).toBe(true);
    expect(unwrapDataKey([wrap], 'vault-1', recoveryKey.replace(/^ZORBEX-/, 'IOTA-'))).toEqual(dk);
    expect(unwrapDataKey([wrap], 'vault-1', recoveryKey.replace(/^ZORBEX-/, 'QUARTZ-'))).toBeNull();
  });
});
