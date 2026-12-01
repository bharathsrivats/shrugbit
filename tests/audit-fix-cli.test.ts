// Regression tests for the command-line and install defects of the 2026-11-19 audit (CLI-D1 to CLI-D22), adapted from the lane's audit
// tests (cli-install). Made-up data only; no fixed port; nothing here touches a real vault or a real list of workspaces.
import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { checkArgs, COMMANDS, nearestCommand, plainError, precheck, safeEcho } from '../src/cli-args.js';
import { modelChecks } from '../src/doctor.js';
import { doctor } from '../src/doctor.js';
import { createWorkspace, listWorkspaces } from '../src/workspaces.js';
import { formatEnd } from '../src/connect/grants.js';
import { describeScope, exactEnd } from '../src/connect/connect-app.js';

const REPO = path.resolve(__dirname, '..');
const made: string[] = [];
afterAll(() => { for (const d of made) { try { fs.chmodSync(d, 0o700); } catch { /* gone */ } fs.rmSync(d, { recursive: true, force: true }); } });
const tmp = (p: string): string => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-fixcli-${p}-`)); made.push(d); return d; };
const says = (fn: () => unknown): string => { try { fn(); } catch (e) { return (e as Error).message; } return ''; };

interface Ran { out: string; err: string; code: number | null }
function cli(args: string[], extra: NodeJS.ProcessEnv = {}, opts: { signal?: NodeJS.Signals; waitFor?: RegExp } = {}): Promise<Ran & { tmpdir: string }> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('SHRUGBIT_')) delete env[k];
  const tmpdir = tmp('child-tmp');
  Object.assign(env, { HOME: tmp('home'), TMPDIR: tmpdir, SHRUGBIT_HOME: path.join(tmp('vault-parent'), 'vault'), SHRUGBIT_APP_CONFIGS: tmp('apps'), SHRUGBIT_WORKSPACES_FILE: path.join(tmp('wsf'), 'list.json'), SHRUGBIT_WORKSPACES_DIR: tmp('wsd'), SHRUGBIT_OLLAMA_URL: 'http://127.0.0.1:1' }, extra);
  return new Promise(res => {
    const c = spawn(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), ...args], { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = ''; let done = false;
    // A start under load can take a minute: wait for the line by polling what was captured (never a fixed sleep), with a generous limit.
    const kill = setTimeout(() => c.kill('SIGKILL'), 170_000);
    let poll: NodeJS.Timeout | null = null;
    if (opts.signal && opts.waitFor) {
      const sg = opts.signal; const want = opts.waitFor;
      poll = setInterval(() => {
        if (done || !want.test(out)) return;
        if (poll) clearInterval(poll);
        setTimeout(() => { if (!done) c.kill(sg); }, 800); /* the program sets its handlers right after this line */
      }, 100);
    }
    c.stdout.on('data', d => { out += String(d); });
    c.stderr.on('data', d => { err += String(d); });
    c.on('exit', code => {
      done = true; clearTimeout(kill); if (poll) clearInterval(poll);
      // The exit can come before the last chunks are read: let the streams drain, then answer with everything captured.
      setTimeout(() => res({ out, err, code, tmpdir }), 200);
    });
  });
}

describe('CLI-D5 to D9: the words a person types', () => {
  it('D5: an abbreviation that only one command starts with is answered with that command (and "demo-" with demo-shops)', () => {
    const names = COMMANDS.map(c => c.name).filter(n => n !== 'help' && n !== 'status');
    const failed: string[] = [];
    for (const n of names) for (let len = 3; len < n.length; len++) {
      const prefix = n.slice(0, len);
      if (names.filter(m => m.startsWith(prefix)).length !== 1) continue;
      if (nearestCommand(prefix) !== n) failed.push(`${prefix} -> ${nearestCommand(prefix)} (meant ${n})`);
    }
    expect(failed).toEqual([]);
    expect(nearestCommand('doc')).toBe('doctor');
    expect(nearestCommand('demo-')).toBe('demo-shops');
    expect(nearestCommand('xyzzy')).toBeNull(); // a word that is close to nothing still gets no guess
  });
  it('D6: nothing a person typed is echoed with a terminal control character', () => {
    const typed = '\u001b[2J\u001b[31mevil\r\u0007';
    const text = [precheck([typed]), precheck(['serve', typed]), precheck(['open', typed]), precheck(['doctor', typed])].map(p => (p.kind === 'print' ? p.text : '')).join('\n');
    expect(text).toContain('evil'); // the words are still shown
    expect(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(text)).toBe(false);
    expect(safeEcho('a\u001bb\rc')).toBe('a?b?c');
  });
  it('D7: the page and the door for AI apps cannot share one port; two different ports and a workspace are fine', () => {
    const p = precheck(['serve', '5090', '--mcp-port', '5090']);
    expect(p.kind).toBe('print');
    if (p.kind === 'print') { expect(p.code).toBe(1); expect(p.text).toContain('cannot share port 5090'); expect(p.text).toContain('Nothing was started'); }
    expect(precheck(['serve', '--mcp-port', '3456']).kind).toBe('print'); // the default page port is 3456
    expect(precheck(['serve', '5090', '--mcp-port', '5091']).kind).toBe('run');
    expect(precheck(['serve', '--workspace', 'Client A', '--mcp-port', '5091']).kind).toBe('run');
  });
  it('D8: doctor and health read their port word like serve does; no quiet fall back to 3456, no crash on 99999', () => {
    for (const args of [['doctor', '3456x'], ['doctor', '99999'], ['doctor', '80'], ['health', 'abc'], ['health', '70000'], ['doctor', '5090', '5091']]) {
      const p = precheck(args);
      expect(p.kind, args.join(' ')).toBe('print');
      if (p.kind === 'print') expect(p.code).toBe(1);
    }
    expect(precheck(['doctor', '5090']).kind).toBe('run');
    expect(precheck(['health']).kind).toBe('run');
    expect(precheck(['doctor', '--help']).kind).toBe('print'); // help still answers first
    expect(says(() => checkArgs(['doctor', '99999']))).toContain('not a port number');
  });
  it('D9: EEXIST, ENAMETOOLONG, ENOTEMPTY, EBUSY, EDQUOT and EIO each get one plain sentence naming the path', () => {
    for (const code of ['EEXIST', 'ENAMETOOLONG', 'ENOTEMPTY', 'EBUSY', 'EDQUOT', 'EIO']) {
      const s = plainError(Object.assign(new Error(`${code}: raw system text`), { code, path: '/a/b' }));
      expect(s, code).not.toBeNull();
      expect(s, code).toContain('/a/b');
      expect(s, code).not.toContain('raw system text');
    }
  });
});

describe('CLI-D10 to D12: the doctor', () => {
  it('D10: a busy model server is told "wait", never "install"', () => {
    const c = modelChecks({ reachable: false, busy: true, embed: null, sortEmbed: null, notes: null, installed: [], loaded: [], error: 'the model server is busy (no answer in time)' }, { url: 'http://127.0.0.1:1' } as never);
    expect(c[0].ok).toBe(false);
    expect(c[0].blocking).toBe(false);
    expect(c[0].detail).toMatch(/busy/);
    expect(c[0].fix).toMatch(/wait/i);
    expect(c[0].fix).not.toMatch(/install ollama/i);
    const down = modelChecks({ reachable: false, embed: null, sortEmbed: null, notes: null, installed: [], loaded: [], error: 'the model server is not running' }, { url: 'http://127.0.0.1:1' } as never);
    expect(down[0].fix).toMatch(/Install Ollama/); // the control: a server that is not there is still told to install it
  });
  it('D11 and D12: a file where the vault folder should be is a STOP in words; an unwritable folder is said in a plain sentence', async () => {
    const dir = tmp('doc');
    const file = path.join(dir, 'a-file');
    fs.writeFileSync(file, 'not a folder');
    const saved = process.env.SHRUGBIT_OLLAMA_URL; process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:1';
    try {
      const v = (await doctor({ root: file, port: 29999 })).find(c => c.name === 'Vault folder')!;
      expect(v.ok).toBe(false);
      expect(v.blocking).toBe(true);
      expect(v.detail).toContain('is a file, not a folder');
      if (process.getuid && process.getuid() !== 0) {
        const ro = path.join(dir, 'ro'); fs.mkdirSync(ro, { mode: 0o500 });
        const r = (await doctor({ root: ro, port: 29999 })).find(c => c.name === 'Vault folder')!;
        expect(r.ok).toBe(false);
        expect(r.detail).not.toContain('EACCES');
        expect(r.detail).toContain(ro);
      }
    } finally { if (saved === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = saved; }
  }, 60_000);
});

describe('CLI-D20 and D22: workspaces', () => {
  const scratch = () => { const base = tmp('ws'); return { file: path.join(base, 'list.json'), dir: path.join(base, 'folders'), env: { ...process.env, SHRUGBIT_WORKSPACES_FILE: path.join(base, 'list.json'), SHRUGBIT_WORKSPACES_DIR: path.join(base, 'folders'), SHRUGBIT_HOME: path.join(base, 'personal') } as NodeJS.ProcessEnv }; };
  it('D20: a name is counted in characters a person sees: 40 emoji are accepted, 41 are refused', () => {
    const s = scratch();
    expect(createWorkspace('😀'.repeat(40), {}, s.env).name).toBe('😀'.repeat(40));
    expect(says(() => createWorkspace('😀'.repeat(41), {}, s.env))).toContain('1 to 40 characters');
  });
  it('D22: a create that runs while another is half-way does not lose it; ports and folders differ', () => {
    const s = scratch();
    const real = fs.mkdirSync.bind(fs);
    let fired = false; let B: ReturnType<typeof createWorkspace> | null = null;
    const spy = vi.spyOn(fs, 'mkdirSync').mockImplementation(((p: fs.PathLike, o?: unknown) => {
      if (!fired && String(p).startsWith(s.dir)) { fired = true; B = createWorkspace('Client B', {}, s.env); }
      return (real as (a: unknown, b?: unknown) => unknown)(p, o);
    }) as never);
    let A: ReturnType<typeof createWorkspace>;
    try { A = createWorkspace('Client A', {}, s.env); } finally { spy.mockRestore(); }
    expect(fired).toBe(true);
    const made2 = listWorkspaces(s.env).filter(w => !w.default);
    expect(made2.map(w => w.name).sort()).toEqual(['Client A', 'Client B']);
    expect(A.port).not.toBe(B!.port);
    expect(A.root).not.toBe(B!.root);
  });
  it('D22: two real processes creating the same name (other capitals) leave one entry and one success; two names leave both', async () => {
    const base = tmp('ws2');
    const env = { SHRUGBIT_WORKSPACES_FILE: path.join(base, 'list.json'), SHRUGBIT_WORKSPACES_DIR: path.join(base, 'folders') };
    const e2 = { ...process.env, ...env, SHRUGBIT_HOME: path.join(base, 'personal') } as NodeJS.ProcessEnv;
    const [x, y] = await Promise.all([cli(['workspace', 'create', 'Client A'], env), cli(['workspace', 'create', 'client a'], env)]);
    expect(listWorkspaces(e2).filter(w => w.name.toLowerCase() === 'client a')).toHaveLength(1);
    expect([x.code, y.code].filter(c => c === 0)).toHaveLength(1);
    const base2 = tmp('ws3');
    const env3 = { SHRUGBIT_WORKSPACES_FILE: path.join(base2, 'list.json'), SHRUGBIT_WORKSPACES_DIR: path.join(base2, 'folders') };
    const [p, q] = await Promise.all([cli(['workspace', 'create', 'Matter One'], env3), cli(['workspace', 'create', 'Matter Two'], env3)]);
    expect([p.code, q.code]).toEqual([0, 0]);
    const names = listWorkspaces({ ...process.env, ...env3, SHRUGBIT_HOME: path.join(base2, 'personal') } as NodeJS.ProcessEnv).map(w => w.name);
    expect(names).toEqual(expect.arrayContaining(['Matter One', 'Matter Two']));
  }, 120_000);
});

describe('CLI-D21: the colour is not part of a workspace name', () => {
  it('"workspace create Client A --color #2563eb" makes "Client A"', async () => {
    const base = tmp('ws4');
    const env = { SHRUGBIT_WORKSPACES_FILE: path.join(base, 'list.json'), SHRUGBIT_WORKSPACES_DIR: path.join(base, 'folders') };
    const r = await cli(['workspace', 'create', 'Client A', '--color', '#2563eb'], env);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain('Created workspace "Client A" in');
    const w = listWorkspaces({ ...process.env, ...env, SHRUGBIT_HOME: path.join(base, 'personal') } as NodeJS.ProcessEnv).filter(x => !x.default);
    expect(w.map(x => [x.name, x.color])).toEqual([['Client A', '#2563eb']]);
  }, 90_000);
});

describe('CLI-D3 and D4: connect --undo --dry-run, and restoring connections', () => {
  it('D3: "--undo --dry-run" changes nothing: the settings stay connected and the connection stays active', async () => {
    const apps = tmp('apps'); const vault = path.join(tmp('vp'), 'vault');
    const file = path.join(apps, 'claude_desktop_config.json');
    fs.writeFileSync(file, '{\n  "mcpServers": {}\n}\n');
    const env = { SHRUGBIT_HOME: vault, SHRUGBIT_APP_CONFIGS: apps };
    const c = await cli(['connect', 'Claude Desktop'], env);
    expect(c.code, c.err).toBe(0);
    const connected = fs.readFileSync(file);
    const r = await cli(['connect', 'Claude Desktop', '--undo', '--dry-run'], env);
    expect(r.code, r.err).toBe(0);
    expect(fs.readFileSync(file).equals(connected)).toBe(true);
    expect(r.out).toMatch(/Dry run: nothing was written, no connection was ended/);
    const real = await cli(['connect', 'Claude Desktop', '--undo'], env); // the control: without --dry-run the undo still undoes
    expect(real.code, real.err).toBe(0);
    expect(fs.readFileSync(file, 'utf8')).toBe('{\n  "mcpServers": {}\n}\n');
    const never = await cli(['connect', 'Claude Desktop', '--undo', '--dry-run'], env); // nothing to undo is still said
    expect(never.code).toBe(1);
    expect(never.err).toContain('has not connected');
  }, 240_000);
  // Changed 2026-11-22 (suite-fix-b): since the restore fix (control 226, D-RESTORE-PAUSED, D-RESTORE-REVOKED) connections no longer
  // simply come back working. Each is no looser than in the vault in use, paused when there is none, and one ended since the backup stays
  // ended. The old sentence ("the old app tokens work again") became false; the test now holds the sentence to what is true, and still
  // requires it to say when an old token works again and how to end a connection.
  it('D4: the restore sentence for a backup that carries connections says when the old tokens work again (paused: only after resuming; ended: never) and how to end them (checked in the source it prints from)', () => {
    const src = fs.readFileSync(path.join(REPO, 'src', 'index.ts'), 'utf8');
    expect(src).toMatch(/App connections were in the backup\. Each comes back no looser than in the Shrugbit you use now \(one you ended stays ended, one you paused or narrowed stays so\), and paused when there is none to compare with\./);
    expect(src).toMatch(/An old app token works again in this new copy only for a connection that comes back on: a paused one\\'s token works again only after you resume it, and an ended one\\'s never does\. To end one, run "shrugbit grant revoke <id>"/);
    expect(src).not.toMatch(/so the old app tokens work again in this new copy/); // the false sentence stays gone
  });
});

describe('CLI-D13: a stuck Shrugbit is said in words', () => {
  it('a lock that names a live process whose page does not answer gives a plain sentence', async () => {
    const vault = tmp('phone');
    const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    fs.writeFileSync(path.join(vault, 'serve.lock'), JSON.stringify({ pid: process.pid, port, started: new Date().toISOString() }));
    fs.writeFileSync(path.join(vault, 'local-key'), `${'ab'.repeat(32)}\n`);
    const r = await cli(['phone', 'status'], { SHRUGBIT_HOME: vault });
    expect(r.code).toBe(1);
    expect(r.err).not.toMatch(/fetch failed/i);
    expect(r.err).toMatch(/not answering/);
  }, 90_000);
});

describe('CLI-D14: the bare screen names the emergency commands', () => {
  it('panic and resume are on the "Commands:" line', () => {
    const line = /'Commands: ([^']*)'/.exec(fs.readFileSync(path.join(REPO, 'src', 'index.ts'), 'utf8'))?.[1] ?? '';
    for (const n of COMMANDS.map(c => c.name).filter(n => !['help', 'version', 'health', 'demo-shops'].includes(n))) expect(new RegExp(`(^|[ |])${n}( |\\||$)`).test(line), n).toBe(true);
  });
});

describe('CLI-D15 and D16: stopping the demo leaves nothing', () => {
  for (const sig of ['SIGINT', 'SIGHUP'] as const) {
    it(`${sig}: the notes folder, the demand board's folder and the shops' folder are all removed`, async () => {
      const r = await cli(['demo', '--print'], {}, { signal: sig, waitFor: /demo is running at/ });
      expect(r.out).toContain('demo is running at');
      expect(r.code).toBe(0);
      expect(fs.readdirSync(r.tmpdir).filter(n => n.startsWith('shrugbit-demo-'))).toEqual([]);
    }, 200_000);
  }
});

describe('CLI-D1 and D2: the start line and the shown end time', () => {
  it('D1: serve prints no browser key when standard output is not a terminal, and says to run "shrugbit open"', async () => {
    const a = tmp('pg'); void a;
    const base = tmp('serve');
    const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    const mcp = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    const r = await cli(['serve', String(port), '--mcp-port', String(mcp)], { SHRUGBIT_HOME: path.join(base, 'v') }, { signal: 'SIGTERM', waitFor: /Shrugbit running at/ });
    expect(r.out, r.err).toContain('Shrugbit running at');
    expect(r.out).toContain('run "shrugbit open"');
    expect(`${r.out}${r.err}`).not.toMatch(/\/open\?k=|[0-9a-f]{64}/);
  }, 200_000);
  it('D2: the exact end of "N days" is shown as date and clock time, N x 24 hours on, in the person\'s zone', () => {
    const now = new Date('2026-03-08T07:50:00Z');
    const end = exactEnd(7, now);
    expect(end).toBe(formatEnd(new Date(now.getTime() + 7 * 86_400_000)));
    expect(end).toMatch(/\d{4}/); expect(end).toMatch(/\d:\d\d/);
    expect(describeScope({ silos: ['health'], days: 7, mode: 'read' } as never)).toMatch(/for 7 days \(7 x 24 hours, until .*\d:\d\d/);
    expect(describeScope({ silos: ['health'], days: null, mode: 'read' } as never)).toContain('with no end date');
  });
  it('D2: the Share page shows the exact end time next to the days box and each access request', () => {
    const src = fs.readFileSync(path.join(REPO, 'src', 'ui', 'share.ts'), 'utf8');
    expect(src).toContain('id="ends-at"');
    expect(src).toContain('data-ends-for="days"');
    expect(src).toContain('x 24 hours from now');
  });
});

describe('CLI-D17 to D19: the release and install scripts', () => {
  const sets = (root: string) => { fs.mkdirSync(path.join(root, 'bench', 'sets'), { recursive: true }); fs.writeFileSync(path.join(root, 'bench', 'sets', 'set-a.json'), '{\n "author": "some-model",\n "items": [1]\n}\n'); };
  it('D17: the filter strips the author field when its folder is reached through a link, and a leftover field stops the release', () => {
    const real = tmp('real'); const holder = tmp('holder');
    const stage = path.join(real, 'stage'); sets(stage);
    fs.mkdirSync(path.join(real, 'scripts'));
    for (const f of ['export-filter.mjs']) fs.copyFileSync(path.join(REPO, 'scripts', f), path.join(real, 'scripts', f));
    const link = path.join(holder, 'link'); fs.symlinkSync(real, link);
    const r = spawnSync(process.execPath, [path.join(link, 'scripts', 'export-filter.mjs'), stage], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('removed author');
    expect(fs.readFileSync(path.join(stage, 'bench', 'sets', 'set-a.json'), 'utf8')).not.toContain('author');
    // The release script checks the work itself: it imports the checker, so the way the path is spelled cannot hide a miss.
    expect(fs.readFileSync(path.join(REPO, 'scripts', 'package-release.sh'), 'utf8')).toContain('leftoverAuthorFields');
  });
  it('D18: a folder that is not a git checkout is refused, no archive, a sentence', () => {
    const root = tmp('nogit');
    fs.mkdirSync(path.join(root, 'scripts'));
    for (const f of ['package-release.sh', 'export-rules.sh', 'export-filter.mjs']) fs.copyFileSync(path.join(REPO, 'scripts', f), path.join(root, 'scripts', f));
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"shrugbit","version":"9.9.9"}\n');
    const r = spawnSync('sh', [path.join(root, 'scripts', 'package-release.sh')], { encoding: 'utf8', cwd: root, env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(root) } });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('no tracked files');
    expect(fs.existsSync(path.join(root, 'build'))).toBe(false);
  }, 60_000);
  it('D19: install.sh names a missing archive itself, and a refused install leaves no install folder and nothing in the temporary folder', () => {
    const run = (args: string[]) => {
      const dest = path.join(tmp('dest'), 'Shrugbit'); const tdir = tmp('itmp');
      const r = spawnSync('sh', [path.join(REPO, 'install.sh'), ...args], { encoding: 'utf8', cwd: tmp('cwd'), env: { ...process.env, HOME: tmp('ihome'), TMPDIR: tdir, SHRUGBIT_INSTALL_DIR: dest } });
      return { r, dest, tdir, out: `${r.stdout}${r.stderr}` };
    };
    const missing = run(['--from', path.join(tmp('none'), 'nope.tar.gz')]);
    expect(missing.r.status).toBe(1);
    expect(missing.out).not.toMatch(/^cp: /m);
    expect(missing.out).toMatch(/^install: .*nope\.tar\.gz/m);
    const f = path.join(tmp('arch'), 'a.tar.gz'); fs.writeFileSync(f, 'a changed archive');
    for (const a of [run(['--from', f, '--sha256', 'f'.repeat(64)]), run(['--from', 'https://example.invalid/x.tar.gz'])]) {
      expect(a.r.status).toBe(1);
      expect(fs.existsSync(a.dest)).toBe(false);
      expect(fs.readdirSync(a.tdir)).toEqual([]);
    }
    expect(missing.out).toContain('nothing was installed');
  }, 120_000);
});
