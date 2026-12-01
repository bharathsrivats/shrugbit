/**
 * The destroy-only standby key (2026-11-26). A backup carries neither the standby key nor the server's SSH key, so a restored vault
 * could not end anything on the person's server. At "standby on" this computer makes a second SSH key and puts it on the server on one
 * line of the person's own authorized_keys: `restrict` (no terminal, no forwarding, no agent) and a forced command, so the server runs
 * the one script below whatever the connection asks for. The script refuses the standby apps (it puts a list the standby server cannot
 * read in place of the list of ended connections, and the server serves nothing while it cannot read that list), then removes the
 * copies and the sealed key. Asked only to check, it says it is ready and does nothing. The private half is kept in the vault, sealed
 * with it, so a backup carries it; it is never written to a file outside the vault (made in memory, handed to ssh through a private
 * ssh-agent that drops it after a minute and ends within seconds of the connection).
 *
 * Editing the person's authorized_keys (referee of 164d935): only lines in exactly Shrugbit's own form are ever removed; every other
 * byte of the file stays as it was read; a file that is a link or not a regular file is refused; the server writes the new file only if
 * the file still equals what was read, under a lock against two runs of Shrugbit. A program that does not take that lock and writes in
 * the instant between the last check and the move can still lose its line.
 *
 * Bound to the server (it is authorized there only, and the host key is pinned) and to the setup (each "standby on" replaces the line,
 * so an earlier key stops working). Using it twice changes nothing more. What it cannot do: stop a computer that still holds the setup
 * from sending a new copy; wipe what an open standby server holds in memory before the end of the opening (it serves nothing of it).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { ensureHome } from '../home.js';
import { readTextIfExists, writeText } from '../secure/vault-fs.js';
import { KEY_FILE, REVOKED_FILE } from './core.js';
import { DESTROY_REL } from './destroy-file.js';
import { IN_DIR } from './sync.js';

export { DESTROY_REL };
/** The comment that marks the one line in authorized_keys this file ever changes. */
export const DESTROY_MARK = 'shrugbit-standby-destroy';
export const DESTROYED = 'shrugbit-standby-destroyed';

export const READY = 'shrugbit-standby-destroy-ready';
/** What a check of the key asks for: the script answers READY and does nothing. */
export const CHECK = 'shrugbit-check';

const HELD = `${KEY_FILE} ${KEY_FILE}.part shrugbit-standby-*.sbp shrugbit-standby-*.sbp.part`;
/** What the server runs for this key, always. No double quote and no backslash: it stands inside command="..." in authorized_keys. */
export const DESTROY_SCRIPT = [
  `case x$SSH_ORIGINAL_COMMAND in x${CHECK}) echo ${READY}; exit 0;; esac`,
  `cd ${IN_DIR} || exit 3`,
  'umask 077',
  `echo destroyed > ${REVOKED_FILE}.destroy && mv -f ${REVOKED_FILE}.destroy ${REVOKED_FILE} || exit 4`,
  `rm -f ${HELD} ${REVOKED_FILE}.part`,
  `for f in ${HELD}; do [ ! -e $f ] || exit 5; done`,
  `echo ${DESTROYED}`,
].join('; ');

const LINE_START = `restrict,command="${DESTROY_SCRIPT}" ssh-ed25519 `;
/** Whether one line of authorized_keys is exactly a line Shrugbit wrote (a line end of either kind aside). Nothing else is removed. */
function isOurs(line: Buffer): boolean {
  const t = line.toString('latin1').replace(/\r?\n$|\r$/, '');
  return t.startsWith(Buffer.from(LINE_START).toString('latin1')) && /^[A-Za-z0-9+/=]+ shrugbit-standby-destroy$/.test(t.slice(LINE_START.length));
}

/**
 * authorized_keys as it should become: `add` (our new line) first when given, then every line of the file as read except Shrugbit's own,
 * byte for byte. Throws when no other key would be there: this must never leave the person without their own way in.
 */
export function editKeys(read: Buffer, add: string | null): Buffer {
  const lines: Buffer[] = [];
  for (let at = 0; at < read.length;) { const nl = read.indexOf(0x0a, at); const end = nl < 0 ? read.length : nl + 1; lines.push(read.subarray(at, end)); at = end; }
  const kept = lines.filter(l => !isOurs(l));
  if (!kept.some(l => { const t = l.toString('latin1').trim(); return t.length > 0 && !t.startsWith('#'); })) throw new Error('no other key would be left on the server');
  const out = Buffer.concat([...(add === null ? [] : [Buffer.from(`${add}\n`)]), ...kept]);
  return out;
}

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
/** Reads authorized_keys: only a regular file that is not a link. */
export const READ_KEYS = 'cd .ssh || exit 3; [ -f authorized_keys ] && [ ! -L authorized_keys ] || exit 4; cat authorized_keys';
/**
 * Puts the new file (from standard input) in place, only if the file still is the one that was read (`was`) and what arrived is what was
 * meant (`will`), under a lock against another run (a lock older than ten minutes was left behind). Its mode stays; nothing is left over.
 */
