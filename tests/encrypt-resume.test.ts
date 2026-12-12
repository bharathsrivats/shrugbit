/**
 * Turning encryption on, stopped by a kill: the next unlock finishes the job before anything is read.
 *
 * encryptVault writes vault.json with the key and `state: migrating`, then seals the files one by one. A SIGKILL in the
 * middle (tests/helpers/encrypt-kill-worker.ts kills itself at four named points) leaves the files not yet sealed plain
 * on disk. Unlocking must seal them (finishMigration) before the key serves any read, remove plain temporary files left
 * by dead writers, and, if it cannot finish, keep the vault locked with words that say what to do. A wrong passphrase
 * must change nothing. Graded by what is on disk: four planted values (a sentence, a note title, a password, a PIN;
 * the Iron Chest opens only on an encrypted vault, so the last two sit in a note) are searched for in every file under the vault folder, plain, base64 and hex.
 */
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import Database from 'better-sqlite3';
import { encryptVault, forgetRoot, isUnlocked, readDbSnapshot, registerRoot, unlock, vaultStatus } from '../src/secure/vault-fs.js';
import { listContext } from '../src/context/vault.js';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { runSelftest } from '../src/selftest.js';
import '../src/understand/store.js';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const WORKER = path.join(REPO, 'tests', 'helpers', 'encrypt-kill-worker.ts');
const PASS = 'resume test passphrase, long enough';
const CANARY = {
  sentence: 'Zebrafinch-Marmalade-4417 opens the blue locker',
  title: 'Quillwort-Saffron-Title-2290',
  chest: 'Pelican-Vault-Quokka-5521',
  pin: '738215',
};
const made: string[] = [];
afterAll(() => { for (const d of made) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* temp */ } } });

/** Every way a value could sit readable in a file: as is, in base64 at each of the three alignments, in hex. */
function needles(value: string): string[] {
  const out = [value];
  for (let pad = 0; pad < 3; pad++) {
    const b = Buffer.from('x'.repeat(pad) + value).toString('base64');
    out.push(b.slice(pad === 0 ? 0 : 4, b.length - 4)); // drop the blocks that mix in padding or neighbours
  }
  const hex = Buffer.from(value).toString('hex');
  out.push(hex, hex.toUpperCase());
  return out.filter(n => n.length >= 6);
}
const SEARCH = Object.entries(CANARY).flatMap(([what, v]) => needles(v).map(n => ({ what, n: Buffer.from(n) })));

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, d.name);
    if (d.isDirectory()) filesUnder(f, out); else out.push(f);
  }
  return out;
}
/** The files under the vault folder that hold a planted value readable, with what they hold. */
function plainHits(vault: string): string[] {
  const hits: string[] = [];
  for (const f of filesUnder(vault)) {
    const buf = fs.readFileSync(f);
    const rel = path.relative(vault, f);
    for (const [what, v] of Object.entries(CANARY)) if (rel.toLowerCase().includes(v.toLowerCase())) hits.push(`${rel}: ${what} in the file name`);
    for (const s of SEARCH) if (buf.includes(s.n)) hits.push(`${rel}: ${s.what}`);
  }
  return [...new Set(hits)];
}
/** Names, sizes and SHA-256 of every file: equal before and after means nothing was written. */
function fingerprint(vault: string): string {
  return filesUnder(vault).sort().map(f => { let h = 'unreadable'; try { h = createHash('sha256').update(fs.readFileSync(f)).digest('hex'); } catch { /* chmod 000 */ } return `${path.relative(vault, f)} ${h}`; }).join('\n');
}

function killedAt(point: string): Promise<{ vault: string; dir: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `sb-encrypt-resume-${point}-`));
  made.push(dir);
  const vault = path.join(dir, 'vault');
  const home = path.join(dir, 'home');
  fs.mkdirSync(vault, { recursive: true }); fs.mkdirSync(home, { recursive: true });
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', WORKER, vault, point], { cwd: REPO, env: { ...process.env, HOME: home, SHRUGBIT_HOME: vault, SHRUGBIT_VAULT_KEY_FILE: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', d => { err += d.toString(); });
    child.on('exit', (code, signal) => signal === 'SIGKILL' ? resolve({ vault, dir }) : reject(new Error(`worker was not killed (code ${code}): ${err.slice(0, 1500)}`)));
  });
}

/** Whether a read of the notes hands back any planted value (a locked vault must refuse or hand back nothing). */
function served(vault: string): boolean {
  let notes: Array<{ title: string; body: string }>;
  try { notes = listContext(vault); } catch { return false; }
  const text = notes.map(n => `${n.title}\n${n.body}`).join('\n');
  return Object.values(CANARY).some(v => text.includes(v));
}
const candidates = (dir: string) => fs.readFileSync(path.join(dir, 'recovery-candidates.txt'), 'utf8').split('\n').filter(Boolean);

