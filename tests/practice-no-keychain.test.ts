import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';

// A practice vault never touches the Mac's Keychain (UX audit, 2026-11-21: clicking "Turn on encryption" in the practice vault wrote a
// real "vault key" item into the owner's login Keychain, which nothing pointed to once the practice folder was deleted). The Keychain
// module is replaced here by spies, so these tests, and their failing-first runs, never touch the real Keychain.
const spies = vi.hoisted(() => ({ set: [] as string[], store: new Map<string, string>() }));
vi.mock('../src/secure/keychain.js', async importOriginal => {
  const real = await importOriginal<typeof import('../src/secure/keychain.js')>();
  return {
    ...real,
    keychainAvailable: () => true,
    keychainSet: (account: string, secret: string) => { spies.set.push(account); spies.store.set(account, secret); },
    keychainGet: (account: string) => spies.store.get(account) ?? null,
    keychainDelete: () => false,
  };
});

import { encryptVault, registerRoot } from '../src/secure/vault-fs.js';
import { addItem } from '../src/context/vault.js';
import { sqliteSnapshot } from '../src/understand/store.js';
import { openPractice, type Practice } from './helpers/ui-pages.js';
import { renderChest } from '../src/ui/chest.js';
import { renderVault } from '../src/ui/vault.js';

const dirs: string[] = [];
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-nokc-${tag}-`)); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
beforeEach(() => { spies.set.length = 0; spies.store.clear(); });

describe('a practice vault never writes to the Keychain', () => {
  it('encryptVault refuses keychain: true in a folder with the practice marker, and nothing is written', () => {
    const root = tmp('marker');
    registerRoot(root);
    addItem({ kind: 'about', text: 'Made-up note for the practice vault.', share: 'personal' }, root);
    fs.writeFileSync(path.join(root, 'practice-vault.json'), '{}');
    expect(() => encryptVault(root, { keychain: true, passphrase: undefined, snapshot: sqliteSnapshot })).toThrow(/practice vault does not use the Keychain/);
    expect(spies.set).toEqual([]);
  });

  it('a vault that is not a practice vault still uses the Keychain when asked (the rule is not a general switch-off)', () => {
    const root = tmp('plain');
    registerRoot(root);
    addItem({ kind: 'about', text: 'A real vault note.', share: 'personal' }, root);
    encryptVault(root, { keychain: true, passphrase: undefined, snapshot: sqliteSnapshot });
    expect(spies.set.length).toBe(1);
  });

  describe('through the real server on the practice vault', () => {
    let p: Practice;
    it('the Chest page does not offer the Keychain box, and the encrypt call with keychain true writes nothing and asks for a passphrase', async () => {
      p = await openPractice();
      try {
        const page = await p.get('/chest');
        expect(page.status).toBe(200);
        expect(page.text).not.toContain('id="kc"');
        expect(page.text.replace(/&#0?39;/g, "'")).toContain("This is the practice vault, so it does not use this Mac's Keychain");
        expect(page.text).not.toContain('No Keychain on this computer');
        const vaultPage = await p.get('/vault');
        expect(vaultPage.text).not.toContain('id="kc"');
        expect(vaultPage.text).not.toContain('No Keychain on this computer');
        const r = await p.post('/api/vault/encrypt', { keychain: true });
        expect(r.status).toBe(400);
        expect(spies.set).toEqual([]);
      } finally { await p.close(); }
    }, 120_000);
  });

  // 2026-11-22 (suite-fix-b): the Keychain sentence is absent only in a practice vault. tests/ui-simple-advanced.test.ts section 6 renders the
  // practice vault and records its absence there (CHANGED_SINCE); this test holds that every other vault where a Keychain exists still draws it.
  it('a vault that is not a practice vault still draws the Keychain box and its sentence on the Chest and Vault pages; a practice vault says why it has none', () => {
    const KC = "Keep the key in this Mac's Keychain, so Shrugbit opens without a password.";
    const norm = (h: string) => h.replace(/&#0?39;/g, "'");
    const chest = norm(renderChest('n', { keychainAvailable: true }));
    expect(chest).toContain('id="kc"');
    expect(chest).toContain(KC);
    const status = { encrypted: false, unlocked: true, methods: [], state: 'plain' } as never;
    const vault = norm(renderVault({ status, keychainAvailable: true, notes: 2, busy: false } as never, 'n'));
    expect(vault).toContain('id="kc"');
    expect(vault).toContain(KC);
    const practiceChest = norm(renderChest('n', { keychainAvailable: false, practice: true }));
    expect(practiceChest).not.toContain(KC);
    expect(practiceChest).toContain("This is the practice vault, so it does not use this Mac's Keychain");
    expect(practiceChest).not.toContain('No Keychain on this computer');
    expect(norm(renderChest('n', { keychainAvailable: false }))).toContain('No Keychain on this computer'); // a computer with no Keychain still says so
  });
});
