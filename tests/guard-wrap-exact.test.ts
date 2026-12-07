// Found 2026-10-27 by the usability study: Undo put the settings back byte for byte but changed the file from 644 to 600
// and left the copy from before in the app's folder; and a wrapped server, started by the app without SHRUGBIT_HOME,
// reported to the default vault instead of the workspace that pressed Protect.
import { describe, expect, it, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { unwrapConfig, wrapConfig } from '../src/guard/wrap.js';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-wrapexact-')); dirs.push(d); return d; };
const SELF = { command: '/usr/bin/true', prefix: ['shrugbit'] };
const sha = (f: string) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const mode = (f: string) => fs.statSync(f).mode & 0o777;
function setup() {
  const home = tmp(); const apps = tmp();
  const f = path.join(apps, 'claude_desktop_config.json');
  fs.writeFileSync(f, JSON.stringify({ mcpServers: { Mail: { command: 'mail-server', args: ['--inbox'], env: { MAIL_USER: 'sam' } } } }, null, 2));
  fs.chmodSync(f, 0o644);
  return { home, f };
}

describe('Guard Undo is exact, and Guard reports to the vault that protected the app', () => {
  it('undo puts back the content and the permissions, and removes its own copy from before', () => {
    const { home, f } = setup();
    const before = sha(f);
    const r = wrapConfig(f, SELF, new Date(), home);
    expect(fs.existsSync(r.backup)).toBe(true);
    expect(unwrapConfig(f, home).restored).toBe('backup');
    expect(sha(f)).toBe(before);
    expect(mode(f)).toBe(0o644);
    expect(fs.existsSync(r.backup)).toBe(false);
  });
  it('undo by entries (the file changed since) keeps the copy from before and the permissions', () => {
    const { home, f } = setup();
    const r = wrapConfig(f, SELF, new Date(), home);
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    j.mcpServers.Notes = { command: 'notes-server' };
    fs.writeFileSync(f, JSON.stringify(j, null, 2));
    expect(unwrapConfig(f, home).restored).toBe('entries');
    expect(mode(f)).toBe(0o644);
    expect(fs.existsSync(r.backup)).toBe(true);
    expect(JSON.parse(fs.readFileSync(f, 'utf8')).mcpServers.Mail).toEqual({ command: 'mail-server', args: ['--inbox'], env: { MAIL_USER: 'sam' } });
  });
  it('each wrapped server carries the vault folder, keeps its own settings, and undo takes the folder away again', () => {
    const { home, f } = setup();
    wrapConfig(f, SELF, new Date(), home);
    const mail = JSON.parse(fs.readFileSync(f, 'utf8')).mcpServers.Mail;
    expect(mail.env).toEqual({ MAIL_USER: 'sam', SHRUGBIT_HOME: home });
    expect(mail.args.slice(-2)).toEqual(['mail-server', '--inbox']);
    unwrapConfig(f, home);
    expect(JSON.parse(fs.readFileSync(f, 'utf8')).mcpServers.Mail.env).toEqual({ MAIL_USER: 'sam' });
  });
});
