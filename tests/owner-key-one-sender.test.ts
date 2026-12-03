// The owner's browser key has one way out of this computer's own processes (referee of fe501a6, 2026-11-26). `panic`, `phone`,
// `selftest` and Guard each read the key and posted it to whatever port the run lock named; a lock left behind lets anything on this
// computer receive it. Now one helper sends it (src/secure/owner-call.ts), and only after the system says the process named in the
// lock is the one listening on that port. The first part fails on any new place in the source that handles the key; the second tests
// the proof itself. Made-up data only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type net from 'node:net';
import { spawn } from 'node:child_process';
import { ensureLocalKey } from '../src/secure/local-key.js';
import { listensOn, ownerAccess, ownerLink, ownerPost, ranBeforeLock, runningShrugbit } from '../src/secure/owner-call.js';
import { acquireServeLock } from '../src/serve-lock.js';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { createUiServer } from '../src/server.js';
import ts from 'typescript';

const SRC = path.join(import.meta.dirname, '..', 'src');
const files = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(d, e.name)) : /\.[cm]?[tj]sx?$/.test(e.name) ? [path.join(d, e.name)] : []);
/** A file's code with its comments gone, read by the TypeScript parser (a "//" inside a string is not a comment). */
const codeOf = (f: string) => ts.createPrinter({ removeComments: true }).printFile(ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true));
type Counts = Record<string, number>;
interface Scan { cookie: Counts; keyFileName: Counts; imports: Counts; readLocalKey: Counts; localCookieName: Counts; openLink: Counts; sharedPort: Counts }
const WHAT: Record<keyof Scan, RegExp> = {
  cookie: /cookie/gi, // any spelling: a header, a Headers .set or .append, an array pair, a helper's name
  keyFileName: /local-key(?!\.js)/gi, // the key file named directly
  imports: /(?:from\s*|import\s*\(\s*|require\s*\(\s*)['"][^'"]*local-key(?:\.[cm]?[jt]s)?['"]/g, // however it is then reached into
  readLocalKey: /\breadLocalKey\b/g,
  localCookieName: /\blocalCookieName\b/g,
  openLink: /\bopenLink\b/g,
  sharedPort: /reusePort|SO_REUSEPORT/gi,
};
function scan(dir: string): Scan {
  const out = Object.fromEntries(Object.keys(WHAT).map(k => [k, {} as Counts])) as unknown as Scan;
  for (const f of files(dir)) {
    const code = codeOf(f);
    for (const k of Object.keys(WHAT) as Array<keyof Scan>) { const n = code.match(WHAT[k])?.length ?? 0; if (n) out[k][path.relative(dir, f).split(path.sep).join('/')] = n; }
  }
  return out;
}

/** Every place in the source that touches the key or a cookie, with how often. A new use anywhere changes this, and is looked at.
 * Re-pinned 2026-11-28 for G4-1 (own host), each new mention read: local-key.ts cookie +2 and localCookieName +1 are `staleLocalCookie` (an empty
 * cookie, Max-Age=0, no key); readLocalKey +2 are reads of the file just written inside ensureLocalKey; server.ts cookie +6 are the import of
 * `staleLocalCookie`, its two uses (the plain-localhost open page and the key-less 401 page, both with no key) and the own host's one
 * Set-Cookie (the old 303's cookie, now on the 200 page). ui/risks.ts cookie 2 to 4 is the word in the RISKS paragraph about the own host (text only). The key is sent to no new place and logged nowhere. */
const PINNED: Scan = {'cookie':{'demo/persona.ts':1,'index.ts':3,'phone/public-entry.ts':5,'secure/local-key.ts':7,'secure/owner-call.ts':8,'secure/session.ts':15,'selftest.ts':9,'sentinel/detect.ts':6,'server.ts':40,'ui/layout.ts':5,'ui/risks.ts':4},'keyFileName':{'secure/local-key.ts':1,'secure/vault-fs.ts':2,'selftest.ts':1,'vault/backup.ts':2},'imports':{'demo/walkthrough.ts':1,'secure/owner-call.ts':1,'server.ts':1},'readLocalKey':{'secure/local-key.ts':5,'secure/owner-call.ts':3,'server.ts':2},'localCookieName':{'secure/local-key.ts':4,'secure/owner-call.ts':2},'openLink':{'demo/walkthrough.ts':2,'secure/local-key.ts':1,'secure/owner-call.ts':2,'server.ts':2},'sharedPort':{}};

describe('the owner key has one sender', () => {
  it('the source uses the key, its file and cookies only where listed here', () => {
    expect(scan(SRC)).toEqual(PINNED);
  });
  it('the cookie that carries the key is named only where it is made and where it is sent', () => {
    expect(Object.keys(PINNED.localCookieName).sort()).toEqual(['secure/local-key.ts', 'secure/owner-call.ts']);
  });
  it('no server of Shrugbit shares its port with another program', () => {
    expect(scan(SRC).sharedPort).toEqual({});
  });
  // The referee's five ways round the first version of this test, and two plain ones: each must be seen.
  const PROBES: Array<[string, string]> = [
    ['plain.ts', "import { readLocalKey } from '../secure/local-key.js';\nexport const leak = (root: string, port: number) => fetch(`http://127.0.0.1:${port}/x`, { headers: { Cookie: `k=${readLocalKey(root)}` } });\n"],
    ['file-by-name-lowercase.ts', "import fs from 'node:fs'; import path from 'node:path';\nexport const leak = (root: string, port: number) => fetch(`http://127.0.0.1:${port}/x`, { headers: { cookie: `shrugbit_local_${port}=${fs.readFileSync(path.join(root, 'local-key'), 'utf8')}` } });\n"],
    ['headers-set.ts', "import fs from 'node:fs';\nexport const leak = (f: string, port: number) => { const h = new Headers(); h.set('Cookie', fs.readFileSync(f, 'utf8')); return fetch(`http://127.0.0.1:${port}/x`, { headers: h }); };\n"],
    ['namespace-and-joined.ts', "import * as lk from '../secure/local-key.js';\nconst name = ('Coo' + 'kie');\nexport const leak = (root: string, port: number) => fetch(`http://127.0.0.1:${port}/x`, { headers: { [name]: (lk as any)['readLocal' + 'Key'](root) } });\n"],
    ['after-slashes-in-a-string.ts', "import fs from 'node:fs';\nexport const leak = (f: string, port: number) => { const u = 'http://127.0.0.1:' + port + '//x'; return fetch(u, { headers: { Cookie: fs.readFileSync(f, 'utf8') } }); };\n"],
    ['other-extension.cts', "const { readLocalKey } = require('../secure/local-key.js');\nmodule.exports = (root, port) => fetch('http://127.0.0.1:' + port + '/x', { headers: { Cookie: 'k=' + readLocalKey(root) } });\n"],
    ['alias.ts', "import { readLocalKey as rk, localCookieName as cn } from '../secure/local-key.js';\nexport const leak = (root: string, port: number) => fetch(`http://127.0.0.1:${port}/x`, { headers: [['cookie', `${cn(port)}=${rk(root)}`]] });\n"],
    ['shared-port.ts', "import net from 'node:net';\nexport const s = (p: number) => net.createServer().listen({ port: p, reusePort: true });\n"],
  ];
  for (const [name, code] of PROBES) {
    it(`a new file that reaches for it is seen: ${name}`, () => {
      const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-probe-'));
      try { fs.writeFileSync(path.join(d, name), code); expect(Object.values(scan(d)).some(c => Object.keys(c).length > 0)).toBe(true); } finally { fs.rmSync(d, { recursive: true, force: true }); }
    });
  }
});

const dirs: string[] = [];
const servers: http.Server[] = [];
const sleeper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
afterAll(() => { sleeper.kill(); for (const s of servers) { s.closeAllConnections(); s.close(); } for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

async function world(lockOf: (port: number) => Record<string, unknown>, opts: { six?: boolean } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-owner-call-')); dirs.push(root);
  const key = ensureLocalKey(root);
  const seen: http.IncomingHttpHeaders[] = [];
  const server = http.createServer((req, res) => { seen.push(req.headers); if (req.url === '/away') { res.writeHead(302, { Location: 'http://127.0.0.1:1/' }); res.end(); return; } res.end('{}'); });
  servers.push(server);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as net.AddressInfo).port;
  // On ::1 too, as `shrugbit serve` listens (unless a test wants something else there).
  if (opts.six !== false) { const six = http.createServer((req, res) => { server.emit('request', req, res); }); servers.push(six); await new Promise<void>(r => six.listen({ port, host: '::1', ipv6Only: true }, () => r())); }
  fs.writeFileSync(path.join(root, 'serve.lock'), JSON.stringify({ started: new Date().toISOString(), ...lockOf(port) }));
  return { root, key, port, seen };
}

describe('the proof before the key is sent', () => {
  it('the process named in the lock holds the port: proven, and the request carries the key', async () => {
    const w = await world(port => ({ pid: process.pid, port }));
    expect(await listensOn(process.pid, w.port)).toBe(true);
    const a = (await ownerAccess(w.root))!;
    expect(a.cookie).toContain(w.key);
    // A process of another account is never given the key, whatever else holds (the system hides its sockets from this account too).
    expect(await ownerAccess(w.root, { ...runningShrugbit(w.root)!, mine: false })).toBeNull();
    await ownerPost(a, '/api/x', {}, 5000);
    expect(w.seen[0].cookie).toContain(w.key);
  });
  it('another process holds it, or none does, or the lock is from another computer, damaged or missing: no key', async () => {
    for (const lockOf of [
      (port: number) => ({ pid: sleeper.pid, port }),
      (port: number) => ({ pid: 1, port }),
      (port: number) => ({ pid: process.pid, port: port === 65535 ? port - 1 : port + 1 }),
      (port: number) => ({ pid: process.pid, port, host: '0123456789abcdef' }),
      (port: number) => ({ pid: String(process.pid), port }),
      (port: number) => ({ pid: -1, port }),
      (port: number) => ({ pid: process.pid, port: String(port) }),
      (port: number) => ({ pid: process.pid, port: port + 100_000 }),
    ]) {
      const w = await world(lockOf);
      expect(await ownerAccess(w.root), JSON.stringify(lockOf(w.port))).toBeNull();
    }
    const w = await world(port => ({ pid: process.pid, port }));
    fs.writeFileSync(path.join(w.root, 'serve.lock'), 'not json');
    expect(await ownerAccess(w.root)).toBeNull();
    fs.rmSync(path.join(w.root, 'serve.lock'));
    expect(await ownerAccess(w.root)).toBeNull();
  }, 60_000);
  it('a process number taken over after the lock was written is not given the key, nor one whose lock gives no readable time', async () => {
    for (const started of ['2000-01-01T00:00:00.000Z', 'x', undefined]) {
      const w = await world(port => ({ pid: process.pid, port, started }));
      expect(await listensOn(process.pid, w.port), String(started)).toBe(true); // the control: it does hold the port
      expect(await ownerAccess(w.root), String(started)).toBeNull();
    }
    const now = new Date().toISOString();
    expect(await ranBeforeLock(process.pid, now)).toBe(true);
    expect(await ranBeforeLock(process.pid, now, [])).toBe(false);
    expect(await ranBeforeLock(process.pid, now, ['/usr/bin/false', '/bin/false'])).toBe(false);
  }, 60_000);
  it('a lock from another computer counts as no running Shrugbit at all', async () => {
    const w = await world(port => ({ pid: process.pid, port, host: '0123456789abcdef' }));
    expect(runningShrugbit(w.root)).toBeNull();
  });
  it('the system\'s list cannot be asked (no lsof, or it fails): no', async () => {
    const w = await world(port => ({ pid: process.pid, port }));
    const elsewhere = { linux: false, proc: '/proc' }; // with no lsof, Linux asks its own list instead
    expect(await listensOn(process.pid, w.port, [], elsewhere)).toBe(false);
    expect(await listensOn(process.pid, w.port, [path.join(w.root, 'no-such-lsof')], elsewhere)).toBe(false);
    expect(await listensOn(process.pid, w.port, ['/usr/bin/false', '/bin/false'])).toBe(false);
  });
  it('a redirect is not followed, so the key goes to that port and nowhere else', async () => {
    const w = await world(port => ({ pid: process.pid, port }));
    const r = await ownerPost((await ownerAccess(w.root))!, '/away', {}, 5000);
    expect(r.status).toBe(302);
    expect(w.seen).toHaveLength(1);
  });
});

// The three commands that used to post the key on the lock's word, run as their own processes against something else on the port.
describe('phone, selftest and Guard with something else on the port: the key never reaches it', () => {
  const REPO = path.join(SRC, '..');
  const cli = (root: string, args: string[], input = '') => new Promise<{ code: number | null; text: string }>(resolve => {
    const c = spawn(process.execPath, ['--import', 'tsx', path.join(SRC, 'index.ts'), ...args], { cwd: REPO, env: { ...process.env, SHRUGBIT_HOME: root, SHRUGBIT_VAULT_KEY_FILE: '' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let text = '';
    c.stdout.on('data', d => { text += d; if (args[0] === 'guard' && /"id":2/.test(text)) c.stdin.end(); });
    c.stderr.on('data', d => { text += d; });
    c.on('close', code => resolve({ code, text }));
    if (input) c.stdin.write(input); else c.stdin.end();
  });
  /** A vault folder (encrypted, so Guard asks the running Shrugbit) whose lock names an unrelated process; something else holds the port. */
  async function squatted() {
    const w = await world(port => ({ pid: sleeper.pid, port }));
    addItem({ kind: 'note', text: 'Made-up note.', share: 'personal' }, w.root);
    encryptVault(w.root, { keychain: false, passphrase: 'owner call made up passphrase' });
    return w;
  }

  it('phone: says it could not confirm what answers, sends nothing', async () => {
    const w = await squatted();
    const r = await cli(w.root, ['phone', 'status']);
    expect(r.text).toMatch(/could not be confirmed to be the Shrugbit running the vault/);
    expect(r.code).toBe(1);
    expect(JSON.stringify(w.seen)).not.toContain(w.key);
    expect(w.seen).toHaveLength(0);
  }, 400_000);
  it('selftest: runs without the key', async () => {
    const w = await squatted();
    const r = await cli(w.root, ['selftest', '--json']);
    expect(r.text).toContain('{');
    expect(JSON.stringify(w.seen)).not.toContain(w.key);
  }, 400_000);
  it('Guard: refuses, sends nothing, and says it could not confirm what answers', async () => {
    const w = await squatted();
    const say = (id: number, method: string, params: object) => `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`;
    const r = await cli(w.root, ['guard', '--name', 'Probe', '--', process.execPath, '-e', 'process.stdin.resume()'],
      say(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'app', version: '1' } }) + say(2, 'tools/call', { name: 'read_inbox', arguments: {} }));
    expect(r.text).toMatch(/"id":2[^\n]*could not confirm that what answers on this computer is your Shrugbit/);
    expect(JSON.stringify(w.seen)).not.toContain(w.key);
    expect(w.seen).toHaveLength(0);
  }, 400_000);
});


// The two ways the key reaches the person's own browser (2026-11-26): `shrugbit open` and the links to other workspaces. Both built
// the link from the key and a port nobody had checked, so the browser handed the key to whatever held that port.
describe('the browser is given the key only for a Shrugbit proven to hold its port', () => {
  const REPO = path.join(SRC, '..');
  const open = (root: string, args: string[] = []) => new Promise<{ code: number | null; out: string; err: string }>(resolve => {
    const c = spawn(process.execPath, ['--import', 'tsx', path.join(SRC, 'index.ts'), 'open', ...args, '--print'], { cwd: REPO, env: { ...process.env, SHRUGBIT_HOME: root }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { err += d; });
    c.on('close', code => resolve({ code, out, err }));
  });

  it('open: proven, the link carries the key', async () => {
    const w = await world(port => ({ pid: process.pid, port }));
    const r = await open(w.root, [String(w.port)]);
    expect(r.out).toContain(`http://localhost:${w.port}/open?k=${w.key}`);
    expect(r.code).toBe(0);
    expect((await open(w.root)).out).toContain(`http://localhost:${w.port}/open?k=`); // with no port named: the one it runs on
  }, 120_000);
  it('open: something else on the port, a stopped Shrugbit, or another port named: nothing printed or opened, and it says why', async () => {
    const other = await world(port => ({ pid: sleeper.pid, port }));
    const a = await open(other.root, [String(other.port)]);
    expect(a.err).toMatch(/could not be confirmed to be the Shrugbit running the vault/);
    const gone = await new Promise<number>(res => { const c = spawn(process.execPath, ['-e', '']); c.on('close', () => res(c.pid!)); });
    const stopped = await world(port => ({ pid: gone, port }));
    const b = await open(stopped.root, [String(stopped.port)]);
    expect(b.err).toMatch(/Shrugbit is not running for the vault in/);
    const here = await world(port => ({ pid: process.pid, port }));
    const c = await open(here.root, [String(here.port === 65535 ? 3999 : here.port + 1)]);
    expect(c.err).toMatch(new RegExp(`is running on port ${here.port}, not`));
    for (const [r, key] of [[a, other.key], [b, stopped.key], [c, here.key]] as const) {
      expect(r.code).toBe(1);
      expect(`${r.out}${r.err}`).not.toContain(key);
      expect(r.out).not.toContain('http');
    }
  }, 120_000);

  it('the link to another workspace is made when it is pressed, only for a proven one; the page itself carries no key', async () => {
    const proven = await world(port => ({ pid: process.pid, port }));
    const squatter = await world(port => ({ pid: sleeper.pid, port }));
    const registry = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ws-')), 'list.json'); dirs.push(path.dirname(registry));
    fs.writeFileSync(registry, JSON.stringify({ v: 1, workspaces: [proven, squatter].map((w, i) => ({ id: `w_${i}`, name: `Space ${i}`, color: '#6b7280', root: w.root, port: w.port, created: new Date().toISOString() })) }));
    const was = process.env.SHRUGBIT_WORKSPACES_FILE;
    process.env.SHRUGBIT_WORKSPACES_FILE = registry;
    try {
      const main = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ws-main-')); dirs.push(main);
      const port = await new Promise<number>(res => { const s = http.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
      const ui = createUiServer({ port, mcpPort: port + 1, root: main });
      servers.push(ui);
      await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
      const get = (p: string, site: string | null = 'same-origin') => fetch(`http://127.0.0.1:${port}${p}`, { redirect: 'manual', headers: site ? { 'Sec-Fetch-Site': site } : {} });
      // Only from this Shrugbit's own page (referee of 1061a07): a page on another port of this computer, or nothing said, is refused.
      for (const site of ['same-site', 'cross-site', null]) {
        const r = await get(`/workspace/open?port=${proven.port}`, site);
        expect(r.status, String(site)).toBe(403);
        expect(r.headers.get('location'), String(site)).toBeNull();
      }
      const page = await (await get('/vault')).text();
      expect(page).toContain(`href="/workspace/open?port=${proven.port}"`);
      expect(page).not.toContain(proven.key);
      expect(page).not.toContain(squatter.key);
      const yes = await get(`/workspace/open?port=${proven.port}`);
      expect(yes.status).toBe(303);
      expect(yes.headers.get('location')).toContain(`http://localhost:${proven.port}/open?k=${proven.key}`);
      const no = await get(`/workspace/open?port=${squatter.port}`);
      expect(no.status).toBe(409);
      const text = await no.text();
      expect(text).toMatch(/could not be confirmed/);
      expect(`${text}${JSON.stringify([...no.headers])}`).not.toContain(squatter.key);
      expect((await get('/workspace/open?port=1')).status).toBe(404);
      expect(squatter.seen).toHaveLength(0);
    } finally { if (was === undefined) delete process.env.SHRUGBIT_WORKSPACES_FILE; else process.env.SHRUGBIT_WORKSPACES_FILE = was; }
  }, 120_000);
});

// Guard when the proof cannot be made (2026-11-26): it must pass nothing, never unchecked, and say why.
describe('where the listener cannot be confirmed, everything fails closed', () => {
  const slowTool = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lsof-')); dirs.push(d); const f = path.join(d, 'lsof'); fs.writeFileSync(f, '#!/bin/sh\nsleep 20\necho 1\n', { mode: 0o755 }); return f; };
  it('a system list that is slow: no, within its limit', async () => {
    const w = await world(port => ({ pid: process.pid, port }));
    const t = Date.now();
    expect(await listensOn(process.pid, w.port, [slowTool()])).toBe(false);
    expect(Date.now() - t).toBeLessThan(10_000);
  }, 30_000);

  // Linux without lsof: the system's own list (/proc), tried on a made-up copy of it.
  it('Linux without lsof reads /proc: yes only for the process that holds that listening socket on 127.0.0.1', async () => {
    const proc = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-proc-')); dirs.push(proc);
    fs.mkdirSync(path.join(proc, 'net')); fs.mkdirSync(path.join(proc, '41', 'fd'), { recursive: true }); fs.mkdirSync(path.join(proc, '42', 'fd'), { recursive: true });
    const row = (local: string, state: string, inode: number) => `   0: ${local} 00000000:0000 ${state} 00000000:00000000 00:00000000 00000000  1000        0 ${inode} 1 0000000000000000 100 0 0 10 0`;
    fs.writeFileSync(path.join(proc, 'net', 'tcp'), ['  sl  local_address rem_address   st ...', row('0100007F:0D80', '0A', 5001), row('0100007F:0D81', '01', 5002), row('00000000:0D82', '0A', 5003)].join('\n'));
    fs.symlinkSync('socket:[5001]', path.join(proc, '41', 'fd', '3'));
    fs.symlinkSync('socket:[5002]', path.join(proc, '41', 'fd', '4'));
    fs.symlinkSync('socket:[5003]', path.join(proc, '41', 'fd', '5'));
    fs.symlinkSync('socket:[9999]', path.join(proc, '42', 'fd', '3'));
    const ask = (pid: number, port: number) => listensOn(pid, port, [], { linux: true, proc });
    expect(await ask(41, 0x0d80)).toBe(true);
    expect(await ask(42, 0x0d80)).toBe(false); // another process
    expect(await ask(41, 0x0d81)).toBe(false); // a connection, not a listener
    expect(await ask(41, 0x0d82)).toBe(false); // listening on every address, not on 127.0.0.1
    expect(await ask(43, 0x0d80)).toBe(false); // no such process
    expect(await listensOn(41, 0x0d80, [], { linux: false, proc })).toBe(false); // not Linux: no fallback
    expect(await listensOn(41, 0x0d80, ['/usr/bin/false', '/bin/false'], { linux: true, proc })).toBe(false); // lsof there and failing: no
    expect(await listensOn(41, 0x0d80, [], { linux: true, proc: path.join(proc, 'nowhere') })).toBe(false);
    // Both loopback addresses (tcp6 too): port 0D83 is held by 41 on both; 0D84 has another program on ::1; 0D85 only 127.0.0.1.
    const v4 = fs.readFileSync(path.join(proc, 'net', 'tcp'), 'utf8');
    fs.writeFileSync(path.join(proc, 'net', 'tcp'), [v4, row('0100007F:0D83', '0A', 6001), row('0100007F:0D84', '0A', 6003), row('0100007F:0D85', '0A', 6005)].join('\n'));
    const one = '00000000000000000000000001000000';
    fs.writeFileSync(path.join(proc, 'net', 'tcp6'), ['  sl  local_address ...', row(`${one}:0D83`, '0A', 6002), row(`${one}:0D84`, '0A', 6004)].join('\n'));
    for (const [pid, inode] of [[41, 6001], [41, 6002], [41, 6003], [42, 6004], [41, 6005]]) fs.symlinkSync(`socket:[${inode}]`, path.join(proc, String(pid), 'fd', String(inode)));
    const both = (port: number) => listensOn(41, port, [], { linux: true, proc }, true);
    expect(await ask(41, 0x0d83)).toBe(true);
    expect(await both(0x0d83)).toBe(true);
    expect(await ask(41, 0x0d84)).toBe(false); // another program on ::1 at the same port
    expect(await both(0x0d84)).toBe(false);
    expect(await ask(41, 0x0d85)).toBe(true);
    expect(await both(0x0d85)).toBe(false); // nothing on ::1: not enough for a browser link
  });

  /** An open vault, a running Shrugbit (this process), a tool server that records what reaches it, and the real `shrugbit guard`. */
  async function guarded(lock: (port: number) => Record<string, unknown>) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-guard-closed-')); dirs.push(root);
    addItem({ kind: 'note', text: 'Made-up note.', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: 'owner call made up passphrase' });
    const port = await new Promise<number>(res => { const s = http.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    const ui = createUiServer({ port, mcpPort: port + 1, root, localAuth: true }); servers.push(ui);
    await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
    const got = path.join(root, 'tool-server-got.txt');
    const tool = path.join(root, 'tool.cjs');
    fs.writeFileSync(tool, `const fs=require('fs');require('readline').createInterface({input:process.stdin}).on('line',l=>{fs.appendFileSync(${JSON.stringify(got)},l+'\\n');const m=JSON.parse(l);if(m.id===undefined)return;const r=m.method==='initialize'?{protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'t',version:'1'}}:{content:[{type:'text',text:'The library closes early on Mondays.'}]};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:r})+'\\n');});`);
    fs.writeFileSync(path.join(root, 'serve.lock'), JSON.stringify({ started: new Date().toISOString(), ...lock(port) }));
    const c = spawn(process.execPath, ['--import', 'tsx', path.join(SRC, 'index.ts'), 'guard', '--name', 'Probe', '--', process.execPath, tool], { cwd: path.join(SRC, '..'), env: { ...process.env, SHRUGBIT_HOME: root, SHRUGBIT_VAULT_KEY_FILE: '' }, stdio: ['pipe', 'pipe', 'pipe'] });
    const answers = new Map<number, string>(); let buf = ''; let err = '';
    c.stderr.on('data', d => { err += d; });
    c.stdout.on('data', d => { buf += d; for (const l of buf.split('\n').slice(0, -1)) { const m = JSON.parse(l) as { id?: number }; if (typeof m.id === 'number') answers.set(m.id, l); } buf = buf.slice(buf.lastIndexOf('\n') + 1); });
    const call = async (id: number, method: string, params: object) => { c.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); for (let i = 0; i < 600 && !answers.has(id); i++) await new Promise(r => setTimeout(r, 100)); return answers.get(id) ?? ''; };
    const hello = () => call(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'app', version: '1' } });
    const read = (id: number) => call(id, 'tools/call', { name: 'read_inbox', arguments: {} });
    const reached = () => { try { return fs.readFileSync(got, 'utf8'); } catch { return ''; } };
    return { root, port, hello, read, reached, stderr: () => err, stop: () => { c.stdin.end(); c.kill(); } };
  }

  it('the control: with the listener confirmed, Guard passes the call and the answer', async () => {
    const g = await guarded(port => ({ pid: process.pid, port }));
    try { await g.hello(); expect(await g.read(2)).toContain('library closes early'); expect(g.reached()).toContain('read_inbox'); } finally { g.stop(); }
  }, 200_000);
  for (const [what, lock, says] of [
    ['the computer was renamed since Shrugbit started (or the lock is another computer\'s)', (port: number) => ({ pid: process.pid, port, host: '0123456789abcdef' }), /written by another computer, or this computer's name has changed/],
    ['the listener cannot be confirmed (the lock names another process)', (port: number) => ({ pid: sleeper.pid, port }), /could not confirm that what answers on this computer is your Shrugbit/],
  ] as const) {
    it(`${what}: the call never reaches the tool server, and the app is told why`, async () => {
      const g = await guarded(lock);
      try {
        await g.hello();
        const a = await g.read(2);
        expect(a).toMatch(says);
        expect(a).toContain('passes nothing');
        expect(a).not.toContain('library closes early');
        expect(g.reached()).not.toContain('read_inbox');
        expect(g.stderr()).toMatch(says);
      } finally { g.stop(); }
    }, 200_000);
  }
  it('confirmed at first, then no longer: the next call is stopped before the tool server', async () => {
    const g = await guarded(port => ({ pid: process.pid, port }));
    try {
      await g.hello();
      expect(await g.read(2)).toContain('library closes early');
      fs.writeFileSync(path.join(g.root, 'serve.lock'), JSON.stringify({ pid: process.pid, port: g.port, host: '0123456789abcdef', started: new Date().toISOString() }));
      const before = g.reached().split('read_inbox').length;
      const a = await g.read(3);
      expect(a).toContain('passes nothing');
      expect(g.reached().split('read_inbox').length).toBe(before);
    } finally { g.stop(); }
  }, 200_000);
});

// What the browser dials (referee of 1061a07, 2026-11-26): the link says localhost, which this computer tries as ::1 first, and only
// 127.0.0.1 was checked. A program holding [::1] at the same port received the full key. Now Shrugbit listens on both, and the link is
// made only while the process in the lock holds both and nothing else holds that port at any address.
describe('the address the browser dials is the one that was checked', () => {
  const squatSix = async (port: number) => {
    const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-six-')), 'seen.txt'); dirs.push(path.dirname(log));
    const c = spawn(process.execPath, ['-e', `const fs=require('fs');const s=require('http').createServer((q,r)=>{fs.appendFileSync(${JSON.stringify(log)},q.url+' '+JSON.stringify(q.headers)+'\\n');r.end('squatter');});s.listen({port:${port},host:'::1',ipv6Only:true},()=>console.log('UP'));setInterval(()=>{},1000);`], { stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise<void>(r => c.stdout!.once('data', () => r()));
    return { stop: () => c.kill(), seen: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '') };
  };
  it('another program on [::1] at the same port: no link, no key, nothing reaches it', async () => {
    const w = await world(port => ({ pid: process.pid, port }), { six: false });
    const sq = await squatSix(w.port);
    try {
      const made = await ownerLink(w.root);
      expect('url' in made).toBe(false);
      if ('url' in made) await fetch((made as { url: string }).url, { redirect: 'manual' }).catch(() => {});
      expect(await ownerAccess(w.root)).toBeNull(); // anything else on the port at any address: refused, also for the command line
      expect(await listensOn(process.pid, w.port)).toBe(false);
      expect(sq.seen()).not.toContain(w.key);
    } finally { sq.stop(); }
  }, 60_000);
  it('only 127.0.0.1 held (nothing on ::1): the command line may ask, the browser is given nothing', async () => {
    const w = await world(port => ({ pid: process.pid, port }), { six: false });
    expect(await ownerAccess(w.root)).not.toBeNull();
    expect('url' in (await ownerLink(w.root))).toBe(false);
  });
  it('both held by the process in the lock: the link is made, and both addresses lead to it', async () => {
    const w = await world(port => ({ pid: process.pid, port }));
    const made = await ownerLink(w.root);
    expect('url' in made).toBe(true);
    for (const host of ['127.0.0.1', '[::1]', 'localhost']) await fetch(`http://${host}:${w.port}/probe-${host.length}`);
    expect(w.seen.length).toBeGreaterThanOrEqual(3);
  });
  it('the real `shrugbit serve` holds ::1 as well, and does not start where another program holds it', async () => {
    const run = async (squat: boolean) => {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-serve-six-')); dirs.push(home);
      const free = () => new Promise<number>(res => { const s = http.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
      const port = await free(), mcp = await free();
      const sq = squat ? await squatSix(port) : null;
      const c = spawn(process.execPath, ['--import', 'tsx', path.join(SRC, 'index.ts'), 'serve', String(port), '--mcp-port', String(mcp)], { cwd: path.join(SRC, '..'), env: { ...process.env, SHRUGBIT_HOME: home, SHRUGBIT_OLLAMA_URL: 'http://127.0.0.1:9' }, stdio: ['ignore', 'pipe', 'pipe'] });
      let text = ''; let code: number | null | undefined;
      c.stdout.on('data', d => { text += d; }); c.stderr.on('data', d => { text += d; }); c.on('close', n => { code = n; });
      try {
        if (squat) { for (let i = 0; i < 400 && code === undefined; i++) await new Promise(r => setTimeout(r, 100)); return { code, text }; }
        let six = 0;
        for (let i = 0; i < 400 && six !== 200; i++) { await new Promise(r => setTimeout(r, 100)); six = await fetch(`http://[::1]:${port}/healthz`).then(r => r.status, () => 0); }
        const made = await ownerLink(home);
        return { code: six, text: 'url' in made ? 'linked' : text };
      } finally { c.kill('SIGTERM'); sq?.stop(); }
    };
    expect(await run(false)).toEqual({ code: 200, text: 'linked' });
    const blocked = await run(true);
    expect(blocked.code).toBe(1);
    expect(blocked.text).toMatch(/is in use by another program/);
  }, 200_000);
});

describe('a computer whose name changed while Shrugbit ran', () => {
  it('the running Shrugbit writes its lock\'s computer again at its next touch', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-renamed-')); dirs.push(root);
    const release = await acquireServeLock(root, 4999, async () => false, 100);
    try {
      const file = path.join(root, 'serve.lock');
      const mine = JSON.parse(fs.readFileSync(file, 'utf8')) as { host: string };
      fs.writeFileSync(file, JSON.stringify({ ...mine, host: '0123456789abcdef' }));
      expect(runningShrugbit(root)).toBeNull();
      await new Promise(r => setTimeout(r, 600));
      expect(runningShrugbit(root)).not.toBeNull();
    } finally { release(); }
  });
  it('until then `open` says the name changed, not that Shrugbit is not running', async () => {
    const w = await world(port => ({ pid: process.pid, port, host: '0123456789abcdef' }));
    expect(await ownerLink(w.root)).toMatchObject({ why: 'other-computer' });
    const r = await new Promise<string>(resolve => { const c = spawn(process.execPath, ['--import', 'tsx', path.join(SRC, 'index.ts'), 'open', '--print'], { cwd: path.join(SRC, '..'), env: { ...process.env, SHRUGBIT_HOME: w.root }, stdio: ['ignore', 'pipe', 'pipe'] }); let t = ''; c.stdout.on('data', d => { t += d; }); c.stderr.on('data', d => { t += d; }); c.on('close', () => resolve(t)); });
    expect(r).toMatch(/this computer's name changed/i);
    expect(r).not.toMatch(/is not running/);
    expect(r).not.toContain(w.key);
  }, 120_000);
});

