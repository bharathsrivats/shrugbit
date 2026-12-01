// `shrugbit connect <app>` (2026-11-18): one command for what a person did by hand, with an exact undo. Every cell runs the real
// command (a child process with a temporary HOME, so the app's real settings path under HOME is a temporary one) or, for the failure
// cells, the same code in this process on a temporary vault. Nothing here touches the real home folder or any real app's settings.
import { describe, it, expect, afterAll, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { authenticate, createGrant, loadGrants, grantActive } from '../src/connect/grants.js';
import { connectApp, disconnectApp, resaveChanges, ConnectRefused } from '../src/connect/connect-app.js';
import { CONNECT_PRESET } from '../src/connect/presets.js';
import { QUICK_APPS } from '../src/ui/share.js';
import { isGuarded, isOwnEntry, unwrapConfig, wrapConfig } from '../src/guard/wrap.js';

const REPO = path.resolve(__dirname, '..');
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) { try { fs.chmodSync(d, 0o700); } catch { /* gone */ } fs.rmSync(d, { recursive: true, force: true }); } });
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

const ORIGINAL = `{
  "mcpServers": {
    "mail": { "command": "node", "args": ["/x/mail.js", "--inbox"], "env": { "API_KEY": "k-123" } },
    "remote-notes": { "url": "https://notes.example/mcp" }
  },
  "globalShortcut": "Cmd+Space"
}
`;

