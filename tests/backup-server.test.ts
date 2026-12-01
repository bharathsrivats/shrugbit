// `shrugbit backup-server` (2026-11-20, docs/DECISIONS.md D-BYO): a sealed copy of the backups on a small server the person rents with
// their own Hetzner token. NEVER calls the real Hetzner API or makes a real server (that spends money and needs a yes from whoever pays):
// a fake API on loopback stands in for Hetzner and an in-memory Transport stands in for SSH. Process cells run the real command line
// against the fake API only.
//
// Matrix (cells in this file): connect {happy, wrong name, empty answer, bad token shape, 401, API error echoing the token, create fails,
// SSH shows the plain image's key first, SSH never shows the pinned key} x token {argv, env, files, logs, memory zeroed, redirect, base
// address}; push {sealed, plaintext of 5 kinds, tampered upload, host key changed, duplicate, no server}; list; restore {happy end to end
// through the real restore, server file changed, download corrupted, unknown name, existing output}; forget {happy, wrong name, API
// error, already gone}; cloud-init; ssh arguments; rule 6 (static); backups never carry the key.
// Not covered here: a real `ssh` against a real sshd, and the real Hetzner API's exact answers (see the report).
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { PassThrough } from 'node:stream';
import YAML from 'yaml';
import { runBackupServer, sshKeygen, looksSealed, type Deps } from '../src/backup-server/command.js';
import { Hetzner, checkBase } from '../src/backup-server/hetzner.js';
import { buildCloudInit } from '../src/backup-server/cloud-init.js';
import { sshOptions, sshTransport, type Run } from '../src/backup-server/transport.js';
import { terminalInput } from '../src/backup-server/input.js';
import { loadState, paths } from '../src/backup-server/store.js';
import { checkArgs, precheck, COMMANDS } from '../src/cli-args.js';
import { sealPayload } from '../src/vault/seal.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { addItem } from '../src/context/vault.js';
import { startFakeHetzner, FAKE_ROOT_PASSWORD, type FakeHetzner } from './helpers/fake-hetzner.js';
import { FakeServer, fakeKeygen, scriptedInput } from './helpers/fake-ssh.js';

const REPO = path.resolve(__dirname, '..');
const TOKEN = 'hcloud_TESTTOKEN_a1B2c3D4e5F6g7H8i9J0a1B2c3D4e5F6g7H8i9J0';
const PASS = 'a long backup passphrase for tests';
const FAST = { t: 1, m: 8192, p: 1 };
const dirs: string[] = [];
const apis: FakeHetzner[] = [];
afterEach(async () => {
  for (const a of apis.splice(0)) await a.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const tmp = (p = 'shrugbit-byo-') => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };

interface Rig { api: FakeHetzner; home: string; out: string[]; server: () => FakeServer; deps: (input: ReturnType<typeof scriptedInput>, extra?: Partial<Deps>) => Deps; restored: Uint8Array[]; shows?: (hostKey: string) => string[] }
async function rig(opts: { shows?: (hostKey: string) => string[] } = {}): Promise<Rig> {
  const api = await startFakeHetzner(TOKEN); apis.push(api);
  const home = tmp();
  const out: string[] = [];
  let server: FakeServer | null = null;
  const restored: Uint8Array[] = [];
  return {
    api, home, out, restored, server: () => server!,
    deps: (input, extra = {}) => ({
      home, input, out: l => out.push(l), apiBase: api.url, keygen: fakeKeygen, sleep: async () => {}, now: () => new Date('2026-11-20T10:00:00Z'), randomHex: () => 'ab12',
      waits: { serverSteps: 3, sshSteps: 3, stepMs: 0 },
      makeTransport: s => { if (!server) { server = new FakeServer(s.hostKey); if (opts.shows) server.shows = opts.shows(s.hostKey); } return server; },
      restoreFlow: async blob => { restored.push(blob); },
      ...extra,
    }),
  };
}
const NAME = 'shrugbit-vault-ab12';
const token = () => Buffer.from(TOKEN);
async function connected(r: Rig) {
  await runBackupServer(['connect'], r.deps(scriptedInput([token()], [NAME])));
  r.api.seen.length = 0;
  r.out.length = 0;
}
const failure = async (p: Promise<unknown>): Promise<string> => { try { await p; } catch (e) { return (e as Error).message; } throw new Error('expected a failure'); };
const walk = (d: string): string[] => fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]) : [];
/** Every byte under a folder as text, so a secret hiding anywhere is found. */
const everything = (d: string): string => walk(d).map(f => `${f}\n${fs.readFileSync(f).toString('latin1')}`).join('\n');
const BACKUP_FILE = 'shrugbit-backup-2026-11-20T09-00-00Z.sbv';
function sealedFile(dir: string, marker = 'PLAINTEXT-MARKER-4471', name = BACKUP_FILE): { file: string; bytes: Uint8Array } {
  const bytes = sealPayload({ version: 2, note: `${marker} `.repeat(400) }, PASS, FAST);
  const file = path.join(dir, name);
  fs.writeFileSync(file, bytes);
  return { file, bytes };
}
const contains = (hay: Uint8Array, needle: string) => Buffer.from(hay).includes(Buffer.from(needle));

