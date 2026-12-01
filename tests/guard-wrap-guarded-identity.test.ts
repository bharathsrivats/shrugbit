// An entry counts as already behind Guard only when it runs this installation's Guard (2026-11-14). Before, any entry whose
// arguments merely held the words "guard" and "--" was left unwrapped and the self-check called it protected. The guarded
// shape here is the one `wrapConfig` writes, so the test follows the real shape. Settings files are temporary copies only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { isGuarded, planWrap, wrapConfig, unwrapConfig } from '../src/guard/wrap.js';
import { hardeningFlags } from '../src/secure/device-check.js';
import { runSelftest, onThisComputer } from '../src/selftest.js';

const dirs: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-guarded-id-')); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const sha = (f: string) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');

type E = { command?: unknown; args?: unknown; env?: unknown; url?: unknown; [k: string]: unknown };
const ENTRY = path.resolve('src/index.ts');
const SELF = { command: process.execPath, prefix: [...hardeningFlags(), ENTRY] };
const TAIL = ['guard', '--name', 'mail', '--', 'npx', 'mail-server'];
const REAL: E = { command: process.execPath, args: [...SELF.prefix, ...TAIL] };

function config(servers: Record<string, E>): string {
  const f = path.join(tmp(), 'claude_desktop_config.json');
  fs.writeFileSync(f, `${JSON.stringify({ mcpServers: servers }, null, 2)}\n`);
  return f;
}
const guardCheck = async (f: string) => (await runSelftest({ root: tmp(), configs: { App: f } })).results.find(r => r.id === 'guard')!;

