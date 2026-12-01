/**
 * Whole-vault backups, and restoring them.
 *
 * A backup holds everything a person would need to carry on on a new computer: notes (and the Trash), the Iron Chest,
 * profile, tags, per-app notes, wishes, settings, the sorter's decisions and the person's own corrections, and the
 * logs (what apps read, what left, and the tamper-evident chains, which still verify after a restore). It is sealed
 * under a passphrase (Argon2id, XChaCha20-Poly1305: the SBV1 container in seal.ts), so whoever stores the file holds
 * ciphertext only.
 *
 * Left out on purpose: the vault's own keys (vault.json and its sealed signature copy sentinel/vault-meta.json; a restore makes new ones), lock and temporary files, and the
 * search index and feed history databases (rebuilt from the notes). Connections to apps are left out unless asked
 * for: a restore after a stolen laptop must not quietly switch every app back on. Without them, each app is connected
 * again with one click.
 *
 * Every file carries its SHA-256 in the backup's manifest. A restore checks all of them before it writes anything,
 * goes only into a new, empty folder (it never mixes into or overwrites a vault), and seals everything again under
 * new keys when the vault it came from was encrypted.
 *
 * The Verify wallet comes back with every credential marked used and the time of the restore in it (2026-11-15, red team):
 * a backup is a copy from the past, so it would hand back credentials spent since and forget questions asked since. New
 * credentials come from the issuer; new questions about any fact wait 30 days after the restore (verify/holder.ts).
 *
 * A restore never loosens anything the person tightened after the backup (2026-11-21, R2-RESTORE-1 and -2, `restore-strict.ts`):
 * every protection the backup carries comes back as the stricter of the backup and the vault the person uses now on this computer
 * (`current`). With no current vault (a fresh computer) the backup applies, but every connection comes back paused until the
 * person resumes it; a connection on this computer's own list of ended ones (connect/revoked-tokens.ts) always comes back ended.
 * What was kept stricter, and anything the restore could not compare, is on the result in plain words (`strict`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  DECISIONS_JOURNAL, encryptVault, linesForCopy, listNames, readBytes, registerRoot, vaultStatus, writeBytes, writeLines, isWriteTemp, isStandbyTellMark, isStandbyPlainMark,
  othersHaveVaultOpen, PRESENCE_FOLDER, VaultInUse,
} from '../secure/vault-fs.js';
import { openPayload, sealPayload, DEFAULT_KDF, type KdfParams } from './seal.js';
import { foldName, HAS_IGNORABLE } from './name-fold.js';
import { currentMode, pauseTagLimited, planStrictRestore, type StrictReport } from './restore-strict.js';
import { tagRuleAfterRestore } from './restore-tags.js';
import { tightenDecisionsFrom } from '../sentinel/state.js';
import { tagLookup } from '../context/tags.js';
import { endLapsed } from '../standby/sync.js';
import { shrugbitHome } from '../home.js';

export interface BackupEntry { path: string; bytes: number; sha256: string }
export interface BackupManifest {
  format: 'shrugbit-backup';
  version: 2;
  created: string;
  sourceEncrypted: boolean;
  withConnections: boolean;
  files: BackupEntry[];
  /** Files that could not be read when the backup was made (damaged): named so nobody believes they were saved. */
  unreadable: string[];
}
interface Payload { version: 2; manifest: BackupManifest; files: Array<{ path: string; b64: string }> }

/**
 * The standby destroy key (`standby/destroy.json`, standby/destroy.ts: it can only remove and stop the standby copy) is in a backup.
 *
 * Never in a backup: the vault's keys, the standby pack key (`standby/pack-key`: it opens the standby copies on the person's server,
 * `src/standby/sync.ts`, 2026-11-20), the `backup-server/` folder (the SSH key that opens the person's rented backup server,
 * `src/backup-server/store.ts`, 2026-11-20), the browser's key (`local-key`, plain by design, and its own host name `local-host`, lets a browser into this Shrugbit;
 * until 2026-10-27 every backup of an encrypted vault listed it as a file it could not read, since it does not open as a
 * sealed file) and its damaged copies, lock and temporary files, the mark that pauses every connection at the next opening
 * (a backup with connections applies it to its own copy of the connections instead: see `pausedConnections`), standby's plain
 * "background sends are failing" mark (about this Mac's sends only; read sealed it made every backup of an encrypted vault report a
 * damaged file, audit A of ba8ea05, 2026-11-26), and the databases.
 */
