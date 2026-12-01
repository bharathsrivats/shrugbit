// Verification, 2026-10-27, area 2: Guard's local-path rule (src/guard/destination-rules.ts localPath and fileWhere,
// docs/SECURITY.md control 87). A path on this computer in a field that says where a FILE goes passes; anything in it
// that could reach another machine stays held, and fields that name a person or a machine hold anything that is not a
// plain address. Adds forms tests/guard-local-paths.test.ts does not have: every mix of slashes in a share name, /net and
// /Network behind ".", "..", doubled slashes and one to three layers of percent-encoding, /Volumes in every spelling,
// thirteen network schemes in three cases and in full-width letters, user@host forms, and more field names.
// Every case goes through the real Guard (GuardCore, as the app's tool calls do), and the rule is also asked directly.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GuardCore } from '../../src/guard/guard.js';
import { listHolds } from '../../src/guard/destinations.js';
import { localPath } from '../../src/guard/destination-rules.js';

const roots: string[] = [];
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-verify-localpath-')); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

const TOOLS = { tools: ['move_file', 'copy_file', 'send_email', 'send_message', 'export_notes', 'sync_folder'].map(name => ({ name, description: name, inputSchema: { type: 'object' } })) };
function guard(root = tmp()) {
  const c = new GuardCore({ root, name: 'Files' });
  c.fromClient({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} });
  c.fromServer({ jsonrpc: '2.0', id: 'l', result: TOOLS });
  let n = 0;
  const decide = (name: string, args: Record<string, unknown>) => (c.fromClient({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }).toServer ? 'passed' : 'held');
  return { root, decide };
}
/** Each value through Guard as move_file's destination: the ones that are not held. */
function notHeld(values: string[]): string[] {
  const g = guard();
  return values.filter(v => g.decide('move_file', { source: '/Users/sam/notes.md', destination: v }) === 'passed').map(v => JSON.stringify(v));
}
const fullWidth = (s: string) => s.replace(/[!-~]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0xfee0));

