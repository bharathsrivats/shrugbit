/**
 * The Mac's side of standby (2026-11-20, `docs/STANDBY.md`, D-STANDBY-1 to D-STANDBY-4).
 *
 * The Mac is the source of truth. It keeps, inside the vault (sealed with it): the standby connections ("slots"), the ids of ended
 * ones, the copy number, the pack key, and how far it has taken the server's log back. The pack key is never in a backup
 * (`vault/backup.ts` NEVER), so whoever holds a backup and its passphrase still cannot open the server's copies.
 *
 * Everything goes to the person's own server over the SSH connection `shrugbit backup-server connect` made (its key and pinned host
 * key; no other destination). Uploads land as `.part`, are checked by the server's own SHA-256, then renamed: the server never sees
 * half a file under a real name.
 *
 * When: a fresh copy every 15 minutes while Shrugbit runs on the Mac and something changed; ended connections every 30 seconds (a
 * local check, and one small upload only when something ended). See D-STANDBY-1 for the cost.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { ensureHome } from '../home.js';
import { readTextIfExists, writeText } from '../secure/vault-fs.js';
import { grantActive, loadGrants, type Grant } from '../connect/grants.js';
import { revokedHere } from '../connect/revoked-tokens.js';
import { buildPack, type Slot } from './pack.js';
import { isPack, newPackKey, sealPack, wrapPackKey, type Kdf } from './seal.js';
import { KEY_FILE, MAX_LEASE_HOURS, REVOKED_FILE } from './core.js';
import { ANCHOR_FILE, LOG_FILE, mergeServerLog, readsFile, type MergeReport, type MergeState } from './log.js';
import { appendChainedMany, withFileLock } from '../sentinel/chain.js';
import { recordOwnServer } from '../sentinel/own-server.js';
import { spawnRun, type Run, type RunResult } from '../backup-server/transport.js';
import { sshOptions, sshPathValue, type SshTarget } from '../backup-server/transport.js';
import { BACKUP_DIR, BACKUP_USER } from '../backup-server/cloud-init.js';

export const IN_DIR = `${BACKUP_DIR}/standby`;
export const OUT_DIR = `${BACKUP_DIR}/standby-log`;
export const PACK_EVERY_MS = 15 * 60_000;
export const REVOKE_CHECK_MS = 30_000;

/** Bounded wait for the server during "Pause all apps and lock" (AUD21-1): under the 3 seconds the command line gives the running Shrugbit. */
export const PANIC_PUSH_MS = 2000;

/**
 * `paused`: standby connections whose Mac connection is paused (held, not ended: a resume lets them read again). `revokePending`:
 * the server has not yet been told of an ended or paused connection; every tick and every opening retries until it has (AUD21-1, AUD21-7).
 */
export interface StandbyState { v: 1; on: boolean; server: string | null; seq: number; slots: Slot[]; removed: string[]; lastPush: string | null; lastPackSha: string | null; merge: MergeState | null; paused?: string[]; revokePending?: boolean; listN?: number; copyPending?: boolean; /** An older copy may still be on the server (a removal failed): the next tick tries again. */ oldCopiesPending?: boolean; /** The highest number any send has taken (taken under a lock, so two sends never share one). */ reserved?: number; /** The last background send that failed, until a send succeeds. */ lastFailure?: { at: string; reason: string }; /** SHA-256 of the last ended list the server confirmed holding (cov2 F1): a server holding another is told again. */ lastListSha?: string }

const dirOf = (root: string) => path.join(ensureHome(root).root, 'standby');
const stateFile = (root: string) => path.join(dirOf(root), 'state.json');
export const PACK_KEY_REL = 'standby/pack-key';
const keyFile = (root: string) => path.join(ensureHome(root).root, PACK_KEY_REL);
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

export function loadStandby(root: string): StandbyState {
  const raw = readTextIfExists(stateFile(root));
  if (raw === null) return { v: 1, on: false, server: null, seq: 0, slots: [], removed: [], lastPush: null, lastPackSha: null, merge: null };
  let s: StandbyState;
  try { s = JSON.parse(raw) as StandbyState; } catch { throw new Error('The standby settings are damaged. Nothing was sent.'); }
  if (s.v !== 1 || !Array.isArray(s.slots) || !Array.isArray(s.removed) || !Number.isSafeInteger(s.seq) || (s.paused !== undefined && !Array.isArray(s.paused)) || (s.listN !== undefined && (!Number.isSafeInteger(s.listN) || s.listN < 0)) || (s.reserved !== undefined && (!Number.isSafeInteger(s.reserved) || s.reserved < 0))) throw new Error('The standby settings are damaged. Nothing was sent.');
  return s;
}
export function saveStandby(root: string, s: StandbyState): void {
  fs.mkdirSync(dirOf(root), { recursive: true, mode: 0o700 });
  writeText(stateFile(root), JSON.stringify(s, null, 2));
}

/**
 * AUD21-18 (2026-11-21): a panic while the vault is locked cannot read the sealed standby settings, so it leaves this plain mark beside
 * them (no names, no ids: only when). The first list sent with the vault open (the background tick, once the vault opens) treats it as
 * "the server still has to be told", and clears it only once the server holds that list. Like grants.pause-all, beside it.
 */
export const STANDBY_TELL_MARK = 'standby.tell-pending';
const tellMarkOf = (root: string) => path.join(ensureHome(root).root, STANDBY_TELL_MARK);
export function standbyTellAtNextOpening(root: string, now = new Date()): void {
  const f = tellMarkOf(root);
  const tmp = `${f}.${randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ at: now.toISOString() })}\n`, { mode: 0o600 });
  fs.renameSync(tmp, f);
}
export function standbyTellPending(root: string): boolean { return fs.existsSync(tellMarkOf(root)); }

