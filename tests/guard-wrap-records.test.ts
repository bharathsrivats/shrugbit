// Found 2026-10-27 by the demo journey's "Check Shrugbit yourself" step: Guard's undo records (guard/wrapped.json) were written
// as plain text inside an encrypted vault. They are now sealed like every other file, and a locked vault refuses wrap
// before anything changes.
import { describe, expect, it, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { encryptVault, forgetRoot, lock } from '../src/secure/vault-fs.js';
import { unwrapConfig, wrapConfig } from '../src/guard/wrap.js';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-wraprec-')); dirs.push(d); return d; };
const SELF = { command: '/usr/bin/true', prefix: ['shrugbit'] };
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
function setup() {
  const home = tmp(); const apps = tmp();
  fs.writeFileSync(path.join(home, 'note.md'), 'x');
  encryptVault(home, { passphrase: 'made-up passphrase for a test vault' });
  const f = path.join(apps, 'claude_desktop_config.json');
  fs.writeFileSync(f, JSON.stringify({ mcpServers: { Mail: { command: 'mail-server', args: [] } } }, null, 2));
  return { home, f };
}

describe("Guard's undo records in an encrypted vault", () => {
  it('are sealed on disk, and wrap then unwrap still restores the file exactly', () => {
    const { home, f } = setup();
    const before = sha(fs.readFileSync(f));
    wrapConfig(f, SELF, new Date(), home);
    const onDisk = fs.readFileSync(path.join(home, 'guard', 'wrapped.json'));
    expect(onDisk.toString('utf8').trimStart().startsWith('{')).toBe(false);
    expect(onDisk.toString('utf8')).not.toContain('claude_desktop_config');
    expect(unwrapConfig(f, home).restored).toBe('backup');
    expect(sha(fs.readFileSync(f))).toBe(before);
  });
  it('a locked vault refuses wrap before the settings change', () => {
    const { home, f } = setup();
    const before = sha(fs.readFileSync(f));
    lock(home);
    expect(() => wrapConfig(f, SELF, new Date(), home)).toThrow();
    expect(sha(fs.readFileSync(f))).toBe(before);
    expect(fs.existsSync(`${f}.shrugbit-guard.json`)).toBe(false);
  });
});