export const writeKeys = (was: string, will: string) => [
  'set -e', 'umask 077', 'cd .ssh',
  'find .shrugbit-keys.lock -maxdepth 0 -mmin +10 -exec rmdir {} \\; 2>/dev/null || true',
  'mkdir .shrugbit-keys.lock 2>/dev/null || exit 7',
  "trap 'rm -f authorized_keys.shrugbit-new; rmdir .shrugbit-keys.lock' EXIT",
  "trap 'exit 1' INT TERM HUP",
  'same() { [ -f authorized_keys ] && [ ! -L authorized_keys ] && [ $(sha256sum authorized_keys | cut -c1-64) = ' + was + ' ]; }',
  // Checked once, at the last moment: after the new file is written and just before it is moved into place.
  '[ -f authorized_keys ] && [ ! -L authorized_keys ] || exit 4',
  'cp -p authorized_keys authorized_keys.shrugbit-new',
  'cat > authorized_keys.shrugbit-new',
  `[ $(sha256sum authorized_keys.shrugbit-new | cut -c1-64) = ${will} ] || exit 9`,
  'same || exit 8',
  'mv -f authorized_keys.shrugbit-new authorized_keys',
].join('; ');

export interface DestroyKey { v: 1; ip: string; user: string; hostKey: string; server: string; privateKey: string; publicKey?: string; made: string }

const fileOf = (root: string) => path.join(ensureHome(root).root, ...DESTROY_REL.split('/'));

export function loadDestroyKey(root: string): (DestroyKey & { publicKey: string }) | null {
  const raw = readTextIfExists(fileOf(root));
  if (raw === null) return null;
  let k: DestroyKey;
  try { k = JSON.parse(raw) as DestroyKey; } catch { throw new Error('The destroy key in this vault is damaged. Nothing was sent.'); }
  const word = /^[A-Za-z0-9._:-]+$/;
  if (k?.v !== 1 || !word.test(String(k.ip)) || !word.test(String(k.user)) || String(k.ip).startsWith('-') || String(k.user).startsWith('-')
    || !/^ssh-ed25519 [A-Za-z0-9+/=]+$/.test(String(k.hostKey)) || !String(k.privateKey).includes('PRIVATE KEY') || !/^ssh-ed25519 [A-Za-z0-9+/=]+$/.test(String(k.publicKey))) throw new Error('The destroy key in this vault is damaged. Nothing was sent.');
  return k as DestroyKey & { publicKey: string };
}

/** Runs a program with the given words and input (the real one, or a test's stand-in). */
export type Runner = (cmd: string, args: string[], input?: Uint8Array) => Promise<{ code: number | null; stdout: Buffer; stderr: string }>;
/**
 * What this file needs from standby/command.ts, which alone knows the connected server and its main key (this file opens no
 * connection of its own and never reads the backup-server folder).
 */
export interface MainWay {
  server: { ip: string; user: string; hostKey: string; name: string };
  /** Runs one command on the server with this computer's main key. */
  overMain: (command: string, input?: Uint8Array) => ReturnType<Runner>;
}

const str = (b: Buffer | string) => { const v = Buffer.from(b); const n = Buffer.alloc(4); n.writeUInt32BE(v.length); return Buffer.concat([n, v]); };
/** A new ed25519 key in OpenSSH's own form, made in memory: it is never written to a file on the way. */
export function newKey(comment = DESTROY_MARK): { privateKey: string; publicKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pub = Buffer.from(publicKey.export({ format: 'jwk' }).x as string, 'base64url');
  const seed = Buffer.from(privateKey.export({ format: 'jwk' }).d as string, 'base64url');
  const blob = Buffer.concat([str('ssh-ed25519'), str(pub)]);
  const check = randomBytes(4);
  let secret = Buffer.concat([check, check, str('ssh-ed25519'), str(pub), str(Buffer.concat([seed, pub])), str(comment)]);
  for (let i = 1; secret.length % 8; i++) secret = Buffer.concat([secret, Buffer.from([i])]);
  const one = Buffer.alloc(4); one.writeUInt32BE(1);
  const all = Buffer.concat([Buffer.from('openssh-key-v1\0'), str('none'), str('none'), str(''), one, str(blob), str(secret)]).toString('base64');
  seed.fill(0);
  return { privateKey: `-----BEGIN OPENSSH PRIVATE KEY-----\n${all.match(/.{1,70}/g)!.join('\n')}\n-----END OPENSSH PRIVATE KEY-----\n`, publicKey: `ssh-ed25519 ${blob.toString('base64')}` };
}

const refusal = (code: number | null) => (code === 4 ? 'authorized_keys there is a link or not a plain file' : code === 7 ? 'another Shrugbit is changing that file' : code === 8 ? 'the file changed while Shrugbit worked' : 'the server\'s command failed');

