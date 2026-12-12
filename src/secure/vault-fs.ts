/**
 * Every read and write of vault files goes through here. In a plain vault this is ordinary file
 * access with atomic writes. In an encrypted vault every file and log line is sealed, note file
 * names are replaced by opaque ones, and nothing can be read until the vault is unlocked.
 *
 * vault.json is the only plain file in an encrypted vault. Fail closed: a locked vault throws on
 * every read; a plain file where a sealed one belongs is refused, except in the notes folder,
 * where a Markdown file you drop in by hand is read and encrypted on its next save.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  VaultError, b64, deriveKeys, isSealed, keyCheck, newDataKey, newVaultId, opaqueName, openFile, openFileMarked, openLine, openLineMarked,
  packNamed, passkeyWrap, passphraseWrap, recoveryWrap, sealFile, sealLine, unb64, unpackNamed, unwrapDataKey, unwrapPasskey, wipe,
  LINE_PREFIX, type VaultKeys, type Wrap,
} from './crypto.js';
import { KEYCHAIN_SERVICE, keychainDelete, keychainGet, keychainSet, ownService } from './keychain.js';
import { weakPassphrase } from './passphrase.js';
// The lock every Shrugbit process honours. chain.ts imports this module too: each uses the other only when called.
import { withFileLock } from '../sentinel/chain.js';

export { VaultError };

export interface VaultMeta {
  format: 'shrugbit-vault';
  version: 1;
  id: string;
  encrypted: boolean;
  created: string;
  keyCheck: string;
  wraps: Wrap[];
  keychain: { service: string; account: string } | null;
  state: 'ready' | 'migrating' | 'decrypting';
  /**
   * Turning encryption off, under way: which process is doing it and how far it got. 'writing': plain
   * copies are being written while every sealed file is still there, so a stop rolls back (the next unlock seals the plain copies
   * again). 'clearing': every plain copy is written and flushed, so a stop rolls forward (the next start removes the sealed files
   * listed in decrypt-journal.json and marks the vault plain; no key is needed for that). Status shows 'decrypting' meanwhile.
   */
  decrypt?: { pid: number; started?: number; phase: 'writing' | 'clearing' };
  /**
   * Files this vault has held at some time and must not silently lose: 'state', the sorting decisions (the
   * person's own among them), and 'mark', the count of their saves. Missing, they are then read as damaged, never as "nothing sorted yet". (The Iron Chest has
   * its own, stricter record below.)
   */
  holds?: string[];
  /**
   * The Iron Chest as Shrugbit last saved it: how many times it was saved and the SHA-256 of its content (null when
   * there is none), with the content being written (`next`) while a save is under way. A chest file that does not match it
   * (missing, older, newer, emptied, or there when none was saved) stops sharing. No record: a vault from before it, or one
   * just restored; the next write records what is there (src/chest/chest.ts, src/sentinel/state.ts).
   */
  chest?: ChestRecord;
  /**
   * An encrypted vault's record is signed: an HMAC under a key derived from the vault key over every other
   * field. Any edit (encryption turned off by hand, a removed unlock method put back, the holds or the chest record changed) is
   * refused at unlock as damaged. A sealed second copy (sentinel/vault-meta.json) names the signature Shrugbit last wrote, so an
   * older, genuinely signed vault.json put back is refused too.
   */
  mac?: string;
  /**
   * Every sealed file and log line in this vault carries the "signed since" mark.
   * Set from the start for a vault encrypted since then; set for an older vault once its files are sealed again at an unlock.
   */
  signedSeals?: true;
}

export interface ChestRecord { n: number; sha256: string | null; next?: string }

interface Vault {
  root: string;
  meta: VaultMeta | null;
  metaMtime: number;
  keys: VaultKeys | null;
  /** When this process last unlocked it (paces the lock check during a request). */
  unlockedAt: number;
  /** The lock mark the person unlocked past in this process, by its id: any other mark locks it here. */
  dismissed: string | null;
  /** Opaque names are an HMAC per lookup; remembered while unlocked. */
  names: Map<string, string>;
  cache: Map<string, { mtimeMs: number; size: number; data: Uint8Array; logical?: string }>;
  cacheBytes: number;
  /** Why this vault is held closed as damaged (its vault.json failed its check), or null. */
  damaged?: string | null;
}

const META = 'vault.json';
/**
 * Written when the person locks the vault, read by every Shrugbit process. Locking used to wipe the key only in the process
 * that was asked, so the stdio server Claude Desktop starts (a separate process that unlocks itself from the Keychain)
 * kept serving the app after "Lock now". It holds the time, nothing else.
 */
const LOCK_MARK = '.locked';
/** The last lock's mark, which an opening does not remove: a running Shrugbit sees from it that a lock fell between two of its requests. */
const LAST_LOCK = '.locked-last';
/** Folders whose file names would reveal content (note titles), so they get opaque names. */
const NAMED_DIRS = new Set(['context', 'trash']);
const CACHE_LIMIT = 64 * 1024 * 1024;
const td = new TextDecoder('utf-8', { fatal: true });
const te = new TextEncoder();

const vaults = new Map<string, Vault>();
const lockHooks = new Map<string, Set<() => void>>();

/**
 * Crash points for the crash test (scripts/crash-test.ts --points): SHRUGBIT_FAILPOINT=<name>:<n> makes this process kill
 * itself, with no chance to clean up, the n-th time it reaches the named point. Unset (always, outside that test), it
 * does nothing. Names: write:before-rename, write:after-rename, append:partial.
 */
const FAILPOINT = (() => {
  const m = /^([a-z:-]+):(\d+)$/.exec(process.env.SHRUGBIT_FAILPOINT ?? '');
  return m ? { name: m[1], at: Number(m[2]), seen: 0 } : null;
})();
function failpoint(name: string, before?: () => void): void {
  if (!FAILPOINT || FAILPOINT.name !== name || ++FAILPOINT.seen < FAILPOINT.at) return;
  before?.();
  process.kill(process.pid, 'SIGKILL');
}

/** An encrypted vault whose vault.json is gone or damaged: locked, with no way to unlock until vault.json is back. */
const lostMeta = (id: 'unreadable' | 'missing'): VaultMeta => ({ format: 'shrugbit-vault', version: 1, id, encrypted: true, created: '', keyCheck: 'x', wraps: [], keychain: null, state: 'ready' });

/**
 * For a folder without vault.json: does it hold sealed files where Shrugbit keeps its own? A vault.json lost to a partial
 * copy, a sync tool or a slip must not turn an encrypted vault into a plain one that writes new notes unencrypted beside
 * the sealed ones. Reads the first four bytes of at most 50 files per folder.
 */
function looksSealed(root: string): boolean {
  for (const dir of ['', 'context', 'trash', 'sentinel', 'verify', 'chest']) {
    let names: string[];
    try { names = fs.readdirSync(path.join(root, dir)); } catch { continue; }
    let read = 0;
    for (const n of names) {
      if (n.endsWith('.sbe')) return true;
      if (read >= 50 || n.startsWith('.')) continue;
      const file = path.join(root, dir, n);
      let fd: number | null = null;
      try {
        if (!fs.lstatSync(file).isFile()) continue;
        read++;
        fd = fs.openSync(file, 'r');
        const head = Buffer.alloc(4);
        const s = head.subarray(0, fs.readSync(fd, head, 0, 4, 0)).toString('latin1');
        if (s === 'SBE1' || s.startsWith(LINE_PREFIX)) return true;
      } catch { /* unreadable: no evidence either way */ } finally { if (fd !== null) fs.closeSync(fd); }
    }
  }
  return false;
}

function readMeta(root: string): { meta: VaultMeta | null; mtime: number } {
  const file = path.join(root, META);
  let st: fs.Stats;
  try { st = fs.statSync(file); } catch (e) {
    // No vault.json: a plain vault, unless its files are sealed. Then it stays locked until vault.json is restored.
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return { meta: lostMeta('unreadable'), mtime: 0 };
    return { meta: looksSealed(root) ? lostMeta('missing') : null, mtime: 0 };
  }
  try {
    const meta = JSON.parse(fs.readFileSync(file, 'utf8')) as VaultMeta;
    if (meta?.format !== 'shrugbit-vault' || typeof meta.id !== 'string' || typeof meta.encrypted !== 'boolean') throw new Error('bad');
    // An encrypted record without its unlock methods, key check or a well-formed Keychain entry is damaged, never a crash.
    if (meta.encrypted && (!Array.isArray(meta.wraps) || !meta.wraps.every(w => w && typeof w === 'object' && typeof (w as { type?: unknown }).type === 'string')
      || typeof meta.keyCheck !== 'string' || (meta.keychain != null && (typeof meta.keychain !== 'object' || typeof meta.keychain.account !== 'string' || typeof meta.keychain.service !== 'string'))
      || !['ready', 'migrating', 'decrypting'].includes(meta.state))) throw new Error('bad');
    // A record that says "not encrypted" beside sealed files is never believed: an old copy put back by a
    // sync tool or a backup, or a hand edit, would turn the vault plain and write new notes in plain text beside the sealed ones.
    // Shrugbit's own "turn encryption off" writes this record only after every sealed file is gone (finishDecrypt), so a genuine
    // plain vault never holds one; a stopped one says 'decrypting', which is an encrypted record.
    if (!meta.encrypted && looksSealed(root)) return { meta: lostMeta('unreadable'), mtime: st.mtimeMs };
    return { meta, mtime: st.mtimeMs };
  } catch {
    // A vault.json that exists but cannot be read must never turn the vault back into a plain one.
    return { meta: lostMeta('unreadable'), mtime: st.mtimeMs };
  }
}