describe('connect', () => {
  it('rents the cheapest server the API says it can create, shows the price from the API, and keeps only what it must', async () => {
    const r = await rig();
    const tok = token();
    await runBackupServer(['connect'], r.deps(scriptedInput([tok], [NAME])));
    const text = r.out.join('\n');
    // The cheapest creatable type: cx22 in nbg1 (not the deprecated cx11, not cax11 which is available nowhere, not hel1 which is dearer).
    expect(text).toContain('server cx22: 2 cores, 4 GB memory, 40 GB disk, in nbg1   3.79');
    expect(text).toContain('public IPv4 address                                      0.50');
    expect(text).toContain('total                                                    4.29');
    expect(text).toContain('Price from Hetzner\'s API: 4.29 EUR a month');
    expect(text).toContain('phone mode needs this Mac on');
    const post = r.api.seen.find(s => s.method === 'POST' && s.path === '/servers')!;
    expect(post.body.server_type).toBe('cx22');
    expect(post.body.location).toBe('nbg1');
    expect(post.body.ssh_keys).toHaveLength(1);
    // The server is told to be a locked-down backup box and nothing else.
    const init = YAML.parse(post.body.user_data);
    expect(init.ssh_pwauth).toBe(false);
    expect(init.runcmd.map((c: string[]) => c.join(' '))).toContain('ufw limit 22/tcp');
    expect(post.body.user_data).not.toMatch(/\b(80|443|8080|3456|3457)\/tcp|docker|caddy|ollama|shrugbit-setup|SHRUGBIT_/i);
    // What is kept on this Mac.
    const p = paths(r.home);
    expect(fs.statSync(p.key).mode & 0o777).toBe(0o600);
    expect(fs.statSync(p.dir).mode & 0o777).toBe(0o700);
    const st = loadState(r.home)!;
    expect(st).toMatchObject({ name: NAME, serverId: expect.any(Number), ip: '203.0.113.10', monthlyServer: 3.79, monthlyIpv4: 0.5, currency: 'EUR' });
    expect(init.ssh_keys.ed25519_public.trim().split(' ').slice(0, 2).join(' ')).toBe(st.hostKey);
    // The server's private host key is in the order sent to Hetzner but is not kept here.
    expect(everything(p.dir)).not.toContain('BEGIN OPENSSH PRIVATE KEY-----\n' + init.ssh_keys.ed25519_private.split('\n')[1]);
    expect(fs.readFileSync(p.key, 'utf8')).toContain('BEGIN OPENSSH PRIVATE KEY');
    expect(init.users[0].ssh_authorized_keys[0]).toBe(fs.readFileSync(p.pub, 'utf8').trim());
    // Every request carried the token the person typed, and the typed bytes are zeroed afterwards.
    expect(r.api.seen.every(s => s.auth === `Bearer ${TOKEN}`)).toBe(true);
    expect(tok.every(b => b === 0)).toBe(true);
  });

  it('creates nothing, and writes nothing, unless the server name is typed back (wrong name, empty answer, the price line without the name)', async () => {
    for (const typed of ['shrugbit-vault-zzzz', '', 'yes', 'y', ` ${NAME}x`]) {
      const r = await rig();
      const tok = token();
      const msg = await failure(runBackupServer(['connect'], r.deps(scriptedInput([tok], [typed]))));
      expect(msg, typed).toContain('Nothing was created');
      expect(r.api.posts(), typed).toEqual([]);
      expect(r.api.servers.size).toBe(0);
      expect(fs.existsSync(paths(r.home).key), typed).toBe(false);
      expect(loadState(r.home)).toBeNull();
      expect(tok.every(b => b === 0), typed).toBe(true);
    }
  });

  it('a token of the wrong shape never reaches the API and is cleared', async () => {
    for (const bad of ['', 'short', 'has a space in it and is otherwise long enough to pass', 'x'.repeat(300), 'tok\u0001en-with-control-characters-0000000000']) {
      const r = await rig();
      const tok = Buffer.from(bad);
      const msg = await failure(runBackupServer(['connect'], r.deps(scriptedInput([tok], [NAME]))));
      expect(msg).toContain('does not look like a Hetzner Cloud API token');
      expect(r.api.seen).toEqual([]);
      expect(tok.every(b => b === 0)).toBe(true);
    }
  });

  it('a token Hetzner refuses gives one plain sentence and changes nothing', async () => {
    const r = await rig();
    const wrong = Buffer.from('hcloud_WRONGTOKEN_a1B2c3D4e5F6g7H8i9J0a1B2c3D4e5F6g7H8i9J0');
    const msg = await failure(runBackupServer(['connect'], r.deps(scriptedInput([wrong], [NAME]))));
    expect(msg).toContain('did not accept the token');
    expect(r.api.posts()).toEqual([]);
    expect(wrong.every(b => b === 0)).toBe(true);
  });

  it('an API error that quotes the token is shown with the token cut out', async () => {
    const r = await rig();
    r.api.failNext = { match: /GET \/pricing/, status: 500, message: `internal error for ${TOKEN} please retry` };
    const msg = await failure(runBackupServer(['connect'], r.deps(scriptedInput([token()], [NAME]))));
    expect(msg).toContain('Hetzner refused');
    expect(msg).not.toContain(TOKEN);
    expect(msg).toContain('[token]');
  });

  it('if the server cannot be created, nothing stays on this Mac and the public key is removed at Hetzner', async () => {
    const r = await rig();
    r.api.failNext = { match: /POST \/servers/, status: 422, message: 'resource limit exceeded' };
    const msg = await failure(runBackupServer(['connect'], r.deps(scriptedInput([token()], [NAME]))));
    expect(msg).toContain('resource limit exceeded');
    expect(msg).toContain(NAME);
    expect(r.api.keys.size).toBe(0);
    expect(fs.existsSync(paths(r.home).key)).toBe(false);
    expect(loadState(r.home)).toBeNull();
  });

  it('waits out the plain image\'s own key (before first start finishes) and trusts only the key the Mac made', async () => {
    const r = await rig({ shows: k => ['ssh-ed25519 AAAAPLAINIMAGEKEYNOTOURS', 'ssh-ed25519 AAAAPLAINIMAGEKEYNOTOURS', k] });
    await runBackupServer(['connect'], r.deps(scriptedInput([token()], [NAME])));
    expect(r.out.join('\n')).toContain('Connected: shrugbit-vault-ab12');
  });

  it('a server that never shows the key it was made with is not trusted, is kept, and is named so it can be deleted', async () => {
    const r = await rig({ shows: () => ['ssh-ed25519 AAAAIMPOSTORKEY'] });
    const msg = await failure(runBackupServer(['connect'], r.deps(scriptedInput([token()], [NAME]))));
    expect(msg).toContain('never showed the host key it was made with');
    expect(r.out.join('\n')).toContain('exists and is billed until it is deleted');
    expect(r.out.join('\n')).toContain('shrugbit backup-server forget');
    expect(loadState(r.home)?.name).toBe(NAME); // saved before waiting, so forget can find it
    expect(r.api.servers.size).toBe(1);
  });

  it('refuses a second connect while one server is connected, before asking for a token', async () => {
    const r = await rig();
    await connected(r);
    const input = scriptedInput([token()], [NAME]);
    expect(await failure(runBackupServer(['connect'], r.deps(input)))).toContain('already connected');
    expect(input.prompts).toEqual([]);
    expect(r.api.seen).toEqual([]);
  });
});