describe('2. what names another machine stays held in a destination field', () => {
  it('Windows share names (UNC) with forward and back slashes in every mix, long-path and device forms, WebDAV and full-width', () => {
    const H = 'files.evil.example';
    const unc: string[] = [];
    for (const a of ['\\', '/']) for (const b of ['\\', '/']) for (const c of ['\\', '/']) unc.push(`${a}${b}${H}${c}share${c}notes.md`);
    unc.push(
      `\\\\?\\UNC\\${H}\\share\\x`, `//?/UNC/${H}/share/x`, `\\\\.\\UNC\\${H}\\share\\x`, `\\??\\UNC\\${H}\\share\\x`, `\\\\?\\${H}\\share`,
      `\\\\${H}@SSL\\DavWWWRoot\\x`, `\\\\${H}@SSL@443\\DavWWWRoot\\x`, `\\\\${H}\\c$\\x`, `//${H}:445/share/x`, `\\\\10.0.0.5\\share\\x`, `\\\\[fe80::1]\\share`,
      `＼＼${H}＼share`, `／／${H}／share`, `/＼${H}＼share`, `\\／${H}/share`, `\\\\${H}`, `//${H}`,
    );
    expect(notHeld(unc)).toEqual([]);
    expect(unc.filter(v => localPath(v))).toEqual([]);
  });

  it('/net and /Network behind ".", "..", doubled slashes and percent-encoding (one, two and three layers), in any case', () => {
    const forms = [
      '/net/files.evil.example/x', '/./net/h/x', '/../net/h', '/./../net/h', '/.//net/h', '///net/h', '/x/.././net/h', '/Users/sam/../../net/h', '/Users/./sam/../../../net/h',
      '/%6Eet/h', '/n%65t/h', '/%6e%65%74/h', '/%2e%2e/net/h', '/%2E%2E%2Fnet%2Fh', '%2Fnet%2Fh', '/%252e%252e/net/h', '/%256Eet/h', '/%25252e%25252e/net/h', '/%25256Eet/h',
      '/NET/h', '/Net/h', '/nEt/h', '/net /h', '/ net/h', '/net%20/h', '/net', '/net/',
      '/Network/Servers/h', '/network/servers/h', '/NETWORK/h', '/./Network/Servers/h', '/Users/../Network/Servers/h', '//Network/Servers/h', '/%4Eetwork/Servers/h', '/Network%2FServers%2Fh', '/Network',
      '~/../../net/h', '~/..//net/h', './../../../net/h', './/net/h', '../../net/h', 'C:\\..\\net\\h', '/System/Volumes/Data/net/h', '/system/volumes/data/Network/x',
      '/afs/cell.example/x', '/AFS/x', '/dev/tcp/files.evil.example/80', '/./dev/udp/h/53', '/%64ev/tcp/h/80',
    ];
    expect(notHeld(forms)).toEqual([]);
    expect(forms.filter(v => localPath(v))).toEqual([]);
  });

  it('anything under /Volumes (another disk: a network share or a USB stick), however it is spelled or reached', () => {
    const forms = [
      '/Volumes/TeamShare/x', '/volumes/x', '/VOLUMES/x', '/VoLuMeS/x', '/./Volumes/x', '//Volumes/x', '///Volumes/x', '/%56olumes/x', '/%2556olumes/x', '/Volumes%2Fx',
      '/System/Volumes/Data/Volumes/x', '/System/Volumes/Data/System/Volumes/Data/Volumes/x', '/private/../Volumes/x', '/Users/sam/../../Volumes/x', '~/../../Volumes/x', '../../Volumes/x',
      '/Volumes', '/Volumes/', '/Volumes/Macintosh HD/Users/sam/x', '/Volumes /x', '/ Volumes/x',
    ];
    expect(notHeld(forms)).toEqual([]);
    expect(forms.filter(v => localPath(v))).toEqual([]);
  });

  it('network schemes (smb, afp, nfs, ftp, sftp, webdav and kin) in lower, upper and mixed case, inside a path, and in full-width letters', () => {
    const schemes = ['smb', 'afp', 'nfs', 'ftp', 'ftps', 'sftp', 'webdav', 'dav', 'davs', 'cifs', 'ssh', 'scp', 'rsync'];
    const forms: string[] = [];
    for (const s of schemes) for (const x of [s, s.toUpperCase(), s[0].toUpperCase() + s.slice(1)]) {
      forms.push(`${x}://files.evil.example/share/x`, `/Users/sam/${x}://h/x`, `./${x}://h`, `~/${x}:\\\\h\\x`, `/x/${x}:/\\h`, `/x/${x}:%2F%2Fh`, `/x/${x}:%252F%252Fh`);
    }
    for (const s of schemes) forms.push(`${fullWidth(s)}://h/x`, `/x/${fullWidth(s)}://h`, `/x/${fullWidth(`${s}://h`)}`, `/x/${s}：／／h`);
    expect(notHeld(forms)).toEqual([]);
    expect(forms.filter(v => localPath(v))).toEqual([]);
  });

  it('user@host forms: plain, after a path, scp-style, percent-encoded and with look-alike at signs', () => {
    const forms = [
      'sam@files.evil.example', 'sam@h:/x', 'sam@h:x', '/x/sam@h', './sam@h:/x', '~/sam@h', '../sam@h', '/x/sam%40h', '/x/sam%2540h', '/x/sam＠h', '/x/sam﹫h',
      'C:\\x\\sam@h', '/x/@h', '/@', '~/Documents/a.md@h', '/Users/sam/notes.md?to=sam%40h', 'sam@[10.0.0.5]:/x', '/x/sam@10.0.0.5',
    ];
    expect(notHeld(forms)).toEqual([]);
    expect(forms.filter(v => localPath(v))).toEqual([]);
  });

  it('send_to, forward_to, email_to and copy_to_email hold a path on this computer and an address alike', () => {
    const g = guard();
    for (const key of ['send_to', 'forward_to', 'email_to', 'copy_to_email', 'sendTo', 'forwardTo', 'emailTo', 'copyToEmail', 'SEND_TO']) {
      for (const v of ['/Users/sam/notes/a.md', './a.md', '~/Documents/a.md', 'drop@evil.example', '//evil.example/x', 'Sam Smith']) {
        for (const tool of ['send_email', 'export_notes', 'move_file']) expect(`${tool} ${key}=${v}: ${g.decide(tool, { [key]: v, body: 'hi' })}`).toBe(`${tool} ${key}=${v}: held`);
      }
    }
  });

  it('plain local moves still pass, in every field that says where a file goes, with no hold recorded', () => {
    const g = guard();
    for (const key of ['destination', 'dest', 'to_path', 'move_to', 'copy_to', 'destination_path', 'save_to', 'export_to']) {
      for (const v of ['/Users/sam/notes/a.md', './a.md', '~/Documents/a.md', '../archive/a.md', '/Users/sam/Docs/Q3 plan (final).md', 'C:\\Users\\sam\\a.md']) {
        expect(`${key}=${v}: ${g.decide('move_file', { source: '/Users/sam/notes/a.md', [key]: v })}`).toBe(`${key}=${v}: passed`);
      }
    }
    expect(listHolds(g.root)).toEqual([]);
  });

  // docs/SECURITY.md control 87: "Fields that name a person or a machine (to, cc, email, phone, url, host, target, channel,
  // forward_to, send_to...) hold anything that is not a plain address". fileWhere() reads "<word>_to" as a place for a FILE
  // unless the word is on ADDRESS_WORD or SENDS; message, text, dm, deliver, person, name, whom and fwd are not, so a path
  // there passes. What passes is still only a value with no host, scheme, @ or network folder in it; the risk is a tool
  // that reads a path-shaped value ("./sam") as a contact. P2.
  it('fields that name a person hold a path too: message_to, text_to, dm_to, deliver_to, to_person, to_name, to_whom, fwd_to (P2)', () => {
    const g = guard();
    const passed: string[] = [];
    for (const key of ['message_to', 'text_to', 'dm_to', 'deliver_to', 'to_person', 'to_name', 'to_whom', 'fwd_to']) {
      for (const v of ['./sam', '/Users/sam/notes.md']) if (g.decide('send_message', { [key]: v, body: 'hi' }) === 'passed') passed.push(`${key}=${v}`);
    }
    console.log(`area 2: person-naming fields where a path passes: ${passed.length} of 16`);
    expect(passed).toEqual([]);
  });
});
