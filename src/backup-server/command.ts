/**
 * `shrugbit backup-server connect | push | list | restore | forget` (2026-11-20, `docs/DECISIONS.md` D-BYO): a convenience copy of the
 * person's sealed backups on a small server they rent from Hetzner with their own token. Command line only; nothing here runs unless the
 * person typed the command, and nothing runs in the background. The only destinations are the Hetzner API and the person's own server.
 *
 * The server only ever holds ciphertext: `push` sends a file that is already sealed (SBV1) and refuses anything else before a byte
 * leaves. The backup passphrase is never asked for, sent or stored by push, list or forget; restore asks for it on this Mac, after the
 * downloaded copy has been checked by its hash.
 *
 * Every failure stops with one plain sentence and changes nothing that cannot be undone: a local file is never removed on an error, and
 * a server that was created and then could not be verified is kept (and named) so the person can delete it with `forget`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { Hetzner, HetznerError, type Offer, type ServerInfo } from './hetzner.js';
import { buildCloudInit, BACKUP_USER } from './cloud-init.js';
import { addUpload, ensureDir, loadLedger, loadState, paths, saveState, writeKnownHosts, writeOwned, type Paths, type ServerState } from './store.js';
import { BACKUP_NAME, sshTransport, spawnRun, type Transport } from './transport.js';
import type { Input } from './input.js';
import { recordOwnServer } from '../sentinel/own-server.js';
import { vaultStatus } from '../secure/vault-fs.js';

export interface KeyPair { privateKey: string; publicKey: string }
export type KeyGen = (dir: string, comment: string) => Promise<KeyPair>;

export interface Deps {
  home: string;
  input: Input;
  out: (line: string) => void;
  apiBase?: string;
  fetch?: typeof fetch;
  keygen?: KeyGen;
  makeTransport?: (s: ServerState, p: Paths) => Transport;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  randomHex?: () => string;
  /** Opens a sealed backup on this Mac and restores it into a new folder (asks the backup passphrase here). */
  restoreFlow?: (blob: Uint8Array, to: string) => Promise<void>;
  /**
   * Opens the vault this home holds when it is locked (asks its passphrase here), so a push can be written in the record of what
   * left (R4-TOLD-1). Throwing stops the push before a byte leaves. Not given: the vault must already be readable.
   */
  ensureOpen?: () => Promise<void>;
  /** How many steps to wait for the server to run, and for its SSH key to appear (tests make these small). */
  waits?: { serverSteps: number; sshSteps: number; stepMs: number };
}

const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const keyOf = (line: string): string => line.trim().split(/\s+/).slice(0, 2).join(' ');
const money = (n: number): string => n.toFixed(2);

/** The real key maker: the system's ssh-keygen, in a private temporary folder inside the backup-server folder, removed at once. */
export const sshKeygen: KeyGen = async (dir, comment) => {
  const tmp = fs.mkdtempSync(path.join(dir, '.keygen-'));
  try {
    const f = path.join(tmp, 'k');
    const r = await spawnRun('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', comment, '-f', f]);
    if (r.code !== 0) throw new Error('ssh-keygen could not make a key on this Mac. Nothing was created.');
    return { privateKey: fs.readFileSync(f, 'utf8'), publicKey: fs.readFileSync(`${f}.pub`, 'utf8').trim() };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
};

/** True only for a sealed file: the SBV1 header, then bytes that look like ciphertext. Plain text, JSON, zip files and the like are refused. */
export function looksSealed(data: Uint8Array): boolean {
  if (data.length < 4 + 1 + 4 + 1 + 16 + 24 + 16) return false;
  if (data[0] !== 0x53 || data[1] !== 0x42 || data[2] !== 0x56 || data[3] !== 0x31) return false;
  const body = data.subarray(50);
  if (body.length < 512) return true;
  const n = new Array<number>(256).fill(0);
  for (const b of body) n[b]++;
  let h = 0;
  for (const c of n) if (c) { const p = c / body.length; h -= p * Math.log2(p); }
  return h >= 7.0;
}

