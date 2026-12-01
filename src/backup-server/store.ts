/**
 * What `shrugbit backup-server` keeps on the Mac, in one folder of the Shrugbit home: `backup-server/` (2026-11-20, D-BYO).
 * The SSH private key (mode 600), the server's public host key it must present, a state file naming the server, and a list of what was
 * sent and its SHA-256. No Hetzner token is ever kept: it lives in memory for one command. The folder is never part of a backup
 * (`NEVER` in `src/vault/backup.js`), so a sealed backup never carries the key that opens the server.
 */
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';

/** A plain POSIX user name: letters, digits, _ and -, never starting with - (so ssh can never read it as an option). */
export const okUser = (u: unknown): u is string => typeof u === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_-]{0,31}$/.test(u);
/** An IPv4 or IPv6 address literal, nothing else: no host name, no zone (%), never starting with -. */
export const okIp = (ip: unknown): ip is string => typeof ip === 'string' && ip.length <= 45 && /^[0-9A-Fa-f:.]+$/.test(ip) && net.isIP(ip) !== 0;

export interface ServerState {
  version: 1;
  name: string;
  serverId: number;
  sshKeyId: number;
  ip: string;
  user: string;
  /** The server's public host key line ("ssh-ed25519 AAAA..."), made on this Mac before the server existed. */
  hostKey: string;
  location: string;
  serverType: string;
  currency: string;
  monthlyServer: number;
  monthlyIpv4: number | null;
  createdAt: string;
}
export interface Upload { name: string; sha256: string; bytes: number; pushedAt: string }

export const FOLDER = 'backup-server';
export const paths = (home: string) => {
  const dir = path.join(home, FOLDER);
  return { dir, state: path.join(dir, 'state.json'), key: path.join(dir, 'id_ed25519'), pub: path.join(dir, 'id_ed25519.pub'), known: path.join(dir, 'known_hosts'), ledger: path.join(dir, 'uploads.json') };
};
export type Paths = ReturnType<typeof paths>;

export function ensureDir(home: string): Paths {
  const p = paths(home);
  fs.mkdirSync(p.dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(p.dir, 0o700);
  return p;
}

/** A file written whole or not at all, readable by the owner only. */
export function writeOwned(file: string, data: string | Uint8Array, opts: { exclusive?: boolean; mode?: number } = {}): void {
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(16).slice(2, 8)}`;
  fs.writeFileSync(tmp, data, { mode: opts.mode ?? 0o600, flag: 'wx' });
  try {
    if (opts.exclusive) { fs.linkSync(tmp, file); fs.rmSync(tmp); } else fs.renameSync(tmp, file);
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}

export function loadState(home: string): ServerState | null {
  const p = paths(home);
  let text: string;
  try { text = fs.readFileSync(p.state, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
  let s: Partial<ServerState>;
  try { s = JSON.parse(text); } catch { throw new Error(`${p.state} is damaged. Nothing was changed. If a server was created, delete it in the Hetzner Cloud Console.`); }
  if (s.version !== 1 || typeof s.name !== 'string' || typeof s.ip !== 'string' || typeof s.hostKey !== 'string' || !Number.isSafeInteger(s.serverId) || !Number.isSafeInteger(s.sshKeyId) || typeof s.user !== 'string') {
    throw new Error(`${p.state} is damaged. Nothing was changed. If a server was created, delete it in the Hetzner Cloud Console.`);
  }
  // cov2 F3 (2026-11-28): the user and the address become words of an ssh command. A user such as "-oProxyCommand=..." was read by ssh
  // as an option that runs a program on this Mac, at the next background tick. Only a plain user name and an IP address literal are
  // accepted (an empty address is a server still being made: it is never connected to, see sshOptions).
  if (!okUser(s.user) || (s.ip !== '' && !okIp(s.ip))) {
    throw new Error(`${p.state} names a server user or address that is not a plain user name or IP address. Nothing was sent. If a server was created, delete it in the Hetzner Cloud Console.`);
  }
  return s as ServerState;
}

export function saveState(home: string, s: ServerState): void { writeOwned(paths(home).state, `${JSON.stringify(s, null, 2)}\n`); }

export function loadLedger(home: string): Upload[] {
  try {
    const l = JSON.parse(fs.readFileSync(paths(home).ledger, 'utf8'));
    return Array.isArray(l) ? l.filter((u): u is Upload => u && typeof u.name === 'string' && /^[0-9a-f]{64}$/.test(u.sha256)) : [];
  } catch { return []; }
}
export function addUpload(home: string, u: Upload): void {
  writeOwned(paths(home).ledger, `${JSON.stringify([...loadLedger(home).filter(x => x.name !== u.name), u], null, 2)}\n`);
}

/** The known-hosts line ssh is given: this server's address and the one key it may present. */
export function writeKnownHosts(home: string, s: Pick<ServerState, 'ip' | 'hostKey'>): void {
  const file = paths(home).known;
  fs.rmSync(file, { force: true });
  writeOwned(file, `${s.ip} ${s.hostKey}\n`);
}
