// STD-3 (2026-11-28, cov2/stdio.md): `shrugbit mcp` (stdio) said "the vault is locked" at start-up when the connections list was damaged,
// so the person would unlock a vault that was already open and nothing would change. Now it says the list cannot be read. The real command
// in a child process, a made-up home folder with a damaged grants.json, a made-up key; every request is still refused.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSX = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-std3-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('STD-3: a damaged connections list is named at stdio start-up', () => {
  it('stderr says the list cannot be read, not that the vault is locked; a request is refused', async () => {
    const root = path.join(dir, 'home');
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, 'grants.json'), '{"grants": [ this is not json');
    const env = { ...process.env, HOME: path.join(dir, 'h'), SHRUGBIT_HOME: root, SHRUGBIT_TOKEN: 'sbt_' + 'madeupkey000000000000000000' };
    const r = await new Promise<{ out: string; err: string }>(res => {
      const c = execFile(process.execPath, ['--import', TSX, path.join(REPO, 'src', 'index.ts'), 'mcp'], { env, timeout: 40_000 }, (_e, out, err) => res({ out: String(out), err: String(err) }));
      c.stdin!.end(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })}\n`);
    });
    expect(r.err).toContain('list of connections cannot be read');
    expect(r.err).not.toContain('vault is locked');
    expect(r.out).toContain('"error"');
  }, 60_000);
});
