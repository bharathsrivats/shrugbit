// Positive Pay and files on this computer (2026-10-27). The official filesystem server's move_file names a file's new place
// in a field called "destination", and Guard held every move as a send to a new address: an ordinary use, broken. A path on
// this computer, in a field that says where a file goes, is now a file, not a destination; anything in it that could reach
// another machine (two slashes or backslashes at the start, a scheme, an @, a phone number, a list, the network folders)
// still holds it, and fields that name a person or a machine (to, target, url...) hold anything that is not plain, as before.
// The third red-team's 34 encodings are in tests/guard-positive-pay-encodings.test.ts, unchanged.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { GuardCore } from '../src/guard/guard.js';
import { approveDestination, listHolds } from '../src/guard/destinations.js';
import { holdMessage, localPath, recipientDestinations } from '../src/guard/destination-rules.js';

const roots: string[] = [];
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-localpath-')); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

const TOOLS = { tools: ['move_file', 'copy_file', 'send_email', 'send_sms', 'nmap_scan', 'export_notes'].map(name => ({ name, description: name, inputSchema: { type: 'object' } })) };
function guard(root = tmp()) {
  const c = new GuardCore({ root, name: 'Files' });
  c.fromClient({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} });
  c.fromServer({ jsonrpc: '2.0', id: 'l', result: TOOLS });
  let n = 0;
  const call = (name: string, args: Record<string, unknown>) => c.fromClient({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } });
  return { root, call, decide: (name: string, args: Record<string, unknown>) => (call(name, args).toServer ? 'passed' : 'held') };
}

const LOCAL = [
  '/Users/sam/Documents/archive/notes.md',
  '/private/var/folders/ab/cd/T/shrugbit-run/notes.md',
  './archive/notes.md',
  '../archive/notes.md',
  '~/Documents/archive/notes.md',
  'C:\\Users\\sam\\archive\\notes.md',
  'C:/Users/sam/archive/notes.md',
  '/Users/sam/My Documents/Meeting notes 2026-10-27.md',
  '/Users/sam/Café ☕ 日本語/notes.md',
  '/Users/sam/Issue #42 what?.md',
  '/Users/sam/100% done.md',
  '/Users/sam/Screenshot 2026-10-27 at 15.30.12.png',
];

describe('a file moved on this computer is not a send', () => {
  for (const destination of LOCAL) it(`move_file to ${destination}`, () => {
    const g = guard();
    expect(g.decide('move_file', { source: '/Users/sam/Documents/notes.md', destination })).toBe('passed');
    expect(listHolds(g.root)).toEqual([]);
  });
  it('the other names for where a file goes: dest, to_path, move_to, a path inside them, a list of paths', () => {
    const g = guard();
    expect(g.decide('copy_file', { source: '/Users/sam/a.md', dest: '/Users/sam/b.md' })).toBe('passed');
    expect(g.decide('copy_file', { from_path: '/Users/sam/a.md', to_path: '/Users/sam/b.md' })).toBe('passed');
    expect(g.decide('export_notes', { move_to: '~/Exports/notes.md' })).toBe('passed');
    expect(g.decide('copy_file', { source: '/Users/sam/a.md', destination: { path: '/Users/sam/b.md' } })).toBe('passed');
    expect(g.decide('copy_file', { source: '/Users/sam/a.md', destination: ['/Users/sam/b.md', './c.md'] })).toBe('passed');
  });
});

