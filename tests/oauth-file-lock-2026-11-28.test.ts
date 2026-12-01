// S-4 (2026-11-28): oauth.json was read, changed and written whole with no file lock, so the HTTP server and the stdio server
// could write over each other's change. Every change now takes the file's lock: while another live process holds it, the
// change is refused and the file is left as it was.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { issueTokens } from '../src/connect/oauth.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

describe('oauth.json changes take its file lock (S-4)', () => {
  it('a change waits for a lock another live process holds, then refuses without writing', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-oauth-lock-'));
    roots.push(root);
    issueTokens('g_made_up', 'c_made_up', 'http://127.0.0.1:9/mcp', root);
    const file = path.join(root, 'connect', 'oauth.json');
    const before = fs.readFileSync(file);
    // The parent process (the test runner) is alive, so the lock reads as held by another running Shrugbit.
    fs.writeFileSync(`${file}.lock`, `${process.ppid}:0123456789abcdef`);
    try {
      expect(() => issueTokens('g_made_up', 'c_made_up', 'http://127.0.0.1:9/mcp', root)).toThrow(/busy/);
      expect(fs.readFileSync(file).equals(before)).toBe(true);
    } finally { fs.rmSync(`${file}.lock`, { force: true }); }
    expect(issueTokens('g_made_up', 'c_made_up', 'http://127.0.0.1:9/mcp', root).token_type).toBe('Bearer');
  }, 20_000);
});
