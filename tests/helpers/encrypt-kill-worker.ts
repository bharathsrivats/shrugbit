/**
 * Worker for tests/encrypt-resume.test.ts: fills a plain vault with known sentences, then turns encryption on and kills
 * itself with SIGKILL (no chance to clean up) at a named point inside encryptVault:
 *   key      just after vault.json is written with the key and `state: migrating`, before any file is sealed;
 *   notes    while the first note is being sealed (before its sealed copy replaces the plain one);
 *   journal  while the first log (.jsonl) is being sealed;
 *   index    while the search index (index.db) is being copied for sealing.
 * Every 20-byte random value is written beside the vault (recovery-candidates.txt): the recovery key is made inside
 * encryptVault and returned only at its end, which a killed run never reaches; the test tries each candidate.
 * The Iron Chest opens only on an encrypted vault: the chest value and the PIN are planted in a note, as a person would
 * type them before encryption was on.
 * Usage: node --import tsx tests/helpers/encrypt-kill-worker.ts <vault> <point>   (SHRUGBIT_HOME and HOME set by the caller)
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';

const [,, root, point] = process.argv;
const candidates = path.join(path.dirname(root), 'recovery-candidates.txt');
const realRandom = crypto.randomBytes;
const seen: Buffer[] = [];
(crypto as { randomBytes: unknown }).randomBytes = ((n: number, ...rest: unknown[]) => {
  const b = (realRandom as (n: number, ...r: unknown[]) => Buffer)(n, ...rest);
  if (n === 20 && Buffer.isBuffer(b)) seen.push(Buffer.from(b));
  return b;
});
syncBuiltinESMExports();

export const CANARY = {
  sentence: 'Zebrafinch-Marmalade-4417 opens the blue locker',
  title: 'Quillwort-Saffron-Title-2290',
  chest: 'Pelican-Vault-Quokka-5521',
  pin: '738215',
};

const { formatRecovery } = await import('../../src/secure/crypto.js');
const vfs = await import('../../src/secure/vault-fs.js');
const { addItem } = await import('../../src/context/vault.js');
const { appendChained } = await import('../../src/sentinel/chain.js');
const { sentinelPaths } = await import('../../src/sentinel/state.js');
const { appendAccess } = await import('../../src/connect/ledger.js');
const { sqliteSnapshot } = await import('../../src/understand/store.js');
const Database = (await import('better-sqlite3')).default;

// A plain vault holding each kind of secret.
addItem({ kind: 'about', title: CANARY.title, text: `${CANARY.sentence}.\nA second line that stays put.`, share: 'private' }, root);
addItem({ kind: 'about', text: 'I like long walks by the river.', share: 'public' }, root);
// The Iron Chest opens only on an encrypted vault, so before encryption a password and a PIN can only sit in a note.
addItem({ kind: 'about', text: `locker password ${CANARY.chest}, bank PIN ${CANARY.pin}`, share: 'private' }, root);
// The access log names what was read (a plain .jsonl until it is sealed).
appendAccess({ grantId: null, vendor: 'a notes app', surface: 'export', action: `export ${CANARY.title}`, ids: [], bytes: 1, outcome: 'ok' }, root);
const egress = sentinelPaths(root).egress;
for (let i = 0; i < 3; i++) appendChained(egress, 'test', { n: i, note: 'an egress entry' });
// The index as Shrugbit keeps it: SQLite in write-ahead mode, the passage text inside.
const db = new Database(path.join(root, 'index.db'));
db.pragma('journal_mode = WAL');
db.exec('CREATE TABLE chunks (id TEXT, text TEXT, vec BLOB)');
db.prepare('INSERT INTO chunks VALUES (?, ?, ?)').run('c1', `${CANARY.sentence}. PIN ${CANARY.pin}`, Buffer.from(CANARY.title));
db.close();
// A temporary file left plain by an earlier process that died in the middle of a write (pid 999999 is not running).
fs.writeFileSync(path.join(root, 'context', `left-over.md.tmp-999999-0badf00d`), `${CANARY.sentence} (left over)`);
// A plain file ending in .tmp (an editor's or a tool's), inside the vault.
fs.writeFileSync(path.join(root, 'context', 'draft.tmp'), `${CANARY.title} draft`);

const die = () => {
  fs.writeFileSync(candidates, seen.map(b => formatRecovery(new Uint8Array(b))).join('\n'));
  process.kill(process.pid, 'SIGKILL');
};
const realRename = fs.renameSync;
let metaWrites = 0;
fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
  const target = String(to);
  const rel = path.relative(root, target).split(path.sep).join('/');
  if (point === 'notes' && rel.startsWith('context/')) die();
  if (point === 'journal' && rel.endsWith('.jsonl')) die();
  realRename(from, to);
  if (rel === 'vault.json') { metaWrites++; if (point === 'key' && metaWrites === 1) die(); }
}) as typeof fs.renameSync;

vfs.registerRoot(root);
const r = vfs.encryptVault(root, {
  keychain: false,
  passphrase: 'resume test passphrase, long enough',
  snapshot: f => { if (point === 'index') die(); return sqliteSnapshot(f); },
});
fs.writeFileSync(candidates, r.recoveryKey);
console.log('finished without being killed');
process.exit(3);