/** Every field but the signature, in a fixed order, so the same record always signs the same way. */
function canonical(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(canonical).join(',')}]`;
  if (x && typeof x === 'object') return `{${Object.keys(x).filter(k => (x as Record<string, unknown>)[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonical((x as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(x) ?? 'null';
}
function metaMac(keys: VaultKeys, meta: VaultMeta): string {
  const { mac: _m, ...rest } = meta;
  return createHmac('sha256', keys.check).update(`shrugbit-meta-v1\u0000${canonical(rest)}`).digest('base64');
}
const sameMac = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const META_COPY_REL = 'sentinel/vault-meta.json';
/** The sealed second copy: the signatures vault.json may carry now (two only while a write is under way). Written past refuseDuringSwitch on purpose. */
function writeMetaCopy(root: string, id: string, keys: VaultKeys, macs: string[]): void {
  atomicWrite(path.join(root, ...META_COPY_REL.split('/')), sealFile(keys, id, META_COPY_REL, te.encode(JSON.stringify({ macs }))), false);
  vaults.get(path.resolve(root))?.cache.clear();
}
/** The copy's signatures; null when there is none; 'unreadable' when it is there but cannot be opened or read. */
function readMetaCopy(root: string, id: string, keys: VaultKeys): string[] | null | 'unreadable' {
  let raw: Buffer;
  try { raw = fs.readFileSync(path.join(root, ...META_COPY_REL.split('/'))); } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'unreadable'; }
  try {
    const j = JSON.parse(td.decode(openFile(keys, id, META_COPY_REL, raw))) as { macs?: unknown };
    if (Array.isArray(j.macs) && j.macs.length && j.macs.every(m => typeof m === 'string')) return j.macs as string[];
  } catch { /* below */ }
  return 'unreadable';
}

/**
 * An encrypted record is written only signed, so it needs the vault's key: locked, it is refused (fail closed) rather than written
 * unsigned, which would read as damaged at the next unlock. The sealed copy is written first with both signatures, then vault.json,
 * then the copy with the new one alone: a stop at any point leaves a pair that checks.
 */
function writeMeta(root: string, meta: VaultMeta, keysArg?: VaultKeys): void {
  const v = vaults.get(path.resolve(root));
  const { mac: _old, ...rest } = meta;
  let out: VaultMeta = rest;
  let keys: VaultKeys | null = null;
  if (meta.encrypted) {
    keys = keysArg ?? v?.keys ?? null;
    if (!keys) throw new VaultError('locked', 'Shrugbit is locked. Unlock it to make this change.');
    out = { ...rest, mac: metaMac(keys, rest as VaultMeta) };
    // A record that replaces a signed one of the same vault: the copy names both first. The first record of a vault (turning
    // encryption on) is written before any copy: a stop part-way must not leave a sealed file in a folder that is still plain.
    if (v?.meta?.encrypted && v.meta.id === meta.id && v.meta.mac) writeMetaCopy(root, meta.id, keys, [v.meta.mac, out.mac!]);
  }
  atomicWrite(path.join(root, META), te.encode(`${JSON.stringify(out, null, 2)}\n`), false);
  if (v) { v.meta = out; v.damaged = null; try { v.metaMtime = fs.statSync(path.join(root, META)).mtimeMs; } catch { v.metaMtime = 0; } }
  if (keys) writeMetaCopy(root, meta.id, keys, [out.mac!]);
}

/**
 * One change to vault.json at a time, across processes. Every change rewrites the whole record, so a process
 * writing from a record it read before another's change undid that change: a removed passkey opened the vault again, a replaced recovery
 * key worked again. Now each change holds this lock and is worked out from the record as it is on disk under it. A change to the ways in
 * is refused when the ways in on disk are not the ones this process knew: what it was asked on is no longer so. The lock is the
 * innermost one (nothing done under it takes another) and only a change takes it: never opening, reading or locking, so a lock file
 * left behind can refuse a change, in words that name the file, and nothing else.
 */
const metaLockHere = new Set<string>();
function changeMeta(v: Vault, waysIn: boolean, change: (meta: VaultMeta) => VaultMeta | null, keys?: VaultKeys): void {
  const work = () => {
    freshMeta(v, waysIn);
    const next = change(v.meta!);
    if (next) writeMeta(v.root, next, keys);
  };
  if (metaLockHere.has(v.root)) return work();
  const lockFile = path.join(v.root, 'sentinel', `${META}.lock`); // beside the decisions' lock
  withFileLock(lockFile, () => {
    metaLockHere.add(v.root);
    try { work(); } finally { metaLockHere.delete(v.root); }
  }, `Shrugbit's vault record is being changed by another Shrugbit process. Nothing was changed: try again. If no other Shrugbit is running, remove ${lockFile} and try again`);
}
const waysInOf = (m: VaultMeta) => JSON.stringify([m.wraps, m.keychain, m.keyCheck, m.state]);
/** Under the lock: the record as it is on disk now, checked against the key held here. Another vault, a lost or a failed record: refused. */
function freshMeta(v: Vault, waysIn: boolean): void {
  const was = v.meta;
  const { meta, mtime } = readMeta(v.root);
  const changed = () => new VaultError('bad-input', 'The vault changed while this was running (another Shrugbit window). Nothing was changed: try again.');
  if (!meta || !was || meta.id !== was.id || meta.id === 'missing' || meta.id === 'unreadable' || meta.encrypted !== was.encrypted) throw changed();
  if (meta.state === 'decrypting' && !decryptingHere.has(v.root)) throw new VaultError('locked', SWITCHING);
  if (JSON.stringify(meta) === JSON.stringify(was)) return;
  v.meta = meta; v.metaMtime = mtime;
  // As in registerRoot: a record that fails its check closes the vault here, and nothing is written over it.
  if (meta.encrypted && v.keys) { try { checkMeta(v, v.keys); } catch (e) { lockHere(v); throw e; } }
  if (waysIn && waysInOf(v.meta!) !== waysInOf(was)) throw changed();
}
const SWITCHING = 'Encryption is being turned off, or that was stopped part-way. Nothing new is written until it is finished or undone: unlock Shrugbit again in a moment.';

/**
 * Checks an encrypted vault's record against its key: the signature must match, and the sealed copy must name
 * it. A record from before signatures (no signature, no copy) is accepted once and signed now. Throws 'damaged' otherwise.
 */
function checkMeta(v: Vault, keys: VaultKeys): void {
  // The record and its copy are two files, read one after the other without the change lock (opening never takes it). Another window
  // saving between the two reads made a good vault read as an older copy and lock. So a refusal stands only if
  // vault.json still says what was checked; if it has moved on, the record there now is checked in full instead. A record put back
  // or edited does not move between the reads, so it is refused as before; so is one that keeps changing.
  for (let tries = 0; ; tries++) {
    try { checkMetaOnce(v, keys); v.damaged = null; return; } catch (e) {
      if (!(e instanceof VaultError) || e.code !== 'damaged' || tries >= 20) throw e;
      const { meta, mtime } = readMeta(v.root);
      const was = v.meta!;
      if (!meta || !meta.encrypted || meta.id !== was.id || meta.keyCheck !== was.keyCheck || waysInOf(meta) !== waysInOf(was) || JSON.stringify(meta) === JSON.stringify(was)) throw e;
      v.meta = meta; v.metaMtime = mtime;
    }
  }
}
function checkMetaOnce(v: Vault, keys: VaultKeys): void {
  const meta = v.meta!;
  const copy = readMetaCopy(v.root, meta.id, keys);
  const bad = (why: string) => {
    v.damaged = why;
    return new VaultError('damaged', `Shrugbit's vault record (vault.json) ${why}. It may have been edited, or an older copy put back by a sync tool or a backup. The vault stays locked so nothing is written in the wrong form. Put back the vault.json Shrugbit last wrote, or restore the whole folder from one backup.`);
  };
  if (copy === 'unreadable') throw bad('does not match its sealed copy (the copy cannot be read)');
  if (!meta.mac) {
    if (copy !== null) {
      // Signing an older vault was stopped between its two writes (the copy first, then vault.json): the copy names this very record
      // signed, so it is the current record and the signing is finished. Any other unsigned record beside a copy is refused.
      // Only for an older vault: a record that says signedSeals was signed before, so without its signature it is refused.
      const signedNow = metaMac(keys, meta);
      if (!meta.signedSeals && (meta.state === 'ready' || meta.state === 'migrating') && copy.length === 1 && sameMac(copy[0], signedNow)) { writeMeta(v.root, meta, keys); return; }
      throw bad('has lost its signature');
    }
    // No signature and no copy reads like a vault from before signatures, and also like a signed record whose signature and copy were
    // both removed: the way an older vault.json, with unlock methods since replaced, was opened by an old passphrase. A vault that has ever been signed has files sealed with the "signed since" mark, which cannot be removed without the
    // key; one such file, or a record that says so, means this is a downgrade and it is refused.
    if (meta.signedSeals || signedEvidence(v.root, meta.id, keys)) throw bad('has lost its signature and its sealed copy, but the vault has been signed before');
    // A genuine older vault is signed now, before anything is sealed with the mark: if that cannot be written, it is not opened, so
    // marked files never sit beside an unsigned record (which would read as a downgrade at the next start).
    // The copy is written first, naming the signature to come, then vault.json: a stop between leaves an unsigned record that the copy
    // names (finished above at the next start), never a signed record without its copy (refused as a removed copy).
    // A turn-on that was interrupted ('migrating') is signed here too, before finishing seals anything with the mark:
    // a second failure used to leave marked files beside an unsigned record, refused for good even with the right passphrase.
    if (meta.state === 'ready' || meta.state === 'migrating') { writeMetaCopy(v.root, meta.id, keys, [metaMac(keys, meta)]); writeMeta(v.root, meta, keys); }
    return;
  }
  if (!sameMac(meta.mac, metaMac(keys, meta))) throw bad('was changed outside Shrugbit');
  // A signed record is always written after its copy, so a signed record with no copy means the copy was removed, the way to put an
  // older vault.json back unnoticed. The one exception: a stopped turn-off removes the copy just before the plain record.
  if (copy === null) {
    // Two stops leave a signed record with no copy: turning encryption off just before its plain record, and turning it on just after
    // the first record (state 'migrating'; the copy is written with it, or when that finishes).
    if (meta.state === 'decrypting' && meta.decrypt?.phase === 'clearing') return;
    if (meta.state === 'migrating') { try { writeMetaCopy(v.root, meta.id, keys, [meta.mac]); } catch { /* written when sealing finishes */ } return; }
    throw bad('has lost its sealed copy (sentinel/vault-meta.json)');
  }
  if (!copy.some(m => sameMac(m, meta.mac!))) throw bad('is an older copy than the one Shrugbit last wrote');
  if (copy.length > 1) { try { writeMetaCopy(v.root, meta.id, keys, [meta.mac]); } catch { /* written at the next change */ } }
}

/** Any sealed file or line in the vault that carries the "signed since" mark. Reads every sealed file once; only an unsigned record gets here. */
function signedEvidence(root: string, id: string, keys: VaultKeys): boolean {
  let files: string[];
  try { files = walk(root, [], true, false); } catch { return true; } // cannot look: treat as signed (fail closed)
  for (const file of files) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    let raw: Buffer;
    try { raw = fs.readFileSync(file); } catch { return true; }
    if (file.endsWith('.jsonl')) {
      for (const l of raw.toString('utf8').split('\n')) if (l.startsWith(LINE_PREFIX) && openLineMarked(keys, id, rel, l)?.signed) return true;
    } else if (isSealed(raw) && openFileMarked(keys, id, rel, raw)?.signed) return true;
  }
  return false;
}

/**
 * Seals again, with the "signed since" mark, every file and line of an older vault that lacks it, then records signedSeals (signed).
 * Each file is replaced in one atomic step and both forms open, so a stop at any point leaves a vault that opens; the record says
 * signedSeals only after every file has it, and an unfinished pass runs again at the next unlock. Only when no other Shrugbit process
 * has the vault open (it could write a file between this read and this write); otherwise at a later unlock.
 */
function resealUnmarked(v: Vault, keys: VaultKeys): void {
  const meta = v.meta!;
  if (!meta.encrypted || meta.signedSeals || !meta.mac || meta.state !== 'ready') return;
  if (othersPresent(v.root).length) return;
  closeLogHandles(v.root);
  for (const file of walk(v.root)) {
    const rel = relOf(v, file);
    const raw = fs.readFileSync(file);
    if (file.endsWith('.jsonl')) {
      let changed = false;
      const out = raw.toString('utf8').split('\n').map(l => {
        if (!l.startsWith(LINE_PREFIX)) return l;
        const o = openLineMarked(keys, meta.id, rel, l);
        if (!o || o.signed) return l;
        changed = true;
        return sealLine(keys, meta.id, rel, o.line);
      });
      if (changed) { failpoint('reseal:before-file'); atomicWrite(file, te.encode(out.join('\n')), false); }
      continue;
    }
    if (!isSealed(raw)) continue;
    const o = openFileMarked(keys, meta.id, rel, raw);
    if (!o || o.signed) continue;
    failpoint('reseal:before-file');
    atomicWrite(file, sealFile(keys, meta.id, rel, o.plain), false);
  }
  v.cache.clear();
  failpoint('reseal:before-record');
  changeMeta(v, false, m => ({ ...m, signedSeals: true }), keys);
}

/** Register a vault folder (ensureHome and homePaths call this). Cheap after the first call. */
export function registerRoot(root: string): void {
  const abs = path.resolve(root);
  let v = vaults.get(abs);
  // Presence first, then the step record: a switch writes its record first and then looks for presence, so one of
  // the two always sees the other.
  registerPresence(abs);
  if (!v) {
    const { meta, mtime } = readMeta(abs);
    v = { root: abs, meta, metaMtime: mtime, keys: null, unlockedAt: 0, dismissed: null, names: new Map(), cache: new Map(), cacheBytes: 0 };
    vaults.set(abs, v);
    if (meta?.state === 'decrypting') settleDecrypt(v);
    if (v.meta?.encrypted) tryAutoUnlock(v);
    return;
  }
  syncLock(v);
  let mtime = 0;
  try { mtime = fs.statSync(path.join(abs, META)).mtimeMs; } catch { mtime = 0; }
  if (mtime !== v.metaMtime) {
    // Another process turned encryption on or off, or changed the unlock methods.
    const { meta, mtime: m } = readMeta(abs);
    const idChanged = meta?.id !== v.meta?.id;
    v.meta = meta; v.metaMtime = m; v.damaged = null;
    if (!meta?.encrypted || idChanged) { wipe(v.keys); v.keys = null; v.names.clear(); v.cache.clear(); v.cacheBytes = 0; }
    // Changed while open: the new record must check against the key held here, or the vault closes as damaged.
    if (meta?.encrypted && v.keys) { try { checkMeta(v, v.keys); } catch { lockHere(v); } }
    if (meta?.encrypted && !v.keys) tryAutoUnlock(v);
  }
}

function vaultFor(file: string): Vault | null {
  const abs = path.resolve(file);
  let best: Vault | null = null;
  for (const v of vaults.values()) {
    if ((abs === v.root || abs.startsWith(v.root + path.sep)) && (!best || v.root.length > best.root.length)) best = v;
  }
  return best;
}

const encrypted = (v: Vault | null | undefined): v is Vault => !!v?.meta?.encrypted;

function keysOf(v: Vault): VaultKeys {
  // Nothing is served while another process's switch record exists (re-read from disk; refuses with a plain message).
  if (v.meta?.state === 'decrypting' && !decryptingHere.has(v.root)) refuseDuringSwitch(v);
  if (v.keys && Date.now() - lockChecked.get(v.root)! > 250) syncLock(v);
  if (!v.keys) throw new VaultError('locked', 'Shrugbit is locked. Unlock it to continue.');
  return v.keys;
}

const lockChecked = new Map<string, number>();
/**
 * The person's lock, as any Shrugbit process wrote it: the mark's id, or null when there is none. A mark is now
 * obeyed by its id, whatever the clock says. A mark that exists but cannot be read counts as a lock (fail closed); a mark
 * written before then holds a time, which serves as its id.
 */
function lockMark(v: Vault): string | null {
  return readLockMark(v).id;
}
/**
 * The mark and whether it is a real one: a JSON object with its own id, as `lock` writes (a fresh random id each time). Only a
 * real mark may be remembered as gone past when the person unlocks. Any other mark (empty, spaces, garbage, a list, an id
 * that is not a word, a time alone, or a file that cannot be read) reads as the same text every time it is written, so
 * remembering it let the second identical mark be ignored and the lock failed open.
 */
function readLockMark(v: Vault): { id: string | null; real: boolean } {
  let raw: string;
  try { raw = fs.readFileSync(path.join(v.root, LOCK_MARK), 'utf8'); } catch (e) { return { id: (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'unreadable', real: false }; }
  try { const j = JSON.parse(raw) as { id?: unknown }; if (j && typeof j.id === 'string' && j.id) return { id: j.id, real: true }; } catch { /* a mark from before 2026-10-09 */ }
  return { id: raw.trim() || 'locked', real: false };
}
/** Follow a lock or unlock made by another Shrugbit process. */
function syncLock(v: Vault): void {
  lockChecked.set(v.root, Date.now());
  if (!v.meta?.encrypted) return;
  const mark = lockMark(v);
  if (v.keys && mark && mark !== v.dismissed) lockHere(v);
  else if (!v.keys && !mark) tryAutoUnlock(v);
}

function relOf(v: Vault, file: string): string {
  const rel = path.relative(v.root, path.resolve(file)).split(path.sep).join('/');
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new VaultError('bad-input', 'path is outside the vault');
  return rel;
}

/**
 * Where a logical file lives on disk. For notes the opaque name is bound into the encryption,
 * and after decrypting, the real name inside must hash to that opaque name, so files cannot be
 * swapped or renamed on disk without being detected.
 */
interface Where { phys: string; aad: string; named: boolean; legacy: string; logical: string }

function where(v: Vault, file: string): Where {
  const rel = relOf(v, file);
  const slash = rel.lastIndexOf('/');
  const dirRel = slash === -1 ? '' : rel.slice(0, slash);
  const logical = rel.slice(slash + 1);
  const legacy = path.join(v.root, ...rel.split('/'));
  if (!NAMED_DIRS.has(dirRel)) return { phys: legacy, aad: rel, named: false, legacy, logical };
  const opaque = nameFor(v, dirRel, logical);
  return { phys: path.join(v.root, dirRel, opaque), aad: `${dirRel}/${opaque}`, named: true, legacy, logical };
}

/**
 * Where a logical file is on the disk: itself in a plain vault; in an encrypted vault a note lives under an opaque name
 * (its real name is sealed inside). For the few callers that must touch the file itself, such as a flush to the drive
 * (the Import page's save flushed each note by its real name, which an encrypted vault never writes, so the
 * import ended in an error after the notes were saved).
 */
export function physicalPath(file: string): string {
  const abs = path.resolve(file);
  const v = vaultFor(abs);
  return encrypted(v) ? where(v, abs).phys : abs;
}

function nameFor(v: Vault, dirRel: string, logical: string): string {
  const k = `${dirRel}/${logical}`;
  let n = v.names.get(k);
  if (!n) { n = opaqueName(keysOf(v), dirRel, logical); v.names.set(k, n); }
  return n;
}

function cachePut(v: Vault, phys: string, st: fs.Stats, data: Uint8Array, logical?: string): void {
  if (v.cacheBytes + data.length > CACHE_LIMIT) { v.cache.clear(); v.cacheBytes = 0; }
  const old = v.cache.get(phys);
  if (old) v.cacheBytes -= old.data.length;
  v.cache.set(phys, { mtimeMs: st.mtimeMs, size: st.size, data, logical });
  v.cacheBytes += data.length;
}

function cached(v: Vault, phys: string, st: fs.Stats) {
  const c = v.cache.get(phys);
  return c && c.mtimeMs === st.mtimeMs && c.size === st.size ? c : null;
}

function enoent(file: string): NodeJS.ErrnoException {
  const e = new Error(`ENOENT: no such file, '${file}'`) as NodeJS.ErrnoException;
  e.code = 'ENOENT';
  return e;
}

/** Open one sealed note by its physical name. Returns the real name and content, or throws. */
function openNamed(v: Vault, dirRel: string, opaque: string, raw: Uint8Array): { logical: string; content: Uint8Array } {
  const keys = keysOf(v);
  const out = unpackNamed(openFile(keys, v.meta!.id, `${dirRel}/${opaque}`, raw));
  if (nameFor(v, dirRel, out.logical) !== opaque) throw new VaultError('damaged', `${dirRel}/${opaque} does not match its own name`);
  return out;
}

export function readBytes(file: string): Uint8Array {
  const v = vaultFor(file);
  if (!encrypted(v)) return fs.readFileSync(file);
  const w = where(v, file);
  if (fs.existsSync(w.phys)) {
    const st = fs.statSync(w.phys);
    const hit = cached(v, w.phys, st);
    if (hit) return hit.data;
    const raw = fs.readFileSync(w.phys);
    const data = w.named
      ? openNamed(v, path.posix.dirname(w.aad), path.posix.basename(w.aad), raw).content
      : openFile(keysOf(v), v.meta!.id, w.aad, raw);
    cachePut(v, w.phys, st, data, w.named ? w.logical : undefined);
    return data;
  }
  if (w.named && fs.existsSync(w.legacy)) {
    const data = fs.readFileSync(w.legacy);
    if (isSealed(data)) throw new VaultError('damaged', `${w.logical} is sealed under the wrong name`);
    return data; // a plain note dropped into the folder by hand; encrypted on its next save
  }
  throw enoent(file);
}

export function readText(file: string): string {
  return td.decode(readBytes(file));
}

export function readTextIfExists(file: string): string | null {
  try { return readText(file); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}

/** Flush a folder's entry list to the drive, so a rename inside it survives a power cut. Best effort: Windows cannot. */
function syncDir(dir: string): void {
  if (process.platform === 'win32') return;
  let fd: number | null = null;
  try { fd = fs.openSync(dir, 'r'); fs.fsyncSync(fd); } catch { /* a file system that cannot sync folders still renames atomically */ } finally { if (fd !== null) fs.closeSync(fd); }
}

/**
 * A file is replaced whole or not at all. The new bytes go to a temporary file first, which is renamed over the old one,
 * so a process killed at any moment leaves the old version or the new one, never a mix. `durable` also flushes the new
 * bytes to the drive before the rename and the folder after it (on macOS this is a full flush, about 9 ms here), so a
 * power cut cannot leave an empty or garbled file either. Bulk work that can be redone (an import, the search index)
 * passes durable: false. `exclusive` creates the file only if it does not exist yet, with the same guarantees: the
 * finished temporary file is linked into place, which fails if the name is taken.
 */
function atomicWrite(target: string, data: Uint8Array, exclusive: boolean, durable = true): void {
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${target}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try {
      fs.writeSync(fd, data);
      if (durable) fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    failpoint('write:before-rename');
    if (exclusive) {
      try { fs.linkSync(tmp, target); } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'EEXIST') throw e;
        // A drive without hard links (exFAT, some network shares): create in place, still refusing an existing name.
        fs.writeFileSync(target, data, { flag: 'wx', mode: 0o600 });
      }
      fs.rmSync(tmp, { force: true });
    } else {
      fs.renameSync(tmp, target);
    }
    failpoint('write:after-rename');
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  if (durable) syncDir(dir);
}

/** The same whole-or-nothing write for files that are never sealed (they sit next to a vault, not in it). `exclusive` fails if the name is taken. */
export function writeFileAtomic(file: string, data: Uint8Array | string, opts: { durable?: boolean; exclusive?: boolean } = {}): void {
  atomicWrite(file, typeof data === 'string' ? te.encode(data) : data, !!opts.exclusive, opts.durable !== false);
}

/** Write a whole file, readable only by you, replaced atomically. `exclusive` fails if it already exists. */
export function writeBytes(file: string, data: Uint8Array | string, opts: { exclusive?: boolean; durable?: boolean } = {}): void {
  const bytes = typeof data === 'string' ? te.encode(data) : data;
  const v = vaultFor(file);
  const durable = opts.durable !== false;
  if (encrypted(v)) refuseDuringSwitch(v);
  if (!encrypted(v)) { atomicWrite(file, bytes, !!opts.exclusive, durable); return; }
  const w = where(v, file);
  if (opts.exclusive && (fs.existsSync(w.phys) || (w.named && fs.existsSync(w.legacy)))) {
    const e = new Error(`EEXIST: file already exists, '${file}'`) as NodeJS.ErrnoException;
    e.code = 'EEXIST';
    throw e;
  }
  const payload = w.named ? packNamed(w.logical, bytes) : bytes;
  atomicWrite(w.phys, sealFile(keysOf(v), v.meta!.id, w.aad, payload), !!opts.exclusive, durable);
  v.cache.delete(w.phys);
  if (w.named && w.legacy !== w.phys) fs.rmSync(w.legacy, { force: true });
}

export const writeText = (file: string, text: string, opts?: { exclusive?: boolean; durable?: boolean }) => writeBytes(file, text, opts);

/**
 * Logs stay open between appends. Opening a file just after it changed makes an on-access antivirus read it
 * again before the open returns: on a Mac with such a scanner (an Endpoint Security client) the check below opened the access log after
 * every append, and each such open of a 780 KB log took 5 to 6 ms and about 9 ms of the scanner's CPU, growing with the
 * log (scripts/stress/scan-attribution.ts); a write through a handle already open takes about 0.01 ms. Before every append
 * the handle is checked against the file now at that path (the same file, the same permissions, by `stat`, which no
 * scanner intercepts): a log that was replaced (a restore, encryption turned on or off), deleted, or made read-only is
 * opened again, so a log that cannot be written still refuses the append, as before. At most 16 stay open per process.
 */
interface LogHandle { fd: number; dev: number; ino: number; mode: number }
const logHandles = new Map<string, LogHandle>();
const MAX_LOG_HANDLES = 16;

function closeLogHandle(abs: string): void {
  const h = logHandles.get(abs);
  if (!h) return;
  logHandles.delete(abs);
  try { fs.closeSync(h.fd); } catch { /* already closed */ }
}

/** Close the logs this process keeps open under a folder (a vault forgotten or locked), or every one. */
export function closeLogHandles(root?: string): void {
  const prefix = root ? path.resolve(root) + path.sep : null;
  for (const abs of [...logHandles.keys()]) if (!prefix || abs.startsWith(prefix)) closeLogHandle(abs);
}

/** How many logs this process keeps open (the soak checks this stays bounded). */
export const openLogHandles = () => logHandles.size;

function logHandle(file: string): LogHandle {
  const abs = path.resolve(file);
  const h = logHandles.get(abs);
  if (h) {
    let st: fs.Stats | null = null;
    try { st = fs.statSync(abs); } catch { st = null; }
    if (st && st.ino === h.ino && st.dev === h.dev && st.mode === h.mode) {
      logHandles.delete(abs);
      logHandles.set(abs, h); // most recently used last
      return h;
    }
    closeLogHandle(abs);
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true, mode: 0o700 });
  const fd = fs.openSync(abs, 'a+', 0o600);
  let st: fs.Stats;
  try { st = fs.fstatSync(fd); } catch (e) { fs.closeSync(fd); throw e; }
  const opened: LogHandle = { fd, dev: st.dev, ino: st.ino, mode: st.mode };
  logHandles.set(abs, opened);
  while (logHandles.size > MAX_LOG_HANDLES) closeLogHandle(logHandles.keys().next().value!);
  return opened;
}

/** Whether a log ends with a newline (or is empty): if not, the last line was cut off by a crash. Read through the open handle. */
function endsCleanly(fd: number): boolean {
  const size = fs.fstatSync(fd).size;
  if (size === 0) return true;
  const last = Buffer.alloc(1);
  fs.readSync(fd, last, 0, 1, size - 1);
  return last[0] === 0x0a;
}

/** Every byte, at the end of the file whatever other processes appended meanwhile (the handle is opened for appending). */
function writeAll(fd: number, text: string): void {
  const buf = Buffer.from(text, 'utf8');
  let off = 0;
  while (off < buf.length) off += fs.writeSync(fd, buf, off, buf.length - off);
}

/**
 * Add one line to an append-only log. A process killed half-way through an append leaves the start of a line and no
 * newline; the next append first ends that piece with a newline, so the piece stays a line of its own (readers skip
 * it as unreadable) and never swallows the new line. Nothing is ever cut from a log: two processes appending at once
 * can at worst leave an empty line between them. Lines are not flushed to the drive one by one (a power cut can lose
 * the last few), which keeps an app's request from paying a full flush.
 */
export function appendLine(file: string, line: string): void {
  appendLines(file, [line]);
}

/** Several lines in one write, each sealed on its own in an encrypted vault (the sort logs a batch of notes at once). */
export function appendLines(file: string, lines: string[]): void {
  if (!lines.length) return;
  if (lines.some(l => l.includes('\n'))) throw new VaultError('bad-input', 'a log line cannot contain a newline');
  const v = vaultFor(file);
  if (encrypted(v)) refuseDuringSwitch(v);
  const body = (encrypted(v) ? lines.map(l => sealLine(keysOf(v), v.meta!.id, relOf(v, file), l)) : lines).join('\n');
  const h = logHandle(file);
  try {
    const lead = endsCleanly(h.fd) ? '' : '\n';
    // What a disk filling up or a power cut can leave: the first part of the write, no newline at its end.
    failpoint('append:partial', () => writeAll(h.fd, `${lead}${body.slice(0, Math.ceil(body.length / 2))}`));
    writeAll(h.fd, `${lead}${body}\n`);
  } catch (e) {
    // A failed write (a full disk) opens the log again next time, so its state is judged afresh.
    closeLogHandle(path.resolve(file));
    throw e;
  }
}

/** Write a whole log at once (a restore): each line sealed on its own in an encrypted vault, as appendLine would. */
export function writeLines(file: string, lines: string[], opts: { durable?: boolean } = {}): void {
  if (lines.some(l => l.includes('\n'))) throw new VaultError('bad-input', 'a log line cannot contain a newline');
  const v = vaultFor(file);
  if (encrypted(v)) refuseDuringSwitch(v);
  const body = encrypted(v) ? lines.map(l => sealLine(keysOf(v), v.meta!.id, relOf(v, file), l)) : lines;
  atomicWrite(file, te.encode(body.length ? `${body.join('\n')}\n` : ''), false, opts.durable !== false);
}

/**
 * Remove temporary files left by a process that died in the middle of a write (`name.tmp-<pid>-<hex>`). A file whose
 * writer is still running is left alone. Returns how many were removed. Called when the server starts.
 */
export function sweepStaleTemp(root: string): number {
  let removed = 0;
  const alive = (pid: number) => {
    if (pid === process.pid) return true;
    try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
  };
  const visit = (dir: string, depth: number) => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of entries) {
      const full = path.join(dir, d.name);
      if (d.isDirectory()) { if (depth < 6) visit(full, depth + 1); continue; }
      const m = /\.tmp-(\d+)-[0-9a-f]{8}$/.exec(d.name);
      if (!m || !d.isFile()) continue;
      if (alive(Number(m[1]))) continue;
      try { fs.rmSync(full, { force: true }); removed++; } catch { /* left for the next start */ }
    }
  };
  visit(path.resolve(root), 0);
  return removed;
}

/**
 * Every line of an append-only log, with what was left out: `dropped` lines that failed to decrypt (edited, damaged,
 * or cut off), whether the last one was among them, and whether the file ends with a newline (if not, the last write
 * was cut off by a stop mid-write). In a plain vault nothing is dropped here; readers skip lines they cannot parse.
 */
export function readLinesInfo(file: string): { lines: string[]; dropped: number; lastDropped: boolean; endsCleanly: boolean } {
  const v = vaultFor(file);
  let raw: string;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { lines: [], dropped: 0, lastDropped: false, endsCleanly: true };
    throw e;
  }
  return linesInfoOf(v, file, raw);
}