const PAUSE_MARK = 'grants.pause-all';
/** Characters no file Shrugbit writes holds, which some disks drop or treat as another name: control characters and the invisible ones above. */
const ODD = /[\u0000-\u001F\u007F-\u009F]/;
/** Notes and the Trash hold names the person chose; every other file in a vault is named by Shrugbit, always in lower case. */
const PERSON_NAMED = (rel: string) => rel.startsWith('context/') || rel.startsWith('trash/');
/**
 * Why a backup's list of paths cannot be restored, or null. Refused: a path with odd characters, two paths that are one file on a
 * Mac, a name Shrugbit writes that is spelled any other way (outside notes and the Trash: not lower case, another Unicode form, or
 * a part ending in a dot or a space, which some disks drop), and anything that folds to a file never in a backup.
 */
export function backupPathProblem(paths: readonly string[]): string | null {
  const seen = new Map<string, string>();
  for (const rel of paths) {
    if (ODD.test(rel) || HAS_IGNORABLE.test(rel)) return `${JSON.stringify(rel)} holds characters no vault file has`;
    const f = foldName(rel);
    const twin = seen.get(f);
    if (twin !== undefined) return `${JSON.stringify(twin)} and ${JSON.stringify(rel)} are the same file on a Mac`;
    seen.set(f, rel);
    if (!PERSON_NAMED(rel) && (rel !== f || rel.split('/').some(p => /[. ]$/.test(p)))) return `${JSON.stringify(rel)} is not a name Shrugbit writes`;
    if (NEVER(rel)) return `${JSON.stringify(rel)} is never in a backup`;
  }
  return null;
}
const NEVER = (rel: string) => NEVER_EXACT(rel) || NEVER_EXACT(foldName(rel));
const NEVER_EXACT = (rel: string) => {
  const base = rel.split('/').pop()!;
  return rel === 'vault.json' || rel.startsWith('backup-server/') || rel === 'standby/pack-key' || rel === 'local-key' || rel === 'local-host' || rel.startsWith('local-host.damaged-') || rel === '.locked-last' || rel === PAUSE_MARK || (isStandbyPlainMark(rel) && !isStandbyTellMark(rel)) || rel.startsWith('local-key.damaged-') || base === '.DS_Store'
    || rel === 'decrypt-journal.json' || rel === 'sentinel/vault-meta.json' || base.endsWith('.lock') || rel.startsWith('presence.lock/') || isWriteTemp(base) || /\.db(-wal|-shm|-journal)?$/.test(base) || /\.db\.sbe$/.test(base);
};
/** Connections: only with `withConnections`. App notes (slices) belong to a connection's app, so they go with them. */
const CONNECTION = (rel: string) => CONNECTION_EXACT(rel) || CONNECTION_EXACT(foldName(rel));
const CONNECTION_EXACT = (rel: string) => rel === 'grants.json' || rel === 'watch.json' || rel.startsWith('connect/') || rel.startsWith('slices/');
const NAMED_DIRS = new Set(['context', 'trash']);
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

function physicalFiles(root: string, dir = '', out: string[] = []): string[] {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true }); } catch { return out; }
  for (const d of entries) {
    const rel = dir ? `${dir}/${d.name}` : d.name;
    if (d.isDirectory()) { if (!NAMED_DIRS.has(rel)) physicalFiles(root, rel, out); continue; }
    if (d.isFile()) out.push(rel);
  }
  return out;
}