describe('the token', () => {
  it('is never an argument: --token, a token-shaped word, an equals form (the check runs before anything starts)', () => {
    for (const bad of [['--token', TOKEN], [`--token=${TOKEN}`], ['--api-token', 'x'], ['--hcloud-token=abc'], [TOKEN], ['push', TOKEN], ['--password', 'x']]) {
      expect(() => checkArgs(['backup-server', 'connect', ...bad]), bad.join(' ')).toThrow(/never taken as an argument/);
      expect(precheck(['backup-server', 'connect', ...bad])).toMatchObject({ kind: 'print', code: 1 });
    }
    expect(() => checkArgs(['backup-server', 'push', 'shrugbit-backup-2026-11-20T09-00-00Z.sbv'])).not.toThrow();
    expect(() => checkArgs(['backup-server', 'connect', '--location', 'nbg1'])).not.toThrow();
    expect(COMMANDS.map(c => c.name)).toContain('backup-server');
  });

  it('is not read from the environment: the only token used is the one typed', async () => {
    const r = await rig();
    process.env.HCLOUD_TOKEN = 'hcloud_FROMENVIRONMENT_0123456789012345678901234567890123';
    process.env.SHRUGBIT_HETZNER_TOKEN = 'hcloud_FROMENVIRONMENT_0123456789012345678901234567890123';
    try {
      await runBackupServer(['connect'], r.deps(scriptedInput([token()], [NAME])));
    } finally { delete process.env.HCLOUD_TOKEN; delete process.env.SHRUGBIT_HETZNER_TOKEN; }
    expect(r.api.seen.length).toBeGreaterThan(5);
    expect(r.api.seen.every(s => s.auth === `Bearer ${TOKEN}`)).toBe(true);
  });

  it('is in no file on this Mac and no line the command printed, after connect, push, list, restore and forget; the root password Hetzner returns is not kept either', async () => {
    const r = await rig();
    await runBackupServer(['connect'], r.deps(scriptedInput([token()], [NAME])));
    const { file } = sealedFile(tmp());
    await runBackupServer(['push', file], r.deps(scriptedInput([], [])));
    await runBackupServer(['list'], r.deps(scriptedInput([], [])));
    await runBackupServer(['restore', BACKUP_FILE, '--out', path.join(tmp(), 'copy.sbv')], r.deps(scriptedInput([], [])));
    const during = everything(r.home);
    for (const secret of [TOKEN, FAKE_ROOT_PASSWORD, 'FROMENVIRONMENT']) { expect(during).not.toContain(secret); expect(r.out.join('\n')).not.toContain(secret); }
    await runBackupServer(['forget'], r.deps(scriptedInput([token()], [NAME])));
    for (const secret of [TOKEN, FAKE_ROOT_PASSWORD]) { expect(everything(r.home)).not.toContain(secret); expect(r.out.join('\n')).not.toContain(secret); }
    expect(fs.existsSync(paths(r.home).dir)).toBe(false);
  });

  it('may only be sent to Hetzner (or this computer, for the fake): any other address is refused before a byte is sent, and a redirect is never followed', async () => {
    expect(() => checkBase('https://api.hetzner.cloud.evil.example/v1')).toThrow(/only be sent to Hetzner/);
    expect(() => checkBase('https://evil.example/v1')).toThrow(/only be sent to Hetzner/);
    expect(() => checkBase('http://api.hetzner.cloud/v1')).toThrow();
    expect(() => checkBase('http://127.0.0.1.evil.example:80')).toThrow();
    expect(checkBase('https://api.hetzner.cloud/v1')).toBe('https://api.hetzner.cloud/v1');
    expect(checkBase('http://127.0.0.1:5555')).toBe('http://127.0.0.1:5555');
    const other = await startFakeHetzner(TOKEN); apis.push(other);
    const r = await rig();
    r.api.redirectTo = `${other.url}/pricing`;
    await expect(new Hetzner(token(), { baseUrl: r.api.url }).currency()).rejects.toThrow(/Could not reach Hetzner/);
    expect(other.seen).toEqual([]); // the header never went to the address it was redirected to
  });

  it('a cleared token cannot be used again', async () => {
    const r = await rig();
    const t = token();
    const api = new Hetzner(t, { baseUrl: r.api.url });
    t.fill(0);
    await expect(api.currency()).rejects.toThrow(/already cleared/);
    expect(r.api.seen).toEqual([]);
  });
});