/** Rewrites the server's authorized_keys (see editKeys, writeKeys). Throws, with the server's file as it was, when it cannot. */
async function rewriteKeys(way: MainWay, add: string | null): Promise<void> {
  const got = await way.overMain(READ_KEYS);
  if (got.code !== 0) throw new Error(refusal(got.code));
  const next = editKeys(got.stdout, add);
  if (next.equals(got.stdout)) return;
  const put = await way.overMain(writeKeys(sha(got.stdout), sha(next)), next);
  if (put.code !== 0) throw new Error(refusal(put.code));
}

/**
 * Makes a new destroy key, puts it on the server in place of any earlier one, proves the server accepts it (and runs the script for it),
 * and only then keeps it in the vault. Throws when any step fails: the line is taken off again, and any earlier key in the vault is the
 * one that was there before.
 */
export async function setUpDestroyKey(root: string, way: MainWay, run: Runner, words: SshWords, now = new Date()): Promise<void> {
  const pair = newKey();
  const s = way.server;
  const kept: DestroyKey = { v: 1, ip: s.ip, user: s.user, hostKey: s.hostKey.trim().split(/\s+/).slice(0, 2).join(' '), server: s.name, privateKey: pair.privateKey, made: now.toISOString() };
  await rewriteKeys(way, `${LINE_START}${pair.publicKey.split(' ')[1]} ${DESTROY_MARK}`);
  try {
    const r = await useKey(kept, pair.publicKey, run, words, CHECK);
    if (r.code !== 0 || !r.stdout.toString('utf8').split('\n').includes(READY)) throw new Error(`the server did not accept the new key (${why(r)})`);
  } catch (e) {
    try { await rewriteKeys(way, null); } catch { /* the message says what happened first */ }
    throw e;
  }
  fs.mkdirSync(path.dirname(fileOf(root)), { recursive: true, mode: 0o700 });
  writeText(fileOf(root), JSON.stringify({ ...kept, publicKey: pair.publicKey }, null, 2));
}

/** Takes the destroy line off the server and the key out of the vault ("standby off"). Throws when the server did not do it. */
export async function removeDestroyKey(root: string, way: MainWay | null): Promise<void> {
  if (way) await rewriteKeys(way, null);
  fs.rmSync(fileOf(root), { force: true });
}

const why = (r: { code: number | null; stderr: string }) => (/host key verification failed|REMOTE HOST IDENTIFICATION/i.test(r.stderr) ? 'the server showed a different host key than the one this key was made for: it may not be your server, and nothing was sent to it'
  : /Permission denied/i.test(r.stderr) ? 'the server no longer accepts this key (standby was set up again, or turned off, since this vault\'s copy of it was made)'
    : r.code === 255 ? 'the server did not answer' : 'the server\'s command failed');

/**
 * One connection with the destroy key. The private half goes only into a private ssh-agent, through its standard input: no file ever
 * holds it (the temporary folder holds the public half and the pinned host key, and is removed at once). The agent drops the key after a
 * minute and ends itself within about ten seconds of ssh ending, however ssh ended.
 */
async function useKey(k: DestroyKey, publicKey: string, run: Runner, words: SshWords, command: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-destroy-ssh-'));
  try {
    const keyFile = path.join(dir, 'key.pub'), known = path.join(dir, 'known_hosts');
    fs.writeFileSync(keyFile, `${publicKey}\n`, { mode: 0o600 });
    fs.writeFileSync(known, `${k.ip} ${k.hostKey}\n`, { mode: 0o600 });
    const args = words({ ip: k.ip, user: k.user, keyFile, knownHostsFile: known }).map(a => (a === 'IdentityAgent=none' ? 'IdentityAgent=SSH_AUTH_SOCK' : a));
    return await run('ssh-agent', ['sh', '-c', 'ssh-add -q -t 60 - >/dev/null 2>&1 || exit 70; exec ssh "$@"', 'sh', ...args, command], new TextEncoder().encode(k.privateKey));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** The ssh words for one connection with the destroy key: the pinned host key, this key only. */
export type SshWords = (target: { ip: string; user: string; keyFile: string; knownHostsFile: string }) => string[];

/** Uses the destroy key. Throws unless the server's own script said it is done. */
export async function destroyStandby(root: string, run: Runner, words: SshWords): Promise<{ server: string }> {
  const k = loadDestroyKey(root);
  if (!k) throw new Error('This vault holds no destroy key (standby was set up before Shrugbit kept one, or never). To remove the copy: run "shrugbit standby off" in the Shrugbit that sent it, or delete the server in your provider\'s console. Nothing was sent.');
  const r = await useKey(k, k.publicKey, run, words, 'destroy');
  if (r.code !== 0 || !r.stdout.toString('utf8').split('\n').includes(DESTROYED)) {
    throw new Error(`Not destroyed: ${why(r)}. The server may still serve the copy while it is open: try again, or delete the server in your provider's console.`);
  }
  return { server: k.server };
}