/**
 * The lines of a log's text as read from disk, opened as readLinesInfo opens them (each line on its own, so a piece of the text
 * that ends at a newline opens to exactly the lines it would give inside the whole). For the access log's kept copy
 * (connect/access-log-cache.ts), which opens only the lines appended since its last read. Throws when the vault is locked.
 */
export function openLogText(file: string, raw: string): string[] {
  return linesInfoOf(vaultFor(file), file, raw).lines;
}

/**
 * What decides how a log's lines are opened: a plain vault, or the encrypted vault's id and state. Throws as readLinesInfo does
 * when the vault is locked or being switched (here or by another Shrugbit process), so a kept copy of a log is never handed out
 * from a locked vault.
 */
export function logReadState(file: string): string {
  const v = vaultFor(file);
  if (!encrypted(v)) return 'plain';
  keysOf(v);
  return `enc\u0000${v.meta!.id}\u0000${v.meta!.state}`;
}

function linesInfoOf(v: Vault | null, file: string, raw: string): { lines: string[]; dropped: number; lastDropped: boolean; endsCleanly: boolean } {
  const endsCleanly = raw.length === 0 || raw.endsWith('\n');
  const lines = raw.split('\n').filter(l => l.trim());
  if (!encrypted(v)) return { lines, dropped: 0, lastDropped: false, endsCleanly };
  const keys = keysOf(v);
  const rel = relOf(v, file);
  const out: string[] = [];
  let dropped = 0;
  let lastDropped = false;
  for (const l of lines) {
    let p: string | null = null;
    if (l.startsWith(LINE_PREFIX)) p = openLine(keys, v.meta!.id, rel, l);
    else if (v.meta!.state !== 'ready') p = l; // part-way through turning encryption on or off: plain lines are real
    if (p !== null) { out.push(p); lastDropped = false; } else { dropped++; lastDropped = true; }
  }
  return { lines: out, dropped, lastDropped, endsCleanly };
}

