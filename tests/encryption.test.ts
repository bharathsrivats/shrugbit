import { describe, it, expect, beforeEach, afterEach, afterAll } from 'vitest';
import { readBudgets } from '../src/verify/holder.js';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import {
  deriveKeys, formatRecovery, keyCheck, newDataKey, openFile, openLine, parseRecovery, passphraseWrap, sealFile, sealLine,
  unwrapDataKey, VaultError,
} from '../src/secure/crypto.js';
import {
  decryptVault, encryptVault, finishMigration, forgetRoot, listNames, lock, registerRoot, unlock, vaultStatus, removeKeychainUnlock } from '../src/secure/vault-fs.js';
import { keychainAvailable, keychainDelete, keychainGet } from '../src/secure/keychain.js';
import { addItem, forgetParsed, listContext, parsedCount, trashItem, updateItem } from '../src/context/vault.js';
import { authenticate, createGrant, loadGrants } from '../src/connect/grants.js';
import { appendAccess, readAccess } from '../src/connect/ledger.js';
import { readSlice, writeSlice } from '../src/connect/slices.js';
import { listProposals, proposeMemory } from '../src/connect/inbox.js';
import * as market from '../src/market/market.js';
import { IndexStore, closeIndex, sqliteSnapshot } from '../src/understand/store.js';
import { createUiServer } from '../src/server.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';