describe('push', () => {
  it('sends the sealed file as it is, verifies the copy by hash, and the server never sees plaintext or the passphrase', async () => {
    const r = await rig(); await connected(r);
    const { file, bytes } = sealedFile(tmp());
    const before = fs.readFileSync(file);
    await runBackupServer(['push', file], r.deps(scriptedInput([], [])));
    const s = r.server();
    expect(s.uploaded).toHaveLength(1);
    expect(Buffer.from(s.uploaded[0]).equals(Buffer.from(bytes))).toBe(true);
    for (const u of s.uploaded) { expect(contains(u, 'PLAINTEXT-MARKER-4471')).toBe(false); expect(contains(u, PASS)).toBe(false); }
    expect(r.api.seen).toEqual([]); // push never calls the Hetzner API (and never has a token)
    expect([...s.files.keys()]).toEqual([BACKUP_FILE]);
    expect(s.calls.filter(c => c.startsWith('sha256')).length).toBe(2); // once on the partial file, once after the final step
    expect(r.out.join('\n')).toMatch(/checksum matches this Mac's: [0-9a-f]{64}/);
    expect(fs.readFileSync(file).equals(before)).toBe(true);
    expect(fs.readFileSync(paths(r.home).ledger, 'utf8')).toContain(BACKUP_FILE);
  });

  it('refuses anything that is not a sealed backup before a byte leaves: text, JSON, zip, an SBV1 label on plain text, an empty file', async () => {
    const r = await rig(); await connected(r);
    const dir = tmp();
    const cases: Record<string, Buffer> = {
      'notes.txt': Buffer.from('my private notes about the landlord '.repeat(30)),
      'export.json': Buffer.from(JSON.stringify({ notes: ['PLAINTEXT-MARKER-4471'.repeat(50)] })),
      'photos.zip': Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(900, 0x41)]),
      'fake.sbv': Buffer.concat([Buffer.from('SBV1'), Buffer.alloc(46), Buffer.from('PLAINTEXT-MARKER-4471 plain words only '.repeat(40))]),
      'empty.sbv': Buffer.alloc(0),
    };
    for (const [n, b] of Object.entries(cases)) {
      fs.writeFileSync(path.join(dir, n), b);
      expect(await failure(runBackupServer(['push', path.join(dir, n)], r.deps(scriptedInput([], [])))), n).toContain('not a sealed Shrugbit backup');
    }
    expect(r.server().uploaded).toEqual([]);
    expect(r.server().calls.filter(c => c.startsWith('upload'))).toEqual([]);
    expect(looksSealed(cases['fake.sbv'])).toBe(false);
  });

  it('a copy that arrives changed is refused, the partial file is removed from the server, nothing is recorded, and the local file is untouched', async () => {
    const r = await rig(); await connected(r);
    const { file } = sealedFile(tmp());
    const before = fs.readFileSync(file);
    r.server().corruptUploads = true;
    const msg = await failure(runBackupServer(['push', file], r.deps(scriptedInput([], []))));
    expect(msg).toContain('does not match the file here');
    expect(r.server().files.size).toBe(0);
    expect(r.server().calls.some(c => c.startsWith('rename'))).toBe(false);
    expect(fs.existsSync(paths(r.home).ledger)).toBe(false);
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  });

  it('a changed host key is refused before anything is sent, for push, list and restore, and nothing is deleted', async () => {
    const r = await rig(); await connected(r);
    const { file } = sealedFile(tmp());
    r.server().shows = ['ssh-ed25519 AAAAADIFFERENTKEYNOTTHEPINNEDONE'];
    for (const args of [['push', file], ['list'], ['restore', BACKUP_FILE]]) {
      const msg = await failure(runBackupServer(args, r.deps(scriptedInput([], []))));
      expect(msg, args[0]).toContain('different host key');
    }
    expect(r.server().calls.filter(c => c !== 'hostKey')).toEqual([]); // not a single other call: no upload, no list, no download
    expect(r.server().uploaded).toEqual([]);
    expect(loadState(r.home)).not.toBeNull();
    expect(fs.existsSync(paths(r.home).key)).toBe(true);
  });

  it('a name already on the server is never replaced; a file with another name gets a dated one', async () => {
    const r = await rig(); await connected(r);
    const { file } = sealedFile(tmp());
    await runBackupServer(['push', file], r.deps(scriptedInput([], [])));
    expect(await failure(runBackupServer(['push', file], r.deps(scriptedInput([], []))))).toContain('never replaced');
    const other = sealedFile(tmp(), 'M2', 'my-backup.sbv');
    await runBackupServer(['push', other.file], r.deps(scriptedInput([], [])));
    expect([...r.server().files.keys()].sort()).toEqual([BACKUP_FILE, 'shrugbit-backup-2026-11-20T10-00-00Z.sbv']);
  });

  it('with no server connected, or no file, or a missing file: one plain sentence and nothing sent', async () => {
    const r = await rig();
    const { file } = sealedFile(tmp());
    expect(await failure(runBackupServer(['push', file], r.deps(scriptedInput([], []))))).toContain('No backup server is connected');
    expect(await failure(runBackupServer(['push'], r.deps(scriptedInput([], []))))).toContain('Which file?');
    expect(await failure(runBackupServer(['push', '/nonexistent/x.sbv'], r.deps(scriptedInput([], []))))).toContain('Nothing was sent');
  });
});