/**
 * Background sends that failed (referee of a78503e, 2026-11-26): the 30-second and 15-minute ticks used to keep a failure only in
 * memory, and nothing read it, so a send that failed every time (a server disk without hard links, a full disk, a changed key) left
 * the server serving an old copy while nothing told the person. Every background failure now writes this plain mark beside the sealed
 * settings (times and a count only: no names, no ids, no server address, no error text, so the doctor and every page can read it with
 * the vault locked), and the reason into the sealed settings for `shrugbit standby list`. Only a copy send that succeeds clears it (a list of ended
 * connections that goes through does not: the copy can still be old).
 */
export const STANDBY_SEND_FAILED = 'standby.send-failed';
const failMarkOf = (root: string) => path.join(ensureHome(root).root, STANDBY_SEND_FAILED);
interface SendFailMark { since: string; at: string; count: number; lastGood: string | null; /** Sends work; taking back the server's log does not (r3 A-1). */ pull?: boolean }
export function noteSendFailure(root: string, reason: string, now = new Date(), opts: { pull?: boolean } = {}): void {
  let prev: SendFailMark | null = null;
  try { prev = JSON.parse(fs.readFileSync(failMarkOf(root), 'utf8')) as SendFailMark; } catch { /* none, or unreadable: a new one */ }
  // A log that cannot be taken back never replaces the mark of a failed send (R4B-5, 2026-11-28): that one says the copy may be old, and
  // only a send that succeeds clears it. An unreadable mark is read as a failed send too.
  if (opts.pull && fs.existsSync(failMarkOf(root)) && !prev?.pull) return;
  if (!!prev?.pull !== !!opts.pull) prev = prev && { ...prev, since: now.toISOString(), count: 0 }; // another kind of failure: counted afresh
  let lastGood: string | null = prev?.lastGood ?? null;
  try { const s = loadStandby(root); lastGood = s.lastPush ?? lastGood; saveStandby(root, { ...s, lastFailure: { at: now.toISOString(), reason: reason.slice(0, 300) } }); } catch { /* locked: the plain mark still says it */ }
  const mark: SendFailMark = { since: prev?.since ?? now.toISOString(), at: now.toISOString(), count: (Number.isSafeInteger(prev?.count) ? prev!.count : 0) + 1, lastGood, ...(opts.pull ? { pull: true } : {}) };
  const f = failMarkOf(root);
  const tmp = `${f}.${randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(mark)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, f);
}
function clearSendFailure(root: string): void {
  try { fs.rmSync(failMarkOf(root), { force: true }); } catch { /* shown again: stricter */ }
  try { const s = loadStandby(root); if (s.lastFailure) { const { lastFailure: _drop, ...rest } = s; saveStandby(root, rest); } } catch { /* the mark is what the pages read */ }
}
/** The log is taken back again: only a mark that says the log failed goes, never one about a failed send. */
function clearPullFailure(root: string): void {
  let pull = false;
  try { pull = !!(JSON.parse(fs.readFileSync(failMarkOf(root), 'utf8')) as SendFailMark).pull; } catch { /* none, or unreadable: left */ }
  if (pull) clearSendFailure(root);
}
const ago = (from: string | null, now: Date): string => {
  const t = from ? Date.parse(from) : NaN;
  if (!Number.isFinite(t)) return 'unknown';
  const m = Math.max(0, Math.round((now.getTime() - t) / 60000));
  return m < 1 ? 'just now' : m < 120 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`;
};
/** One plain sentence when background standby sends are failing, with the age of the last good copy; null when they are not. */
export function standbySendTrouble(root: string, now = new Date()): string | null {
  // Only reads: no folder is made (the doctor on a computer with no vault must create nothing; audit A of ba8ea05, 2026-11-26).
  const f = path.join(root, STANDBY_SEND_FAILED);
  if (!fs.existsSync(f)) return null;
  let m: SendFailMark | null = null;
  try { m = JSON.parse(fs.readFileSync(f, 'utf8')) as SendFailMark; } catch { /* said anyway, below */ }
  if (!m || typeof m !== 'object') return 'Standby: sending to your standby server is failing, and it may be serving an old copy. See: shrugbit standby list';
  if (m.pull) return `Standby: taking back your standby server's log of reads is failing (last try ${ago(m.at, now)}). Your copy there is still kept up to date, but reads made there are not all in this Mac's record. See: shrugbit standby list`;
  const n = Number.isSafeInteger(m.count) && m.count > 0 ? m.count : 1;
  return `Standby: the last ${n === 1 ? 'send' : `${n} sends`} to your standby server failed (last try ${ago(m.at, now)}). It still serves the last good copy, sent ${m.lastGood ? ago(m.lastGood, now) : 'never'}, which can hold what you have since taken out. See: shrugbit standby list`;
}
const readTellMark = (root: string): string | null => { try { return fs.readFileSync(tellMarkOf(root), 'utf8'); } catch { return null; } };
/** Standby was set up on this Mac at some time (its sealed settings file exists); readable or not. */
export function standbySetUp(root: string): boolean { return fs.existsSync(stateFile(root)); }

export function packKey(root: string): Uint8Array | null {
  const raw = readTextIfExists(keyFile(root));
  if (raw === null) return null;
  const k = new Uint8Array(Buffer.from(raw.trim(), 'base64'));
  if (k.length !== 32) throw new Error('The standby key on this Mac is damaged. Turn standby off and on again.');
  return k;
}

// ---------- slots ----------