/** The vault's files by their real (logical) names, as Shrugbit itself reads them. */
function logicalFiles(root: string, withConnections: boolean): { files: string[]; unreadable: string[] } {
  const files: string[] = [];
  const unreadable: string[] = [];
  for (const dir of NAMED_DIRS) {
    const { names, damaged } = listNames(path.join(root, dir));
    for (const n of names) files.push(`${dir}/${n}`);
    for (const n of damaged) unreadable.push(`${dir}/${n}`);
  }
  for (const rel of physicalFiles(root)) {
    if (NEVER(rel) || (!withConnections && CONNECTION(rel))) continue;
    // The decisions journal with a line that cannot be read is not copied as if whole: without it the copy says "damaged" when restored,
    // as the vault does, and the person is told. Copied without the line, it restored healthy with a "keep private" gone (2026-10-30, red team).
    // Since 2026-11-26 the same for every log: an access or egress log copied without its unreadable line was reported as saved whole.
    if (rel.endsWith('.jsonl') && linesForCopy(path.join(root, ...rel.split('/'))).damaged) { unreadable.push(rel); continue; }
    files.push(rel);
  }
  return { files: files.filter(f => !NEVER(f)).sort(), unreadable };
}

function readLogical(root: string, rel: string): Uint8Array {
  const full = path.join(root, ...rel.split('/'));
  // Logs are sealed line by line in an encrypted vault: read them as lines, and keep their exact text.
  // The standby "tell the server" mark is plain by design (src/standby/sync.ts); read sealed, it made every backup report a damaged file.
  if (isStandbyTellMark(rel)) return fs.readFileSync(full);
  if (rel.endsWith('.jsonl')) {
    const info = linesForCopy(full);
    return new TextEncoder().encode(info.lines.map(l => `${l}\n`).join(''));
  }
  return readBytes(full);
}

/**
 * The connections as a backup copies them while a "pause every app" is still waiting for the next opening (2026-11-19 audit, BR-1):
 * every connection that is neither revoked nor paused is marked paused, as the next load of the connections would do. A backup
 * never loads them and leaves the mark out, so until then the restored vault let every app in and the person's stop was lost.
 * A file that does not read as a list is copied unchanged (it lets no app in either way). The vault itself is not changed.
 */
function pausedConnections(data: Uint8Array, at: string): Uint8Array {
  let list: unknown;
  try { list = JSON.parse(new TextDecoder().decode(data)); } catch { return data; }
  if (!Array.isArray(list)) return data;
  for (const g of list) if (g && typeof g === 'object' && !(g as { revoked?: unknown }).revoked && !(g as { paused?: unknown }).paused) (g as { paused?: string }).paused = at;
  return new TextEncoder().encode(`${JSON.stringify(list, null, 2)}\n`);
}

export interface BackupResult {
  blob: Uint8Array; manifest: BackupManifest;
  /** Files in the vault folder that Shrugbit did not write and a restore would refuse (odd names, a second spelling of one file): left out, by name. */
  leftOut: string[];
}

/** Make a sealed backup of the whole vault. The vault must be unlocked. */
export function makeBackup(root: string, passphrase: string, opts: { withConnections?: boolean; kdf?: KdfParams; now?: Date } = {}): BackupResult {
  registerRoot(root);
  const st = vaultStatus(root);
  if (!st.unlocked) throw new Error('Unlock Shrugbit first: a backup reads every note.');
  const withConnections = !!opts.withConnections;
  const created = (opts.now ?? new Date()).toISOString();
  const listed = logicalFiles(root, withConnections);
  const { unreadable } = listed;
  // A backup never holds a name its own restore refuses (BK-1): a file someone put in the vault folder by hand under such a name is left out, and named.
  const files: string[] = [];
  const leftOut: string[] = [];
  const folded = new Set<string>();
  for (const rel of listed.files) {
    const f = foldName(rel);
    if (backupPathProblem([rel]) || folded.has(f)) { leftOut.push(rel); continue; }
    folded.add(f);
    files.push(rel);
  }
  const entries: BackupEntry[] = [];
  const out: Payload['files'] = [];
  for (const rel of files) {
    let data: Uint8Array;
    try { data = readLogical(root, rel); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue;
      unreadable.push(rel);
      continue;
    }
    // The mark is looked for after the connections are read, so a stop written before that read is never missed (BR-1).
    if (rel === 'grants.json' && fs.existsSync(path.join(root, PAUSE_MARK))) data = pausedConnections(data, created);
    entries.push({ path: rel, bytes: data.length, sha256: sha(data) });
    out.push({ path: rel, b64: Buffer.from(data).toString('base64') });
  }
  const manifest: BackupManifest = {
    format: 'shrugbit-backup', version: 2, created, sourceEncrypted: st.encrypted,
    withConnections, files: entries, unreadable: unreadable.sort(),
  };
  const payload: Payload = { version: 2, manifest, files: out };
  return { blob: sealPayload(payload, passphrase, opts.kdf ?? DEFAULT_KDF), manifest, leftOut };
}

