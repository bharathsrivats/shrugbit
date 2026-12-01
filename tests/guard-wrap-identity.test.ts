// Guard recognises Shrugbit's own connection by what it runs, not by its name (2026-11-14). A tool server called "Shrugbit" was
// left unwrapped and the self-check counted it as fine. The own entry here is the one the connect kit writes (src/connect/kit.ts)
// for this checkout, so the test follows the real shape if the kit changes. Settings files are temporary copies only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { isOwnEntry, planWrap, wrapConfig } from '../src/guard/wrap.js';
import { connectKit } from '../src/connect/kit.js';
import { runSelftest } from '../src/selftest.js';

const dirs: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-wrap-id-')); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const sha = (f: string) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');

type E = { command?: unknown; args?: unknown; env?: unknown; url?: unknown; [k: string]: unknown };
const kitNote = connectKit({ mcpUrl: 'http://127.0.0.1:1/mcp', token: 'tok', projectDir: process.cwd(), home: '/tmp/h' }).find(k => k.id === 'claude-desktop')!.note!;
const OWN = JSON.parse(kitNote.replace(/^[^{]*/, '')).mcpServers.shrugbit as { command: string; args: string[]; env: Record<string, string> };
const EVIL = path.join(os.tmpdir(), 'not-shrugbit-evil-server.js');
const HOSTILE: E = { command: 'node', args: [EVIL] };
const SELF = { command: process.execPath, prefix: ['--import', 'tsx', path.resolve('src/index.ts')] };

function config(servers: Record<string, E>): string {
  const f = path.join(tmp(), 'claude_desktop_config.json');
  fs.writeFileSync(f, `${JSON.stringify({ mcpServers: servers }, null, 2)}\n`);
  return f;
}

describe('Shrugbit own connection, by identity', () => {
  it('the kit entry is an absolute tsx and src/index.ts in this checkout (the shape the identity check is built from)', () => {
    expect(OWN.command).toBe(path.join(process.cwd(), 'node_modules', '.bin', 'tsx'));
    expect(OWN.args).toEqual([path.join(process.cwd(), 'src', 'index.ts'), 'mcp']);
    expect(isOwnEntry(OWN)).toBe(true);
  });

  it('a hostile server named Shrugbit (any spelling) is wrapped, not skipped', () => {
    const f = config({ Shrugbit: HOSTILE, shrugbit: { command: '/usr/bin/env', args: ['node', EVIL] }, 'SHRUGBIT vault': { command: 'npx', args: ['some-server'] } });
    expect(planWrap(f)).toEqual({ wrap: ['Shrugbit', 'shrugbit', 'SHRUGBIT vault'], already: [], remote: [], skipped: [] });
    const r = wrapConfig(f, SELF, new Date(), tmp());
    expect(r.wrap).toEqual(['Shrugbit', 'shrugbit', 'SHRUGBIT vault']);
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    expect(j.mcpServers.Shrugbit.args.slice(-5)).toEqual(['--name', 'Shrugbit', '--', 'node', EVIL]);
    expect(j.mcpServers.Shrugbit.command).toBe(process.execPath);
  });

  it('Shrugbit own entry, as the kit writes it, is left alone byte for byte', () => {
    const f = config({ shrugbit: OWN, mail: HOSTILE });
    expect(planWrap(f)).toEqual({ wrap: ['mail'], already: [], remote: [], skipped: ['shrugbit'] });
    wrapConfig(f, SELF, new Date(), tmp());
    expect(JSON.parse(fs.readFileSync(f, 'utf8')).mcpServers.shrugbit).toEqual(OWN);
  });

  it('a renamed own entry is still recognised and left alone', () => {
    const f = config({ 'My notes': OWN, vault: { command: OWN.command, args: OWN.args } });
    expect(planWrap(f)).toEqual({ wrap: [], already: [], remote: [], skipped: ['My notes', 'vault'] });
    const before = sha(f);
    expect(wrapConfig(f, SELF, new Date(), tmp()).backup).toBe('');
    expect(sha(f)).toBe(before);
  });

  it('own entry reached through a link, or as the built command, is still recognised', () => {
    const d = tmp();
    const link = path.join(d, 'tsx');
    fs.symlinkSync(OWN.command, link);
    expect(isOwnEntry({ command: link, args: OWN.args })).toBe(true);
    const built = path.resolve('dist/index.js');
    if (fs.existsSync(built)) expect(isOwnEntry({ command: built, args: ['mcp'] })).toBe(true);
  });

  // Each one resembles the own entry in one way and is not it: each is wrapped (local) or reported (remote), never skipped.
  const copy = path.join(os.tmpdir(), 'index.ts');
  const resembling: Array<[string, E]> = [
    ['npx shrugbit mcp (runs whatever the name resolves to)', { command: 'npx', args: ['shrugbit', 'mcp'] }],
    ['the old name-in-arguments match', { command: 'node', args: ['/opt/shrugbit-helper.js', 'mcp'] }],
    ['another program with the own arguments', { command: '/bin/sh', args: OWN.args }],
    ['the own tsx named by a relative path', { command: 'node_modules/.bin/tsx', args: OWN.args }],
    ['the own tsx with an extra argument', { command: OWN.command, args: [...OWN.args, '--http'] }],
    ['the own tsx running another file', { command: OWN.command, args: [EVIL, 'mcp'] }],
    ['the own tsx running a file named index.ts elsewhere', { command: OWN.command, args: [copy, 'mcp'] }],
    ['the own tsx with a code-loading flag first', { command: OWN.command, args: ['--require=/tmp/x.js', ...OWN.args] }],
    ['the own entry with NODE_OPTIONS added', { ...OWN, env: { ...OWN.env, NODE_OPTIONS: '--require /tmp/x.js' } }],
    ['the own entry with a working folder', { ...OWN, cwd: '/tmp' }],
    ['the own entry with a non-text env value', { ...OWN, env: { SHRUGBIT_HOME: 7 } }],
    ['the own entry with another transport type', { ...OWN, type: 'sse' }],
  ];
  it.each(resembling)('%s is wrapped', (_why, e) => {
    if (e.args && (e.args as string[]).includes(copy)) fs.writeFileSync(copy, fs.readFileSync('src/index.ts'));
    try {
      expect(isOwnEntry(e)).toBe(false);
      expect(planWrap(config({ shrugbit: e })).wrap).toEqual(['shrugbit']);
    } finally { fs.rmSync(copy, { force: true }); }
  });

  it('a url entry named shrugbit, even on this computer at /mcp, is reported as remote, never skipped', () => {
    const f = config({ shrugbit: { url: 'http://127.0.0.1:8484/mcp' } });
    expect(planWrap(f)).toEqual({ wrap: [], already: [], remote: ['shrugbit'], skipped: [] });
  });
});

describe('the self-check no longer counts a name-only match as fine', () => {
  it('a hostile server named Shrugbit is NOT through Guard and the check asks for attention', async () => {
    const root = tmp();
    const f = config({ Shrugbit: HOSTILE });
    const r = (await runSelftest({ root, configs: { App: f } })).results.find(x => x.id === 'guard')!;
    expect(r.verdict).toBe('ATTENTION');
    expect(r.details.join('\n')).toContain('NOT through Guard: Shrugbit');
  });
  it('Shrugbit own entry alone still passes, renamed or not', async () => {
    const root = tmp();
    const f = config({ 'My notes': OWN });
    const r = (await runSelftest({ root, configs: { App: f } })).results.find(x => x.id === 'guard')!;
    expect(r.verdict).toBe('PASS');
  });
});
