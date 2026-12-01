/**
 * How sealed backup files reach the person's own server and come back: SSH, and nothing else (2026-11-20, D-BYO).
 *
 * `Transport` is the whole surface the commands use, so a test can stand in for the network. What passes through it is only the
 * already sealed file (the SBV1 container): the backup passphrase is not known to this code at all.
 *
 * The real transport runs the system's `ssh` with a fixed list of options: the one key made for this server, host key checking on, a
 * known-hosts file holding only this server's address and the one key it was made with (so a different key is refused by ssh itself as
 * well as by the check in the commands), no agent, no password, no forwarding. Remote commands are fixed text; the only part that varies
 * is a file name, and it is checked against a strict pattern before it is used.
 */
import { spawn } from 'node:child_process';
import { BACKUP_DIR, BACKUP_USER } from './cloud-init.js';
import { okIp, okUser } from './store.js';

export interface RemoteFile { name: string; bytes: number }

export interface Transport {
  /** The public host key the server presents now ("ssh-ed25519 AAAA..."). */
  hostKey(): Promise<string>;
  upload(name: string, data: Uint8Array): Promise<void>;
  /** The SHA-256 the server itself computes for a file it holds. */
  sha256(name: string): Promise<string>;
  rename(from: string, to: string): Promise<void>;
  remove(name: string): Promise<void>;
  list(): Promise<RemoteFile[]>;
  download(name: string): Promise<Uint8Array>;
}

export const BACKUP_NAME = /^shrugbit-backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.sbv$/;
export const PART_NAME = /^shrugbit-backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.sbv\.part$/;
export const okName = (n: string): boolean => BACKUP_NAME.test(n) || PART_NAME.test(n);

export interface RunResult { code: number | null; stdout: Buffer; stderr: string }
/** `maxOut`: the most bytes of standard output taken; past it the program is stopped and the result says so (code null, "too large"). */
export type Run = (cmd: string, args: string[], input?: Uint8Array, opts?: { maxOut?: number }) => Promise<RunResult>;

export const spawnRun: Run = (cmd, args, input, opts) => new Promise((resolve, reject) => {
  // A small, fixed environment: nothing of this program's own (and so no token, which is never in it anyway) is handed to ssh.
  const c = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: process.env.HOME ?? '' } });
  const out: Buffer[] = []; let err = ''; let got = 0; let over = false;
  c.stdout.on('data', (d: Buffer) => {
    if (over) return;
    got += d.length;
    // cov2 F2 (2026-11-28): a server that sends more than asked for cannot grow this Mac's memory without end.
    if (opts?.maxOut !== undefined && got > opts.maxOut) { over = true; out.length = 0; c.kill('SIGKILL'); return; }
    out.push(d);
  });
  c.stderr.on('data', d => { err += String(d).slice(0, 2000); });
  c.on('error', reject);
  c.on('close', code => resolve(over ? { code: null, stdout: Buffer.alloc(0), stderr: 'too large: the answer was longer than allowed' } : { code, stdout: Buffer.concat(out), stderr: err }));
  c.stdin.on('error', () => { /* the far end closed early: the exit code says so */ });
  c.stdin.end(input ? Buffer.from(input) : undefined);
});

export interface SshTarget { ip: string; user?: string; keyFile: string; knownHostsFile: string }

/**
 * A path as an ssh option's value. ssh splits a value at spaces (a Mac folder such as "Mobile Documents" made it refuse the whole
 * command) and reads % as the start of its own tokens, so a path holding a space, a quote mark or # is written between double quotes.
 * A path holding a double quote or a backslash is left as it is: ssh then refuses it, and nothing is sent.
 */