export interface BackupCheck {
  manifest: BackupManifest;
  /** Counts by area, for a person to recognise their vault: notes, trash, chest, logs, other. */
  counts: Record<string, number>;
  bytes: number;
}

function areaOf(rel: string): string {
  if (rel.startsWith('context/')) return 'notes';
  if (rel.startsWith('trash/')) return 'trash';
  if (rel.startsWith('chest/')) return 'iron chest';
  if (rel.endsWith('.jsonl')) return 'logs';
  if (CONNECTION(rel)) return 'connections';
  return 'settings and other';
}

function openAndCheck(blob: Uint8Array, passphrase: string): { payload: Payload; check: BackupCheck } {
  const payload = openPayload(blob, passphrase) as Payload;
  // A later format is named as such (2026-11-19 audit, BR-7): it was called "an older notes-only bundle", which sent the person to the wrong page.
  const v = (payload as { version?: unknown } | null)?.version;
  if (typeof v === 'number' && v > 2) throw new Error('This backup was made by a newer Shrugbit. Update Shrugbit to open it.');
  if (payload?.version !== 2 || payload.manifest?.format !== 'shrugbit-backup' || !Array.isArray(payload.files)) {
    throw new Error('This is not a whole-vault backup (an older notes-only bundle opens on the Share page).');
  }
  // Every shape is checked before it is used (2026-11-19 audit, BR-5): a hand-made or damaged file showed an engine message
  // ("Cannot read properties of undefined") where the person needs a plain sentence.
  const mf = payload.manifest;
  const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
  if (!Array.isArray(mf.files) || !mf.files.every(e => isObj(e) && typeof e.path === 'string' && typeof e.sha256 === 'string' && Number.isSafeInteger(e.bytes) && (e.bytes as number) >= 0)
    || !Array.isArray(mf.unreadable) || !mf.unreadable.every(u => typeof u === 'string')
    || typeof mf.created !== 'string' || typeof mf.sourceEncrypted !== 'boolean' || typeof mf.withConnections !== 'boolean') {
    throw new Error('The backup is damaged: its list of files cannot be read.');
  }
  if (!payload.files.every(f => isObj(f) && typeof f.path === 'string' && typeof f.b64 === 'string')) throw new Error('The backup is damaged: a file in it cannot be read.');
  // Checked on the manifest's own list and on the files themselves, before any checksum (BK-1, BK-2).
  const problem = backupPathProblem(mf.files.map(e => e.path as string)) ?? backupPathProblem(payload.files.map(f => f.path));
  if (problem) throw new Error(`The backup is damaged, or was changed by hand or by someone else: ${problem}. Shrugbit never makes such a backup. Nothing was written.`);
  const want = new Map(payload.manifest.files.map(f => [f.path, f]));
  if (want.size !== payload.files.length) throw new Error('The backup is damaged: its list of files does not match its contents.');
  // Every area is named, with 0 when empty: "0 notes" is an answer; a missing line is not.
  const counts: Record<string, number> = { notes: 0, trash: 0, 'iron chest': 0, logs: 0, connections: 0, 'settings and other': 0 };
  let bytes = 0;
  for (const f of payload.files) {
    const m = want.get(f.path);
    // A path that tries to leave the vault folder is refused, whatever the manifest says.
    if (!m || !isSafeRel(f.path)) throw new Error(`The backup is damaged: ${JSON.stringify(f.path)} is not a file it lists.`);
    const data = Buffer.from(f.b64, 'base64');
    if (data.length !== m.bytes || sha(data) !== m.sha256) throw new Error(`The backup is damaged: ${f.path} does not match its checksum.`);
    counts[areaOf(f.path)] += 1;
    bytes += data.length;
  }
  return { payload, check: { manifest: payload.manifest, counts, bytes } };
}