const usage = [
  'shrugbit backup-server connect [--location <name>]   rent the smallest Hetzner server for sealed backups (asks for your Hetzner token)',
  'shrugbit backup-server push <file.sbv>               send a sealed backup to it, and check the copy by its hash',
  'shrugbit backup-server list                          what it holds',
  'shrugbit backup-server restore <name> [--to <new folder>] [--out <file>]   bring one back, check its hash, open it on this Mac only',
  'shrugbit backup-server forget                        delete the server (asks for your Hetzner token)',
];

function plainFail(e: unknown): never {
  if (e instanceof HetznerError || e instanceof Error) throw e;
  throw new Error(String(e));
}

export async function runBackupServer(argv: string[], d: Deps): Promise<void> {
  const sub = argv[0];
  const rest = argv.slice(1);
  const flag = (n: string): string | undefined => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : undefined; };
  switch (sub) {
    case 'connect': return connect(d, flag('--location'));
    case 'push': return push(d, rest.find(a => !a.startsWith('--')));
    case 'list': return list(d);
    case 'restore': return restore(d, rest.find(a => !a.startsWith('--') && a !== flag('--to') && a !== flag('--out')), flag('--to'), flag('--out'));
    case 'forget': return forget(d);
    default:
      d.out('A copy of your sealed backups on a server you rent from Hetzner with your own token. Run only by you; nothing runs in the background.');
      for (const u of usage) d.out(`  ${u}`);
      if (sub !== undefined && sub !== 'help' && sub !== '--help') throw new Error(`Unknown backup-server command "${sub.slice(0, 40).replace(/[^\x20-\x7e]/g, '?')}". Nothing was changed.`);
  }
}

function transportFor(d: Deps, s: ServerState): Transport {
  const p = paths(d.home);
  return (d.makeTransport ?? ((st, pp) => sshTransport({ ip: st.ip, user: st.user, keyFile: pp.key, knownHostsFile: pp.known })))(s, p);
}

/** The server must show the key it was made with. A different key is refused, whatever the reason: nothing is sent. */
async function pinned(t: Transport, s: ServerState): Promise<void> {
  let seen: string;
  try { seen = await t.hostKey(); } catch (e) { throw new Error(`${(e as Error).message} Nothing was sent. Check that the server still exists (shrugbit backup-server list).`); }
  if (keyOf(seen) !== keyOf(s.hostKey)) {
    throw new Error(`The server at ${s.ip} is showing a different host key from the one it was made with. It may have been rebuilt, or something may be answering in its place. Nothing was sent, and nothing was deleted here or there. If you rebuilt it yourself, run "shrugbit backup-server forget" and connect again.`);
  }
}

function needState(d: Deps): ServerState {
  const s = loadState(d.home);
  if (!s) throw new Error('No backup server is connected. Run: shrugbit backup-server connect');
  return s;
}

async function readToken(d: Deps): Promise<Buffer> {
  const t = await d.input.secret('Hetzner Cloud API token (Read & Write; paste it, nothing is shown): ');
  if (t.length < 20 || t.length > 200 || t.some(b => b < 0x21 || b > 0x7e)) {
    t.fill(0);
    throw new Error('That does not look like a Hetzner Cloud API token (one line, no spaces). Make one in the Hetzner Cloud Console: your project, Security, API tokens, Read & Write. Nothing was changed.');
  }
  return t;
}