describe('a stop while turning encryption on is finished at the next unlock', () => {
  for (const point of ['key', 'notes', 'journal', 'index']) {
    it(`killed at the ${point} step: a wrong passphrase changes nothing; the right one seals every file before any read`, async () => {
      const { vault, dir } = await killedAt(point);
      forgetRoot(vault);
      registerRoot(vault);
      expect(vaultStatus(vault).state).toBe('migrating');
      expect(isUnlocked(vault)).toBe(false);
      const before = plainHits(vault);
      // The window this test is about: the kill left planted values readable on disk.
      expect(before.length, `nothing plain after a kill at ${point}`).toBeGreaterThan(0);
      console.log(`killed at ${point}, plain before unlock:\n  ${before.join('\n  ')}`);

      // (e) a refused unlock finishes nothing and serves nothing.
      const print = fingerprint(vault);
      expect(unlock(vault, 'not the passphrase at all')).toBe(false);
      expect(vaultStatus(vault).state).toBe('migrating');
      expect(isUnlocked(vault)).toBe(false);
      expect(fingerprint(vault)).toBe(print);
      expect(served(vault)).toBe(false);

      // The right passphrase: finished before unlock returns.
      expect(unlock(vault, PASS)).toBe(true);
      // (c) no longer migrating.
      expect(vaultStatus(vault).state).toBe('ready');
      // (a) nothing planted is readable in any file under the vault folder, and no temporary file is left.
      expect(plainHits(vault)).toEqual([]);
      expect(filesUnder(vault).filter(f => /\.tmp-\d+-[0-9a-f]{8}$/.test(f)).map(f => path.relative(vault, f))).toEqual([]);
      // (b) every note reads back whole, the chest holds both values, the index opens, the chain verifies.
      const notes = listContext(vault);
      const secret = notes.find(n => n.title === CANARY.title);
      expect(secret?.body ?? '').toContain(CANARY.sentence);
      expect(secret?.body ?? '').toContain('A second line that stays put.');
      expect(notes.some(n => (n.body ?? '').includes('long walks by the river'))).toBe(true);
      expect(notes.some(n => n.body.includes(`locker password ${CANARY.chest}, bank PIN ${CANARY.pin}`))).toBe(true);
      const chain = readChain(sentinelPaths(vault).egress);
      expect(chain.ok).toBe(true);
      expect(chain.entries.length).toBe(3);
      const snap = readDbSnapshot(vault, 'index.db');
      expect(snap).not.toBeNull();
      const db = new Database(snap!);
      try { expect(String((db.prepare('SELECT text FROM chunks').get() as { text: string }).text)).toContain(CANARY.sentence); } finally { db.close(); }

      // (d) the recovery key made by the stopped run still opens the vault.
      forgetRoot(vault);
      registerRoot(vault);
      expect(isUnlocked(vault)).toBe(false);
      expect(candidates(dir).some(k => unlock(vault, k))).toBe(true);
      expect(vaultStatus(vault).state).toBe('ready');
      forgetRoot(vault);
    }, 60_000);
  }

  it('when it cannot finish, the vault stays locked and says what to do; once the cause is gone, unlock finishes', async () => {
    const { vault } = await killedAt('key');
    forgetRoot(vault);
    registerRoot(vault);
    const note = filesUnder(path.join(vault, 'context')).find(f => f.endsWith('.md'))!;
    fs.chmodSync(note, 0o000);
    try {
      let thrown: Error | null = null;
      try { unlock(vault, PASS); } catch (e) { thrown = e as Error; }
      expect(thrown?.message ?? '').toMatch(/could not finish encrypting/i);
      expect(thrown?.message ?? '').toMatch(/stays locked/i);
      expect(isUnlocked(vault)).toBe(false);
      expect(vaultStatus(vault).state).toBe('migrating');
      expect(served(vault)).toBe(false);
    } finally { fs.chmodSync(note, 0o600); }
    expect(unlock(vault, PASS)).toBe(true);
    expect(vaultStatus(vault).state).toBe('ready');
    expect(plainHits(vault)).toEqual([]);
    forgetRoot(vault);
  }, 60_000);

  it('a temporary file left plain by a dead writer is removed when encryption is turned on, even with no stop', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-encrypt-resume-tmp-'));
    made.push(dir);
    const vault = path.join(dir, 'vault');
    fs.mkdirSync(path.join(vault, 'context'), { recursive: true });
    fs.writeFileSync(path.join(vault, 'context', 'a.md'), 'a note');
    fs.writeFileSync(path.join(vault, 'context', 'a.md.tmp-999999-0badf00d'), `${CANARY.sentence} (left over)`);
    forgetRoot(vault);
    registerRoot(vault);
    encryptVault(vault, { keychain: false, passphrase: PASS });
    expect(plainHits(vault)).toEqual([]);
    forgetRoot(vault);
  });

  it('the Check page says what is true: files stay plain until the next unlock, which finishes before anything opens', async () => {
    const { vault } = await killedAt('notes');
    forgetRoot(vault);
    registerRoot(vault);
    const r = (await runSelftest({ root: vault, configs: {} })).results.find(x => x.id === 'files')!;
    expect(r.verdict).toBe('ATTENTION');
    expect(r.fix).toMatch(/before it opens anything/);
    expect(`${r.sentence} ${r.fix}`).toMatch(/plain/);
    expect(unlock(vault, PASS)).toBe(true);
    const after = (await runSelftest({ root: vault, configs: {} })).results.find(x => x.id === 'files')!;
    expect(after.verdict).toBe('PASS');
    forgetRoot(vault);
  }, 120_000);
});