export function sshPathValue(p: string): string {
  return /[\s'#]/.test(p) && !/["\\]/.test(p) ? `"${p}"` : p;
}

/**
 * The key file, as ssh takes it. ssh reads % in a key path as the start of its own tokens ("%h" became the server's name), and an
 * escaped %% given to -i is looked for as written and dropped. So a path holding % goes as the IdentityFile option, escaped, where
 * ssh reads it right.
 */
function sshKeyOption(keyFile: string): string[] {
  return keyFile.includes('%') ? ['-o', `IdentityFile=${sshPathValue(keyFile.replace(/%/g, '%%'))}`] : ['-i', keyFile];
}

export function sshOptions(t: SshTarget): string[] {
  // cov2 F3 (2026-11-28), the second line after loadState: a user or address that is not plain is never handed to ssh, and `--` ends
  // the options, so the destination can never be read as one.
  const user = t.user ?? BACKUP_USER;
  if (!okUser(user) || !okIp(t.ip)) throw new Error('The server\'s user or address is not a plain user name and IP address. Nothing was sent.');
  return [
    ...sshKeyOption(t.keyFile), '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none', '-o', 'BatchMode=yes',
    '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${sshPathValue(t.knownHostsFile.replace(/%/g, '%%'))}`, '-o', 'GlobalKnownHostsFile=/dev/null',
    '-o', 'HostKeyAlgorithms=ssh-ed25519', '-o', 'PasswordAuthentication=no', '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no',
    '-o', 'ControlMaster=no', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15', '-o', 'LogLevel=ERROR',
    '--', `${user}@${t.ip}`,
  ];
}

export function sshTransport(t: SshTarget, run: Run = spawnRun): Transport {
  const sh = async (command: string, input?: Uint8Array): Promise<RunResult> => {
    const r = await run('ssh', [...sshOptions(t), command], input);
    if (r.code !== 0) {
      const why = /host key verification failed|REMOTE HOST IDENTIFICATION/i.test(r.stderr) ? 'The server showed a different host key than the one it was made with. Nothing was sent.'
        : /permission denied/i.test(r.stderr) ? 'The server did not accept this Mac\'s key.'
        : /timed out|refused|unreachable|No route/i.test(r.stderr) ? 'The server did not answer.'
        : 'The server\'s command failed.';
      throw new Error(why);
    }
    return r;
  };
  const f = (n: string): string => { if (!okName(n)) throw new Error('That is not a backup file name.'); return `${BACKUP_DIR}/${n}`; };
  return {
    async hostKey() {
      if (!okIp(t.ip)) throw new Error('The server\'s address is not an IP address. Nothing was sent.');
      const r = await run('ssh-keyscan', ['-t', 'ed25519', '-T', '10', '--', t.ip]);
      const line = r.stdout.toString('utf8').split('\n').find(l => !l.startsWith('#') && l.includes(' ssh-ed25519 '));
      if (!line) throw new Error('The server did not show a host key.');
      const [, type, key] = line.trim().split(/\s+/);
      return `${type} ${key}`;
    },
    async upload(name, data) { await sh(`umask 077; cat > ${f(name)}`, data); },
    async sha256(name) {
      const m = /^([0-9a-f]{64})\b/.exec((await sh(`sha256sum ${f(name)}`)).stdout.toString('utf8'));
      if (!m) throw new Error('The server did not give a checksum.');
      return m[1];
    },
    async rename(from, to) { await sh(`[ ! -e ${f(to)} ] && mv ${f(from)} ${f(to)}`); },
    async remove(name) { await sh(`rm -f ${f(name)}`); },
    async list() {
      const out = (await sh(`cd ${BACKUP_DIR} && stat -c '%n %s' -- shrugbit-backup-*.sbv 2>/dev/null; true`)).stdout.toString('utf8');
      const files: RemoteFile[] = [];
      for (const l of out.split('\n')) { const m = /^(\S+) (\d+)$/.exec(l.trim()); if (m && BACKUP_NAME.test(m[1])) files.push({ name: m[1], bytes: Number(m[2]) }); }
      return files.sort((a, b) => (a.name < b.name ? -1 : 1));
    },
    async download(name) { return new Uint8Array((await sh(`cat ${f(name)}`)).stdout); },
  };
}