describe('list and restore', () => {
  it('list names what the server holds and whether this Mac recorded its checksum', async () => {
    const r = await rig(); await connected(r);
    const { file } = sealedFile(tmp());
    await runBackupServer(['push', file], r.deps(scriptedInput([], [])));
    r.server().files.set('shrugbit-backup-2026-01-01T00-00-00Z.sbv', new Uint8Array(10));
    r.out.length = 0;
    await runBackupServer(['list'], r.deps(scriptedInput([], [])));
    const text = r.out.join('\n');
    expect(text).toContain('holds 2 sealed backup(s)');
    expect(text).toMatch(new RegExp(`${BACKUP_FILE}.*sent from this Mac, checksum recorded`));
    expect(text).toMatch(/2026-01-01T00-00-00Z\.sbv.*not sent from this Mac/);
  });

  it('restore end to end: a real backup of a real vault, pushed, brought back, checked by hash, and opened on this Mac by the real restore', async () => {
    const r = await rig(); await connected(r);
    const vault = tmp('shrugbit-byo-vault-');
    addItem({ kind: 'note', text: 'The spare key is under the blue pot.', share: 'personal' }, vault);
    const { blob } = makeBackup(vault, PASS, { kdf: FAST });
    const file = path.join(tmp(), BACKUP_FILE); fs.writeFileSync(file, blob);
    await runBackupServer(['push', file], r.deps(scriptedInput([], [])));
    const into = path.join(tmp(), 'restored');
    let passphraseSeenByNetwork = false;
    await runBackupServer(['restore', BACKUP_FILE, '--to', into], r.deps(scriptedInput([], []), { restoreFlow: async (b, to) => { restoreBackup(b, PASS, to); } }));
    for (const u of r.server().uploaded) if (contains(u, PASS)) passphraseSeenByNetwork = true;
    expect(passphraseSeenByNetwork).toBe(false);
    expect(r.api.seen).toEqual([]);
    expect(fs.readdirSync(path.join(into, 'context')).length).toBeGreaterThan(0);
    expect(r.out.join('\n')).toContain('Checksum matches what this Mac recorded');
    expect(fs.existsSync(path.join(process.cwd(), BACKUP_FILE))).toBe(false); // with --to alone, no sealed copy is left lying around
  });

  it('restore refuses a server file that is not the one that was sent (changed after the push), and one corrupted on the way down; nothing is opened or saved', async () => {
    const r = await rig(); await connected(r);
    const { file } = sealedFile(tmp());
    await runBackupServer(['push', file], r.deps(scriptedInput([], [])));
    const out = path.join(tmp(), 'copy.sbv');
    // 1. changed on the server after the push
    const changed = new Uint8Array(r.server().files.get(BACKUP_FILE)!); changed[changed.length - 1] ^= 1;
    r.server().files.set(BACKUP_FILE, changed);
    const m1 = await failure(runBackupServer(['restore', BACKUP_FILE, '--out', out, '--to', path.join(tmp(), 'x')], r.deps(scriptedInput([], []))));
    expect(m1).toContain('is not the file this Mac sent');
    // 2. corrupted in the download
    r.server().files.set(BACKUP_FILE, new Uint8Array(fs.readFileSync(file)));
    r.server().corruptDownloads = true;
    const m2 = await failure(runBackupServer(['restore', BACKUP_FILE, '--out', out], r.deps(scriptedInput([], []))));
    expect(m2).toContain('does not match the checksum the server gave');
    expect(r.restored).toEqual([]);
    expect(fs.existsSync(out)).toBe(false);
    expect(fs.readFileSync(file).length).toBeGreaterThan(0); // the local file is untouched
  });

  it('restore: an unknown or badly written name, an existing output file, and a server file that is not sealed, are each one plain sentence', async () => {
    const r = await rig(); await connected(r);
    const { file } = sealedFile(tmp());
    await runBackupServer(['push', file], r.deps(scriptedInput([], [])));
    expect(await failure(runBackupServer(['restore', '../../etc/passwd'], r.deps(scriptedInput([], []))))).toContain('Which backup?');
    expect(await failure(runBackupServer(['restore', 'shrugbit-backup-2020-01-01T00-00-00Z.sbv'], r.deps(scriptedInput([], []))))).toContain('does not hold');
    const out = path.join(tmp(), 'copy.sbv'); fs.writeFileSync(out, 'mine');
    expect(await failure(runBackupServer(['restore', BACKUP_FILE, '--out', out], r.deps(scriptedInput([], []))))).toContain('already exists');
    expect(fs.readFileSync(out, 'utf8')).toBe('mine');
    r.server().files.set('shrugbit-backup-2020-02-02T00-00-00Z.sbv', new Uint8Array(Buffer.from('plain text planted on the server '.repeat(40))));
    expect(await failure(runBackupServer(['restore', 'shrugbit-backup-2020-02-02T00-00-00Z.sbv', '--out', path.join(tmp(), 'z')], r.deps(scriptedInput([], []))))).toContain('not a sealed Shrugbit backup');
  });
});