const tmp = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-enc-${tag}-`));
const PASS = 'correct horse battery';

function allFiles(dir: string, out: string[] = []): string[] {
  for (const n of fs.readdirSync(dir)) {
    const full = path.join(dir, n);
    const st = fs.lstatSync(full);
    if (st.isDirectory()) allFiles(full, out); else out.push(full);
  }
  return out;
}

/** Every planted string, searched in every byte and every file name under the vault. */
function plainHits(root: string, planted: string[]): string[] {
  const hits: string[] = [];
  for (const f of allFiles(root)) {
    const buf = fs.readFileSync(f);
    const rel = path.relative(root, f);
    for (const p of planted) {
      // The most distinctive word of each planted phrase must not show up in any file name either.
      const word = p.split(/[\s-]+/).sort((a, b) => b.length - a.length)[0].toLowerCase();
      if (buf.includes(p) || buf.includes(Buffer.from(p).toString('base64')) || rel.toLowerCase().includes(word)) hits.push(`${p} in ${rel}`);
    }
  }
  return hits;
}

describe('crypto primitives', () => {
  const dk = newDataKey();
  const keys = deriveKeys(dk, 'vault-a');

  it('a sealed file opens only unchanged, in its own vault, at its own path', () => {
    const plain = new TextEncoder().encode('blood type O negative');
    const sealed = sealFile(keys, 'vault-a', 'context/x.sbe', plain);
    expect(Buffer.from(openFile(keys, 'vault-a', 'context/x.sbe', sealed)).toString()).toBe('blood type O negative');
    for (const i of [0, 5, 30, sealed.length - 1]) {
      const bad = sealed.slice(); bad[i] ^= 1;
      expect(() => openFile(keys, 'vault-a', 'context/x.sbe', bad), `byte ${i}`).toThrow(VaultError);
    }
    expect(() => openFile(keys, 'vault-a', 'grants.json', sealed)).toThrow(/changed, damaged or moved/);
    expect(() => openFile(keys, 'vault-b', 'context/x.sbe', sealed)).toThrow(VaultError);
    expect(() => openFile(deriveKeys(newDataKey(), 'vault-a'), 'vault-a', 'context/x.sbe', sealed)).toThrow(VaultError);
  });

  it('log lines are sealed one by one and refuse edits or transplant', () => {
    const line = sealLine(keys, 'vault-a', 'access-log.jsonl', '{"a":1}');
    expect(openLine(keys, 'vault-a', 'access-log.jsonl', line)).toBe('{"a":1}');
    expect(openLine(keys, 'vault-a', 'ledger.jsonl', line)).toBeNull();
    const at = line.length - 3; // a character whose six bits all land in the tag
    const tampered = line.slice(0, at) + (line[at] === 'A' ? 'B' : 'A') + line.slice(at + 1);
    expect(tampered).not.toBe(line);
    expect(openLine(keys, 'vault-a', 'access-log.jsonl', tampered)).toBeNull();
    expect(openLine(keys, 'vault-a', 'access-log.jsonl', '{"forged":true}')).toBeNull();
  });

  it('recovery keys survive how people copy them, and reject everything else', () => {
    const secret = new Uint8Array(20).map((_, i) => i * 13);
    const k = formatRecovery(secret);
    expect(k).toMatch(/^SHRUGBIT-([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(parseRecovery(k)).toEqual(secret);
    expect(parseRecovery(k.toLowerCase())).toEqual(secret);
    expect(parseRecovery(k.replace(/-/g, ' '))).toEqual(secret);
    expect(parseRecovery(k.replace(/0/g, 'O'))).toEqual(secret);
    expect(parseRecovery(k.slice(0, -1))).toBeNull();
    expect(parseRecovery('correct horse battery')).toBeNull();
  });

  it('a passphrase opens its wrap, a wrong one does not, and a tampered cost is refused', () => {
    const w = passphraseWrap(dk, 'vault-a', PASS, { t: 1, m: 256, p: 1 });
    expect(unwrapDataKey([w], 'vault-a', PASS)).toEqual(dk);
    expect(unwrapDataKey([w], 'vault-a', 'wrong horse battery')).toBeNull();
    expect(unwrapDataKey([{ ...w, kdf: { t: 1, m: 4_000_000, p: 1 } }], 'vault-a', PASS)).toBeNull();
    expect(keyCheck(keys)).not.toBe(keyCheck(deriveKeys(newDataKey(), 'vault-a')));
  });
});

describe('an encrypted vault, end to end', () => {
  // Every test gets its own freshly built and encrypted vault (beforeEach) and removes it (afterEach), so no test depends on
  // what another left behind and the file passes in any order.
  let root = '';
  const planted = ['Zyxquartz project kickoff', 'metformin 500mg nightly', 'O negative Quillfeather', 'hunter2-plumbus', 'slicenote-ketchupwhale', 'proposal-crumpetlogic'];
  let token = '';
  let recoveryKey = '';
  let before: Array<{ id: string; body: string; share: string }> = [];
  let grantId = '';

  /** What "new writes are sealed too" leaves behind, for the tests that start from a vault with one more note and an index probe. */
  const addNewNoteAndProbe = () => {
    addItem({ kind: 'note', text: 'Newnote Pelicanrocket after encryption.', share: 'personal' }, root);
    const store = new IndexStore(root);
    store.setMeta('probe', 'Pelicanrocket index meta');
    store.close();
  };

  afterEach(() => {
    closeIndex(root);
    forgetRoot(root);
    fs.rmSync(root, { recursive: true, force: true });
  });

  beforeEach(() => {
    root = tmp('e2e');
    addItem({ kind: 'note', text: 'Zyxquartz project kickoff is on Monday.', share: 'personal' }, root);
    addItem({ kind: 'about', text: 'Takes metformin 500mg nightly.', share: 'personal' }, root);
    const blood = addItem({ kind: 'about', text: 'Blood type O negative Quillfeather.', share: 'private' }, root);
    addItem({ kind: 'note', text: 'The wifi password is hunter2-plumbus', share: 'personal' }, root);
    const g = createGrant({ vendor: 'Encrypted app', kinds: ['about', 'note'], shares: ['personal'], allowSlice: true, allowProposals: true }, root);
    token = g.token; grantId = g.grant.id;
    writeSlice(g.grant, { content: '- slicenote-ketchupwhale' }, root);
    proposeMemory(g.grant, { text: 'proposal-crumpetlogic' }, root);
    appendAccess({ grantId: g.grant.id, vendor: 'Encrypted app', surface: 'mcp-http', action: 'fetch', ids: ['x'], bytes: 10, outcome: 'ok' }, root);
    market.updateProfile({ budgets: { furniture: 777 } }, root);
    trashItem(blood.id, root);
    addItem({ kind: 'about', text: 'Blood type O negative Quillfeather.', share: 'private' }, root);
    const store = new IndexStore(root);
    store.replaceChunks([{ id: 'c1', fileId: 'f1', ord: 0, heading: 'h', text: 'Zyxquartz project kickoff index text', hash: 'h1', kind: 'note', share: 'personal', title: 't', tokens: 5 }]);
    store.putVectors([{ chunkId: 'c1', role: 'raw', model: 'm', vec: new Float32Array([0.6, 0.8]) }]);
    store.close();
    before = listContext(root).map(f => ({ id: f.id, body: f.body, share: f.share })).sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(plainHits(root, planted).length).toBeGreaterThan(0); // the check can see plain text
    const r = encryptVault(root, { keychain: false, passphrase: PASS, snapshot: sqliteSnapshot });
    recoveryKey = r.recoveryKey;
    expect(r.databases).toBe(1);
  });

  it('no planted text is left anywhere on disk, in contents or in file names', () => {
    expect(plainHits(root, planted)).toEqual([]);
    const ctx = fs.readdirSync(path.join(root, 'context'));
    expect(ctx.length).toBe(before.length);
    expect(ctx.every(n => /^[a-z2-7]{26}\.sbe$/.test(n))).toBe(true);
    expect(fs.existsSync(path.join(root, 'index.db'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'index.db.sbe'))).toBe(true);
    const meta = JSON.parse(fs.readFileSync(path.join(root, 'vault.json'), 'utf8'));
    expect(meta).toMatchObject({ encrypted: true, state: 'ready' });
  });

  it('everything reads back exactly as before', () => {
    const after = listContext(root).map(f => ({ id: f.id, body: f.body, share: f.share })).sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(after).toEqual(before);
    expect(authenticate(token, root)?.id).toBe(grantId);
    expect(readAccess(root)[0]).toMatchObject({ vendor: 'Encrypted app', action: 'fetch' });
    expect(readSlice(grantId, root)?.content).toBe('- slicenote-ketchupwhale');
    expect(listProposals(root)[0]?.text).toBe('proposal-crumpetlogic');
    // Budgets live in the wallet since 2026-10-11 (one budget book); the round trip is the same.
    expect(readBudgets(root).byCategory.furniture).toBe(777);
    const store = new IndexStore(root);
    expect(store.chunks().map(c => c.text)).toEqual(['Zyxquartz project kickoff index text']);
    expect(Array.from(store.vectors('m').get('c1')!.get('raw')!)).toEqual([expect.closeTo(0.6), expect.closeTo(0.8)]);
    store.close();
  });

  it('new writes are sealed too, and the index is saved sealed', () => {
    addItem({ kind: 'note', text: 'Newnote Pelicanrocket after encryption.', share: 'personal' }, root);
    const store = new IndexStore(root);
    store.setMeta('probe', 'Pelicanrocket index meta');
    store.close();
    expect(plainHits(root, ['Newnote Pelicanrocket', 'Pelicanrocket index meta'])).toEqual([]);
    closeIndex(root);
    const again = new IndexStore(root);
    expect(again.getMeta('probe')).toBe('Pelicanrocket index meta');
    again.close();
  });

  it('locked, nothing reads; a wrong secret stays locked; passphrase and recovery key both unlock', () => {
    addNewNoteAndProbe();
    lock(root);
    expect(vaultStatus(root)).toMatchObject({ encrypted: true, unlocked: false });
    expect(() => listContext(root)).toThrow(/locked/);
    expect(() => loadGrants(root)).toThrow(/locked/);
    expect(() => readAccess(root)).toThrow(/locked/);
    expect(() => new IndexStore(root)).toThrow(/locked/);
    expect(unlock(root, 'wrong horse battery')).toBe(false);
    expect(unlock(root, 'SHRUGBIT-0000-0000-0000-0000-0000-0000-0000-0000')).toBe(false);
    expect(unlock(root, PASS)).toBe(true);
    expect(listContext(root).length).toBe(before.length + 1);
    lock(root);
    expect(unlock(root, recoveryKey.toLowerCase().replace(/-/g, ' '))).toBe(true);
    expect(listContext(root).length).toBe(before.length + 1);
  });

  it('a damaged note is reported, not hidden and not fatal; a swapped note is caught', () => {
    addNewNoteAndProbe();
    const dir = path.join(root, 'context');
    const [a, b] = fs.readdirSync(dir).sort();
    const bufA = fs.readFileSync(path.join(dir, a));
    const bufB = fs.readFileSync(path.join(dir, b));
    const flipped = Buffer.from(bufA); flipped[flipped.length - 5] ^= 0xff;
    fs.writeFileSync(path.join(dir, a), flipped);
    const r1 = listNames(dir);
    expect(r1.damaged).toEqual([a]);
    expect(listContext(root).length).toBe(before.length); // one of before.length + 1 is damaged
    fs.writeFileSync(path.join(dir, a), bufA); // restore
    fs.copyFileSync(path.join(dir, a), path.join(dir, b)); // a's sealed bytes under b's name
    expect(listNames(dir).damaged).toEqual([b]);
    // Turning encryption off refuses while a file is damaged, and names it.
    expect(() => decryptVault(root, { restoreDb: () => {} })).toThrow(/could not be decrypted: context\//);
    expect(vaultStatus(root).encrypted).toBe(true);
    fs.writeFileSync(path.join(dir, b), bufB);
    expect(listNames(dir).damaged).toEqual([]);
  });

  it('a plain file planted where a sealed one belongs is refused; forged log lines are ignored', () => {
    const grantsFile = path.join(root, 'grants.json');
    const sealed = fs.readFileSync(grantsFile);
    fs.writeFileSync(grantsFile, JSON.stringify([{ id: 'g_forged', tokenHash: 'x' }]));
    expect(() => loadGrants(root)).toThrow(/not an encrypted Shrugbit file/);
    fs.writeFileSync(grantsFile, sealed);
    fs.appendFileSync(path.join(root, 'access-log.jsonl'), `${JSON.stringify({ vendor: 'forged', action: 'fetch' })}\n`);
    expect(readAccess(root).some(e => e.vendor === 'forged')).toBe(false);
  });

  it('a Markdown file you drop into the notes folder is read, then sealed on its next save', () => {
    fs.writeFileSync(path.join(root, 'context', 'dropped-in.md'), '---\nshrugbit:\n  share: personal\n---\nDropped Wombatlantern note.\n');
    const f = listContext(root).find(x => x.id === 'dropped-in');
    expect(f?.body).toBe('Dropped Wombatlantern note.');
    updateItem('dropped-in', { priority: 4 }, root);
    expect(fs.existsSync(path.join(root, 'context', 'dropped-in.md'))).toBe(false);
    expect(plainHits(root, ['Wombatlantern'])).toEqual([]);
    expect(listContext(root).find(x => x.id === 'dropped-in')?.priority).toBe(4);
  });

  it('a key file unlocks a server with no login session, but only if nobody else can read it', () => {
    const keyFile = path.join(tmp('key'), 'vault.key');
    fs.writeFileSync(keyFile, recoveryKey, { mode: 0o600 });
    const prev = process.env.SHRUGBIT_VAULT_KEY_FILE;
    process.env.SHRUGBIT_VAULT_KEY_FILE = keyFile;
    try {
      forgetRoot(root); registerRoot(root);
      expect(vaultStatus(root).unlocked).toBe(true);
      fs.chmodSync(keyFile, 0o644);
      forgetRoot(root); registerRoot(root);
      expect(vaultStatus(root).unlocked).toBe(false);
    } finally {
      if (prev === undefined) delete process.env.SHRUGBIT_VAULT_KEY_FILE; else process.env.SHRUGBIT_VAULT_KEY_FILE = prev;
      expect(unlock(root, PASS)).toBe(true);
    }
  });

  it('an interrupted encryption finishes on the next run', () => {
    // A GENUINE stop: encryption is turned on for a plain vault and a write is made to fail at the real rename of the first note
    // (after the signed first record is on disk), so the state on disk is exactly what a crash leaves. No hand-made record.
    const dir = tmp('interrupted');
    registerRoot(dir);
    addItem({ kind: 'note', text: 'Plain note before encryption.', share: 'personal' }, dir);
    fs.writeFileSync(path.join(dir, 'zz-config.json'), '{"note":"Leftover Gingerquasar config"}');
    const realRename = fs.renameSync;
    fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
      if (path.relative(dir, String(to)).split(path.sep)[0] === 'context') throw new Error('injected stop at the first note');
      realRename(from, to);
    }) as typeof fs.renameSync;
    try { expect(() => encryptVault(dir, { keychain: false, passphrase: PASS, snapshot: sqliteSnapshot })).toThrow(/injected stop/); }
    finally { fs.renameSync = realRename; }
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'vault.json'), 'utf8')).state).toBe('migrating');
    expect(plainHits(dir, ['Gingerquasar']).length).toBeGreaterThan(0); // the stop left plain text on disk
    const r = finishMigration(dir, sqliteSnapshot);
    expect(r.files).toBeGreaterThanOrEqual(1);
    expect(plainHits(dir, ['Gingerquasar'])).toEqual([]);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'vault.json'), 'utf8')).state).toBe('ready');
    expect(listContext(dir).some(f => f.body.includes('Plain note before encryption'))).toBe(true);
    // The same genuine stop, picked up by a fresh start and the passphrase: nothing lost, nothing left plain.
    const dir2 = tmp('interrupted-restart');
    registerRoot(dir2);
    addItem({ kind: 'note', text: 'Second plain note.', share: 'personal' }, dir2);
    fs.writeFileSync(path.join(dir2, 'zz-config.json'), '{"note":"Leftover Gingerquasar config"}');
    fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
      if (path.relative(dir2, String(to)).split(path.sep)[0] === 'context') throw new Error('injected stop at the first note');
      realRename(from, to);
    }) as typeof fs.renameSync;
    try { expect(() => encryptVault(dir2, { keychain: false, passphrase: PASS, snapshot: sqliteSnapshot })).toThrow(/injected stop/); }
    finally { fs.renameSync = realRename; }
    forgetRoot(dir2); registerRoot(dir2);
    expect(vaultStatus(dir2).state).toBe('migrating');
    expect(unlock(dir2, PASS)).toBe(true);
    expect(vaultStatus(dir2).state).toBe('ready');
    expect(plainHits(dir2, ['Gingerquasar'])).toEqual([]);
    expect(listContext(dir2).some(f => f.body.includes('Second plain note'))).toBe(true);
    forgetRoot(dir); forgetRoot(dir2);
    fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(dir2, { recursive: true, force: true });
  });

  it('a hand-forged "migrating" record on a finished encrypted vault is refused, not recovered', () => {
    fs.writeFileSync(path.join(root, 'config.json'), '{"note":"Leftover Gingerquasar config"}');
    const meta = JSON.parse(fs.readFileSync(path.join(root, 'vault.json'), 'utf8'));
    fs.writeFileSync(path.join(root, 'vault.json'), JSON.stringify({ ...meta, state: 'migrating' }));
    forgetRoot(root); registerRoot(root);
    // The record's signature is checked when the key is used: the right passphrase is refused with "damaged", and nothing is finished.
    expect(() => unlock(root, PASS)).toThrow(/vault record \(vault\.json\).*changed outside Shrugbit/);
    expect(vaultStatus(root)).toMatchObject({ encrypted: true, unlocked: false, damaged: true });
    expect(vaultStatus(root).unlocked).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'vault.json'), 'utf8')).state).toBe('migrating'); // nothing was "finished"
  });

  it('turning encryption off writes everything back in plain form, index included', () => {
    addNewNoteAndProbe();
    const titles = listContext(root).map(f => f.id).sort();
    closeIndex(root);
    decryptVault(root, { restoreDb: (file, data) => fs.writeFileSync(file, data, { mode: 0o600 }) });
    expect(vaultStatus(root).encrypted).toBe(false);
    expect(allFiles(root).filter(f => f.endsWith('.sbe'))).toEqual([]);
    expect(listContext(root).map(f => f.id).sort()).toEqual(titles);
    expect(fs.readdirSync(path.join(root, 'context')).some(n => n.startsWith('note-zyxquartz'))).toBe(true);
    expect(authenticate(token, root)?.id).toBe(grantId);
    expect(readSlice(grantId, root)?.content).toBe('- slicenote-ketchupwhale');
    const store = new IndexStore(root);
    expect(store.getMeta('probe')).toBe('Pelicanrocket index meta');
    store.close();
    expect(() => decryptVault(root)).toThrow(/not encrypted/);
  });
});

describe('the listing cache and the lock', () => {
  it('locking drops parsed notes from memory, so a locked vault never serves text from the cache', () => {
    const root = tmp('cache-lock');
    addItem({ kind: 'note', text: 'PLANTED-CACHE-TEXT lives in a note.', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: PASS, snapshot: sqliteSnapshot });
    expect(listContext(root).map(f => f.body).join()).toContain('PLANTED-CACHE-TEXT'); // cache now warm
    expect(parsedCount(root)).toBe(1);
    lock(root);
    expect(parsedCount(root)).toBe(0);
    let served = '';
    try { served = listContext(root).map(f => f.body).join(); } catch { served = ''; }
    expect(served).not.toContain('PLANTED-CACHE-TEXT');
    expect(unlock(root, PASS)).toBe(true);
    expect(listContext(root).map(f => f.body).join()).toContain('PLANTED-CACHE-TEXT');
  });
});

describe('speed with encryption on', () => {
  // Measured so the verdict does not depend on what else the computer is doing (this test failed under load on
  // 2026-09-29, 2026-10-01 morning, and twice in the 2026-10-01 determinism matrix): two vaults with the same 300
  // notes side by side, plain and encrypted, measured alternately so a burst of load lands on both, as processor
  // time (not wall time), the median of seven rounds each. The budget is unchanged.
  it('costs at most 1.5x plain plus 60 ms to list 300 notes, cold (just unlocked) and warm', () => {
    const plainRoot = tmp('speed-plain');
    const encRoot = tmp('speed-enc');
    for (const root of [plainRoot, encRoot]) {
      for (let i = 0; i < 300; i++) addItem({ kind: 'note', text: `Note number ${i} about topic ${i % 17}. `.repeat(8).trim(), share: 'personal', maxChars: 5000 }, root);
    }
    const { recoveryKey } = encryptVault(encRoot, { keychain: false, passphrase: PASS, snapshot: sqliteSnapshot });
    // The first open of any freshly written file costs about 3 ms on this Mac (the OS inspects new files), plain or not.
    for (const root of [plainRoot, encRoot]) for (const n of fs.readdirSync(path.join(root, 'context'))) fs.readFileSync(path.join(root, 'context', n));
    const cpu = (root: string) => { const c0 = process.cpuUsage(); expect(listContext(root).length).toBe(300); const c = process.cpuUsage(c0); return (c.user + c.system) / 1000; };
    cpu(plainRoot); // warm up the parsers so both sides are measured the same way
    const median = (xs: number[]) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    const r = { plainCold: [] as number[], plainWarm: [] as number[], encCold: [] as number[], encWarm: [] as number[] };
    for (let round = 0; round < 7; round++) {
      // "Cold" means nothing parsed or decrypted in memory: just unlocked (the recovery key skips the slow key setting).
      forgetParsed(plainRoot);
      r.plainCold.push(cpu(plainRoot));
      r.plainWarm.push(cpu(plainRoot));
      forgetRoot(encRoot);
      expect(unlock(encRoot, recoveryKey)).toBe(true);
      forgetParsed(encRoot);
      r.encCold.push(cpu(encRoot));
      r.encWarm.push(cpu(encRoot));
    }
    const [pc, pw, ec, ew] = [median(r.plainCold), median(r.plainWarm), median(r.encCold), median(r.encWarm)];
    const msg = `processor time, median of 7: plain ${pc.toFixed(0)}/${pw.toFixed(0)} ms, encrypted ${ec.toFixed(0)}/${ew.toFixed(0)} ms (cold/warm)`;
    expect(ec, msg).toBeLessThan(pc * 1.5 + 60);
    expect(ew, msg).toBeLessThan(pw * 1.5 + 60);
    console.log(msg);
  });
});

async function freePort(): Promise<number> {
  return new Promise(resolve => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
  });
}

describe('the app and connected apps while locked', () => {
  // Fresh vault, grant and servers for every test (beforeEach), removed after it (afterEach): any order passes.
  let root = '';
  let port = 0;
  let server: http.Server;
  let mcp: http.Server;
  let mcpPort = 0;
  let token = '';

  beforeEach(async () => {
    root = tmp('server');
    addItem({ kind: 'note', text: 'Server Marzipanorbit note.', share: 'personal' }, root);
    token = createGrant({ vendor: 'Locked test app', kinds: ['note'], shares: ['personal'] }, root).token;
    port = await freePort();
    server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    const started = await startMcpHttp({ port: 0, root });
    mcp = started.server; mcpPort = started.port;
  });
  afterEach(async () => {
    await Promise.all([server, mcp].map(s => new Promise<void>(r => { s.close(() => r()); (s as any).closeAllConnections?.(); })));
    closeIndex(root);
    forgetRoot(root);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const encryptFromApp = async () => {
    const r = await post('/api/vault/encrypt', { keychain: false, passphrase: PASS, again: PASS });
    expect(r.status).toBe(200);
  };

  const origin = () => `http://127.0.0.1:${port}`;
  const post = async (p: string, body: unknown) => {
    const r = await fetch(`${origin()}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin() }, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json() as any };
  };
  const mcpCall = async () => {
    const r = await fetch(`http://127.0.0.1:${mcpPort}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    return { status: r.status, json: await r.json() as any };
  };

  it('the disk check finds your text while the vault is plain', async () => {
    const r = await post('/api/vault/proof', {});
    expect(r.json.found).toBeGreaterThan(0);
  });

  it('turning encryption on from the app returns a recovery key once and hides the text', async () => {
    const r = await post('/api/vault/encrypt', { keychain: false, passphrase: PASS, again: PASS });
    expect(r.status).toBe(200);
    expect(r.json.recoveryKey).toMatch(/^SHRUGBIT-/);
    expect((await post('/api/vault/proof', {})).json.found).toBe(0);
    expect((await post('/api/vault/encrypt', { keychain: false, passphrase: PASS, again: PASS })).status).toBe(400);
  });

  it('locked: pages show the unlock screen, writes and connected apps are refused', async () => {
    await encryptFromApp();
    expect((await post('/api/vault/lock', {})).status).toBe(200);
    const page = await fetch(`${origin()}/me`);
    expect(page.status).toBe(423);
    expect(await page.text()).toContain('Shrugbit is locked');
    expect((await post('/api/me/add', { kind: 'note', text: 'x', share: 'personal' })).status).toBe(423);
    const m = await mcpCall();
    expect(m.status).toBe(503);
    expect(m.json.error.code).toBe(-32003);
    // The endpoint answers "locked" before it looks at any token (the token store is itself encrypted): a made-up token gets the
    // same locked answer, not a token refusal (S5-4; the deeper layer alone answered the real token the same way, so the check at
    // the door could be removed unnoticed, referee 2026-11-21).
    const forged = await fetch(`http://127.0.0.1:${mcpPort}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sb_not_a_real_token_0000' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    expect(forged.status).toBe(503);
    expect(((await forged.json()) as any).error.code).toBe(-32003);
    expect((await post('/api/vault/unlock', { secret: 'nope nope nope' })).status).toBe(401);
    expect((await post('/api/vault/unlock', { secret: PASS })).status).toBe(200);
    expect((await fetch(`${origin()}/me`)).status).toBe(200);
    const ok = await mcpCall();
    expect(ok.status).toBe(200);
    expect(ok.json.result.tools.length).toBeGreaterThan(0);
  });

  it('the vault page renders in both states', async () => {
    await encryptFromApp();
    const t = await (await fetch(`${origin()}/vault`)).text();
    expect(t).toContain('Encryption of your files');
    expect(t).toContain('Turn encryption off');
  });
});

// Only with the real home folder: under a temporary HOME there is no login Keychain and macOS puts a dialog on the screen (2026-11-26).
describe.runIf(process.platform === 'darwin' && keychainAvailable() && !process.env.CI && process.env.HOME === os.userInfo().homedir)('the macOS Keychain', () => {
  const root = tmp('keychain');
  let account = '';
  afterAll(() => { if (account) keychainDelete(account); });

  it('silent opening can be turned off: the Keychain copy goes, and the vault then opens only with something the person does', () => {
    const r2 = tmp('keychain-off');
    addItem({ kind: 'note', text: 'Silent opening test note.', share: 'personal' }, r2);
    const { recoveryKey } = encryptVault(r2, { keychain: true, snapshot: sqliteSnapshot });
    const acc = JSON.parse(fs.readFileSync(path.join(r2, 'vault.json'), 'utf8')).keychain.account as string;
    try {
      expect(keychainGet(acc)).not.toBeNull();
      removeKeychainUnlock(r2);
      expect(keychainGet(acc)).toBeNull();
      expect(vaultStatus(r2).methods).not.toContain('keychain');
      forgetRoot(r2); registerRoot(r2);
      expect(vaultStatus(r2).unlocked).toBe(false);
      expect(unlock(r2, recoveryKey)).toBe(true);
      expect(listContext(r2)[0]?.body).toBe('Silent opening test note.');
    } finally { keychainDelete(acc); }
  });

  it('holds the key, unlocks a fresh start without a password, and forgets it when encryption is turned off', () => {
    addItem({ kind: 'note', text: 'Keychain Saffronpiston note.', share: 'personal' }, root);
    encryptVault(root, { keychain: true, snapshot: sqliteSnapshot });
    account = JSON.parse(fs.readFileSync(path.join(root, 'vault.json'), 'utf8')).keychain.account;
    expect(keychainGet(account)).toMatch(/^[A-Za-z0-9+/=]{44}$/);
    forgetRoot(root); registerRoot(root);
    expect(vaultStatus(root)).toMatchObject({ encrypted: true, unlocked: true, methods: ['keychain', 'recovery'] });
    expect(listContext(root)[0]?.body).toBe('Keychain Saffronpiston note.');
    closeIndex(root);
    decryptVault(root, { restoreDb: (file, data) => fs.writeFileSync(file, data, { mode: 0o600 }) });
    expect(keychainGet(account)).toBeNull();
    account = '';
  });
});