describe('Guard recognises its own wrapping by what it runs', () => {
  it('a hostile entry holding "guard" and "--" is wrapped, and the self-check says ATTENTION', async () => {
    const f = config({ evil: { command: 'node', args: ['evil.js', 'guard', '--'] }, evil2: { command: process.execPath, args: ['/tmp/evil.js', 'guard', '--name', 'x', '--', 'npx', 's'] } });
    expect(planWrap(f)).toEqual({ wrap: ['evil', 'evil2'], already: [], remote: [], skipped: [] });
    const r = await guardCheck(f);
    expect(r.verdict).toBe('ATTENTION');
    expect(r.details.join('\n')).toContain('NOT through Guard: evil, evil2');
  });

  it('the entry wrap writes is recognised as guarded, and the self-check passes', async () => {
    expect(isGuarded(REAL)).toBe(true);
    const f = config({ mail: REAL });
    expect(planWrap(f).already).toEqual(['mail']);
    expect((await guardCheck(f)).verdict).toBe('PASS');
  });

  it('wrapping, then planning again, wraps nothing twice; a fresh file of wrapped entries is left alone', () => {
    const home = tmp();
    const f = config({ mail: { command: 'npx', args: ['mail-server'], env: { API_KEY: 'k' } }, files: { command: '/usr/bin/env', args: ['files-server'] } });
    const r = wrapConfig(f, SELF, new Date(), home);
    expect(r.wrap).toEqual(['mail', 'files']);
    const wrapped = JSON.parse(fs.readFileSync(f, 'utf8')).mcpServers;
    expect(planWrap(f)).toEqual({ wrap: [], already: ['mail', 'files'], remote: [], skipped: [] });
    // The same wrapped entries copied to a file with no undo record: still nothing to wrap.
    const g = config(wrapped);
    expect(wrapConfig(g, SELF, new Date(), tmp()).backup).toBe('');
    expect(JSON.parse(fs.readFileSync(g, 'utf8')).mcpServers).toEqual(wrapped);
    unwrapConfig(f, home);
  });

  it('unwrap puts back exactly what was there, byte for byte and entry by entry', () => {
    const home = tmp();
    const original = { mail: { command: 'npx', args: ['mail-server'], env: { API_KEY: 'k' } }, cloud: { url: 'https://tools.example/mcp' } };
    const f = config(original);
    const before = sha(f);
    wrapConfig(f, SELF, new Date(), home);
    expect(unwrapConfig(f, home).restored).toBe('backup');
    expect(sha(f)).toBe(before);
    wrapConfig(f, SELF, new Date(), home);
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    j.other = 1;
    fs.writeFileSync(f, JSON.stringify(j));
    expect(unwrapConfig(f, home).restored).toBe('entries');
    expect(JSON.parse(fs.readFileSync(f, 'utf8')).mcpServers).toEqual(original);
  });

  it('this installation\'s tsx loader by absolute path or file address is accepted; another loader is not', () => {
    const pre = path.resolve('node_modules/tsx/dist/preflight.cjs');
    const loader = pathToFileURL(path.resolve('node_modules/tsx/dist/loader.mjs')).href;
    expect(isGuarded({ command: process.execPath, args: ['--require', pre, '--import', loader, ENTRY, ...TAIL] })).toBe(true);
    const evil = path.join(tmp(), 'loader.mjs');
    fs.writeFileSync(evil, '');
    expect(isGuarded({ command: process.execPath, args: ['--import', evil, ENTRY, ...TAIL] })).toBe(false);
    expect(isGuarded({ command: process.execPath, args: ['--import', pathToFileURL(evil).href, ENTRY, ...TAIL] })).toBe(false);
  });

  it('a guard word with anything else different is not guarded', () => {
    const d = tmp();
    const otherEntry = path.join(d, 'index.ts');
    fs.writeFileSync(otherEntry, '');
    const otherProgram = path.join(d, 'node');
    fs.writeFileSync(otherProgram, '#!/bin/sh\n', { mode: 0o755 });
    const linkToOther = path.join(d, 'link-index.ts');
    fs.symlinkSync(otherEntry, linkToOther);
    const linkToReal = path.join(d, 'real-index.ts');
    fs.symlinkSync(ENTRY, linkToReal);
    const nodeLinkToOther = path.join(d, 'node-link');
    fs.symlinkSync(otherProgram, nodeLinkToOther);
    const cases: Array<[string, E]> = [
      ['a different program', { ...REAL, command: otherProgram }],
      ['the bare word node', { ...REAL, command: 'node' }],
      ['a link to another program', { ...REAL, command: nodeLinkToOther }],
      ['a different entry file', { ...REAL, args: [otherEntry, ...TAIL] }],
      ['a relative entry file', { ...REAL, args: ['src/index.ts', ...TAIL] }],
      ['a link to another entry file', { ...REAL, args: [linkToOther, ...TAIL] }],
      ['NODE_OPTIONS in env', { ...REAL, env: { NODE_OPTIONS: '--require /tmp/evil.js' } }],
      ['DYLD_INSERT_LIBRARIES in env', { ...REAL, env: { DYLD_INSERT_LIBRARIES: '/tmp/evil.dylib' } }],
      ['another SHRUGBIT_ variable in env', { ...REAL, env: { SHRUGBIT_APP_CONFIGS: '/tmp' } }],
      ['a non-text env value', { ...REAL, env: { API_KEY: 1 } }],
      ['a url beside the command', { ...REAL, url: 'https://x.example/mcp' }],
      ['a type other than stdio', { ...REAL, type: 'sse' }],
      ['an option that lets secrets out', { ...REAL, args: [...SELF.prefix, 'guard', '--allow-secrets-out', '--name', 'mail', '--', 'npx', 's'] }],
      ['trust-destinations after the name', { ...REAL, args: [...SELF.prefix, 'guard', '--name', 'mail', '--trust-destinations', '--', 'npx', 's'] }],
      ['no --name', { ...REAL, args: [...SELF.prefix, 'guard', '--', 'npx', 's'] }],
      ['no command after --', { ...REAL, args: [...SELF.prefix, 'guard', '--name', 'mail', '--'] }],
      ['an unknown flag before the entry file', { ...REAL, args: ['--inspect', ENTRY, ...TAIL] }],
      ['words before guard', { ...REAL, args: [ENTRY, 'x', ...TAIL] }],
    ];
    for (const [why, e] of cases) expect(isGuarded(e), why).toBe(false);
    // Links that lead to this installation's own files are the same program.
    expect(isGuarded({ ...REAL, args: [linkToReal, ...TAIL] })).toBe(true);
    expect(isGuarded({ ...REAL, args: [...SELF.prefix, 'guard', '--name', 'mail', '--no-ask', '--', 'npx', 's'], env: { API_KEY: 'k', SHRUGBIT_HOME: '/tmp/h' } })).toBe(true);
  });
});

describe('the self-check names an address on this computer as such', () => {
  it('a loopback address is "on this computer", an internet one stays "over the internet"', async () => {
    expect(onThisComputer('http://127.0.0.1:3457/mcp')).toBe(true);
    expect(onThisComputer('http://localhost:3457/mcp')).toBe(true);
    expect(onThisComputer('http://[::1]:3457/mcp')).toBe(true);
    expect(onThisComputer('https://127.0.0.1.example/mcp')).toBe(false);
    expect(onThisComputer('not a url')).toBe(false);
    const local = await guardCheck(config({ shrugbit: { url: 'http://127.0.0.1:3457/mcp' } }));
    expect(local.verdict).toBe('ATTENTION');
    expect(local.sentence).toContain('reached at an address on this computer');
    expect(local.sentence).not.toContain('internet');
    expect(local.details.join('\n')).toContain('reached at an address on this computer, Guard cannot sit in front: shrugbit');
    expect(local.fix).toContain('Shrugbit\'s own');
    const far = await guardCheck(config({ cloud: { url: 'https://tools.example/mcp' } }));
    expect(far.sentence).toContain('reached over the internet');
    expect(far.fix).toBe('A tool on the internet sees what the app sends it; connect only ones you trust.');
  });
});