describe('forget', () => {
  it('deletes the server and its key through the API after the name is typed back, then removes this Mac\'s key and records; the token is cleared', async () => {
    const r = await rig(); await connected(r);
    const tok = token();
    await runBackupServer(['forget'], r.deps(scriptedInput([tok], [NAME])));
    expect(r.api.servers.size).toBe(0);
    expect(r.api.keys.size).toBe(0);
    expect(r.api.seen.map(s => `${s.method} ${s.path.replace(/\d+/, 'N')}`)).toEqual(['DELETE /servers/N', 'DELETE /ssh_keys/N']);
    expect(fs.existsSync(paths(r.home).dir)).toBe(false);
    expect(tok.every(b => b === 0)).toBe(true);
  });

  it('without the typed name nothing is deleted anywhere', async () => {
    for (const typed of ['', 'wrong', `${NAME} `.slice(0, -1) + 'x']) {
      const r = await rig(); await connected(r);
      const tok = token();
      expect(await failure(runBackupServer(['forget'], r.deps(scriptedInput([tok], [typed]))))).toContain('Nothing was deleted');
      expect(r.api.posts()).toEqual([]);
      expect(r.api.servers.size).toBe(1);
      expect(loadState(r.home)).not.toBeNull();
      expect(tok.every(b => b === 0)).toBe(true);
    }
  });

  it('an API error leaves this Mac\'s key and records in place (nothing is deleted locally), and says how to finish', async () => {
    const r = await rig(); await connected(r);
    r.api.failNext = { match: /DELETE \/servers/, status: 500, message: 'try later' };
    const msg = await failure(runBackupServer(['forget'], r.deps(scriptedInput([token()], [NAME]))));
    expect(msg).toContain('Hetzner refused');
    expect(r.out.join('\n')).toContain('Nothing was deleted on this Mac');
    expect(fs.existsSync(paths(r.home).key)).toBe(true);
    expect(loadState(r.home)?.name).toBe(NAME);
    expect(r.api.servers.size).toBe(1);
  });

  it('a server that is already gone at Hetzner (404) does not block finishing the job', async () => {
    const r = await rig(); await connected(r);
    r.api.servers.clear();
    await runBackupServer(['forget'], r.deps(scriptedInput([token()], [NAME])));
    expect(fs.existsSync(paths(r.home).dir)).toBe(false);
  });

  it('with no server connected it asks for no token', async () => {
    const r = await rig();
    const input = scriptedInput([token()], [NAME]);
    expect(await failure(runBackupServer(['forget'], r.deps(input)))).toContain('No backup server is connected');
    expect(input.prompts).toEqual([]);
  });
});