/**
 * The last line of an append-only log, read from the end of the file (a few kilobytes, whatever the log's length) through the
 * handle the appends use (an open of a large log just written makes an on-access scanner read all of it first, see above),
 * opened in an encrypted vault, with the file's size at that moment. `line` is null when the log is empty or missing, when it
 * does not end with a newline (its last write was cut off or is still being written), when its last line is empty, or when
 * that line cannot be opened. The caller decides what null means; sentinel/chain.ts then checks the whole log instead.
 */
export function readLastLine(file: string): { line: string | null; size: number } {
  const v = vaultFor(file);
  if (!fs.existsSync(file)) return { line: null, size: 0 };
  let fd: number;
  try { fd = logHandle(file).fd; } catch { return { line: null, size: 0 }; }
  const size = fs.fstatSync(fd).size;
  if (size === 0) return { line: null, size };
  for (let want = Math.min(size, 16_384); ; want = Math.min(size, want * 4)) {
    const buf = Buffer.alloc(want);
    let got = 0;
    while (got < want) { const n = fs.readSync(fd, buf, got, want - got, size - want + got); if (n <= 0) break; got += n; }
    if (got < want || buf[want - 1] !== 0x0a) return { line: null, size };
    const start = want >= 2 ? buf.lastIndexOf(0x0a, want - 2) : -1;
    if (start === -1 && want < size) continue; // a line longer than what was read: read more of the end
    const raw = buf.subarray(start + 1, want - 1).toString('utf8');
    if (!raw.trim()) return { line: null, size };
    if (!encrypted(v)) return { line: raw, size };
    if (raw.startsWith(LINE_PREFIX)) return { line: openLine(keysOf(v), v.meta!.id, relOf(v, file), raw), size };
    return { line: v.meta!.state !== 'ready' ? raw : null, size };
  }
}

const parses = (l: string) => { try { JSON.parse(l); return true; } catch { return false; } };
/** The decisions journal (sentinel/state.ts): unlike the other logs, a line lost from it silently loosens what the person decided. */
export const DECISIONS_JOURNAL = (name: string) => name === 'state-journal.jsonl' || name.endsWith('/state-journal.jsonl');

/**
 * A log's lines for copying elsewhere (a backup, turning encryption off). A last line cut off by a stop is left out, since it never
 * happened. `damaged`: some other line could not be read.
 */
export function linesForCopy(file: string): { lines: string[]; damaged: boolean } {
  const i = readLinesInfo(file);
  if (i.dropped) return { lines: i.lines, damaged: !(i.dropped === 1 && i.lastDropped && !i.endsCleanly) };
  if (!i.endsCleanly && i.lines.length && !parses(i.lines[i.lines.length - 1])) return { lines: i.lines.slice(0, -1), damaged: false };
  return { lines: i.lines, damaged: false };
}

/** Every line of an append-only log. Lines that fail to decrypt (edited, damaged, torn) are left out. */
export function readLines(file: string): string[] {
  return readLinesInfo(file).lines;
}

export function exists(file: string): boolean {
  const v = vaultFor(file);
  if (!encrypted(v)) return fs.existsSync(file);
  const w = where(v, file);
  return fs.existsSync(w.phys) || (w.named && fs.existsSync(w.legacy));
}

/** Whether it is a regular file (symlinks and folders are never followed), and its size on disk. */
export function fileInfo(file: string): { isFile: boolean; size: number; mtimeMs: number } | null {
  const v = vaultFor(file);
  const candidates = encrypted(v) ? [where(v, file).phys, where(v, file).legacy] : [file];
  for (const c of candidates) {
    try { const st = fs.lstatSync(c); return { isFile: st.isFile(), size: st.size, mtimeMs: st.mtimeMs }; } catch { /* try the next */ }
  }
  return null;
}

export function remove(file: string): void {
  const v = vaultFor(file);
  if (!encrypted(v)) { fs.rmSync(file, { force: true }); return; }
  const w = where(v, file);
  fs.rmSync(w.phys, { force: true });
  if (w.named) fs.rmSync(w.legacy, { force: true });
  v.cache.delete(w.phys);
}

export function move(from: string, to: string): void {
  const v = vaultFor(from);
  if (!encrypted(v)) { fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 }); fs.renameSync(from, to); return; }
  // A file's place is bound into its encryption, so a move is a re-seal.
  writeBytes(to, readBytes(from));
  remove(from);
}

/**
 * Logical names in a folder. Encrypted note names are read from inside each file (and cached).
 * `damaged` lists files that could not be opened, so callers can say so instead of hiding them.
 */
export function listNames(dir: string): { names: string[]; damaged: string[] } {
  const v = vaultFor(dir);
  let entries: string[];
  try { entries = fs.readdirSync(dir); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { names: [], damaged: [] };
    throw e;
  }
  entries = entries.filter(n => !isWriteTemp(n)).sort();
  if (!encrypted(v)) return { names: entries, damaged: [] };
  const dirRel = path.relative(v.root, path.resolve(dir)).split(path.sep).join('/');
  if (!NAMED_DIRS.has(dirRel)) return { names: entries, damaged: [] };
  const names: string[] = [];
  const damaged: string[] = [];
  for (const n of entries) {
    if (n.startsWith('.')) continue;
    const phys = path.join(dir, n);
    let st: fs.Stats;
    try { st = fs.lstatSync(phys); } catch { continue; }
    if (!st.isFile()) continue;
    if (!n.endsWith('.sbe')) { names.push(n); continue; }
    const hit = cached(v, phys, st);
    if (hit?.logical) { names.push(hit.logical); continue; }
    try {
      const out = openNamed(v, dirRel, n, fs.readFileSync(phys));
      cachePut(v, phys, st, out.content, out.logical);
      names.push(out.logical);
    } catch (e) {
      if (e instanceof VaultError && e.code === 'locked') throw e;
      damaged.push(n);
    }
  }
  return { names: [...new Set(names)].sort(), damaged };
}

// ---------- SQLite snapshots (the index is kept in memory and saved sealed) ----------

export function readDbSnapshot(root: string, name: string): Buffer | null {
  const v = vaults.get(path.resolve(root));
  if (!encrypted(v)) return null;
  const file = path.join(v.root, `${name}.sbe`);
  if (!fs.existsSync(file)) return null;
  return Buffer.from(openFile(keysOf(v), v.meta!.id, `${name}.sbe`, fs.readFileSync(file)));
}

export function writeDbSnapshot(root: string, name: string, data: Uint8Array, opts: { durable?: boolean } = {}): void {
  const v = vaults.get(path.resolve(root));
  if (!encrypted(v)) throw new VaultError('bad-input', 'not an encrypted vault');
  atomicWrite(path.join(v.root, `${name}.sbe`), sealFile(keysOf(v), v.meta!.id, `${name}.sbe`, data), false, opts.durable !== false);
}

// ---------- status, unlock, lock ----------

export interface VaultStatus {
  encrypted: boolean;
  unlocked: boolean;
  state: 'plain' | 'ready' | 'migrating' | 'decrypting';
  methods: Array<'keychain' | 'passphrase' | 'recovery' | 'passkey' | 'touchid'>;
  id: string | null;
  /** vault.json is missing, unreadable, or failed its check: the vault is held locked until the right one is back. */
  damaged?: true;
}

export function vaultStatus(root: string): VaultStatus {
  registerRoot(root);
  const v = vaults.get(path.resolve(root))!;
  if (!v.meta?.encrypted) return { encrypted: false, unlocked: true, state: 'plain', methods: [], id: v.meta?.id ?? null };
  // A record that is missing, unreadable, or failed its check: damaged and locked, never "not encrypted".
  if (v.meta.id === 'missing' || v.meta.id === 'unreadable' || v.damaged) return { encrypted: true, unlocked: false, state: v.meta.state, methods: [], id: v.meta.id, damaged: true };
  const methods: VaultStatus['methods'] = [];
  if (v.meta!.keychain) methods.push('keychain');
  if (v.meta!.wraps.some(w => w.type === 'passphrase')) methods.push('passphrase');
  if (v.meta!.wraps.some(w => w.type === 'recovery')) methods.push('recovery');
  if (v.meta!.wraps.some(w => w.type === 'passkey' && !w.cred?.startsWith('enclave:'))) methods.push('passkey');
  if (v.meta!.wraps.some(w => w.type === 'passkey' && w.cred?.startsWith('enclave:'))) methods.push('touchid');
  return { encrypted: true, unlocked: !!v.keys, state: v.meta!.state, methods, id: v.meta!.id };
}