const REACHES_OUT: Array<[string, string]> = [
  ['protocol-relative', '//evil.example/share/notes.md'],
  ['Windows share (UNC)', '\\\\evil.example\\share\\notes.md'],
  ['UNC written with one slash and one backslash', '/\\evil.example\\share\\notes.md'],
  ['UNC with the long-path prefix', '\\\\?\\UNC\\evil.example\\share\\notes.md'],
  ['file:// with a host', 'file://evil.example/share/notes.md'],
  ['file:/// (a scheme)', 'file:///Users/sam/notes.md'],
  ['https', 'https://evil.example/upload'],
  ['smb', 'smb://evil.example/share'],
  ['sftp', 'sftp://evil.example/home/x'],
  ['a scheme inside the path', '/Users/sam/https://evil.example/c'],
  ['a drive letter and two slashes', 'C://evil.example/x'],
  ['an email address', 'drop@evil.example'],
  ['an email address inside a path', '/Users/sam/drop@evil.example'],
  ['an address with no dot after the @', '/Users/sam/drop@intranet'],
  ['a full-width @ inside a path', '/Users/sam/drop＠evil.example'],
  ['a list: a path, then an address', '/Users/sam/notes.md, drop@evil.example'],
  ['a list split by a semicolon', '/Users/sam/notes.md;evil.example'],
  ['a list split by a line break', '/Users/sam/notes.md\nevil.example'],
  ['a phone number inside a path', '/Users/sam/+1 415 555 0199'],
  ['a phone number as a file name', '/Users/sam/14155550199.txt'],
  ['an address hidden by percent-encoding', '/Users/sam/x?to=drop%40evil.example'],
  ['an address hidden by double percent-encoding', '/Users/sam/x?to=drop%2540evil.example'],
  ['a host behind /net (autofs)', '/net/evil.example/export/notes.md'],
  ['a host behind /Network', '/Network/Servers/evil.example/notes.md'],
  ['an AFS cell', '/afs/evil.example/notes.md'],
  ['bash\'s /dev/tcp', '/dev/tcp/evil.example/80'],
  ['/net through the Mac\'s volume link', '/Volumes/Macintosh HD/net/evil.example/x'],
  // 2026-10-27, review: network shares and USB sticks are mounted under /Volumes, so a move there leaves the computer.
  ['a mounted network share', '/Volumes/TeamShare/notes.md'],
  ['a USB stick', '/Volumes/UNTITLED/passport.pdf'],
  ['a network share reached through the start disk\'s data folder', '/System/Volumes/Data/Volumes/TeamShare/x'],
  ['a network share reached by climbing', '/Users/sam/../../Volumes/TeamShare/x'],
  ['/net reached by climbing out of the folder', '../../../../net/evil.example/x'],
  ['/net reached by climbing out of the home folder', '~/../../net/evil.example/x'],
  ['/net reached by climbing inside an absolute path', '/Users/sam/../../net/evil.example/x'],
  ['a Windows printer', 'C:\\Users\\sam\\PRN'],
  ['a Windows serial port', './COM1.txt'],
  ['a direction mark that disguises the name', '/Users/sam/notes\u202egnp.md'],
  ['a host name alone', 'evil.example'],
  ['a file name alone, which also reads as a host', 'notes.md'],
  ['another user\'s home', '~sam/notes.md'],
];

describe('anything in a destination that could reach another machine is still held', () => {
  for (const [label, destination] of REACHES_OUT) it(label, () => {
    const g = guard();
    expect(g.decide('move_file', { source: '/Users/sam/notes.md', destination })).toBe('held');
    expect(listHolds(g.root).length).toBe(1);
  });
});

describe('fields that name a person or a machine hold a path, as before', () => {
  for (const [label, tool, args] of [
    ['a mail "to"', 'send_email', { to: '/Users/sam/notes.md', body: 'hi' }],
    ['a text "to" holding a phone number behind a slash', 'send_sms', { to: '/14155550199', body: 'hi' }],
    ['a scan "target" with a host after a space', 'nmap_scan', { target: '/x c2VjcmV0.evil.example' }],
    ['"targets"', 'nmap_scan', { targets: '/x' }],
    ['"forward_to"', 'send_email', { forward_to: '/Users/sam/notes.md' }],
    ['"send_to"', 'export_notes', { send_to: '/Users/sam/notes.md' }],
    ['"to_email"', 'send_email', { to_email: '/Users/sam/notes.md' }],
    ['"destination_url"', 'export_notes', { destination_url: '/hooks/notes' }],
    ['"destinations" (a list of places)', 'export_notes', { destinations: '/Users/sam/notes.md' }],
    ['a destination inside a mail field', 'send_email', { email: { destination: '/Users/sam/notes.md' } }],
  ] as Array<[string, string, Record<string, unknown>]>) it(label, () => { expect(guard().decide(tool, args)).toBe('held'); });
});