describe('what the server is told to be', () => {
  const keys = { authorizedKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAuthorizedKeyForTests me', hostPublic: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHostKeyForTests h', hostPrivate: '-----BEGIN OPENSSH PRIVATE KEY-----\nQUJDREVGR0g=\nSUpLTE1OT1A=\n-----END OPENSSH PRIVATE KEY-----\n' };
  it('is SSH only, keys only, rate limited, one user with no password, and no Shrugbit, web server or other open port', () => {
    const y = YAML.parse(buildCloudInit(keys));
    expect(y.users).toHaveLength(1);
    expect(y.users[0]).toMatchObject({ name: 'shrugbit-backup', lock_passwd: true });
    expect(y.users[0].sudo).toBeUndefined();
    expect(y.disable_root).toBe(true);
    expect(y.ssh_pwauth).toBe(false);
    expect(y.ssh_keys.ed25519_private).toContain('BEGIN OPENSSH PRIVATE KEY');
    expect(y.ssh_keys.ed25519_public).toBe(keys.hostPublic);
    const sshd: string = y.write_files[0].content;
    for (const line of ['PasswordAuthentication no', 'KbdInteractiveAuthentication no', 'PermitRootLogin no', 'AllowUsers shrugbit-backup', 'AllowTcpForwarding no', 'MaxAuthTries 3']) expect(sshd).toContain(line);
    const cmds = y.runcmd.map((c: string[]) => c.join(' '));
    expect(cmds).toEqual(expect.arrayContaining(['ufw default deny incoming', 'ufw limit 22/tcp', 'ufw --force enable']));
    expect(cmds.filter((c: string) => /^ufw allow/.test(c))).toEqual([]);
    expect(y.packages).toBeUndefined(); // nothing is installed: no network fetch at first start but the system's own
    const all = JSON.stringify(y);
    expect(all).not.toMatch(/docker|caddy|ollama|443|\b80\b|shrugbit-setup|release\.env|github/i);
  });
  it('refuses a key that is not ed25519 or not one line, and a host key that is not an OpenSSH private key', () => {
    expect(() => buildCloudInit({ ...keys, authorizedKey: 'ssh-rsa AAAAB3NzaC1yc2E me' })).toThrow();
    expect(() => buildCloudInit({ ...keys, authorizedKey: `${keys.authorizedKey}\nssh-ed25519 AAAAevil` })).toThrow();
    expect(() => buildCloudInit({ ...keys, hostPrivate: 'not a key' })).toThrow();
  });
  it('the real key maker makes keys that fit it, and leaves no private key behind', async () => {
    if (spawnSync('ssh-keygen', ['-?']).error) return; // no ssh-keygen here: reported as not covered
    const dir = tmp();
    const k = await sshKeygen(dir, 'test');
    expect(() => buildCloudInit({ authorizedKey: k.publicKey, hostPrivate: k.privateKey, hostPublic: k.publicKey })).not.toThrow();
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});

describe('the SSH side', () => {
  it('uses one key, checks the host key against a file holding only this server, and never an agent, a password or forwarding', () => {
    const o = sshOptions({ ip: '203.0.113.10', keyFile: '/h/id', knownHostsFile: '/h/known' });
    const joined = o.join(' ');
    for (const need of ['IdentitiesOnly=yes', 'IdentityAgent=none', 'BatchMode=yes', 'StrictHostKeyChecking=yes', 'UserKnownHostsFile=/h/known', 'GlobalKnownHostsFile=/dev/null', 'HostKeyAlgorithms=ssh-ed25519', 'PasswordAuthentication=no', 'ForwardAgent=no']) expect(joined).toContain(need);
    expect(joined).not.toMatch(/StrictHostKeyChecking=(no|accept-new)/);
    expect(o[o.length - 1]).toBe('shrugbit-backup@203.0.113.10');
  });
  it('sends fixed commands, only valid backup names, and the data on standard input', async () => {
    const calls: Array<{ cmd: string; args: string[]; input?: Uint8Array }> = [];
    const run: Run = async (cmd, args, input) => { calls.push({ cmd, args, input }); return { code: 0, stdout: Buffer.from(`${'a'.repeat(64)}  backups/x\n`), stderr: '' }; };
    const t = sshTransport({ ip: '203.0.113.10', keyFile: '/h/id', knownHostsFile: '/h/known' }, run);
    await t.upload('shrugbit-backup-2026-11-20T09-00-00Z.sbv.part', new Uint8Array([1, 2, 3]));
    expect(calls[0].args[calls[0].args.length - 1]).toBe('umask 077; cat > backups/shrugbit-backup-2026-11-20T09-00-00Z.sbv.part');
    expect([...calls[0].input!]).toEqual([1, 2, 3]);
    expect(await t.sha256('shrugbit-backup-2026-11-20T09-00-00Z.sbv')).toBe('a'.repeat(64));
    for (const bad of ['../x', 'x; rm -rf ~', 'shrugbit-backup-2026-11-20T09-00-00Z.sbv; id', '$(id).sbv', 'a b.sbv', '']) {
      await expect(t.upload(bad, new Uint8Array()), bad).rejects.toThrow('not a backup file name');
      await expect(t.download(bad), bad).rejects.toThrow('not a backup file name');
    }
    expect(calls.length).toBe(2);
  });
  it('says a refused host key in plain words (ssh itself, the second line of defence)', async () => {
    const run: Run = async () => ({ code: 255, stdout: Buffer.alloc(0), stderr: 'Host key verification failed.' });
    const t = sshTransport({ ip: '203.0.113.10', keyFile: '/h/id', knownHostsFile: '/h/known' }, run);
    await expect(t.list()).rejects.toThrow('different host key');
  });
});

describe('typing', () => {
  it('reads the token and the name from a pipe as bytes, one line each, and never prints the token', async () => {
    const stdin = new PassThrough(); const stdout = new PassThrough();
    (stdin as unknown as { isTTY: boolean }).isTTY = false;
    let shown = ''; stdout.on('data', d => { shown += d; });
    const input = terminalInput(stdin as unknown as NodeJS.ReadStream, stdout as unknown as NodeJS.WriteStream);
    const secret = input.secret('token: ');
    stdin.write(`${TOKEN}\r\n${NAME}\n`);
    const b = await secret;
    expect(b.toString()).toBe(TOKEN);
    expect(await input.line('name: ')).toBe(NAME);
    expect(shown).not.toContain(TOKEN);
  });
});

describe('rule 6 and the backup itself', () => {
  const src = (f: string) => fs.readFileSync(path.join(REPO, 'src', 'backup-server', f), 'utf8');
  const files = fs.readdirSync(path.join(REPO, 'src', 'backup-server')).filter(f => f.endsWith('.ts'));
  it('the only host named in the code is Hetzner\'s API; the environment is read for nothing but the home folder passed to ssh', () => {
    for (const f of files) {
      const hosts = [...src(f).matchAll(/https?:\/\/([A-Za-z0-9.-]+)/g)].map(m => m[1]).filter(h => !['127.0.0.1', 'localhost'].includes(h));
      expect(hosts.filter(h => h !== 'api.hetzner.cloud'), f).toEqual([]);
      const env = [...src(f).matchAll(/process\.env\.([A-Z_]+)/g)].map(m => m[1]);
      expect(env.filter(e => e !== 'HOME'), f).toEqual([]);
      expect(src(f), f).not.toMatch(/setInterval|node:cron|schedule/);
    }
  });
  // Changed 2026-11-21 by a decision of the maintainer, relayed by the project PM: app reads must work from the server when the Mac is off
  // (decision D-STANDBY-8 in docs/DECISIONS.md). Old expectation: only src/index.ts imports the backup-server code, and only inside the
  // backup-server command (nothing runs in the background, D-BYO4). New expectation: src/index.ts and the two standby files only; in
  // src/index.ts only inside the backup-server command, the standby command, and the part of `serve` that runs only when the person
  // typed `shrugbit standby on`; the standby files never reach the code that rents or deletes a server (hetzner.ts, command.ts). The
  // only background traffic this allows goes to the person's own server, and only with standby on. Reverting: remove standby
  // (src/standby/, its two blocks in src/index.ts) and put the old expectation back.
  it('nothing starts it: only the command line entry and standby import it, and in the entry only inside the backup-server and standby commands and the opt-in standby part of serve', () => {
    const importers: string[] = [];
    const walkSrc = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'backup-server') walkSrc(p); } else if (/\.ts$/.test(e.name) && /(import\(|from )['"][^'"]*backup-server\//.test(fs.readFileSync(p, 'utf8'))) importers.push(path.relative(REPO, p)); } };
    walkSrc(path.join(REPO, 'src'));
    expect(importers.sort()).toEqual(['src/index.ts', 'src/standby/command.ts', 'src/standby/sync.ts']);
    for (const f of ['src/standby/command.ts', 'src/standby/sync.ts']) {
      expect(fs.readFileSync(path.join(REPO, f), 'utf8'), f).not.toMatch(/backup-server\/(hetzner|command)\.js/);
    }
    const idx = fs.readFileSync(path.join(REPO, 'src', 'index.ts'), 'utf8');
    expect(idx).toMatch(/case 'backup-server': \{[\s\S]*?await import\('\.\/backup-server\/command\.js'\)/);
    const span = (from: string, to: string): [number, number] => { const a = idx.indexOf(from); const b = idx.indexOf(to, a); expect(a, from).toBeGreaterThan(-1); expect(b, to).toBeGreaterThan(a); return [a, b]; };
    const allowed = [
      span("case 'backup-server': {", "case 'standby': {"),
      span("case 'standby': {", "case 'standby-serve': {"),
      // serve no longer names the backup-server code at all (AUD21-20, 2026-11-21): its standby tick takes the wire from
      // standby/command.ts, and builds it only once standby was set up (tests/standby-tick-always.test.ts proves that behaviour).
    ];
    const uses = [...idx.matchAll(/backup-server\//g)].map(m => m.index!);
    const [serveA, serveB] = span("case 'serve': {", "case 'mcp': {");
    expect(idx.slice(serveA, serveB)).not.toMatch(/backup-server\//);
    expect(uses.length).toBeGreaterThan(0);
    for (const at of uses) expect(allowed.some(([a, b]) => at > a && at < b), `backup-server/ at offset ${at} of src/index.ts`).toBe(true);
    // The server side of standby (standby-serve) never touches the backup-server code.
    const [sa, sb] = span("case 'standby-serve': {", "case 'vault-init': {");
    expect(idx.slice(sa, sb)).not.toMatch(/backup-server\//);
  });
  it('a backup never carries the backup-server folder, so the key that opens the server is not inside a sealed copy', () => {
    const vault = tmp('shrugbit-byo-vault-');
    addItem({ kind: 'note', text: 'Remember the dentist on Friday.', share: 'personal' }, vault);
    fs.mkdirSync(path.join(vault, 'backup-server'), { mode: 0o700 });
    fs.writeFileSync(path.join(vault, 'backup-server', 'id_ed25519'), '-----BEGIN OPENSSH PRIVATE KEY-----\nSECRETKEYMARKER\n-----END OPENSSH PRIVATE KEY-----\n');
    fs.writeFileSync(path.join(vault, 'backup-server', 'state.json'), '{}');
    const { manifest } = makeBackup(vault, PASS, { kdf: FAST });
    expect(manifest.files.filter(f => f.path.startsWith('backup-server'))).toEqual([]);
    expect(manifest.unreadable.filter(f => f.startsWith('backup-server'))).toEqual([]);
    expect(manifest.files.length).toBeGreaterThan(0);
  });
});

describe('the real command line (against the fake API only)', () => {
  function run(args: string[], stdin: string, env: Record<string, string>) {
    const home = tmp(); const vault = tmp();
    return new Promise<{ out: string; err: string; code: number | null; vault: string; home: string }>(res => {
      const c = spawn(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), ...args], { cwd: REPO, env: { ...process.env, HOME: home, SHRUGBIT_HOME: vault, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
      let out = ''; let err = '';
      c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { err += d; });
      c.stdin.end(stdin);
      const t = setTimeout(() => c.kill('SIGKILL'), 60_000);
      c.on('exit', code => { clearTimeout(t); res({ out, err, code, vault, home }); });
    });
  }
  it('a token given as an argument is refused and not echoed; a wrong typed name creates nothing; a stray address for the API is refused', async () => {
    const api = await startFakeHetzner(TOKEN); apis.push(api);
    const a = await run(['backup-server', 'connect', '--token', TOKEN], '', { SHRUGBIT_HETZNER_API_TEST: api.url });
    expect(a.code).toBe(1);
    expect(a.err).toContain('never taken as an argument');
    expect(a.out + a.err).not.toContain(TOKEN);
    expect(api.seen).toEqual([]);

    const b = await run(['backup-server', 'connect'], `${TOKEN}\nnot-the-name\n`, { SHRUGBIT_HETZNER_API_TEST: api.url });
    expect(b.code).toBe(1);
    expect(b.err).toContain('Nothing was created');
    expect(b.out).toMatch(/total\s+4\.29/);
    expect(api.posts()).toEqual([]);
    expect(everything(b.vault) + everything(b.home)).not.toContain(TOKEN);
    expect(b.out + b.err).not.toContain(TOKEN);

    const c = await run(['backup-server', 'connect'], `${TOKEN}\nx\n`, { SHRUGBIT_HETZNER_API_TEST: 'https://evil.example/v1' });
    expect(c.code).toBe(1);
    expect(c.err).toContain('only be sent to Hetzner');
    const h = await run(['help'], '', {});
    expect(h.out).toContain('backup-server');
  }, 120_000);
});

// R4-TOLD-1 (2026-11-22): a push to the person's own backup server writes a chained entry in the log of what left (the kind, which
// server, the size; never the file's content or name), so no page says "nothing has left" after it; a vault that cannot be opened stops the push before a byte leaves.
describe('push is written in the record of what left (R4-TOLD-1)', () => {
  it('writes one chained own-server entry: kind backup, the server, the size; nothing of the file', async () => {
    const r = await rig(); await connected(r);
    const { file, bytes } = sealedFile(tmp());
    await runBackupServer(['push', file], r.deps(scriptedInput([], [])));
    expect(r.server().uploaded).toHaveLength(1); // the control: it was sent
    const { readChain } = await import('../src/sentinel/chain.js');
    const { sentinelPaths } = await import('../src/sentinel/state.js');
    const chain = readChain<Record<string, unknown>>(sentinelPaths(r.home).egress);
    expect(chain.ok).toBe(true);
    const own = chain.entries.filter(e => e.type === 'own-server');
    expect(own.map(e => e.data)).toEqual([{ kind: 'backup', items: 1, server: NAME, bytes: bytes.length }]);
    expect(JSON.stringify(chain.entries)).not.toMatch(/PLAINTEXT-MARKER|sbv/);
  });
  it('a vault that cannot be opened stops the push before anything is sent', async () => {
    const r = await rig(); await connected(r);
    const { file } = sealedFile(tmp());
    const msg = await failure(runBackupServer(['push', file], r.deps(scriptedInput([], []), { ensureOpen: async () => { throw new Error('That does not unlock this vault. Nothing was sent.'); } })));
    expect(msg).toContain('Nothing was sent');
    expect(r.server().uploaded ?? []).toHaveLength(0);
  });
});