async function connect(d: Deps, location?: string): Promise<void> {
  if (location !== undefined && !/^[a-z0-9-]{2,12}$/.test(location)) throw new Error('A location is a short name like nbg1, fsn1, hel1, ash or hil. Nothing was changed.');
  if (loadState(d.home)) throw new Error('A backup server is already connected. Use it, or run "shrugbit backup-server forget" first. Nothing was changed.');
  const sleep = d.sleep ?? (ms => new Promise(r => setTimeout(r, ms)));
  const waits = d.waits ?? { serverSteps: 60, sshSteps: 60, stepMs: 10_000 };
  d.out('This rents a small server at Hetzner, in your own Hetzner project, with your own token. It keeps sealed backup copies only:');
  d.out('it cannot run Shrugbit, it holds no key that opens a backup, and it is not a way to use Shrugbit from your phone (phone mode needs this Mac on).');
  d.out('Shrugbit has no account with you and no copy of the token: it is used for this command and then cleared. The Hetzner bill is yours, and so is this server.');
  const token = await readToken(d);
  let created: ServerState | null = null;
  try {
    const api = new Hetzner(token, { baseUrl: d.apiBase, fetch: d.fetch });
    const offer = await api.cheapestOffer(location);
    const name = `shrugbit-vault-${(d.randomHex ?? (() => randomBytes(2).toString('hex')))()}`;
    printOffer(d, offer, name);
    const typed = (await d.input.line(`Type the server name (${name}) to create it, or press Enter to stop: `)).trim();
    if (typed !== name) throw new Error('That is not the server name. Nothing was created and nothing will be billed.');

    const p = ensureDir(d.home);
    if (fs.existsSync(p.key)) throw new Error(`${p.key} already exists from an earlier try. Move it away or run "shrugbit backup-server forget". Nothing was created.`);
    const gen = d.keygen ?? sshKeygen;
    const client = await gen(p.dir, `shrugbit-backup-${name}`);
    const host = await gen(p.dir, `${name}-host`);
    const initText = buildCloudInit({ authorizedKey: client.publicKey, hostPrivate: host.privateKey, hostPublic: host.publicKey });
    writeOwned(p.key, client.privateKey.endsWith('\n') ? client.privateKey : `${client.privateKey}\n`, { exclusive: true, mode: 0o600 });
    fs.chmodSync(p.key, 0o600);
    writeOwned(p.pub, `${client.publicKey}\n`, { mode: 0o600 });
    host.privateKey = ''; // the server's private host key is not kept here: only its public half, to check the server against

    let keyId: number;
    try { keyId = await api.createSshKey(`shrugbit-${name}`, client.publicKey); } catch (e) { cleanup(p); throw e; }
    let info: ServerInfo;
    try {
      info = await api.createServer({ name, typeName: offer.typeName, location: offer.location, sshKeyId: keyId, userData: initText });
    } catch (e) {
      cleanup(p);
      try { await api.deleteSshKey(keyId); } catch { /* the key is public and harmless; the message below names it */ }
      throw new Error(`${(e as Error).message} If Hetzner shows a server called ${name} in the Cloud Console, delete it there.`);
    }
    created = {
      version: 1, name, serverId: info.id, sshKeyId: keyId, ip: info.ip ?? '', user: BACKUP_USER, hostKey: keyOf(host.publicKey), location: offer.location,
      serverType: offer.typeName, currency: offer.currency, monthlyServer: offer.monthlyServer, monthlyIpv4: offer.monthlyIpv4, createdAt: (d.now ?? (() => new Date()))().toISOString(),
    };
    saveState(d.home, created); // before waiting: from here on, `forget` can delete the server whatever happens next
    d.out(`Server ${name} is being made (it costs money from now on until you run "shrugbit backup-server forget").`);

    let cur = info;
    for (let i = 0; !(cur.status === 'running' && cur.ip); i++) {
      if (i >= waits.serverSteps) throw new Error('The server did not start in time.');
      await sleep(waits.stepMs);
      cur = await api.getServer(info.id);
    }
    created = { ...created, ip: cur.ip! };
    saveState(d.home, created);
    writeKnownHosts(d.home, created);
    const t = transportFor(d, created);
    let seen = '';
    for (let i = 0; ; i++) {
      try { seen = await t.hostKey(); if (keyOf(seen) === created.hostKey) break; } catch { seen = ''; }
      if (i >= waits.sshSteps) throw new Error(seen ? 'The server is running but never showed the host key it was made with, so it was not trusted.' : 'The server is running but its SSH did not come up in time.');
      await sleep(waits.stepMs); // until its first start finishes, it still shows the host key of the plain image: that is "not yet", and is waited out
    }
    await t.list(); // one real use of the key before saying it works
    d.out('');
    d.out(`Connected: ${name} at ${created.ip}. Its host key is the one made on this Mac.`);
    d.out(`Price from Hetzner's API: ${money(offer.monthlyServer + (offer.monthlyIpv4 ?? 0))} ${offer.currency} a month with tax.`);
    d.out('Next: make a backup (shrugbit backup), then: shrugbit backup-server push <the file.sbv>');
  } catch (e) {
    if (created) {
      d.out(`The server ${created.name} exists and is billed until it is deleted. Run "shrugbit backup-server forget" to delete it, or try "shrugbit backup-server list" in a few minutes.`);
    }
    return plainFail(e);
  } finally {
    token.fill(0);
  }
}