/** A person's computer: a temporary HOME holding the real default settings path of Claude Desktop and Cursor, and the default vault. */
function person(original: string | null = ORIGINAL) {
  const home = tmp('shrugbit-connect-home-');
  const settings = path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  if (original !== null) fs.writeFileSync(settings, original);
  const vault = path.join(home, '.shrugbit');
  return { home, settings, vault };
}
function run(home: string, ...a: string[]) { return runIn(home, {}, ...a); }
function runIn(home: string, extra: NodeJS.ProcessEnv, ...a: string[]) {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home };
  delete env.SHRUGBIT_HOME; delete env.SHRUGBIT_APP_CONFIGS;
  Object.assign(env, extra);
  const r = spawnSync(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), ...a], { cwd: REPO, env, encoding: 'utf8', timeout: 90_000 });
  return { out: `${r.stdout}${r.stderr}`, code: r.status };
}
/** Every file under a folder with its SHA-256: a before and after picture of what a command wrote. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rel of fs.readdirSync(dir, { recursive: true }).map(String).sort()) {
    const f = path.join(dir, rel);
    if (fs.lstatSync(f).isFile()) out[rel] = sha(fs.readFileSync(f));
  }
  return out;
}
const servers = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8')).mcpServers as Record<string, Record<string, unknown> & { env?: Record<string, string> }>;
const grantsOf = (vault: string) => loadGrants(vault);

describe('shrugbit connect', () => {
  it('writes Shrugbit and wraps the other servers in one step, with a backup identical to the original', () => {
    const p = person();
    const r = run(p.home, 'connect', 'Claude Desktop');
    expect(r.code).toBe(0);
    expect(r.out).toContain('Connected Claude Desktop to Shrugbit.');
    expect(r.out).toContain('Guard now stands in front of: mail.');
    expect(r.out).toContain('shrugbit connect "Claude Desktop" --undo');
    const s = servers(p.settings);
    expect(isOwnEntry(s.shrugbit as never)).toBe(true);
    expect(isGuarded(s.mail as never)).toBe(true);
    expect(s.mail.env!.API_KEY).toBe('k-123');
    expect(s['remote-notes']).toEqual({ url: 'https://notes.example/mcp' });
    expect(JSON.parse(fs.readFileSync(p.settings, 'utf8')).globalShortcut).toBe('Cmd+Space');
    const backups = fs.readdirSync(path.dirname(p.settings)).filter(n => n.includes('.before-shrugbit-guard-'));
    expect(backups).toHaveLength(1);
    expect(fs.readFileSync(path.join(path.dirname(p.settings), backups[0]), 'utf8')).toBe(ORIGINAL);
    // The token the app holds opens exactly the connection that was made, and is never printed.
    const token = s.shrugbit.env!.SHRUGBIT_TOKEN;
    expect(r.out).not.toContain(token);
    expect(authenticate(token, p.vault)?.vendor).toBe('Claude Desktop');
  }, 120_000);

  it('makes the grant with exactly the starting scope the Share page uses for that app, nothing wider', () => {
    const p = person();
    expect(run(p.home, 'connect', 'Claude Desktop').code).toBe(0);
    const [g] = grantsOf(p.vault);
    expect(g.vendor).toBe('Claude Desktop');
    expect(g.scope.kinds).toEqual(['about', 'value', 'preference', 'skill', 'memory', 'note']);
    expect(g.scope.shares).toEqual(['personal', 'public']);
    expect(g.scope.silos).toEqual(['style', 'interests', 'learning', 'work', 'other']);
    expect(g.mode).toBe('read');
    expect(g.allowSlice).toBe(true);
    expect(g.allowProposals).toBe(true);
    expect(g.allowAnswers).toBe(false);
    expect(g.preset).toBe('assistant');
    expect(g.origin).toBe('manual');
    expect(Math.round((Date.parse(g.expires!) - Date.parse(g.created)) / 86_400_000)).toBe(90);
    expect(g.terms).toEqual({ noTraining: true, retentionDays: 30, noResale: true });
    expect(g.scope.shares).not.toContain('private');
    // Cursor gets the coding tool's narrower scope: three areas and no proposals.
    const root = tmp('shrugbit-connect-vault-');
    const cursor = path.join(tmp('shrugbit-connect-cursor-'), 'mcp.json');
    fs.writeFileSync(cursor, '{"mcpServers":{}}\n');
    connectApp('Cursor', cursor, { root });
    const c = grantsOf(root)[0];
    expect(c.scope.silos).toEqual(['style', 'learning', 'work']);
    expect([c.allowSlice, c.allowProposals, c.preset]).toEqual([true, false, 'coding']);
  }, 120_000);

  it('uses the same preset for each app as the Share page quick buttons do', () => {
    expect(CONNECT_PRESET['Claude Desktop']).toBe(QUICK_APPS.find(a => a.name === 'Claude')!.preset);
    expect(CONNECT_PRESET.Cursor).toBe(QUICK_APPS.find(a => a.name === 'Cursor')!.preset);
  });

  it('--undo restores the settings byte for byte, ends that connection and no other', () => {
    const p = person();
    const other = createGrant({ vendor: 'Some other app', kinds: ['note' as never], shares: ['personal'] }, p.vault);
    const before = snapshot(path.dirname(p.settings));
    expect(run(p.home, 'connect', 'Claude Desktop').code).toBe(0);
    const token = servers(p.settings).shrugbit.env!.SHRUGBIT_TOKEN;
    expect(authenticate(token, p.vault)).not.toBeNull();
    const r = run(p.home, 'connect', 'Claude Desktop', '--undo');
    expect(r.code).toBe(0);
    expect(r.out).toContain('exactly as they were before (every byte)');
    expect(fs.readFileSync(p.settings, 'utf8')).toBe(ORIGINAL);
    expect(snapshot(path.dirname(p.settings))).toEqual(before); // no backup, record or temp file left behind
    expect(authenticate(token, p.vault)).toBeNull();
    const gs = grantsOf(p.vault);
    expect(gs.find(g => g.vendor === 'Claude Desktop')!.revoked).not.toBeNull();
    expect(gs.find(g => g.id === other.grant.id)!.revoked).toBeNull();
    expect(grantActive(gs.find(g => g.id === other.grant.id)!)).toBe(true);
    expect(authenticate(other.token, p.vault)).not.toBeNull();
    // Nothing to undo now: said plainly, nothing changed.
    const again = run(p.home, 'connect', 'Claude Desktop', '--undo');
    expect(again.code).toBe(1);
    expect(again.out).toContain('has not connected Claude Desktop');
  }, 180_000);

  it('after the person edited the settings since, --undo removes only what connect added and keeps their edit', () => {
    const p = person();
    expect(run(p.home, 'connect', 'Claude Desktop').code).toBe(0);
    const j = JSON.parse(fs.readFileSync(p.settings, 'utf8'));
    j.globalShortcut = 'Cmd+K';
    fs.writeFileSync(p.settings, JSON.stringify(j));
    const r = run(p.home, 'connect', 'Claude Desktop', '--undo');
    expect(r.code).toBe(0);
    expect(r.out).toContain('your other changes were kept');
    const back = JSON.parse(fs.readFileSync(p.settings, 'utf8'));
    expect(back.globalShortcut).toBe('Cmd+K');
    expect(back.mcpServers).toEqual(JSON.parse(ORIGINAL).mcpServers);
    expect(grantsOf(p.vault)[0].revoked).not.toBeNull();
  }, 180_000);

  it('refuses a settings file it cannot read, and changes nothing anywhere', () => {
    for (const bad of ['{ "mcpServers": { "mail": ', '[1, 2]', '']) {
      const p = person(bad);
      const before = snapshot(p.home);
      const r = run(p.home, 'connect', 'Claude Desktop');
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/cannot be read as settings/);
      expect(r.out).toContain('changed nothing');
      expect(fs.readFileSync(p.settings, 'utf8')).toBe(bad);
      const after = snapshot(p.home);
      expect(Object.keys(after).filter(k => !k.startsWith('.npm'))).toEqual(Object.keys(before).filter(k => !k.startsWith('.npm')));
      expect(fs.existsSync(p.vault) ? grantsOf(p.vault) : []).toEqual([]);
    }
  }, 240_000);

  it('refuses when the app has no settings file yet, and changes nothing', () => {
    const p = person(null);
    const r = run(p.home, 'connect', 'Claude Desktop');
    expect(r.code).toBe(1);
    expect(r.out).toContain('there is no settings file');
    expect(fs.readdirSync(path.dirname(p.settings))).toEqual([]);
    expect(fs.existsSync(p.vault)).toBe(false);
  }, 120_000);

  it('a second connect for the same app changes nothing and says it is already connected', () => {
    const p = person();
    expect(run(p.home, 'connect', 'Claude Desktop').code).toBe(0);
    const files = snapshot(p.home);
    const r = run(p.home, 'connect', 'Claude Desktop');
    expect(r.code).toBe(0);
    expect(r.out).toContain('is already connected');
    expect(r.out).toContain('Nothing was changed');
    const after = snapshot(p.home);
    for (const k of Object.keys(files).filter(k => !k.startsWith('.npm'))) expect(after[k]).toBe(files[k]);
    expect(Object.keys(after).filter(k => !k.startsWith('.npm')).length).toBe(Object.keys(files).filter(k => !k.startsWith('.npm')).length);
    expect(grantsOf(p.vault)).toHaveLength(1);
  }, 180_000);

  it('writes only inside the app\'s settings folder and the vault', () => {
    const p = person();
    fs.mkdirSync(path.join(p.home, 'Documents'));
    fs.writeFileSync(path.join(p.home, 'Documents', 'mine.txt'), 'mine');
    const before = snapshot(p.home);
    expect(run(p.home, 'connect', 'Claude Desktop').code).toBe(0);
    const mid = snapshot(p.home);
    expect(run(p.home, 'connect', 'Claude Desktop', '--undo').code).toBe(0);
    const end = snapshot(p.home);
    const allowed = (k: string) => k.startsWith(`Library${path.sep}Application Support${path.sep}Claude${path.sep}`) || k.startsWith(`.shrugbit${path.sep}`) || k.startsWith('.npm');
    for (const snap of [mid, end]) {
      for (const k of new Set([...Object.keys(before), ...Object.keys(snap)])) if (before[k] !== snap[k]) expect(allowed(k), `unexpected change: ${k}`).toBe(true);
    }
    expect(end['Documents/mine.txt']).toBe(before['Documents/mine.txt']);
  }, 180_000);

  it('a failed write ends the new connection and leaves the settings as they were', () => {
    if (process.getuid?.() === 0) return; // a folder cannot be made unwritable for root
    const root = tmp('shrugbit-connect-vault-');
    const dir = tmp('shrugbit-connect-ro-');
    const f = path.join(dir, 'claude_desktop_config.json');
    fs.writeFileSync(f, ORIGINAL);
    fs.chmodSync(dir, 0o500);
    expect(() => connectApp('Claude Desktop', f, { root })).toThrow(ConnectRefused);
    fs.chmodSync(dir, 0o700);
    expect(fs.readFileSync(f, 'utf8')).toBe(ORIGINAL);
    expect(fs.readdirSync(dir)).toEqual(['claude_desktop_config.json']);
    const gs = grantsOf(root);
    expect(gs).toHaveLength(1);
    expect(gs[0].revoked).not.toBeNull();
  });

  it('refuses a hand-added Shrugbit entry, and a file wrapped by "guard wrap", changing nothing', () => {
    const root = tmp('shrugbit-connect-vault-');
    const first = path.join(tmp('shrugbit-connect-a-'), 'claude_desktop_config.json');
    fs.writeFileSync(first, '{"mcpServers":{"shrugbit":{"command":"x"}}}\n');
    expect(() => connectApp('Claude Desktop', first, { root })).toThrow(/added by hand/);
    expect(fs.readFileSync(first, 'utf8')).toBe('{"mcpServers":{"shrugbit":{"command":"x"}}}\n');
    const second = path.join(tmp('shrugbit-connect-b-'), 'claude_desktop_config.json');
    fs.writeFileSync(second, ORIGINAL);
    wrapConfig(second, { command: process.execPath, prefix: ['--import', 'tsx', path.join(REPO, 'src', 'index.ts')] }, new Date(), root);
    const wrapped = fs.readFileSync(second, 'utf8');
    expect(() => connectApp('Claude Desktop', second, { root })).toThrow(/guard wrap/);
    expect(fs.readFileSync(second, 'utf8')).toBe(wrapped);
    expect(() => disconnectApp('Claude Desktop', second, root)).toThrow(/not "connect"/);
    expect(grantsOf(root)).toEqual([]);
  });

  it('"guard unwrap" on a connected file also ends the connection, so none is left without a holder', () => {
    const root = tmp('shrugbit-connect-vault-');
    const f = path.join(tmp('shrugbit-connect-c-'), 'claude_desktop_config.json');
    fs.writeFileSync(f, ORIGINAL);
    const r = connectApp('Claude Desktop', f, { root });
    const token = servers(f).shrugbit.env!.SHRUGBIT_TOKEN;
    expect(authenticate(token, root)).not.toBeNull();
    const u = unwrapConfig(f, root);
    expect(u).toMatchObject({ restored: 'backup', grantId: r.grantId, revoked: true });
    expect(fs.readFileSync(f, 'utf8')).toBe(ORIGINAL);
    expect(authenticate(token, root)).toBeNull();
  });

  // Review R3 B-2: the undo record is written BEFORE the settings are renamed into place, so a failure at any step leaves the
  // settings as they were, and the words "the settings were not changed" are always true.
  describe('a write that fails at each step leaves the settings untouched and says so truthfully', () => {
    afterEach(() => { vi.restoreAllMocks(); });
    const setup = () => {
      const root = tmp('shrugbit-connect-vault-');
      const dir = tmp('shrugbit-connect-fail-');
      const f = path.join(dir, 'claude_desktop_config.json');
      fs.writeFileSync(f, ORIGINAL);
      return { root, dir, f };
    };
    const enospc = () => Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    const recordKeys = (root: string) => { const f = path.join(root, 'guard', 'wrapped.json'); return fs.existsSync(f) ? Object.keys(JSON.parse(fs.readFileSync(f, 'utf8'))) : []; };
    const cases: Array<[string, (f: string) => void]> = [
      ['the undo record next to the settings (ENOSPC)', () => {
        const real = fs.writeFileSync;
        vi.spyOn(fs, 'writeFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, ...r: unknown[]) => { if (String(p).endsWith('.shrugbit-guard.json')) throw enospc(); return (real as (...a: unknown[]) => void)(p, ...r); }) as typeof fs.writeFileSync);
      }],
      ['the vault record of it (ENOSPC)', () => {
        const real = fs.openSync;
        vi.spyOn(fs, 'openSync').mockImplementation(((p: fs.PathLike, ...r: unknown[]) => { if (String(p).includes('wrapped.json')) throw enospc(); return (real as (...a: unknown[]) => number)(p, ...r); }) as typeof fs.openSync);
      }],
      ['the rename that puts the new settings in place', (f) => {
        const real = fs.renameSync;
        vi.spyOn(fs, 'renameSync').mockImplementation(((a: fs.PathLike, b: fs.PathLike) => { if (String(b) === f) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }); return real(a, b); }) as typeof fs.renameSync);
      }],
    ];
    for (const [name, inject] of cases) {
      it(`fails at ${name}`, () => {
        const { root, dir, f } = setup();
        inject(f);
        let msg = '';
        try { connectApp('Claude Desktop', f, { root }); } catch (e) { msg = (e as Error).message; }
        vi.restoreAllMocks();
        expect(msg).toContain('The settings were not changed');
        // ...and it is true: the same bytes, nothing left beside them, no record anywhere, the new connection ended.
        expect(fs.readFileSync(f, 'utf8')).toBe(ORIGINAL);
        expect(fs.readdirSync(dir)).toEqual(['claude_desktop_config.json']);
        expect(recordKeys(root)).toEqual([]);
        const gs = grantsOf(root);
        expect(gs).toHaveLength(1);
        expect(gs[0].revoked).not.toBeNull();
        // The person is not stranded: connect works the next time, and undo restores the file.
        expect(connectApp('Claude Desktop', f, { root }).status).toBe('connected');
        expect(disconnectApp('Claude Desktop', f, root).restored).toBe('backup');
        expect(fs.readFileSync(f, 'utf8')).toBe(ORIGINAL);
      });
    }
  });

  // Review R3 B-1: the copy of the settings from before holds the app's other secrets; it does not outlast the undo.
  it('after an undo through the entries path, the backup is gone too', () => {
    const p = person(ORIGINAL.replace('k-123', 'SECRET-9'));
    expect(run(p.home, 'connect', 'Claude Desktop').code).toBe(0);
    const j = JSON.parse(fs.readFileSync(p.settings, 'utf8'));
    j.globalShortcut = 'Cmd+K';
    fs.writeFileSync(p.settings, JSON.stringify(j));
    const r = run(p.home, 'connect', 'Claude Desktop', '--undo');
    expect(r.code).toBe(0);
    expect(r.out).not.toContain('still at');
    expect(fs.readdirSync(path.dirname(p.settings))).toEqual(['claude_desktop_config.json']);
  }, 120_000);

  it('a backup that fails its check is not deleted on the record\'s word: its exact path is printed with a warning', () => {
    const p = person();
    expect(run(p.home, 'connect', 'Claude Desktop').code).toBe(0);
    const dir = path.dirname(p.settings);
    const backup = path.join(dir, fs.readdirSync(dir).find(n => n.includes('.before-shrugbit-guard-'))!);
    fs.appendFileSync(backup, ' ');
    const r = run(p.home, 'connect', 'Claude Desktop', '--undo');
    expect(r.code).toBe(0);
    expect(r.out).toContain(`still at ${backup}`);
    expect(r.out).toContain("other servers' secrets");
    expect(fs.existsSync(backup)).toBe(true);
    expect(servers(p.settings).mail.command).toBe('node');
  }, 120_000);

  // Review R3 B-4.
  it('undo under another SHRUGBIT_HOME names the vault the connection was made with', () => {
    const p = person();
    const ws = tmp('shrugbit-connect-ws-');
    expect(runIn(p.home, { SHRUGBIT_HOME: ws }, 'connect', 'Claude Desktop').code).toBe(0);
    const connected = fs.readFileSync(p.settings, 'utf8');
    const r = run(p.home, 'connect', 'Claude Desktop', '--undo');
    expect(r.code).toBe(1);
    expect(r.out).toContain(`the vault at ${ws}`);
    expect(r.out).toContain('SHRUGBIT_HOME');
    expect(r.out).not.toContain('not written by this Shrugbit');
    expect(fs.readFileSync(p.settings, 'utf8')).toBe(connected);
    // With the right vault it undoes.
    expect(runIn(p.home, { SHRUGBIT_HOME: ws }, 'connect', 'Claude Desktop', '--undo').code).toBe(0);
    expect(fs.readFileSync(p.settings, 'utf8')).toBe(ORIGINAL);
  }, 180_000);

  // Review R3 B-3.
  it('says in plain words when saving the settings again changes a repeated key or an oversized number, and undo is still exact', () => {
    const odd = '{\n  "mcpServers": { "mail": { "command": "node", "args": [] } },\n  "a": 1, "a": 2,\n  "id": 12345678901234567890\n}\n';
    const p = person(odd);
    const r = run(p.home, 'connect', 'Claude Desktop');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Note: Your settings contained a key written twice in one place \(the file keeps only the last one\) and a whole number too large to store exactly \(it is rounded\)\./);
    expect(run(p.home, 'connect', 'Claude Desktop', '--undo').code).toBe(0);
    expect(fs.readFileSync(p.settings, 'utf8')).toBe(odd);
    const plain = person();
    expect(run(plain.home, 'connect', 'Claude Desktop').out).not.toContain('Note:');
  }, 180_000);

  it('the scan for those two cases does not cry wolf', () => {
    expect(resaveChanges('{"a":{"x":1},"b":{"x":2},"s":"a\\"b","t":"12345678901234567890","n":9007199254740991,"f":1.5,"l":[{"k":1},{"k":2}]}')).toEqual({ repeatedKeys: false, bigNumbers: false });
    expect(resaveChanges('{"a":{"x":1,"x":2}}')).toEqual({ repeatedKeys: true, bigNumbers: false });
    expect(resaveChanges('{"l":[{"k":1,"k":1}]}').repeatedKeys).toBe(true);
    expect(resaveChanges('{"n":9007199254740993}').bigNumbers).toBe(true);
    expect(resaveChanges('{"n":-12345678901234567890}').bigNumbers).toBe(true);
  });

  it('after a plain "guard wrap" undo through the entries path, the copy stays (that command\'s own rule) and is named', () => {
    const root = tmp('shrugbit-connect-vault-');
    const f = path.join(tmp('shrugbit-connect-d-'), 'mcp.json');
    fs.writeFileSync(f, ORIGINAL);
    const w = wrapConfig(f, { command: process.execPath, prefix: ['--import', 'tsx', path.join(REPO, 'src', 'index.ts')] }, new Date(), root);
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    j.globalShortcut = 'Cmd+K';
    fs.writeFileSync(f, JSON.stringify(j));
    const u = unwrapConfig(f, root);
    expect(u.restored).toBe('entries');
    expect(u.leftBackup).toBe(w.backup);
    expect(fs.existsSync(w.backup)).toBe(true);
  });
});