/**
 * How every surface says what protects the files: while turning encryption on or off is stopped part-way,
 * some files are plain on disk, and nothing may call that vault simply "encrypted".
 */
export function protectionWords(st: Pick<VaultStatus, 'encrypted' | 'unlocked' | 'state' | 'damaged'>): string {
  if (st.damaged) return 'damaged, locked: the vault record (vault.json) is missing, unreadable or was changed outside Shrugbit. Nothing is read or written until the right one is put back';
  if (st.encrypted && st.state === 'decrypting') return 'turning encryption off was stopped part-way: plain copies of some files are on disk. Unlock to finish or undo it';
  if (st.encrypted && st.state === 'migrating') return 'turning encryption on was stopped part-way: some files are still plain on disk. Unlock to finish it';
  return st.encrypted ? (st.unlocked ? 'encrypted, open' : 'encrypted, locked') : 'not encrypted';
}

export function isUnlocked(root: string): boolean {
  return vaultStatus(root).unlocked;
}

/**
 * Whether this vault has held a file of this kind ('state'). Deleting a file (a sync tool, a partial copy, a slip) must
 * not read as "never had one": missing sorting decisions let the model re-file what the person had locked, and 32 such
 * lines reached apps. Recorded in vault.json, outside the folders those files live
 * in. A vault with no vault.json (plain, never encrypted) records nothing here; its decisions log is the evidence then.
 */
export function vaultHeld(root: string, what: string): boolean {
  registerRoot(root);
  return !!vaults.get(path.resolve(root))?.meta?.holds?.includes(what);
}

/** The Iron Chest's record in vault.json, or null when there is none (see VaultMeta.chest). Reading writes nothing. */
export function chestRecord(root: string): ChestRecord | null {
  registerRoot(root);
  const c = vaults.get(path.resolve(root))?.meta?.chest;
  return c && Number.isSafeInteger(c.n) && (c.sha256 === null || typeof c.sha256 === 'string') ? c : null;
}

/**
 * Replace the Iron Chest's record (durably, like every vault.json write). Only where vault.json exists. With `seen` (a caller that does
 * not hold the chest's lock), only while the record is still the one it saw: a chest saved meanwhile keeps its own record.
 */
export function writeChestRecord(root: string, rec: ChestRecord, seen?: ChestRecord | null): void {
  registerRoot(root);
  const v = vaults.get(path.resolve(root));
  const meta = v?.meta;
  if (!v || !meta || meta.id === 'missing' || meta.id === 'unreadable') return;
  changeMeta(v, false, m => {
    if (seen !== undefined && JSON.stringify(m.chest ?? null) !== JSON.stringify(seen)) return null;
    writeMeta(v.root, { ...m, chest: rec });
    writeBytes(path.join(v.root, ...CHEST_COPY), JSON.stringify(rec));
    return null;
  });
}

/**
 * The record's second copy, sealed like every vault file, in the sorter's folder (sentinel/chest-record.json): vault.json
 * put back from an older copy together with the chest then disagrees with it, and the two folders deleted together still
 * leave vault.json's. Null when there is none (a vault from before it); 'unreadable' when it cannot be used.
 */
const CHEST_COPY = ['sentinel', 'chest-record.json'];
export function chestRecordCopy(root: string): ChestRecord | null | 'unreadable' {
  registerRoot(root);
  let raw: string | null;
  try { raw = readTextIfExists(path.join(path.resolve(root), ...CHEST_COPY)); } catch (e) {
    if (e instanceof VaultError && e.code === 'locked') throw e;
    return 'unreadable';
  }
  if (raw === null) return null;
  try {
    const j = JSON.parse(raw) as { n?: unknown; sha256?: unknown; next?: unknown };
    if (Number.isSafeInteger(j.n) && (j.sha256 === null || typeof j.sha256 === 'string') && (j.next === undefined || typeof j.next === 'string')) return { n: j.n as number, sha256: j.sha256 as string | null, ...(typeof j.next === 'string' ? { next: j.next } : {}) };
  } catch { /* below */ }
  return 'unreadable';
}
/** Its size and time, for a cache of the chest that must notice when it changes (no read). */
export const chestRecordCopyInfo = (root: string) => fileInfo(path.join(path.resolve(root), ...CHEST_COPY));

/**
 * Record that this vault holds a file of this kind (or, with `held` false, no longer does). Only
 * where vault.json exists. Called only where Shrugbit writes anyway, never while it only reads ("Check Shrugbit yourself"
 * promises to change nothing). Throws when vault.json cannot be written: the caller's own write then does not happen.
 */
export function markVaultHeld(root: string, what: string, held = true): void {
  registerRoot(root);
  const v = vaults.get(path.resolve(root));
  const meta = v?.meta;
  if (!v || !meta || meta.id === 'missing' || meta.id === 'unreadable') return;
  const has = !!meta.holds?.includes(what);
  if (has === held) return;
  changeMeta(v, false, m => (!!m.holds?.includes(what) === held ? null
    : { ...m, holds: held ? [...(m.holds ?? []), what] : (m.holds ?? []).filter(x => x !== what) }));
}

/**
 * Every way a vault opens passes here (passphrase, recovery key, passkey, Touch ID, Keychain, key file). A vault left in
 * the "migrating" state (turning encryption on was stopped, files not yet sealed are plain on disk) is finished here,
 * before the key is handed to any reader: until finishMigration returns, the key serves only the sealing. If it cannot
 * finish, the key is dropped and MigrationUnfinished says what to do; nothing reads from a half-sealed vault.
 */
function acceptKey(v: Vault, dk: Uint8Array): boolean {
  // vault.json as it is on disk now, not the copy read before the key was derived (another
  // window turned encryption off during this unlock's key derivation, and recovery run on the stale copy sealed the vault again).
  const disk = readMeta(v.root);
  if (JSON.stringify(disk.meta) !== JSON.stringify(v.meta)) {
    const idChanged = disk.meta?.id !== v.meta?.id;
    v.meta = disk.meta; v.metaMtime = disk.mtime;
    if (!disk.meta?.encrypted) { wipe(v.keys); v.keys = null; v.names.clear(); v.cache.clear(); v.cacheBytes = 0; return true; }
    if (idChanged) return false;
  }
  const keys = deriveKeys(dk, v.meta!.id);
  if (keyCheck(keys) !== v.meta!.keyCheck) { wipe(keys); return false; }
  try { checkMeta(v, keys); } catch (e) { wipe(keys); throw e; }
  v.damaged = null;
  wipe(v.keys);
  v.keys = keys;
  v.unlockedAt = Date.now();
  lockChecked.set(v.root, v.unlockedAt);
  const recover = (v.meta!.state === 'decrypting' && !decryptWriterAlive(v)) || v.meta!.state === 'migrating';
  // A stopped switch is finished or undone only when no other Shrugbit process has this vault open.
  if (recover) { const others = othersPresent(v.root); if (others.length) { lockHere(v); throw new VaultInUse(others, 'finish the encryption change that was stopped'); } }
  if (v.meta!.state === 'decrypting' && !decryptWriterAlive(v)) {
    if (v.meta!.decrypt?.phase === 'clearing' && clearingVerified(v)) finishDecrypt(v);
    else rollBackDecrypt(v);
  } else if (v.meta!.state === 'migrating') finishInterrupted(v);
  // An older vault's files get the "signed since" mark (a failure here leaves it open and unchanged; it runs again at the next unlock).
  try { resealUnmarked(v, keys); } catch { /* both forms open; the next unlock tries again */ }
  return true;
}

/** Thrown when a vault whose encryption was stopped half-way opens but cannot be finished: it stays locked. */
export class MigrationUnfinished extends VaultError {
  constructor(reason: string) {
    super('locked', `Turning encryption on was stopped before it finished, and Shrugbit could not finish encrypting now (${reason}). Shrugbit stays locked so nothing is read from half-encrypted files. Free some disk space and quit other Shrugbit windows, then unlock again.`);
  }
}

function finishInterrupted(v: Vault): void {
  // Appends opened before the files are rewritten would go on writing to the plain copies.
  closeLogHandles(v.root);
  try { finishMigration(v.root); } catch (e) {
    lockHere(v);
    const err = e as NodeJS.ErrnoException;
    const reason = err.code === 'EACCES' || err.code === 'EPERM' ? 'a file in the vault folder cannot be read or written'
      : err.code === 'ENOSPC' ? 'the disk is full'
      : e instanceof VaultError ? err.message : 'a file in the vault folder could not be sealed';
    throw new MigrationUnfinished(reason);
  }
}

/** Keychain first (macOS), then a key file named by SHRUGBIT_VAULT_KEY_FILE (servers without a login session). */
function tryAutoUnlock(v: Vault): void {
  // Locked by the person: only their passphrase or recovery key opens it again, never the Keychain or a key file.
  if (lockMark(v)) return;
  if (v.meta?.keychain && v.meta.keychain.account === v.meta.id && ownService(v.meta.keychain.service)) {
    const s = keychainGet(v.meta.keychain.account, v.meta.keychain.service);
    if (s && /^[A-Za-z0-9+/=]{40,48}$/.test(s)) {
      const dk = unb64(s);
      // A stopped encryption that cannot be finished keeps it locked (acceptKey); opening by itself never throws.
      try { if (dk.length === 32 && acceptKey(v, dk)) return; } catch { return; }
    }
  }
  const keyFile = process.env.SHRUGBIT_VAULT_KEY_FILE;
  if (keyFile) {
    try {
      const st = fs.statSync(keyFile);
      if (process.platform !== 'win32' && (st.mode & 0o077) !== 0) return; // readable by others: refuse
      const secret = fs.readFileSync(keyFile, 'utf8').trim();
      const dk = unwrapDataKey(v.meta!.wraps, v.meta!.id, secret);
      if (dk) acceptKey(v, dk);
    } catch { /* stays locked (also when a stopped encryption cannot be finished) */ }
  }
}

/**
 * Spaces at either end of a passphrase never count. The Settings page's unlock box drops them, so a passphrase
 * set with one (a phone keyboard adds a space after a word; a paste brings one) could never be typed again and only the recovery key
 * opened the vault. A new passphrase is kept without them; if what is left is too weak, it is refused rather than kept weaker than
 * the check that passed it. Opening is unchanged: what is typed must match exactly (the Settings page's box drops the end spaces itself;
 * a passphrase typed with an extra space anywhere else is a near miss and is refused).
 */
function passForWrap(pass: string): string {
  const p = pass.trim();
  if (p === pass) return pass;
  const weak = weakPassphrase(p);
  if (weak) throw new VaultError('bad-input', `${weak} Spaces at the start or end do not count. Nothing changed.`);
  return p;
}

/** Unlock with a recovery key or passphrase. Returns false when neither matches. */
export function unlock(root: string, secret: string): boolean {
  registerRoot(root);
  const v = vaults.get(path.resolve(root))!;
  if (!encrypted(v)) return true;
  const dk = unwrapDataKey(v.meta!.wraps, v.meta!.id, secret);
  if (!dk || !acceptKey(v, dk)) return false;
  personUnlocked(v);
  return true;
}

/** The person unlocked it here: this process goes past the current mark, and removing the mark lets every other one open it. */
function personUnlocked(v: Vault): void {
  // Only a real mark is remembered: a bad one is removed and nothing is kept, so the same bad mark again locks again.
  const m = readLockMark(v);
  v.dismissed = m.real ? m.id : null;
  clearLockMark(v);
}

/** The person unlocked it: every Shrugbit process may open it again (each by its own Keychain or key file). */
function clearLockMark(v: Vault): void {
  try { fs.rmSync(path.join(v.root, LOCK_MARK), { force: true }); } catch { /* the next lock or unlock rewrites it */ }
}

/** Called before the keys are wiped, so open databases can be saved and closed. */
export function onLock(root: string, fn: () => void): () => void {
  const abs = path.resolve(root);
  if (!lockHooks.has(abs)) lockHooks.set(abs, new Set());
  lockHooks.get(abs)!.add(fn);
  return () => lockHooks.get(abs)?.delete(fn);
}

/**
 * The person locks the vault: here at once, and in every other Shrugbit process (the Claude Desktop stdio server, a command
 * line) through the lock marker, before their next read. If the marker cannot be written, this process is still locked
 * and the error says so, so "locked" is never shown for a lock that only half happened.
 */
/** Which lock was the latest, by any process: changes with every lock and stays through the opening after it. Unreadable: never the same twice. */
export function lastLock(root: string): string | null {
  try { return fs.readFileSync(path.join(path.resolve(root), LAST_LOCK), 'utf8'); } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : `unreadable ${randomBytes(8).toString('hex')}`; }
}