function cleanup(p: Paths): void {
  for (const f of [p.key, p.pub, p.known]) fs.rmSync(f, { force: true });
}

function printOffer(d: Deps, o: Offer, name: string): void {
  const total = o.monthlyServer + (o.monthlyIpv4 ?? 0);
  d.out('');
  d.out(`Hetzner's price list (from its API; per month, with tax, in ${o.currency}):`);
  d.out(`  server ${o.typeName}: ${o.cores} cores, ${o.memoryGb} GB memory, ${o.diskGb} GB disk, in ${o.location}   ${money(o.monthlyServer)}`);
  d.out(o.monthlyIpv4 === null ? '  public IPv4 address: its price was not in the API answer, so it is NOT in the total below' : `  public IPv4 address                                      ${money(o.monthlyIpv4)}`);
  d.out(`  total                                                    ${money(total)}`);
  d.out(`It would be called ${name}. Only SSH (keys only, rate-limited) is open; nothing of Shrugbit runs there.`);
}

async function push(d: Deps, file?: string): Promise<void> {
  if (!file) throw new Error('Which file? shrugbit backup-server push <file.sbv>  (make one with: shrugbit backup)');
  let st: fs.Stats;
  try { st = fs.statSync(file); } catch { throw new Error(`There is no file at ${file}. Nothing was sent.`); }
  if (!st.isFile()) throw new Error(`${file} is not a file. Nothing was sent.`);
  const data = new Uint8Array(fs.readFileSync(file));
  if (!looksSealed(data)) throw new Error(`${file} is not a sealed Shrugbit backup, so it was not sent: the server must only ever hold sealed files. Make one with "shrugbit backup". Nothing was sent.`);
  const s = needState(d);
  // The push is written in the same record as everything else that leaves (R4-TOLD-1), so the vault must be readable first: a vault
  // that cannot be opened stops the push here, before a byte leaves, rather than send a backup that no page would mention.
  if (d.ensureOpen) await d.ensureOpen();
  if (!vaultStatus(d.home).unlocked) throw new Error('Shrugbit is locked, so this push could not be written in its record of what left. Nothing was sent. Unlock Shrugbit and try again.');
  const t = transportFor(d, s);
  await pinned(t, s);
  const base = path.basename(file);
  const stamp = (d.now ?? (() => new Date()))().toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '-');
  const name = BACKUP_NAME.test(base) ? base : `shrugbit-backup-${stamp}.sbv`;
  if ((await t.list()).some(f => f.name === name)) throw new Error(`The server already holds ${name}. Nothing was sent; it is never replaced.`);
  const part = `${name}.part`;
  const local = sha(data);
  try {
    await t.upload(part, data);
    const there = await t.sha256(part);
    if (there !== local) throw new Error('The copy on the server does not match the file here (its checksum differs). It was discarded there. Your file here is untouched. Try again.');
    await t.rename(part, name);
    if ((await t.sha256(name)) !== local) throw new Error('After the final step the copy on the server does not match. Your file here is untouched; run "shrugbit backup-server list" and try again.');
  } catch (e) {
    try { await t.remove(part); } catch { /* the message says what to check */ }
    throw e;
  }
  addUpload(d.home, { name, sha256: local, bytes: data.length, pushedAt: (d.now ?? (() => new Date()))().toISOString() });
  // What left is written down: the kind, which server and the size; never the file's content or its name.
  try { recordOwnServer(d.home, { kind: 'backup', items: 1, server: s.name, bytes: data.length }, (d.now ?? (() => new Date()))()); } catch (e) {
    throw new Error(`Sent ${name} to ${s.name} (the server's checksum matches), but this Mac could not write it in its record of what left (${(e as Error).message.slice(0, 120)}), so its pages do not count it. Open Shrugbit and check the Ledger.`);
  }
  d.out(`Sent ${name} to ${s.name}: ${data.length.toLocaleString()} bytes, sealed. The server's own checksum matches this Mac's: ${local}`);
}