/** The Verify wallet's place in a vault. */
const WALLET = 'verify/wallet.json';

/**
 * The wallet as a restore writes it: every held credential used (each is single use, and the backup cannot know which were
 * spent after it was made), and `restored` set to now, which holds every fact's question count at its limit for 30 days. A
 * wallet that does not read as one is written back unchanged: Verify refuses a damaged wallet and never replaces it.
 */
function restoredWallet(data: Buffer, at: string): Buffer {
  let w: { held?: unknown; restored?: unknown } | null;
  try { w = JSON.parse(data.toString('utf8')); } catch { return data; }
  if (!w || typeof w !== 'object' || Array.isArray(w)) return data;
  if (Array.isArray(w.held)) for (const h of w.held) if (h && typeof h === 'object') (h as { used?: boolean }).used = true;
  w.restored = at;
  return Buffer.from(JSON.stringify(w), 'utf8');
}

function isSafeRel(rel: string): boolean {
  if (typeof rel !== 'string' || !rel || rel.length > 512 || rel.includes('\\') || rel.includes('\0') || ODD.test(rel)) return false;
  const parts = rel.split('/');
  return parts.every(p => p && p !== '.' && p !== '..') && !NEVER(rel);
}

/** Open a backup and check every file against its checksum, writing nothing. */
export function verifyBackup(blob: Uint8Array, passphrase: string): BackupCheck {
  return openAndCheck(blob, passphrase).check;
}

export interface RestoreResult extends BackupCheck {
  root: string;
  encrypted: boolean;
  /** Shown once: the new vault's recovery key, when it was restored encrypted. */
  recoveryKey: string | null;
  written: number;
  /** What came back paused or ended, what was kept stricter than the backup, and anything that may be looser (restore-strict.ts). */
  strict: StrictReport;
}

/** The mark a restore puts in its folder: which backup is being written there. Never in a backup (it ends in `.lock`). */
const CLAIM = 'restore.lock';
/**
 * Whether a folder holds anything a restore must not mix into (2026-11-26, gate round 72: a server being set up restores into its
 * own folder, which holds only its presence entry, and was refused as "not empty"). The presence folder alone does not count, and
 * only while no other live Shrugbit process has the folder open: one that does is named, and the restore is refused.
 */
function holdsAnything(abs: string, also?: string): boolean {
  const names = fs.readdirSync(abs).filter(n => n !== '.DS_Store' && n !== also);
  if (names.includes(PRESENCE_FOLDER)) {
    const others = othersHaveVaultOpen(abs);
    if (others.length) throw new VaultInUse(others, 'restore a backup into this folder');
  }
  return names.some(n => n !== PRESENCE_FOLDER);
}
/**
 * Two restores into one new folder at the same moment (2026-11-19 audit, BR-12): "is the folder empty" and the first write were two
 * steps, so two different backups could both pass the check and be written side by side. The first restore now claims the folder by
 * creating this mark (only one can create it); another backup finding it is refused, and a claim made after something else was
 * written there is refused too (and taken back). The same backup run twice (a double click) may go on: both write the same files.
 * A plain restore keeps the mark (a few bytes: the backup's checksum), so a late second window still finds it; an encrypted one
 * removes it at the end, since its key file (vault.json) can be made only once and holds the folder from then on.
 */
function claimFolder(abs: string, blob: Uint8Array): void {
  const file = path.join(abs, CLAIM);
  const ours = `${JSON.stringify({ backup: sha(blob) })}\n`;
  try { fs.writeFileSync(file, ours, { flag: 'wx', mode: 0o600 }); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    let theirs = '';
    try { theirs = fs.readFileSync(file, 'utf8'); } catch { /* unreadable: not ours */ }
    if (theirs !== ours) throw new Error('Another restore is writing into this folder: two backups are never mixed. Choose another folder.');
    return;
  }
  let busy: boolean;
  try { busy = holdsAnything(abs, CLAIM); } catch (e) { fs.rmSync(file, { force: true }); throw e; }
  if (busy) {
    fs.rmSync(file, { force: true });
    throw new Error('Restore goes into a new, empty folder: it never mixes into or overwrites a vault. Choose another folder.');
  }
}