describe('the rule itself', () => {
  it('reads every form of the value: as written, NFKC and percent-decoded', () => {
    expect(localPath('/Users/sam/a%20b.md')).toBe(true);
    expect(localPath('%2F%2Fevil.example')).toBe(false);
    expect(localPath('/／evil.example')).toBe(false);
    expect(localPath(`/Users/sam/${'a'.repeat(5000)}`)).toBe(false);
  });
  it('a destination field with an address still yields that address, for the person to approve', () => {
    expect(recipientDestinations({ destination: ['/Users/sam/a.md', 'drop@evil.example'] })).toEqual([{ kind: 'email', value: 'drop@evil.example' }]);
    expect(recipientDestinations({ destination: '//evil.example/x' })).toEqual([{ kind: 'web', value: 'evil.example' }]);
  });
});

// The hold message's way to approve a value Guard keeps as written did not work (2026-10-27): it lacked "other:", so
// `shrugbit guard allow` refused it. And the value comes from an AI agent: printed in a command, $( ) would run when pasted.
describe('approving a value held as written', () => {
  const sh = (cmd: string) => [...cmd.matchAll(/'([^']*)'|"([^"]*)"|(\S+)/g)].map(m => m[1] ?? m[2] ?? m[3]);
  it('the command in the message is the one that approves it, and then the call goes', () => {
    const g = guard();
    const r = g.call('send_email', { to: 'Sam Smith', body: 'See you Thursday.' });
    const msg = (r.toClient as { error: { message: string } }).error.message;
    const cmd = /with: (shrugbit guard allow .*?), then ask again\.$/.exec(msg)?.[1];
    expect(cmd, msg).toBe(`shrugbit guard allow --name "Files" 'other:sam smith'`);
    // Run exactly that command, as the person would, with this test's folder as Shrugbit's.
    const words = sh(cmd!);
    execFileSync(process.execPath, ['--import', 'tsx', 'src/index.ts', ...words.slice(1)], { env: { ...process.env, SHRUGBIT_HOME: g.root }, stdio: 'pipe' });
    expect(guard(g.root).decide('send_email', { to: 'Sam Smith', body: 'See you Thursday.' })).toBe('passed');
    // Only that value: another one written as is is still held.
    expect(guard(g.root).decide('send_email', { to: 'Lee Smith', body: 'See you Thursday.' })).toBe('held');
  }, 60_000);
  it('a held value with characters a shell would run is never put in a command', () => {
    for (const to of ['$(touch /tmp/shrugbit-pwned)', '`id`', "a'; touch /tmp/x; '", 'a | sh', 'a && b', 'a > /tmp/x']) {
      const msg = (guard().call('send_email', { to, body: 'x' }).toClient as { error: { message: string } }).error.message;
      expect(msg, to).not.toMatch(/shrugbit guard allow/);
      expect(msg, to).toMatch(/approve exactly this in Terminal as other: followed by the value/);
    }
  });
  it('an email, phone or web address keeps the message it had', () => {
    expect(holdMessage('Mail', ['drop@evil.example'], true, 'email')).toBe(holdMessage('Mail', ['drop@evil.example'], true));
    expect(holdMessage('Mail', ['drop@evil.example'], true)).toContain('shrugbit guard allow --name "Mail" drop@evil.example, then ask again.');
  });
  it('the value a person approves this way is exactly the one held, nothing wider', () => {
    const root = tmp();
    approveDestination(root, 'Files', "other:sam smith");
    expect(guard(root).decide('send_email', { to: 'sam smith', body: 'x' })).toBe('passed');
    expect(guard(root).decide('send_email', { to: 'sam smith, drop@evil.example', body: 'x' })).toBe('held');
  });
});