export function addSlot(root: string, grantId: string, label: string, now = new Date()): Slot {
  const g = loadGrants(root).find(x => x.id === grantId);
  if (!g) throw new Error('There is no connection with that id on this Mac (see them with: shrugbit connections).');
  // This computer's list of ended connections too (referee of fix-c, change 4); a list that cannot be read throws (refused).
  if (!grantActive(g, now) || revokedHere(g.tokenHash)) throw new Error('That connection is revoked, paused or ended, so it cannot be on standby.');
  if (g.lane || g.lanes?.length) throw new Error('Connections with lanes are not on standby in this version.');
  const clean = label.replace(/[^\p{L}\p{N} ._'()-]/gu, '').trim().slice(0, 60);
  if (!clean) throw new Error('Give the standby connection a name you will recognise, such as "My AI app on my phone".');
  const s = loadStandby(root);
  const slot: Slot = { id: `sb_${randomBytes(12).toString('base64url')}`, grantId, label: clean, created: now.toISOString() };
  s.slots.push(slot);
  saveStandby(root, s);
  return slot;
}

/** Ends a standby connection. It stays in the list of ended ones for ever, so it can never answer again. */
export function removeSlot(root: string, slotId: string): boolean {
  const s = loadStandby(root);
  if (!s.slots.some(x => x.id === slotId)) return false;
  s.slots = s.slots.filter(x => x.id !== slotId);
  if (!s.removed.includes(slotId)) s.removed.push(slotId);
  s.paused = (s.paused ?? []).filter(x => x !== slotId);
  saveStandby(root, { ...s, revokePending: true });
  return true;
}

/** A Mac connection that is paused and would be active if resumed: its standby connection is held, not ended (AUD21-1). */
export function grantHeld(g: Grant, now = new Date()): boolean {
  return !g.revoked && !!g.paused && grantActive({ ...g, paused: null }, now) && !revokedHere(g.tokenHash);
}

/**
 * Slots whose Mac connection is revoked, removed or ended: moved to the ended list for ever. Slots whose Mac connection is only
 * paused: kept, and listed as paused (the server refuses them until the resume arrives). True when anything changed; then the
 * server must be told, and that is remembered (`revokePending`) until it has been.
 */
export function endLapsed(root: string, now = new Date()): boolean {
  const s = loadStandby(root);
  const grants = loadGrants(root);
  const grantOf = (x: Slot) => grants.find(y => y.id === x.grantId);
  // On this computer's ended list: lapsed (change 4). Audit round 1 of 4b0c4c3, finding 1 (2026-11-26): a list that is there and
  // cannot be read used to throw here, before anything was saved, so a connection revoked on the Mac never reached the server's ended
  // list and every tick died here. Now a list that cannot be read takes access away and never keeps it: a slot whose Mac connection
  // is revoked, removed or ended in this vault's own list is ended for ever as before; a slot whose Mac connection is live or paused is
  // held (the server refuses it, and nothing is ended for ever on a read error); once the list reads again, the next tick settles it.
  const verdict = (x: Slot): 'live' | 'held' | 'lapsed' => {
    const g = grantOf(x);
    if (!g) return 'lapsed';
    let endedHere: boolean | null;
    try { endedHere = revokedHere(g.tokenHash); } catch { endedHere = null; }
    if (endedHere === true) return 'lapsed';
    if (grantActive(g, now)) return endedHere === null ? 'held' : 'live';
    if (!g.revoked && !!g.paused && grantActive({ ...g, paused: null }, now)) return 'held';
    return 'lapsed';
  };
  const v = new Map(s.slots.map(x => [x, verdict(x)] as const));
  const held = s.slots.filter(x => v.get(x) === 'held').map(x => x.id).sort();
  const lapsed = s.slots.filter(x => v.get(x) === 'lapsed');
  const was = [...(s.paused ?? [])].sort();
  const pausedChanged = held.length !== was.length || held.some((x, i) => x !== was[i]);
  if (!lapsed.length && !pausedChanged) return false;
  s.slots = s.slots.filter(x => !lapsed.includes(x));
  for (const l of lapsed) if (!s.removed.includes(l.id)) s.removed.push(l.id);
  saveStandby(root, { ...s, paused: held, revokePending: true });
  return true;
}

// ---------- the wire ----------

export interface StandbyWire {
  upload(name: string, data: Uint8Array): Promise<void>;
  sha256(name: string): Promise<string>;
  /** `noClobber`: refuse (throw) when `to` is already there, checked and moved in one step on the server. */
  rename(from: string, to: string, opts?: { noClobber?: boolean }): Promise<void>;
  remove(name: string): Promise<void>;
  list(): Promise<string[]>;
  /** A file from the server's log folder; null when it is not there. */
  downloadLog(name: string): Promise<string | null>;
  /** Moves the server's log aside (never deletes it), so a log that does not check stops blocking the standby copy. */
  rotateLog(suffix: string): Promise<void>;
}

const IN_NAME = /^(?:shrugbit-standby-\d{1,12}\.sbp|standby-key\.json|standby-revoked\.json)(?:\.part)?$/;
const OUT_NAME = new Set([LOG_FILE, ANCHOR_FILE]);
/** The largest server log this Mac takes back (cov2 F2); a larger one is refused whole and `standby reset-log` starts a new one. */
export const MAX_LOG_BYTES = 32 * 1024 * 1024;

/** The longest path macOS takes for a local socket, in bytes (Linux takes four more), and what ssh adds to it while it makes one
 *  (a dot and 16 characters). Until 2026-11-26 the addition was forgotten and every standby send failed for a Mac account name of 11
 *  to 24 letters at the default folder (real-server drill; measured: a 41 byte folder worked, 42 failed). */
const SOCKET_PATH_MAX = 103;
const SSH_TEMP_SUFFIX = 17;

/**
 * The ssh options for standby: the backup commands' own (one key, pinned host key, no agent, no forwarding), with one difference:
 * every command of one send shares one connection (a control socket that lives a minute), because the server's firewall limits new
 * SSH connections per address (six in thirty seconds) and a send is several commands. The socket is the user's own (made by ssh) in
 * the backup-server folder beside the key, named by ssh's hash of the destination or, where that would be too long, by a shorter one
 * of ours; its path stays under the limit of a socket's name (a longer folder path gets no shared connection).
 */
export function standbySshOptions(t: SshTarget): string[] {
  const base = sshOptions(t);
  const i = base.indexOf('ControlMaster=no');
  if (i < 0) throw new Error('The ssh options changed shape; nothing was sent.');
  // The socket lives beside the SSH key, in the backup-server folder (mode 700), not in /tmp under a name another local user could
  // compute and take first (AUD21-9). Its path has a hard limit, and ssh makes it under a longer temporary name first: with room
  // for ssh's own name (%C, 40 characters) that is used; otherwise a short name of our own, made from the server, the user and the
  // two files that say which key and which host key count. A folder too long even for that: no shared connection at all.
  const dir = path.dirname(t.keyFile);
  // A quote mark, a backslash or a line break cannot be written safely in an ssh option: no shared connection for such a folder.
  if (!path.isAbsolute(dir) || /["\\\r\n]/.test(dir)) return base;
  const room = SOCKET_PATH_MAX - SSH_TEMP_SUFFIX - Buffer.byteLength(dir) - 1; // bytes left for the name
  const name = room >= 'sbs-'.length + 40 ? 'sbs-%C'
    : room >= 's-'.length + 12 ? `s-${sha([t.user ?? BACKUP_USER, t.ip, t.keyFile, t.knownHostsFile].join('\n')).slice(0, 12)}`
      : null;
  if (name === null) return base;
  // ssh reads % in this path as the start of one of its own tokens.
  return [...base.slice(0, i), 'ControlMaster=auto', '-o', `ControlPath=${sshPathValue(`${dir.replace(/%/g, '%%')}/${name}`)}`, '-o', 'ControlPersist=60', ...base.slice(i + 1)];
}

/**
 * The real wire over ssh. AUD21-24 (2026-11-21): no command hides a failure any more. A folder or file that is not there is an answer
 * (an empty list, a missing log, nothing to remove); a listing, removal, read or move that fails is an error, never "empty", "gone" or
 * "removed". A removal is checked on the server in the same command.
 */
export function sshWire(t: SshTarget, run: Run = spawnRun): StandbyWire {
  const sh = async (command: string, input?: Uint8Array, opts?: { maxOut?: number }): Promise<RunResult> => {
    const r = await run('ssh', [...standbySshOptions(t), command], input, opts);
    if (opts?.maxOut !== undefined && r.stdout.length > opts.maxOut) throw new Error('The server\'s log is larger than this Mac takes back. Nothing was imported.');
    if (r.code === null && /^too large/.test(r.stderr)) throw new Error('The server\'s log is larger than this Mac takes back. Nothing was imported.');
    if (r.code !== 0) throw new Error(/host key verification failed|REMOTE HOST IDENTIFICATION/i.test(r.stderr) ? 'The server showed a different host key than the one it was made with. Nothing was sent.' : /timed out|refused|unreachable|No route/i.test(r.stderr) ? 'The server did not answer.' : 'The server\'s command failed.');
    return r;
  };
  const f = (n: string) => { if (!IN_NAME.test(n)) throw new Error('That is not a standby file name.'); return `${IN_DIR}/${n}`; };
  return {
    async upload(name, data) { await sh(`umask 077; mkdir -p ${IN_DIR} && cat > ${f(name)}`, data); },
    async sha256(name) { const m = /^([0-9a-f]{64})\b/.exec((await sh(`sha256sum ${f(name)}`)).stdout.toString('utf8')); if (!m) throw new Error('The server did not give a checksum.'); return m[1]; },
    // No clobber: `ln` makes the new name in one step and fails when it exists (POSIX link(2), EEXIST); only then is the part removed.
    // `link` (one link(2) call), not `ln`: `ln` onto an existing folder puts the file inside it and answers success (referee of a78503e).
    async rename(from, to, opts) { await sh(opts?.noClobber ? `link ${f(from)} ${f(to)} && rm -f ${f(from)}` : `mv -f ${f(from)} ${f(to)}`); },
    async remove(name) { await sh(`rm -f ${f(name)} && [ ! -e ${f(name)} ]`); },
    async list() { return (await sh(`if [ -e ${IN_DIR} ]; then ls -1 ${IN_DIR}; fi`)).stdout.toString('utf8').split('\n').filter(n => IN_NAME.test(n)); },
    async downloadLog(name) {
      if (!OUT_NAME.has(name)) throw new Error('That is not a standby log file name.');
      const r = await sh(`if [ -e ${OUT_DIR}/${name} ]; then cat ${OUT_DIR}/${name}; else printf '\\001MISSING'; fi`, undefined, { maxOut: MAX_LOG_BYTES });
      const text = r.stdout.toString('utf8');
      return text === '\u0001MISSING' ? null : text;
    },
    async rotateLog(suffix) {
      if (!/^\d{8}T\d{6}Z$/.test(suffix)) throw new Error('That is not a time stamp.');
      await sh(`[ -e ${OUT_DIR} ] || exit 0; cd ${OUT_DIR} || exit 1; for f in ${LOG_FILE} ${ANCHOR_FILE}; do if [ -e "$f" ]; then mv "$f" "broken-${suffix}-$f" || exit 1; fi; done`);
    },
  };
}

/** Sends one file whole: as .part, checked by the server's own checksum, then renamed. A mismatch removes the part and throws. */
async function sendWhole(w: StandbyWire, name: string, data: Uint8Array, opts: { fresh?: boolean } = {}): Promise<void> {
  const part = `${name}.part`;
  try {
    await w.upload(part, data);
    if ((await w.sha256(part)) !== sha(data)) throw new Error(`The copy of ${name} on the server does not match (its checksum differs). Nothing was replaced.`);
    // A numbered copy is never written over: another computer's send may have taken the number. The list below only refuses early;
    // the guarantee is the rename itself (audit round 1 of 4b0c4c3, finding 3): with `noClobber` the server checks and moves in one
    // step that refuses a name already there (a hard link, which fails on an existing name), so a send that takes the number between
    // this list and the rename is not written over either.
    if (opts.fresh && (await w.list()).includes(name)) throw new Error('A copy with this number is already on the server. Nothing was written over it; the next try takes a higher one.');
    await w.rename(part, name, opts.fresh ? { noClobber: true } : undefined);
  } catch (e) {
    try { await w.remove(part); } catch { /* the message says what to check */ }
    throw e;
  }
}

/** Turns standby on: makes the pack key (once), seals it under the standby passphrase and sends it. Then sends the first copy. */
export async function standbyOn(root: string, passphrase: string, server: string, w: StandbyWire, now = new Date(), kdf?: Kdf): Promise<{ seq: number }> {
  let key = packKey(root);
  if (!key) { key = newPackKey(); writeText(keyFile(root), Buffer.from(key).toString('base64')); }
  const wrap = wrapPackKey(key, passphrase, kdf);
  const keyBytes = new TextEncoder().encode(JSON.stringify(wrap));
  await sendWhole(w, KEY_FILE, keyBytes);
  // What left is written down (R4-TOLD-1): the status line and the Ledger say a sealed key went to the person's own server.
  recordOwnServer(root, { kind: 'standby-key', items: 1, server, bytes: keyBytes.length }, now);
  const s = loadStandby(root);
  saveStandby(root, { ...s, on: true, server });
  return pushNow(root, w, now, { force: true });
}

/**
 * The list of ended standby connections, sent alone (small and fast).
 *
 * P-2 (2026-11-21): each list carries `n`, a number this Mac only ever raises (one above the last list's, or the time in
 * milliseconds when that is higher), and the server orders lists by it, not by the time stamp: a Mac clock that steps back no longer
 * makes the server ignore a pause. The number is saved before the list goes out, so a failed send never reuses it. After the rename,
 * the server's own checksum of the list in place must be this list's, or the send counts as failed (nothing is reported as told
 * that the server does not hold).
 */
export async function pushRevoked(root: string, w: StandbyWire, now = new Date(), opts: { record?: boolean } = {}): Promise<void> {
  // A panic made while locked (AUD21-18): the connections it paused at this opening are held in this list, whoever sends it.
  const marked = readTellMark(root); // its text: removed only if it is still this text when the server holds the list (a second panic made meanwhile writes a new one)
  if (marked !== null) endLapsed(root, now);
  const s0 = loadStandby(root);
  const n = Math.max((s0.listN ?? 0) + 1, now.getTime());
  saveStandby(root, { ...s0, listN: n });
  const s = loadStandby(root);
  const data = new TextEncoder().encode(JSON.stringify({ v: 1, n, at: now.toISOString(), revoked: [...s.removed].sort(), paused: [...(s.paused ?? [])].sort() }));
  await sendWhole(w, REVOKED_FILE, data);
  if ((await w.sha256(REVOKED_FILE)) !== sha(data)) throw new Error('The server holds a different list of ended and paused connections than the one just sent. It was not told.');
  // Kept so every later copy tick can ask whether the server still holds this list (cov2 F1: a server rolled back to an older state).
  try { saveStandby(root, { ...loadStandby(root), lastListSha: sha(data) }); } catch { /* not kept: the next list sent keeps it */ }
  // What left is written down (R4-TOLD-1): numbers of connections only, no notes. A copy records the list with itself (pushNow).
  // A record that cannot be written does not turn "told" into "not told": the server holds the list either way, and the list
  // carries no part of a note.
  if (opts.record !== false) { try { recordOwnServer(root, { kind: 'standby-list', items: s.removed.length + (s.paused ?? []).length, server: s.server ?? 'your standby server', bytes: data.length }, now); } catch { /* see above */ } }
  if (marked !== null && readTellMark(root) === marked) { try { fs.rmSync(tellMarkOf(root), { force: true }); } catch { /* sent again next time: stricter */ } }
  // Told: the mark is cleared, unless something changed while the list was on its way.
  try {
    const after = loadStandby(root);
    const same = after.removed.length === s.removed.length && JSON.stringify([...(after.paused ?? [])].sort()) === JSON.stringify([...(s.paused ?? [])].sort());
    if (after.revokePending && same) saveStandby(root, { ...after, revokePending: false });
  } catch { /* the vault locked meanwhile: the mark stays and the next opening sends the list again */ }
}

/**
 * "Pause all apps and lock" (AUD21-1): called after every connection was paused and before the vault locks. Holds every standby
 * connection whose Mac connection is now paused, marks the server as to be told, and tells it, waiting at most `timeoutMs`. Says
 * plainly when the server did not answer.
 */
export async function standbyPanic(root: string, wire: () => StandbyWire, now = new Date(), timeoutMs = PANIC_PUSH_MS, opts: { holdAll?: boolean } = {}): Promise<{ on: boolean; told: boolean; message: string }> {
  let s: StandbyState;
  try { s = loadStandby(root); } catch (e) { return { on: true, told: false, message: `Standby server not told (${(e as Error).message}): its copy stays readable until the opening ends or you press Close now there.` }; }
  if (!s.on && !s.slots.length && !s.revokePending) return { on: false, told: true, message: '' };
  let timer: NodeJS.Timeout | undefined;
  let late = false; // gave up waiting: the send may still arrive
  try {
    // With the connections unreadable too (a damaged file), every standby connection is held anyway: stricter, and the message true.
    try { endLapsed(root, now); } catch (e) { if (!opts.holdAll) throw e; }
    // AUD21-19 (2026-11-21): when the Mac's connections could not be paused just now (the stop is only marked for the next opening),
    // endLapsed finds nothing paused and the list would go out empty while the person was told every standby app is refused. The
    // standby connections are held here themselves, so what the message says is what the server does.
    const cur = loadStandby(root);
    const held = opts.holdAll ? cur.slots.map(x => x.id).sort() : (cur.paused ?? []);
    saveStandby(root, { ...cur, paused: held, revokePending: true });
    await Promise.race([
      (async () => pushRevoked(root, wire(), now))(),
      new Promise<never>((_, reject) => { timer = setTimeout(() => { late = true; reject(new Error(`no answer within ${Math.round(timeoutMs / 1000)} seconds`)); }, timeoutMs); timer.unref?.(); }),
    ]);
    return { on: true, told: true, message: `Your standby server was told: every standby app is refused there until you resume it on this Mac.${opts.holdAll ? ' The connections on this Mac could not be paused just now; they are paused when Shrugbit is next opened.' : ''}` };
  } catch (e) {
    // No answer in time is not the same as not sent (real-server drill, 2026-11-26: the pause often arrived seconds later), so it says so.
    const what = late
      ? `Standby server not told for certain (${(e as Error).message}): it may not have the pause yet, and if it does not, its copy stays readable until the opening ends or you press Close now there.`
      : `Standby server not told (${(e as Error).message.slice(0, 120)}): its copy stays readable until the opening ends or you press Close now there.`;
    return { on: true, told: false, message: `${what} This Mac tells it the next time Shrugbit runs with the vault open.` };
  } finally { if (timer) clearTimeout(timer); }
}

/**
 * `shrugbit panic` typed while no Shrugbit is running on this Mac (P-1, 2026-11-21): the case standby exists for. With the vault
 * readable in this process, the person's own standby server is told exactly as the running Shrugbit tells it (`standbyPanic`, the same
 * SSH connection, the same bound). With the vault locked here, this Mac cannot read which standby connections to hold (their list is
 * sealed with the vault), so nothing is sent and the answer says plainly that the standby copy stays readable, and for how long.
 * `told: false` with `on: true` means the command must end with a failure code.
 */
export async function standbyPanicHere(root: string, vaultReadable: boolean, wire: () => StandbyWire, now = new Date(), timeoutMs = PANIC_PUSH_MS, opts: { holdAll?: boolean } = {}): Promise<{ on: boolean; told: boolean; message: string }> {
  const longest = ` An opening there lasts at most ${MAX_LEASE_HOURS} hours from when it was opened.`;
  if (vaultReadable) {
    const r = await standbyPanic(root, wire, now, timeoutMs, opts);
    return r.on && !r.told ? { ...r, message: `${r.message}${longest}` } : r;
  }
  // Locked here: whether standby is on is itself sealed. Its settings file exists once standby was ever set up on this Mac. The plain
  // mark makes the first tick after the next opening tell the server (AUD21-18).
  if (!standbySetUp(root)) return { on: false, told: true, message: '' };
  let kept = true;
  try { standbyTellAtNextOpening(root, now); } catch { kept = false; }
  return { on: true, told: false, message: `Standby server not told: the vault is locked here, so this Mac cannot read which standby apps to pause. If standby is on, its copy stays readable to standby apps until the opening ends or you press Close now there.${longest} ${kept ? 'This Mac tells it the next time Shrugbit runs with the vault open.' : 'This Mac could not save a reminder to tell it: open Shrugbit and press "Pause all apps and lock" there.'}` };
}

/**
 * A fresh copy, when anything in it changed since the last one (or `force`). The ended list goes first, then the copy, so a server
 * that receives only part of this still never serves an ended connection. Older copies are removed after the new one is in place.
 */
export async function pushNow(root: string, w: StandbyWire, now = new Date(), opts: { force?: boolean } = {}): Promise<{ seq: number; sent: boolean; withheldByChest?: number }> {
  endLapsed(root, now);
  const s = loadStandby(root);
  if (!s.on) throw new Error('Standby is off. Turn it on with: shrugbit standby on');
  const key = packKey(root);
  if (!key) throw new Error('This Mac has no standby key. Turn standby on with: shrugbit standby on');
  // The next number is above every copy the server holds (AUD21-6): after a restore the Mac's own count can be behind the server's,
  // and the server never loads a copy numbered below the highest it saw.
  let onServer = 0;
  let wholeOnServer = 0; // the highest whole copy (not a half-sent .part)
  for (const n of await w.list()) {
    const m = /^shrugbit-standby-(\d{1,12})\.sbp(\.part)?$/.exec(n);
    if (m) { onServer = Math.max(onServer, Number(m[1])); if (!m[2]) wholeOnServer = Math.max(wholeOnServer, Number(m[1])); }
  }
  // cov2 F1 (2026-11-28): the replay guard lives in the server's own files, so a server put back to an older state (a provider snapshot
  // restored, a disk image from before a removal) forgets ended connections and serves them again. Each copy tick checks that the server
  // still holds the newest copy this Mac sent and the last list it confirmed; when it does not, the list and a fresh copy go again even
  // though nothing changed on this Mac. (While the Mac is off nothing can tell the restored server: see docs/STANDBY.md.)
  const before = loadStandby(root);
  let rolledBack = before.seq > 0 && before.lastPackSha !== null && wholeOnServer < before.seq;
  if (!rolledBack && before.lastListSha) rolledBack = (await w.sha256(REVOKED_FILE).catch(() => null)) !== before.lastListSha;
  // A send takes its number and builds its copy in one step, under a lock every Shrugbit process honours: two sends never share a
  // number (they did when both read the server's list before either copy was up, and the Mac then kept one fingerprint while the
  // server held the other's copy: referee of e4eb1d5, 2026-11-26), and a higher number never holds an older copy.
  const taken = withFileLock(path.join(dirOf(root), 'send.lock'), () => {
    const at = loadStandby(root);
    const seq = Math.max(at.seq, at.reserved ?? 0, onServer) + 1;
    const built = buildPack(root, at.slots, at.removed, { seq, now });
    // Unchanged content (the time and number aside) is not sent again.
    const body = sha(JSON.stringify({ ...built.pack, seq: 0, madeAt: '' }));
    const same = !opts.force && !rolledBack && body === at.lastPackSha;
    if (!same) saveStandby(root, { ...at, reserved: seq });
    return { ...built, body, same, at };
  }, 'another standby send is starting on this Mac; try again');
  const { pack, withheldByChest, body } = taken;
  if (taken.same) {
    if (taken.at.oldCopiesPending) await removeOlder(root, w, taken.at.seq);
    return { seq: taken.at.seq, sent: false };
  }
  await pushRevoked(root, w, now, { record: false });
  // AUD21-21 (2026-11-21): the list above may have lifted a pause (a resume). Until the copy that follows is in place, the server
  // would serve the copy from before the pause, which can hold more than the person allows now. The mark stays until it is, and
  // the next tick sends the copy again, even though the list itself went through.
  saveStandby(root, { ...loadStandby(root), copyPending: true });
  const name = `shrugbit-standby-${pack.seq}.sbp`;
  const blob = sealPack(key, pack);
  if (!isPack(blob)) throw new Error('The standby copy did not seal. Nothing was sent.');
  await sendWhole(w, name, blob, { fresh: true });
  // Asked again once it is in place: what the server holds under this name must be this copy.
  const held = await w.sha256(name).then(h => h === sha(blob), () => false);
  // What left is written down (R4-TOLD-1), before the copy counts as sent: a record that cannot be written leaves the copy marked
  // as not sent, so the next tick sends it again and writes it then. The kind, how many items, which server and the size; never content.
  const items = pack.slots.reduce((n, x) => n + x.docs.length + x.profile.length + x.proofs.length, 0);
  recordOwnServer(root, { kind: 'standby-copy', items, apps: pack.slots.length, server: s.server ?? 'your standby server', bytes: blob.length }, now);
  // Marked before the removal, so a stop in between is finished by the next tick. A send overtaken by a newer one (two can run at
  // once) leaves the newer one's number and fingerprint in place: its own lower ones would hide that the server holds other content
  // (AUDF3-4, 2026-11-26).
  const cur = loadStandby(root);
  const overtaken = cur.seq > pack.seq;
  // Not this copy, and no newer one to explain it: the copy stays owed and no fingerprint is trusted.
  if (!held && !overtaken) {
    saveStandby(root, { ...cur, copyPending: true, lastPackSha: null, oldCopiesPending: true });
    throw new Error('What the server holds is not the copy just sent. It is sent again at the next try.');
  }
  saveStandby(root, { ...cur, ...(overtaken ? {} : { seq: pack.seq, lastPush: now.toISOString(), lastPackSha: body, copyPending: false }), oldCopiesPending: true });
  if (!overtaken) clearSendFailure(root);
  await removeOlder(root, w, overtaken ? cur.seq : pack.seq);
  return { seq: pack.seq, sent: true, withheldByChest };
}

/**
 * Every older copy, whole or half-sent, is removed once the new one is in place (AUDF2-3, 2026-11-26): the one before used to be kept, with
 * whatever the person had since taken out of it (a closed area, an area whose date ended). The server loads only numbers at or above the newest
 * it saw. A removal or a listing that fails leaves `oldCopiesPending` set, and the next tick tries again, whether or not the copy changed
 * (it used to wait for the next change, so an older copy could stay on the server's disk indefinitely).
 */
async function removeOlder(root: string, w: StandbyWire, seq: number): Promise<void> {
  let all = true;
  try {
    for (const n of await w.list()) {
      const m = /^shrugbit-standby-(\d+)\.sbp(?:\.part)?$/.exec(n);
      if (m && Number(m[1]) < seq) { try { await w.remove(n); } catch { all = false; } }
    }
  } catch { all = false; }
  // The mark is cleared only if no newer copy landed meanwhile: its older copies are not the ones this removal looked for (AUDF3-4).
  const cur = loadStandby(root);
  saveStandby(root, { ...cur, oldCopiesPending: !all || cur.seq !== seq });
}

/** Takes the server's log back into the Mac's own records (log.ts). */
export async function pullLog(root: string, w: StandbyWire): Promise<MergeReport> {
  const s = loadStandby(root);
  const key = packKey(root);
  if (!key || !s.server) throw new Error('Standby is not set up on this Mac.');
  const log = await w.downloadLog(LOG_FILE);
  // cov2 F2: a log past the cap is not taken in at all (whatever wire brought it), and the person is told.
  if (log !== null && Buffer.byteLength(log) > MAX_LOG_BYTES) return { ok: false, imported: 0, reason: `the server's log is larger than ${MAX_LOG_BYTES / 1024 / 1024} MB, more than this Mac takes back; nothing was imported`, from: s.merge?.seq ?? 0, to: s.merge?.seq ?? 0, chainOk: true };
  if (log === null) {
    // No log is normal before the first read; once reads were taken back, a missing log means it was removed.
    if (s.merge && s.merge.seq > 0) return { ok: false, imported: 0, reason: `the server's log is gone (entries up to ${s.merge.seq} were taken back before)`, from: s.merge.seq, to: s.merge.seq, chainOk: true };
    return { ok: true, imported: 0, reason: null, from: 0, to: 0, chainOk: true };
  }
  const anchor = await w.downloadLog(ANCHOR_FILE);
  const { report, state } = mergeServerLog(root, s.server, log, anchor, key, s.merge);
  if (state !== s.merge) saveStandby(root, { ...loadStandby(root), merge: state });
  return report;
}

/** The copy went; only the server's log could not be taken back. */
class PullFailed extends Error {}

/**
 * The background part, while Shrugbit runs on the Mac and the vault is open: ended connections every 30 seconds (sent only when one
 * ended), a fresh copy and the log every 15 minutes. Failures are kept for the person to see (`lastError`), never retried in a burst.
 */
export function startStandbySync(root: string, wire: () => StandbyWire, opts: { now?: () => Date; every?: number; revokeEvery?: number; isOpen?: () => boolean } = {}): { stop: () => void; lastError: () => string | null; revokePending: () => boolean; tickNow: () => Promise<void> } {
  const now = opts.now ?? (() => new Date());
  let lastError: string | null = null;
  let busy = false;
  const pendingMark = () => { if (standbyTellPending(root)) return true; try { const s = loadStandby(root); return !!s.revokePending || !!s.copyPending; } catch { return true; } };
  const guard = async (job: () => Promise<void>) => {
    // Nothing at all until standby was set up on this Mac (AUD21-20): the tick may run from the start of Shrugbit.
    if (busy || !standbySetUp(root) || (opts.isOpen && !opts.isOpen())) return;
    busy = true;
    // A failure reaches the person (the plain mark read by every page, the doctor and `standby list`), not only this memory.
    try { await job(); lastError = null; } catch (e) { lastError = (e as Error).message; try { noteSendFailure(root, lastError, now(), { pull: e instanceof PullFailed }); } catch { /* lastError still holds it */ } } finally { busy = false; }
  };
  // The mark is kept in the vault, so a removal typed on the command line, a failed send, or a pause made while the server could not
  // be reached is retried by this tick, and by the first tick after the next opening (AUD21-1, AUD21-7).
  const revokeTick = () => guard(async () => {
    const before = loadStandby(root).paused ?? [];
    endLapsed(root, now());
    const after = loadStandby(root);
    if (!after.revokePending && !standbyTellPending(root)) {
      // The list went through earlier but its copy did not (AUD21-21): send the copy again.
      if (after.copyPending && after.on) await pushNow(root, wire(), now(), { force: true });
      else if (after.oldCopiesPending && after.on) await removeOlder(root, wire(), after.seq);
      return;
    }
    const resumed = before.some(x => !(after.paused ?? []).includes(x));
    // A resume: the list lifts the pause, and a fresh copy brings the resumed connection back into it (a paused one is left out).
    if (resumed && after.on) { await pushNow(root, wire(), now(), { force: true }); return; }
    await pushRevoked(root, wire(), now());
    // A copy still owed (a send that failed, or a vault just restored) goes in the same tick, after the list.
    const then = loadStandby(root);
    if (then.copyPending && then.on) await pushNow(root, wire(), now(), { force: true });
  });
  const packTick = () => guard(async () => {
    if (!loadStandby(root).on) return; // started because standby was set up (AUD21-18, AUD21-20): idle while it is off
    const w = wire();
    // The copy never waits on the log (r3 A-1, 2026-11-28): a log that cannot be taken back (too large, unreadable, broken) used to stop
    // the copy here, so what the person took out stayed readable in the old one. The failure is told to the person and the copy goes.
    let pullFailed: string | null = null;
    try { const r = await pullLog(root, w); if (!r.ok) pullFailed = r.reason ?? 'the log does not check'; } catch (e) { pullFailed = (e as Error).message; }
    await pushNow(root, w, now());
    if (pullFailed === null) { clearPullFailure(root); return; }
    throw new PullFailed(`Taking back the server's log of reads failed: ${pullFailed}`);
  });
  const a = setInterval(() => { void revokeTick(); }, opts.revokeEvery ?? REVOKE_CHECK_MS);
  const b = setInterval(() => { void packTick(); }, opts.every ?? PACK_EVERY_MS);
  a.unref?.(); b.unref?.();
  return { stop: () => { clearInterval(a); clearInterval(b); }, lastError: () => lastError, revokePending: pendingMark, tickNow: () => revokeTick() };
}

/**
 * The standby tick on this Mac, started by `shrugbit serve` whether or not standby is set up yet (AUD21-20, 2026-11-21): every tick
 * reads the settings afresh, so standby turned on after Shrugbit started, or a pause, removal or panic made while the vault was
 * locked, reaches the server without a restart. Before standby is set up, a tick does nothing and builds no connection.
 */
export function startStandbyHere(root: string, wire: () => StandbyWire, opts: { now?: () => Date; every?: number; revokeEvery?: number; isOpen?: () => boolean } = {}): ReturnType<typeof startStandbySync> {
  return startStandbySync(root, wire, opts);
}

/**
 * After a broken log was recorded on the Mac: the server's log is moved aside (kept, as broken-<time>-...), and the Mac starts taking
 * back a new chain from its first entry. The Mac's own records keep the break and this reset, in its chained log.
 */
export async function resetServerLog(root: string, w: StandbyWire, now = new Date()): Promise<string> {
  const s = loadStandby(root);
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  await w.rotateLog(stamp);
  appendChainedMany(readsFile(root), [{ type: 'standby-log-reset', data: { server: s.server, after: s.merge?.seq ?? 0, kept_as: `broken-${stamp}` } }]);
  saveStandby(root, { ...loadStandby(root), merge: null });
  return stamp;
}