/**
 * Restore into a new, empty folder. Every checksum is checked before anything is written. If the backed-up vault was
 * encrypted (or `encrypt` is asked), the new vault is encrypted first, under new keys, and every file is sealed as it
 * is written: no note touches the disk in plain text. `passphrase` here is the new vault's unlock passphrase (optional;
 * a recovery key is always made); the backup's own passphrase is `backupPassphrase`.
 */
export function restoreBackup(blob: Uint8Array, backupPassphrase: string, target: string, opts: { encrypt?: boolean; passphrase?: string; keychain?: boolean; now?: Date; current?: string | null } = {}): RestoreResult {
  const { payload, check } = openAndCheck(blob, backupPassphrase);
  // The later of the clock and the backup's own date (2026-11-19 audit, BR-13): a clock running behind wrote a "restored on" time
  // before the backup existed, and the 30-day wait on new Verify questions that counts from it ended early.
  const clock = (opts.now ?? new Date()).getTime();
  const made = Date.parse(payload.manifest.created);
  const restoredAt = new Date(Number.isFinite(made) && made > clock ? made : clock).toISOString();
  const encrypt = opts.encrypt ?? payload.manifest.sourceEncrypted;
  // The Iron Chest lives only in an encrypted vault (2026-11-19 audit, IC-8): a restore asked for plain text wrote it readable.
  if (!encrypt && payload.files.some(f => f.path.startsWith('chest/'))) {
    throw new Error('This backup holds the Iron Chest, which is kept only in an encrypted vault: restore it encrypted (on the command line, add --encrypt). Nothing was written.');
  }
  const abs = path.resolve(target);
  // The stricter of the backup and the vault in use now, worked out before anything is written (restore-strict.ts). It may refuse
  // (Iron Chest items the restored vault must keep, asked for in plain text): then nothing is written.
  // `current` left out means the vault in the home folder (fail closed for a caller that forgot it); null means none (a server being set up).
  const current = opts.current === undefined ? shrugbitHome() : opts.current;
  const mode = currentMode(current, abs);
  const plan = planStrictRestore(new Map(payload.files.map(f => [f.path, Buffer.from(f.b64, 'base64')])), current ? path.resolve(current) : null, mode, restoredAt, encrypt);
  if (!encrypt && [...plan.files.keys()].some(p => p.startsWith('chest/'))) {
    throw new Error('This backup holds the Iron Chest, which is kept only in an encrypted vault: restore it encrypted (on the command line, add --encrypt). Nothing was written.');
  }
  // The name itself is looked at, not where a link points (2026-11-19 audit, BR-6): a link to nowhere read as "nothing there" and the
  // folder could not be made, with the system's own words.
  let st: fs.Stats | null = null;
  try { st = fs.lstatSync(abs); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  if (st) {
    if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('Restore goes into a new folder; that name is taken by a file.');
    if (holdsAnything(abs)) throw new Error('Restore goes into a new, empty folder: it never mixes into or overwrites a vault. Choose another folder.');
  }
  fs.mkdirSync(abs, { recursive: true, mode: 0o700 });
  claimFolder(abs, blob);
  registerRoot(abs);
  let recoveryKey: string | null = null;
  if (encrypt) {
    const r = encryptVault(abs, { keychain: !!opts.keychain, passphrase: opts.passphrase, snapshot: () => null });
    recoveryKey = r.recoveryKey;
  }
  // Files are not flushed one by one: a restore interrupted half-way is simply run again into another new folder. The connections
  // are written last, after the sorting decisions are merged: a restore cut off before then leaves a vault no app can open.
  let written = 0;
  const write = (rel: string, raw: Buffer) => {
    const full = path.join(abs, ...rel.split('/'));
    const data = rel === WALLET ? restoredWallet(raw, restoredAt) : raw;
    if (rel.endsWith('.jsonl')) writeLines(full, data.toString('utf8').split('\n').filter(l => l.trim()), { durable: false });
    else writeBytes(full, data, { durable: false });
    written++;
  };
  const order = [...plan.files.keys()].sort((a, b) => (a < b ? -1 : 1));
  for (const rel of order) if (!plan.last.includes(rel)) write(rel, plan.files.get(rel)!);
  if (plan.decisions) {
    const t = tightenDecisionsFrom(abs, plan.decisions, new Date(restoredAt), current ? tagLookup(current).byId : undefined);
    if (t.held) plan.report.tightened.push(`${t.held} ${t.held === 1 ? 'line you keep' : 'lines you keep'} private since the backup ${t.held === 1 ? 'stays' : 'stay'} private.`);
    if (t.released) plan.report.tightened.push(`${t.released} ${t.released === 1 ? 'line' : 'lines'} you let apps read in the backup but not now ${t.released === 1 ? 'is' : 'are'} held again.`);
    if (t.filed) plan.report.tightened.push(`${t.filed} ${t.filed === 1 ? 'line keeps' : 'lines keep'} the stricter area you filed ${t.filed === 1 ? 'it' : 'them'} under since the backup.`);
    if (t.waiting) plan.report.tightened.push(`${t.waiting} ${t.waiting === 1 ? 'line' : 'lines'} you gave a tag made since the backup ${t.waiting === 1 ? 'waits' : 'wait'} for you to file ${t.waiting === 1 ? 'it' : 'them'} again: that tag is not in the restored vault.`);
    if (t.unclear) plan.report.tightened.push(`${t.unclear} ${t.unclear === 1 ? 'line' : 'lines'} filed differently in the backup and now, or under a deleted tag, ${t.unclear === 1 ? 'is' : 'are'} kept private until you file ${t.unclear === 1 ? 'it' : 'them'} again.`);
    if (t.takenBack) plan.report.tightened.push(`${t.takenBack} ${t.takenBack === 1 ? 'line stays' : 'lines stay'} without the filing you took back since the backup.`);
    if (t.model) plan.report.tightened.push(`${t.model} ${t.model === 1 ? 'line keeps' : 'lines keep'} the stricter area the sorter gave ${t.model === 1 ? 'it' : 'them'} since the backup.`);
  }
  // The one rule for tags (restore-tags.ts): no connection reads through a tag a line it could not read through that tag in the vault in use.
  if (mode === 'compared' && current) {
    let rule: ReturnType<typeof tagRuleAfterRestore> | null = null;
    try { rule = tagRuleAfterRestore(abs, path.resolve(current), new Date(restoredAt)); } catch { rule = null; }
    if (!rule) {
      const n = pauseTagLimited(plan.files, restoredAt, plan.report);
      plan.report.mayLoosen.push(`Tags: the restored lines could not be compared with the Shrugbit you use now, so every connection limited to tags comes back paused${n ? '' : ' (none was live)'}. A line may carry a tag it does not carry now: check your tags before you resume one.`);
    } else {
      if (rule.held) {
        pauseTagLimited(plan.files, restoredAt, plan.report);
        plan.report.tightened.push(`Tags: ${rule.held} ${rule.held === 1 ? 'line carries' : 'lines carry'} different tags in the backup and in the Shrugbit you use now${rule.unreadable ? ' (its tags could not be read)' : ''}, so ${rule.held === 1 ? 'it is' : 'they are'} kept private until you file ${rule.held === 1 ? 'it' : 'them'} again, and every connection limited to tags comes back paused.`);
      }
    }
  }
  for (const rel of plan.last) write(rel, plan.files.get(rel)!);
  // Standby connections follow their Mac connection: one that came back paused or ended is held or ended on the server at the next tick.
  if (plan.files.has('standby/state.json') && plan.files.has('grants.json')) { try { endLapsed(abs, new Date(restoredAt)); } catch { /* the next standby tick does it */ } }
  if (encrypt) fs.rmSync(path.join(abs, CLAIM), { force: true });
  return { ...check, root: abs, encrypted: encrypt, recoveryKey, written, strict: plan.report };
}