export function lock(root: string): void {
  const v = vaults.get(path.resolve(root));
  if (!v?.meta?.encrypted) return;
  // The hooks run first, while the lock marker is not yet written: they write logs, and a write that finds a marker it has not obeyed
  // re-enters lockHere and fails with "locked". The key is still held here; it is wiped by lockHere below.
  for (const fn of [...(lockHooks.get(v.root) ?? [])]) { try { fn(); } catch { /* keep locking */ } }
  let marked: unknown = null;
  try {
    const text = JSON.stringify({ id: randomBytes(16).toString('hex'), at: new Date().toISOString() });
    writeFileAtomic(path.join(v.root, LOCK_MARK), text);
    writeFileAtomic(path.join(v.root, LAST_LOCK), text);
  } catch (e) { marked = e; }
  lockHere(v, true);
  if (marked) throw new Error(`Shrugbit is locked here, but the lock could not be recorded for other Shrugbit windows and apps (${(marked as Error).message}). Quit them, or free some space and lock again.`);
}

function lockHere(v: Vault, hooksRan = false): void {
  if (!hooksRan) for (const fn of [...(lockHooks.get(v.root) ?? [])]) { try { fn(); } catch { /* keep locking */ } }
  closeLogHandles(v.root);
  wipe(v.keys);
  v.keys = null;
  // The data key held since a passphrase or recovery-key opening goes too: kept, it let the functions that
  // change how the vault opens run on a closed vault, and it stayed in memory wherever closing does not end the process.
  const held = dataKeys.get(v.root);
  if (held) { held.fill(0); dataKeys.delete(v.root); }
  v.names.clear();
  v.cache.clear();
  v.cacheBytes = 0;
}

/** Forget a vault entirely (tests, and after a vault folder is deleted). Not a lock: nothing is recorded for others. */
export function forgetRoot(root: string): void {
  const v = vaults.get(path.resolve(root));
  if (v?.meta?.encrypted) lockHere(v);
  closeLogHandles(root);
  dropPresence(path.resolve(root));
  vaults.delete(path.resolve(root));
}

// ---------- turning encryption on and off ----------

// The browser key stays plain: it is read before the vault is unlocked, by the
// server and by "shrugbit open", so sealing it made Shrugbit refuse to start. It is a secret only this account can read
// (mode 600), like the Keychain entry, and opens nothing in the vault by itself.
// grants.pause-all: a plain mark written while the vault is closed (connect/grants.ts PAUSE_ALL_MARK), never sealed.
/**
 * A temporary file of a write under way or stopped: exactly `name.tmp-<pid>-<8 hex>` (atomicWrite). 
 */
export const isWriteTemp = (name: string) => /\.tmp-\d+-[0-9a-f]{8}$/.test(name);
/** The standby "tell the server" mark (src/standby/sync.ts): plain by design, like grants.pause-all, and its own temporary name. */
export const isStandbyTellMark = (name: string) => name === 'standby.tell-pending' || /^standby\.tell-pending\.[0-9a-f]{12}\.tmp$/.test(name);
/** Read sealed, the second made every backup of an encrypted vault
 * report a damaged file. 
 */
export const STANDBY_PLAIN_MARKS = ['standby.tell-pending', 'standby.send-failed'] as const;
export const isStandbyPlainMark = (name: string) => STANDBY_PLAIN_MARKS.some(m => name === m || (name.startsWith(`${m}.`) && /^\.[0-9a-f]{12}\.tmp$/.test(name.slice(m.length))));
const DECRYPT_JOURNAL = 'decrypt-journal.json';
const SKIP = (name: string) => name === META || name === LOCK_MARK || name === LAST_LOCK || name === 'grants.pause-all' || name === DECRYPT_JOURNAL || name === 'local-key' || name === 'local-host' || name.startsWith('local-key.damaged-') || name.startsWith('local-host.damaged-') || isWriteTemp(name) || name === '.DS_Store' || name.endsWith('.lock');
const SQLITE = new Set(['index.db', 'vault.db']);

// The standby plain marks are skipped only at the vault's root, where standby writes them (as backup.ts does): a file with the
// same name in a subfolder is the person's and is sealed.
function walk(dir: string, out: string[] = [], top = true, sentinel = false): string[] {
  for (const n of fs.readdirSync(dir)) {
    if (SKIP(n) || (top && isStandbyPlainMark(n))) continue;
    // The record's sealed signature copy (META_COPY_REL) is written and removed only with vault.json itself, never by a walk.
    if (sentinel && n === 'vault-meta.json') continue;
    const full = path.join(dir, n);
    const st = fs.lstatSync(full);
    if (st.isDirectory()) walk(full, out, false, top && n === 'sentinel');
    else if (st.isFile()) out.push(full);
  }
  return out;
}

export interface EncryptResult { recoveryKey: string; files: number; lines: number; databases: number; keychain: boolean }

/**
 * Seal every file in a plain vault. Resumable: vault.json says "migrating" until every file is sealed; if this is
 * stopped, the files not yet sealed stay plain on disk until the vault is next unlocked, and that unlock seals them
 * before anything is read (acceptKey). Databases need a snapshot function from the caller (or one registered with
 * setDbSnapshot) so this module does not depend on SQLite.
 */
export function encryptVault(root: string, opts: { keychain?: boolean; passphrase?: string; snapshot?: (dbFile: string) => Buffer | null }): EncryptResult {
  registerRoot(root);
  const v: Vault = vaults.get(path.resolve(root))!;
  if (v.meta?.encrypted) throw new VaultError('bad-input', 'this vault is already encrypted');
  { const others = othersPresent(v.root); if (others.length) throw new VaultInUse(others, 'turn encryption on'); }
  const metaFile = path.join(v.root, META);
  let before: Buffer | null = null;
  try { before = fs.readFileSync(metaFile); } catch { before = null; }
  const beforeMeta = v.meta;
  const id = newVaultId();
  const dk = newDataKey();
  const keys = deriveKeys(dk, id);
  const rec = recoveryWrap(dk, id);
  const wraps: Wrap[] = [rec.wrap];
  if (opts.passphrase) wraps.push(passphraseWrap(dk, id, passForWrap(opts.passphrase)));
  let keychain: VaultMeta['keychain'] = null;
  if (opts.keychain) {
    // Last line of defence for the Keychain rule: a practice vault (its marker, or SHRUGBIT_PRACTICE=1) never writes there.
    if (process.env.SHRUGBIT_PRACTICE === '1' || fs.existsSync(path.join(root, 'practice-vault.json'))) throw new VaultError('bad-input', 'a practice vault does not use the Keychain');
    keychainSet(id, b64(dk));
    if (keychainGet(id) !== b64(dk)) throw new VaultError('bad-input', 'the Keychain did not keep the key; encryption was not turned on');
    keychain = { service: KEYCHAIN_SERVICE, account: id };
  }
  const meta: VaultMeta = { format: 'shrugbit-vault', version: 1, id, encrypted: true, created: new Date().toISOString(), keyCheck: keyCheck(keys), wraps, keychain, state: 'migrating', signedSeals: true };
  fs.rmSync(path.join(v.root, ...META_COPY_REL.split('/')), { force: true }); // a copy from an earlier encryption of this folder
  const plainFiles = walk(v.root);
  writeMeta(v.root, meta, keys);
  // The step record is on disk; now look for other processes. One found: the record goes and nothing has changed.
  const others = othersPresent(v.root);
  if (others.length) {
    if (before) atomicWrite(metaFile, before, false); else fs.rmSync(metaFile, { force: true });
    v.meta = beforeMeta; try { v.metaMtime = fs.statSync(metaFile).mtimeMs; } catch { v.metaMtime = 0; }
    if (keychain) { try { keychainDelete(keychain.account, keychain.service); } catch { /* opens nothing: the vault is plain */ } }
    wipe(keys); dk.fill(0);
    throw new VaultInUse(others, 'turn encryption on');
  }
  // Opened by the person turning encryption on: no earlier lock (a folder copied with one) applies to it.
  clearLockMark(v);
  v.keys = keys;
  v.unlockedAt = Date.now();
  lockChecked.set(v.root, v.unlockedAt);
  const r = finishMigration(root, opts.snapshot, plainFiles);
  dk.fill(0);
  return { recoveryKey: rec.recoveryKey, ...r, keychain: !!keychain };
}

/**
 * How a database is copied for sealing when the caller passes no snapshot function (finishing a stopped encryption at
 * unlock): understand/store.ts registers its SQLite copy here when it loads, so this module needs no SQLite of its own.
 * Without one, a plain database cannot be sealed and finishing fails (the vault stays locked).
 */
let defaultSnapshot: ((dbFile: string) => Buffer | null) | null = null;
export function setDbSnapshot(fn: (dbFile: string) => Buffer | null): void { defaultSnapshot = fn; }

/**
 * Seal whatever is still plain, then mark the vault ready. First removes temporary files left plain by a writer that
 * died (`name.tmp-<pid>-<hex>`, which the walk skips): before encryption they hold plain text, and nothing else would
 * ever seal them.
 */
export function finishMigration(root: string, snapshot?: (dbFile: string) => Buffer | null, files?: string[]): { files: number; lines: number; databases: number } {
  const v = vaults.get(path.resolve(root))!;
  if (!encrypted(v)) throw new VaultError('bad-input', 'not an encrypted vault');
  const keys = keysOf(v);
  sweepStaleTemp(v.root);
  const counts = { files: 0, lines: 0, databases: 0 };
  for (const file of files ?? walk(v.root)) {
    // Sealed and removed meanwhile by another Shrugbit process finishing the same vault.
    if (!fs.existsSync(file)) continue;
    const base = path.basename(file);
    if (SQLITE.has(base) || /\.db-(wal|shm)$/.test(base)) {
      if (!SQLITE.has(base)) continue;
      const copy = snapshot ?? defaultSnapshot;
      const buf = copy ? copy(file) : null;
      if (!buf) throw new VaultError('bad-input', `${base} needs a database snapshot to be encrypted`);
      writeDbSnapshot(root, base, buf);
      for (const suffix of ['', '-wal', '-shm']) fs.rmSync(`${file}${suffix}`, { force: true });
      counts.databases++;
      continue;
    }
    if (base.endsWith('.sbe')) continue;
    const raw = fs.readFileSync(file);
    if (base.endsWith('.jsonl')) {
      const rel = relOf(v, file);
      const text = raw.toString('utf8');
      const lines = text.split('\n').filter(l => l.trim());
      // A last line cut off by a stop never happened: sealed whole, it would read as a damaged line for good.
      if (lines.length && !text.endsWith('\n') && !lines[lines.length - 1].startsWith(LINE_PREFIX) && !parses(lines[lines.length - 1])) lines.pop();
      const sealed = lines.map(l => (l.startsWith(LINE_PREFIX) && openLine(keys, v.meta!.id, rel, l) !== null) ? l : sealLine(keys, v.meta!.id, rel, l));
      atomicWrite(file, te.encode(sealed.length ? `${sealed.join('\n')}\n` : ''), false);
      counts.lines += lines.length;
      counts.files++;
      continue;
    }
    if (isSealed(raw)) continue;
    writeBytes(file, raw);
    counts.files++;
  }
  writeMeta(v.root, { ...v.meta!, state: 'ready' });
  return counts;
}

/** Add or replace the passphrase unlock method. */
export function setPassphrase(root: string, pass: string): void {
  const v = vaults.get(path.resolve(root));
  if (!encrypted(v)) throw new VaultError('bad-input', 'not an encrypted vault');
  keysOf(v);
  const dk = currentDataKey(v);
  let kept: string;
  try { kept = passForWrap(pass); } catch (e) { dk.fill(0); throw e; }
  const wrap = passphraseWrap(dk, v.meta!.id, kept);
  dk.fill(0);
  changeMeta(v, true, m => ({ ...m, wraps: [...m.wraps.filter(w => w.type !== 'passphrase'), wrap] }));
}

/** Add a passkey as a way to open the vault. Needs the data key at hand: the passphrase, typed just before (unlockForChanges). */
export function addPasskeyWrap(root: string, cred: string, kek: Uint8Array): void {
  const v = vaults.get(path.resolve(root));
  if (!encrypted(v)) throw new VaultError('bad-input', 'not an encrypted vault');
  const dk = currentDataKey(v);
  const wrap = passkeyWrap(dk, v.meta!.id, kek, cred);
  dk.fill(0);
  changeMeta(v, true, m => ({ ...m, wraps: [...m.wraps.filter(w => !(w.type === 'passkey' && w.cred === cred)), wrap] }));
}
/** Remove a passkey (or Touch ID). Refused when it is the only way in left: no other unlock method this version knows, and no Keychain copy. */
export function removePasskeyWrap(root: string, cred: string): void {
  const v = vaults.get(path.resolve(root));
  if (!encrypted(v)) throw new VaultError('bad-input', 'not an encrypted vault');
  changeMeta(v, true, m => {
    const wraps = m.wraps.filter(w => !(w.type === 'passkey' && w.cred === cred));
    if (wraps.length < m.wraps.length && !m.keychain && !wraps.some(w => w.type === 'passphrase' || w.type === 'recovery' || w.type === 'passkey')) throw new VaultError('bad-input', 'no other way to open this vault: this one is kept');
    return { ...m, wraps };
  });
}
/** Open the vault with a passkey's derived key. Unlike a passphrase, this does not allow changing how the vault opens. */
export function unlockWithPasskey(root: string, cred: string, kek: Uint8Array): boolean {
  registerRoot(root);
  const v = vaults.get(path.resolve(root))!;
  if (!encrypted(v)) return false;
  const dk = unwrapPasskey(v.meta!.wraps, v.meta!.id, kek, cred);
  if (!dk) return false;
  let ok = false;
  try { ok = acceptKey(v, dk); } finally { dk.fill(0); } // also when a stopped encryption cannot be finished
  if (!ok) return false;
  personUnlocked(v);
  return true;
}

