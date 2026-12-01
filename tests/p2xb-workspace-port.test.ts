// H7-4 (2026-11-29): a new workspace could be given a forgotten one's port while that one was still running, with its apps still calling
// it. A forgotten workspace's ports are now remembered and never given out again. And, not a change but checked here with real servers:
// the one-server-per-vault lock refuses a second server on a forgotten workspace's folder.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createWorkspace, forgetWorkspace, listWorkspaces } from '../src/workspaces.js';

const REPO = path.resolve(__dirname, '..');
const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const fresh = () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-p2xb-ws-')); roots.push(base);
  return { ...process.env, SHRUGBIT_WORKSPACES_FILE: path.join(base, 'workspaces.json'), SHRUGBIT_WORKSPACES_DIR: path.join(base, 'spaces'), SHRUGBIT_HOME: path.join(base, 'personal'), SHRUGBIT_REVOKED_FILE: path.join(base, 'revoked.jsonl'), SHRUGBIT_OLLAMA_URL: 'http://127.0.0.1:1', NODE_NO_WARNINGS: '1' };
};

describe('a forgotten workspace\'s ports', () => {
  it('are never given to a later one, however many are forgotten and made, and listing them shows nothing new', () => {
    const env = fresh();
    const seen = new Set<number>();
    for (let i = 0; i < 6; i++) {
      const w = createWorkspace(`Client ${i}`, {}, env);
      expect(seen.has(w.port) || seen.has(w.port + 1), `port ${w.port}`).toBe(false);
      seen.add(w.port); seen.add(w.port + 1);
      if (i !== 3) forgetWorkspace(w.name, env);
    }
    expect(listWorkspaces(env).map(w => w.name)).toEqual(['Personal', 'Client 3']);
  });
  it('a list whose remembered ports are damaged is refused, as any damaged list is', () => {
    const env = fresh();
    fs.writeFileSync(env.SHRUGBIT_WORKSPACES_FILE, JSON.stringify({ v: 1, workspaces: [], retired: 'x' }));
    expect(() => createWorkspace('Anything', {}, env)).toThrow(/damaged/);
  });
});

describe('a forgotten workspace still running', () => {
  it('a second server on its folder is refused by the lock, and the first keeps answering', async () => {
    const env = fresh();
    const w = createWorkspace('Made-up client', {}, env);
    const free = async () => { for (let p = 4920; p < 4990; p += 2) { const ok = async (q: number) => new Promise<boolean>(r => { const s = net.createServer(); s.once('error', () => r(false)); s.listen(q, '127.0.0.1', () => s.close(() => r(true))); }); if (!used.has(p) && await ok(p) && await ok(p + 1)) { used.add(p); return p; } } throw new Error('no free port'); };
    const used = new Set<number>();
    const a = await free(), b = await free();
    const serve = ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), 'serve'];
    const e = { ...env, SHRUGBIT_HOME: w.root };
    const first = spawn(process.execPath, [...serve, String(a), '--mcp-port', String(a + 1)], { cwd: REPO, env: e, stdio: 'ignore' });
    const up = () => new Promise<boolean>(r => { const s = net.connect(a, '127.0.0.1'); s.once('connect', () => { s.destroy(); r(true); }); s.once('error', () => r(false)); });
    try {
      for (let i = 0; i < 160 && !(await up()); i++) await new Promise(r => setTimeout(r, 250));
      expect(await up()).toBe(true);
      forgetWorkspace(w.name, env);
      const second = spawnSync(process.execPath, [...serve, String(b), '--mcp-port', String(b + 1)], { cwd: REPO, env: e, encoding: 'utf8', timeout: 40_000 });
      expect(second.status, second.stderr).toBe(1);
      expect(second.stderr).toMatch(/already running for this vault/);
      expect(await up()).toBe(true);
    } finally { first.kill('SIGTERM'); await new Promise(r => setTimeout(r, 1500)); first.kill('SIGKILL'); }
  }, 120_000);
});