async function list(d: Deps): Promise<void> {
  const s = needState(d);
  const t = transportFor(d, s);
  await pinned(t, s);
  const files = await t.list();
  const known = new Map(loadLedger(d.home).map(u => [u.name, u]));
  d.out(`${s.name} (${s.ip}) holds ${files.length} sealed backup(s):`);
  for (const f of files) d.out(`  ${f.name}  ${f.bytes.toLocaleString()} bytes  ${known.has(f.name) ? 'sent from this Mac, checksum recorded' : 'not sent from this Mac (no checksum recorded here)'}`);
}

async function restore(d: Deps, name?: string, to?: string, out?: string): Promise<void> {
  if (!name || !BACKUP_NAME.test(name)) throw new Error('Which backup? shrugbit backup-server restore <name>  (see the names with: shrugbit backup-server list)');
  const s = needState(d);
  const t = transportFor(d, s);
  await pinned(t, s);
  if (!(await t.list()).some(f => f.name === name)) throw new Error(`The server does not hold ${name}. See: shrugbit backup-server list`);
  const claimed = await t.sha256(name);
  const blob = await t.download(name);
  const got = sha(blob);
  if (got !== claimed) throw new Error('The downloaded copy does not match the checksum the server gave. It was not opened or saved.');
  const mine = loadLedger(d.home).find(u => u.name === name);
  if (mine && mine.sha256 !== got) throw new Error('The copy on the server is not the file this Mac sent: its checksum differs from the one recorded at the time. It was not opened or saved. Nothing was deleted.');
  if (!looksSealed(blob)) throw new Error('What the server holds under that name is not a sealed Shrugbit backup. It was not opened or saved.');
  d.out(mine ? `Checksum matches what this Mac recorded when it sent the file: ${got}` : `Checksum matches the server's own (this Mac has no earlier record of this file): ${got}`);
  if (to) {
    if (!d.restoreFlow) throw new Error('Restoring is not available here.');
    await d.restoreFlow(blob, to); // the passphrase is asked on this Mac and used only here
  }
  if (out || !to) {
    const dest = out ?? name;
    try { writeOwned(dest, blob, { exclusive: true }); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`${dest} already exists; it was not replaced.`);
      throw e;
    }
    d.out(`Saved the sealed copy as ${dest}.${to ? '' : ` To open it: shrugbit restore ${dest} --to <a new, empty folder>`}`);
  }
}

async function forget(d: Deps): Promise<void> {
  const s = needState(d);
  d.out(`This deletes the server ${s.name} (${s.ip}) at Hetzner, with every backup copy on it, and its SSH key in your project. Your own backup files on this Mac are not touched.`);
  const token = await readToken(d);
  try {
    const typed = (await d.input.line(`Type the server name (${s.name}) to delete it, or press Enter to stop: `)).trim();
    if (typed !== s.name) throw new Error('That is not the server name. Nothing was deleted.');
    const api = new Hetzner(token, { baseUrl: d.apiBase, fetch: d.fetch });
    const gone = async (f: () => Promise<void>) => { try { await f(); } catch (e) { if (!(e instanceof HetznerError && e.status === 404)) throw e; } };
    await gone(() => api.deleteServer(s.serverId));
    await gone(() => api.deleteSshKey(s.sshKeyId));
    fs.rmSync(paths(d.home).dir, { recursive: true, force: true });
    d.out(`Deleted ${s.name} and its key at Hetzner, and this Mac's key and records for it. Billing for it stops.`);
  } catch (e) {
    d.out('Nothing was deleted on this Mac. If the server is already gone at Hetzner, running forget again finishes the job.');
    return plainFail(e);
  } finally {
    token.fill(0);
  }
}