/**
 * Replace the recovery key. The old one no longer opens this vault: vault.json put back from before the change is refused (its
 * sealed signature copy names the newer record). The data key is not replaced, so a copy of the whole folder made before
 * the change (vault.json and sentinel/vault-meta.json together) still opens with the old key. The same holds for setPassphrase.
 */
export function newRecoveryKey(root: string): string {
  const v = vaults.get(path.resolve(root));
  if (!encrypted(v)) throw new VaultError('bad-input', 'not an encrypted vault');
  const dk = currentDataKey(v);
  const rec = recoveryWrap(dk, v.meta!.id);
  dk.fill(0);
  changeMeta(v, true, m => ({ ...m, wraps: [...m.wraps.filter(w => w.type !== 'recovery'), rec.wrap] }));
  return rec.recoveryKey;
}

// The data key is not kept after unlock, only keys derived from it; methods that need it read it back.
const dataKeys = new Map<string, Uint8Array>();
function currentDataKey(v: Vault): Uint8Array {
  const held = dataKeys.get(v.root);
  if (held) return held.slice();
  if (v.meta!.keychain) {
    const s = keychainGet(v.meta!.keychain.account, v.meta!.keychain.service);
    if (s) { const dk = unb64(s); if (dk.length === 32 && keyCheck(deriveKeys(dk, v.meta!.id)) === v.meta!.keyCheck) return dk; }
  }
  throw new VaultError('locked', 'unlock with your recovery key or passphrase first');
}

/** Unlock and also hold the data key for this session, so unlock methods can be changed. */
export function unlockForChanges(root: string, secret: string): boolean {
  registerRoot(root);
  const v = vaults.get(path.resolve(root))!;
  if (!encrypted(v)) return true;
  const dk = unwrapDataKey(v.meta!.wraps, v.meta!.id, secret);
  if (!dk) return false;
  try { if (!acceptKey(v, dk)) return false; } catch (e) { dk.fill(0); throw e; } // a stopped encryption it cannot finish
  dataKeys.set(v.root, dk);
  personUnlocked(v);
  return true;
}

/** Turn off silent opening: the Keychain's copy of the key goes, and the vault then opens only with something the person does. Needs another way in. */
export function removeKeychainUnlock(root: string): void {
  const v = vaults.get(path.resolve(root));
  if (!encrypted(v)) throw new VaultError('bad-input', 'not an encrypted vault');
  if (!v.meta!.keychain) return;
  if (!v.meta!.wraps.length) throw new VaultError('bad-input', 'no other way to open this vault');
  const { account, service } = v.meta!.keychain;
  // Only this vault's own item: a Keychain entry named in vault.json for another account or service is never deleted.
  if (account !== v.meta!.id || !ownService(service)) throw new VaultError('damaged', "vault.json names a Keychain item that is not this vault's own. Nothing was changed.");
  changeMeta(v, true, m => {
    if (!m.wraps.length) throw new VaultError('bad-input', 'no other way to open this vault');
    return { ...m, keychain: null };
  });
  keychainDelete(account, service);
}

/** The person presses "Unlock with this Mac": the Keychain opens a vault they locked (only ever on their action). */
export function unlockWithKeychain(root: string): boolean {
  registerRoot(root);
  const v = vaults.get(path.resolve(root))!;
  if (!encrypted(v)) return true;
  if (!v.meta?.keychain) return false;
  const s = keychainGet(v.meta.keychain.account, v.meta.keychain.service);
  if (!s || !/^[A-Za-z0-9+/=]{40,48}$/.test(s)) return false;
  const dk = unb64(s);
  if (dk.length !== 32 || !acceptKey(v, dk)) return false;
  personUnlocked(v);
  return true;
}

/** Processes turning encryption off right now, by vault root: their own mark is never taken for a stopped one. */
const decryptingHere = new Set<string>();
/** When this process started (ms), recorded with its pid so a later process reusing the pid is not taken for the writer. */
const PROCESS_STARTED = Math.round(Date.now() - process.uptime() * 1000);

/** When the process with this pid started (ms), or null when it cannot be told (no `ps`, Windows). */
function processStarted(pid: number): number | null {
  if (process.platform === 'win32') return null;
  try {
    const out = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, LC_ALL: 'C', LANG: 'C' } }).trim();
    const t = Date.parse(out);
    return Number.isFinite(t) ? t : null;
  } catch { return null; }
}

/**
 * Whether the process named in a 'decrypting' mark is still at it (then nobody else touches the vault's files). Identified by
 * pid and start time (a pid reused after a restart, or pid 1, kept the vault stuck for as long as that
 * process lived). A mark without a start time, or a live pid that started at another time, is a stopped writer.
 */
function decryptWriterAlive(v: Vault): boolean {
  const d = v.meta?.decrypt;
  const pid = d?.pid;
  if (!pid || !Number.isSafeInteger(pid) || pid <= 1) return false;
  if (pid === process.pid) return decryptingHere.has(v.root) && d!.started === PROCESS_STARTED;
  if (typeof d!.started !== 'number') return false;
  try { process.kill(pid, 0); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EPERM') return false; }
  const started = processStarted(pid);
  // ps gives whole seconds; a process that cannot be timed is taken as alive (the vault then stays locked: fail closed).
  return started === null ? true : Math.abs(started - d!.started) < 2000;
}

/**
 * Presence: every process that opens a vault leaves `presence.lock/<pid>-<start ms>` in it (removed at exit), so
 * turning encryption on or off, and finishing a stopped switch, run only when no other Shrugbit process has the vault open. No
 * writer is ever refused or delayed by presence: it only stops the switch. `.lock` keeps it out of walks and sealing.
 */
const PRESENCE_DIR = 'presence.lock';
const presentIn = new Map<string, number>();
const presenceName = () => `${process.pid}-${PROCESS_STARTED}`;
let presenceExitHooked = false;
function registerPresence(root: string): void {
  const last = presentIn.get(root);
  if (last !== undefined && Date.now() - last < 1000) return;
  if (!fs.existsSync(root)) return; // registered at the first call after the folder exists
  const dir = path.join(root, PRESENCE_DIR);
  const f = path.join(dir, presenceName());
  try {
    if (last === undefined || !fs.existsSync(f)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(f, '', { mode: 0o600 });
    }
    // At start, entries left by processes that died without their exit hook (SIGKILL, a crash) are pruned.
    if (last === undefined) scanPresence(dir, 32);
    presentIn.set(root, Date.now());
  } catch { /* a folder that cannot be written: this process cannot write the vault either */ }
  if (!presenceExitHooked) {
    presenceExitHooked = true;
    process.on('exit', () => { for (const r of presentIn.keys()) { try { fs.rmSync(path.join(r, PRESENCE_DIR, presenceName()), { force: true }); } catch { /* a dead entry counts as gone */ } } });
  }
}
/** Remove this process's presence (forgetRoot; tests). */
function dropPresence(root: string): void {
  if (!presentIn.delete(root)) return;
  try { fs.rmSync(path.join(root, PRESENCE_DIR, presenceName()), { force: true }); } catch { /* counts as gone once this process ends */ }
}

/** pid start (ms, C locale), whether it has finished (a zombie: exited, not yet collected by its parent), and command; null when `ps` cannot say. */
function processInfo(pid: number): { started: number; finished: boolean; command: string } | null {
  if (process.platform === 'win32') return null;
  try {
    const out = execFileSync('ps', ['-o', 'stat=,lstart=,command=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, LC_ALL: 'C', LANG: 'C' } }).replace(/\n$/, '');
    const m = /^\s*(\S+)\s+(.{24})(.*)$/s.exec(out);
    if (!m) return null;
    const t = Date.parse(m[2]);
    return Number.isFinite(t) ? { started: t, finished: m[1].includes('Z'), command: m[3].trim() } : null;
  } catch { return null; }
}

/**
 * The owner's words for another process that has the vault open (the message showed only the
 * first 80 characters of the command, which were the path to node and its loader, so it did not say what to close). Node's own
 * path and its flags are left out; Shrugbit's commands are named by role; anything else by its script and first arguments.
 */
export function describePresence(pid: number, command: string): string {
  const words = command.split(/\s+/).filter(Boolean).slice(0, 64);
  let i = 0;
  if (words.length && /(^|\/)(node|node\.exe|nodejs)$/i.test(words[0])) i = 1;
  while (i < words.length && words[i].startsWith('-')) {
    const flag = words[i++];
    if (/^(--require|-r|--import|--loader|--experimental-loader)$/.test(flag)) i++;
  }
  const rest = words.slice(i);
  const base = (s: string) => s.split('/').pop() ?? s;
  const script = rest.length ? base(rest[0]) : '';
  const isShrugbit = /^(shrugbit|index\.[cm]?[jt]s|cli\.[cm]?[jt]s)$/i.test(script);
  const sub = isShrugbit ? rest.slice(1).find(w => !w.startsWith('-')) ?? '' : '';
  const role: Record<string, string> = {
    serve: 'another Shrugbit window (shrugbit serve)',
    mcp: 'an AI app\'s connection to Shrugbit (shrugbit mcp), for example Claude Desktop or Cursor',
    guard: 'Guard in front of an AI app\'s tools (shrugbit guard): quit that AI app',
    standby: 'the standby sender (shrugbit standby)',
  };
  const what = isShrugbit
    ? role[sub] ?? (sub ? `the Shrugbit command "shrugbit ${sub.slice(0, 24)}"` : 'a Shrugbit command')
    : script ? `a program running ${rest.slice(0, 3).map(base).join(' ').slice(0, 60)}` : 'a Node.js program';
  return `${what}, process ${pid}`;
}

/**
 * Other live Shrugbit processes with this vault open, described for the owner. A dead pid, or a live pid that started at another
 * time or is not a node or Shrugbit program, counts as gone (its entry is removed); one whose start cannot be told counts as live
 * (fail closed). Names Shrugbit never writes are ignored, so a planted file never blocks anything. Every entry is read; dead pids
 * never block, and only live pids past the ps budget are reported unchecked (scanPresence).
 */
function othersPresent(root: string): string[] {
  const dir = path.join(root, PRESENCE_DIR);
  try { fs.readdirSync(dir); } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? [] : ['a Shrugbit window this one cannot check (the presence folder presence.lock cannot be read or is not a folder; remove it once every Shrugbit window is closed)']; }
  const { others, unchecked } = scanPresence(dir, PRESENCE_PS_MAX);
  if (unchecked) others.push(`${unchecked} more Shrugbit presence entries of running processes that were not checked (close the other Shrugbit windows and apps, then try again)`);
  return others;
}

/** At most this many live-pid entries are timed with `ps` in one check; past it the rest count as present (fail closed). */
const PRESENCE_PS_MAX = 256;

/**
 * Walk every presence entry (connectors killed with SIGKILL left entries behind, and the old walk read only the
 * first 256 names and then refused every switch, even when all were dead). A dead pid costs one signal-0 probe and is removed,
 * however many there are; only entries whose pid is alive are timed with `ps` (pid reuse: another start time, a non-Shrugbit
 * command, or a zombie is removed too), and at most `psMax` of them. Entries past that budget are counted, never assumed gone.
 */
function scanPresence(dir: string, psMax: number): { others: string[]; unchecked: number } {
  let names: string[];
  try { names = fs.readdirSync(dir); } catch { return { others: [], unchecked: 0 }; }
  const others: string[] = [];
  let unchecked = 0; let timed = 0;
  for (const n of names) {
    const m = /^(\d{1,10})-(\d{1,16})$/.exec(n);
    if (!m) continue;
    const pid = Number(m[1]); const started = Number(m[2]);
    if (pid === process.pid && started === PROCESS_STARTED) continue;
    const gone = () => { try { fs.rmSync(path.join(dir, n), { force: true }); } catch { /* checked again next time */ } };
    if (pid <= 1 || pid === process.pid) { gone(); continue; }
    try { process.kill(pid, 0); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EPERM') { gone(); continue; } }
    if (timed >= psMax) { unchecked++; continue; }
    timed++;
    const info = processInfo(pid);
    if (!info) { others.push(`process ${pid} (cannot be checked)`); continue; }
    // A finished process (a zombie) can no longer read or write: it counts as gone.
    if (info.finished || Math.abs(info.started - started) >= 2000 || !/node|shrugbit|tsx/i.test(info.command)) { gone(); continue; }
    others.push(describePresence(pid, info.command));
  }
  return { others, unchecked };
}

/**
 * Other live Shrugbit processes with this folder open (restore asks before it calls a folder empty). This process's
 * own entry is never counted; stale entries are removed as othersPresent does.
 */
export function othersHaveVaultOpen(root: string): string[] { return othersPresent(path.resolve(root)); }
/** The name of the presence folder, which a folder holding nothing else does not make "not empty". */
export const PRESENCE_FOLDER = PRESENCE_DIR;

/** Turning encryption on or off, or finishing a stopped switch, while another Shrugbit process has the vault open. Nothing changed. */
export class VaultInUse extends VaultError {
  readonly others: string[];
  constructor(others: string[], what: string) {
    super('bad-input', `Shrugbit cannot ${what} while other Shrugbit windows or apps have this vault open: ${others.slice(0, 5).join('; ')}. Close the other Shrugbit windows and apps that use it (for example a second browser tab's server, the Claude Desktop connection, a command line or the standby sender), then try again. Nothing was changed.`);
    this.others = others;
  }
}

/**
 * Other writers refuse while encryption is being turned off (a second window's new note and Iron Chest value
 * reported success and were lost when the plain copies made from memory landed). Checked inside the write itself, after any lock
 * the caller holds, against vault.json as it is on disk now.
 */
function refuseDuringSwitch(v: Vault): void {
  if (decryptingHere.has(v.root)) return;
  let mtime = 0;
  try { mtime = fs.statSync(path.join(v.root, META)).mtimeMs; } catch { mtime = 0; }
  if (mtime !== v.metaMtime) registerRoot(v.root);
  if (v.meta?.state === 'decrypting') throw new VaultError('locked', SWITCHING);
}

/** At a start, before any key: a stopped "turn off" whose plain copies were all written is finished (it needs no key). */
function settleDecrypt(v: Vault): void {
  if (v.meta?.state !== 'decrypting' || v.meta.decrypt?.phase !== 'clearing' || decryptWriterAlive(v)) return;
  if (othersPresent(v.root).length) return; // another process has it open: the next start or unlock alone finishes it
  try { if (clearingVerified(v)) finishDecrypt(v); } catch { /* the vault still says decrypting; the next unlock rolls back */ }
}

/** Recovery starts from vault.json as read from disk now; it must still be a 'decrypting' record, or nothing is changed. */
function fromDisk(v: Vault): void {
  const { meta, mtime } = readMeta(v.root);
  if (meta?.state !== 'decrypting' || meta.id !== v.meta?.id) throw new VaultError('damaged', 'The vault changed while this was running (another Shrugbit window). Nothing was changed: try again.');
  v.meta = meta; v.metaMtime = mtime;
}

type DecryptJournal = { pairs: Array<{ sealed: string; plain: string }> };
const safeRel = (rel: unknown): rel is string => typeof rel === 'string' && rel.length > 0 && !rel.startsWith('/') && !rel.split('/').some(p => p === '..' || p === '' || p === '.');

/** The journal, or null when it is missing, unreadable, forged or inconsistent (then nothing is cleared). */
function readDecryptJournal(v: Vault): DecryptJournal | null {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(v.root, DECRYPT_JOURNAL), 'utf8')) as DecryptJournal;
    if (!j || !Array.isArray(j.pairs)) return null;
    for (const p of j.pairs) if (!p || !safeRel(p.sealed) || !safeRel(p.plain) || !p.sealed.endsWith('.sbe') || p.plain.endsWith('.sbe')) return null;
    return j;
  } catch { return null; }
}

/**
 * Before a single key wrap is dropped (a forged 'clearing' mark with no journal made a start drop every wrap
 * while the notes stayed sealed, unreadable for good): the journal must read, every plain copy it names must be on disk and plain,
 * and the whole vault walked must hold no file still in encrypted form other than the sealed originals the journal names.
 * Anything else: false, and nothing changes.
 */
function clearingVerified(v: Vault): boolean {
  const j = readDecryptJournal(v);
  if (!j) return false;
  const sealed = new Set(j.pairs.map(p => p.sealed));
  for (const p of j.pairs) {
    const f = path.join(v.root, ...p.plain.split('/'));
    try {
      const st = fs.lstatSync(f);
      if (!st.isFile()) return false;
      if (SQLITE.has(path.basename(f))) continue; // a database restored plain (its bytes are SQLite's, not ours)
      if (isSealed(fs.readFileSync(f))) return false;
    } catch { return false; }
  }
  for (const file of walk(v.root)) {
    const rel = relOf(v, file);
    if (rel.endsWith('.sbe')) { if (!sealed.has(rel)) return false; continue; }
    const raw = fs.readFileSync(file);
    if (rel.endsWith('.jsonl')) { if (raw.toString('utf8').split('\n').some(l => l.startsWith(LINE_PREFIX))) return false; continue; }
    if (isSealed(raw)) return false;
  }
  return true;
}

/**
 * The last step of turning encryption off, safe to repeat, and only after clearingVerified: remove the sealed originals the
 * journal names, mark the vault plain, remove the journal, then the Keychain item.
 */
function finishDecrypt(v: Vault): void {
  fromDisk(v);
  const j = readDecryptJournal(v);
  if (!j || !clearingVerified(v)) throw new VaultError('damaged', 'turning encryption off cannot be finished safely; every way to open the vault is kept');
  // Only this vault's own Keychain item is removed.
  const account = v.meta!.keychain && v.meta!.keychain.account === v.meta!.id && ownService(v.meta!.keychain.service) ? v.meta!.keychain.account : undefined;
  for (const p of j.pairs) fs.rmSync(path.join(v.root, ...p.sealed.split('/')), { force: true });
  const { decrypt: _d, ...rest } = v.meta!;
  // The sealed copy of the signature goes before the plain record is written: a plain record beside a sealed file is refused.
  fs.rmSync(path.join(v.root, ...META_COPY_REL.split('/')), { force: true });
  writeMeta(v.root, { ...rest, encrypted: false, wraps: [], keychain: null, keyCheck: '', state: 'ready' });
  fs.rmSync(path.join(v.root, DECRYPT_JOURNAL), { force: true });
  wipe(v.keys); v.keys = null; v.names.clear(); v.cache.clear(); v.cacheBytes = 0;
  dataKeys.delete(v.root);
  if (account) { try { keychainDelete(account); } catch { /* the vault is plain; a leftover Keychain item opens nothing */ } }
}

/**
 * A "turn off" stopped while plain copies were being written: every sealed file is still there, so it is rolled back. Plain
 * databases restored from a sealed copy that still exists are removed; everything else plain is sealed again by the same code
 * that finishes a stopped "turn on". 
 */
function rollBackDecrypt(v: Vault): void {
  fromDisk(v);
  if (decryptWriterAlive(v)) throw new VaultError('locked', 'Another Shrugbit window is turning encryption off right now. Nothing was changed.');
  closeLogHandles(v.root);
  for (const name of SQLITE) {
    if (fs.existsSync(path.join(v.root, `${name}.sbe`))) for (const suffix of ['', '-wal', '-shm']) fs.rmSync(path.join(v.root, `${name}${suffix}`), { force: true });
  }
  const { decrypt: _d, ...rest } = v.meta!;
  writeMeta(v.root, { ...rest, state: 'migrating' });
  fs.rmSync(path.join(v.root, DECRYPT_JOURNAL), { force: true });
  finishInterrupted(v);
}

/**
 * Turn encryption off: every file is written back in plain form and the Keychain item removed. Crash-safe by a journal
 * Everything is decrypted in memory first; then vault.json says 'decrypting' (phase 'writing') and the list of
 * sealed files to remove is saved; the plain copies are written and flushed; then phase 'clearing'; then the sealed files go
 * and vault.json says plain. A stop in 'writing' rolls back at the next unlock, a stop in 'clearing' rolls forward at the next
 * start, and neither ever leaves a vault that says "encrypted, ready" over plain files. A write error in 'writing' rolls back
 * at once. 
 */
export function decryptVault(root: string, opts: { restoreDb?: (name: string, data: Buffer) => void } = {}): { files: number } {
  const v = vaults.get(path.resolve(root));
  if (!encrypted(v)) throw new VaultError('bad-input', 'this vault is not encrypted');
  keysOf(v);
  { const others = othersPresent(v.root); if (others.length) throw new VaultInUse(others, 'turn encryption off'); }
  // A stopped earlier attempt (or a stopped "turn on") is settled first, so this one starts from a whole encrypted vault.
  if (v.meta!.state === 'decrypting' && !decryptWriterAlive(v)) {
    if (v.meta!.decrypt?.phase === 'clearing') { finishDecrypt(v); return { files: 0 }; }
    rollBackDecrypt(v);
  } else if (v.meta!.state === 'decrypting') throw new VaultError('bad-input', 'another Shrugbit window is turning encryption off right now');
  else if (v.meta!.state === 'migrating') finishInterrupted(v);
  const keys = keysOf(v);
  let readyMeta = v.meta!;
  let marked = false; // false: this call wrote no mark, so there is none to take back
  let files = 0;
  let written = false;
  const plainOut: Array<{ file: string; data: Uint8Array }> = [];
  const dbOut: Array<{ file: string; data: Buffer }> = [];
  const pairs: DecryptJournal['pairs'] = [];
  const damaged: string[] = [];
  closeLogHandles(v.root);
  decryptingHere.add(v.root);
  try {
    // The mark goes first: from here other Shrugbit windows refuse to write, so nothing they save is
    // overwritten by plain copies made from memory. Every sealed file is still there; a stop now rolls back at the next unlock.
    fs.rmSync(path.join(v.root, DECRYPT_JOURNAL), { force: true });
    changeMeta(v, true, m => {
      readyMeta = m;
      marked = true;
      return { ...m, state: 'decrypting', decrypt: { pid: process.pid, started: PROCESS_STARTED, phase: 'writing' } };
    });
    // Record first, then presence: another process that opened the vault before this line is seen here and the
    // switch stops with the record removed (the catch below) and nothing changed; one that opens it after sees the record.
    { const others = othersPresent(v.root); if (others.length) throw new VaultInUse(others, 'turn encryption off'); }
    for (const file of walk(v.root)) {
      const base = path.basename(file);
      const dirRel = path.relative(v.root, path.dirname(file)).split(path.sep).join('/');
      if (base.endsWith('.sbe') && NAMED_DIRS.has(dirRel)) {
        let out: { logical: string; content: Uint8Array };
        try { out = openNamed(v, dirRel, base, fs.readFileSync(file)); } catch { damaged.push(`${dirRel}/${base}`); continue; }
        const plain = path.join(path.dirname(file), out.logical);
        plainOut.push({ file: plain, data: out.content });
        pairs.push({ sealed: relOf(v, file), plain: relOf(v, plain) });
      } else if (base.endsWith('.sbe') && SQLITE.has(base.slice(0, -4))) {
        const data = Buffer.from(openFile(keys, v.meta!.id, base, fs.readFileSync(file)));
        if (!opts.restoreDb) throw new VaultError('bad-input', 'a database restore function is required');
        dbOut.push({ file: path.join(v.root, base.slice(0, -4)), data });
        pairs.push({ sealed: base, plain: base.slice(0, -4) });
      } else if (base.endsWith('.jsonl')) {
        // A log line that cannot be read is not dropped on the way out: the decisions journal would lose a "keep private", the access
        // and egress logs a record of what was read or sent. The vault stays encrypted and says which file.
        const lines = linesForCopy(file);
        if (lines.damaged) { damaged.push(dirRel ? `${dirRel}/${base}` : base); continue; }
        plainOut.push({ file, data: te.encode(lines.lines.map(l => `${l}\n`).join('')) });
      } else {
        const raw = fs.readFileSync(file);
        if (isSealed(raw)) plainOut.push({ file, data: openFile(keys, v.meta!.id, relOf(v, file), raw) });
      }
    }
    if (damaged.length) {
      throw new VaultError('damaged', `Encryption was left on because ${damaged.length} file(s) could not be decrypted: ${damaged.slice(0, 5).join(', ')}. Restore or delete them, then try again.`);
    }
    written = true;
    for (const d of dbOut) opts.restoreDb!(d.file, d.data);
    for (const p of plainOut) { atomicWrite(p.file, p.data, false, true); files++; }
    writeFileAtomic(path.join(v.root, DECRYPT_JOURNAL), JSON.stringify({ pairs }));
    writeMeta(v.root, { ...v.meta!, decrypt: { pid: process.pid, started: PROCESS_STARTED, phase: 'clearing' } });
    finishDecrypt(v);
    // Success is reported only from the disk: vault.json must say plain and ready now.
    const fin = readMeta(v.root).meta;
    if (fin?.encrypted || fin?.state !== 'ready') throw new VaultError('damaged', 'Turning encryption off did not complete: the vault still says it is encrypted. Unlock Shrugbit and look at the Settings page before trying again.');
  } catch (e) {
    decryptingHere.delete(v.root);
    if (!written) { try { if (marked) writeMeta(v.root, readyMeta); } catch { /* stays 'decrypting': the next unlock rolls back */ } }
    else if (encrypted(v)) { try { rollBackDecrypt(v); } catch { /* stays 'decrypting': the next unlock rolls back */ } }
    throw e;
  } finally { decryptingHere.delete(v.root); }
  return { files };
}
