/**
 * The list of network destinations stays complete ("no test keeps docs/PRIVACY.md
 * complete"). Every file in src that can open a connection is named here, with the docs/PRIVACY.md text that covers it, or with why it
 * reaches only this computer. A new file that can open a connection, or a listed file that no longer can, fails the test; so does a
 * covering text missing from docs/PRIVACY.md. The scanner is checked against planted lines first, so it is shown able to fail.
 *
 * What counts as able to open a connection: a call to fetch or fetch passed as a value, a node:http or node:https request, a request
 * function imported from them, undici, a raw socket (node:net connect or Socket, node:tls, node:dgram, node:http2), the one local
 * client (localFetch, modelFetch), and a child program that is a network client (ssh, scp, sftp, curl, tailscale). Pages in src/ui are
 * browser code on the page's own origin and are left out, as in tests/loopback-one-client.test.ts.
 *
 * Not covered, stated: a destination reached through a variable holding a program name the scanner cannot read, a tool server the
 * person puts behind Guard (its traffic is its own, docs/PRIVACY.md says so), and which address a local-client call is given at run
 * time (net/local-fetch.ts passes any address that is not on this computer to fetch; its callers here are checked by reading, below).
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(__dirname, '..');
const SRC = path.join(REPO, 'src');
const NETWORK = fs.readFileSync(path.join(REPO, 'docs', 'PRIVACY.md'), 'utf8');

type Entry = { doc: string } | { here: string };
/** Every file in src that can open a connection, and what covers it. `doc`: text that must be in docs/PRIVACY.md. `here`: why it reaches only this computer. */
const DESTINATIONS: Record<string, Entry> = {
  'backup-server/hetzner.ts': { doc: '`src/backup-server/hetzner.ts`' },
  'backup-server/transport.ts': { doc: '`src/backup-server/`' },
  'standby/sync.ts': { doc: '`src/standby/sync.ts`' },
  'standby/command.ts': { doc: '`src/standby/command.ts`' },
  'understand/ollama.ts': { doc: '`src/understand/ollama.ts`' },
  'understand/direct.ts': { doc: '`src/understand/direct.ts`' },
  // Asks the model server's own address (the same one src/understand/ollama.ts uses) for its version before the whole-note reader runs.
  'sentinel/whole-note-config.ts': { doc: '`src/understand/ollama.ts`' },
  'understand/models.ts': { doc: '`src/understand/models.ts`' },
  'connect/oauth.ts': { doc: '`src/connect/oauth.ts` (`fetchPublicJson`)' },
  'connect/kit.ts': { doc: '`src/connect/kit.ts`' },
  'phone/controller.ts': { doc: '`src/phone/controller.ts` (`fetchProbe`)' },
  'phone/tailscale.ts': { doc: '`src/phone/`' },
  'demand/holder.ts': { doc: '`src/demand/holder.ts`' },
  'demo/store.ts': { doc: '(`src/demo/`)' },
  'demo/apps.ts': { doc: '(`src/demo/`)' },
  'net/local-fetch.ts': { here: 'the one client: a loopback address gets a connection of its own; any other address is passed on as its caller gave it, and its callers are listed here' },
  'demand/board.ts': { here: 'code inside the page the board serves, run by a browser against the board\'s own origin' },
  'doctor.ts': { here: 'asks 127.0.0.1 on the port being checked, and opens a test socket on this computer' },
  'serve-lock.ts': { here: 'asks 127.0.0.1 whether a Shrugbit already answers on the port' },
  'secure/owner-call.ts': { here: 'the owner\'s calls to the running Shrugbit at 127.0.0.1' },
  'index.ts': { here: 'the health command asks 127.0.0.1' },
  'tour.ts': { here: 'the recorded tour talks to the MCP door at 127.0.0.1' },
  'selftest.ts': { here: 'lists this computer\'s own sockets; connects to nothing' },
  'practice.ts': { here: 'finds a free port on 127.0.0.1' },
  'demo/walkthrough.ts': { here: 'finds a free port on 127.0.0.1 for the demo' },
  'backup-server/store.ts': { here: 'checks an address is public before the Hetzner and SSH calls listed above; opens no connection itself' },
};

const PATTERNS: Array<[string, RegExp]> = [
  ['fetch call', /(?<![.\w$])fetch\s*\(/],
  ['fetch as a value', /(?:\?\?|\|\||=|\(|,)\s*fetch\s*(?:[,;)}]|$)/],
  ['http request', /\bhttps?\.(?:request|get)\s*\(/],
  ['http request import', /import\s*\{[^}]*\b(?:request|get)\b[^}]*\}\s*from\s*['"]node:https?['"]/],
  ['undici', /from\s*['"]undici['"]/],
  ['raw socket', /from\s*['"]node:(?:net|tls|dgram|http2)['"]/],
  ['raw socket call', /\b(?:net|tls)\.(?:connect|createConnection)\s*\(|new\s+net\.Socket\s*\(|createSocket\s*\(/],
  ['local client', /\b(?:localFetch|modelFetch)\s*\(/],
  ['network program', /\b(?:run|spawn|spawnSync|spawnRun|execFile|execFileSync)\s*\(\s*['"](?:ssh|scp|sftp|curl|wget|nc|tailscale)['"]/],
  // A program whose path is resolved first and held in `bin` (phone/tailscale.ts finds the tailscale program this way).
  ['program by path', /\b(?:spawn|spawnSync|execFile|execFileSync)\s*\(\s*bin\b/],
];

/** A line's code, with comments and string contents taken out (a tool named "fetch" in a string is not a call). */
function code(line: string): string {
  if (/^\s*(\*|\/\/|\/\*)/.test(line)) return '';
  return line.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, m => (/^['"](ssh|scp|sftp|curl|wget|nc|tailscale|undici|node:(net|tls|dgram|http2|https?))['"]$/.test(m) ? m : "''")).replace(/\/\/.*$/, '');
}
/** Kind type-only imports (import type { AddressInfo } from 'node:net') are not a way to connect. */
const typeOnly = (line: string) => /^\s*import\s+type\b/.test(line);

function scan(text: string): string[] {
  const kinds = new Set<string>();
  for (const raw of text.split('\n')) {
    if (typeOnly(raw)) continue;
    const c = code(raw);
    for (const [name, re] of PATTERNS) if (re.test(c)) kinds.add(name);
  }
  return [...kinds];
}

function walk(d: string): string[] {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.ts') ? [path.join(d, e.name)] : []);
}

describe('the scanner can fail', () => {
  it('finds every planted way to open a connection', () => {
    const planted: Array<[string, string]> = [
      ['const r = await fetch(url);', 'fetch call'],
      ['this.doFetch = opts.fetch ?? fetch;', 'fetch as a value'],
      ['const req = https.request({ host });', 'http request'],
      ["import { request } from 'node:http';", 'http request import'],
      ["import { fetch as f } from 'undici';", 'undici'],
      ["import net from 'node:net';", 'raw socket'],
      ['const s = net.connect(443, host);', 'raw socket call'],
      ['await localFetch(u, {});', 'local client'],
      ["const r = await run('ssh', args);", 'network program'],
      ["execFile('curl', [url]);", 'network program'],
      ["const child = spawn(bin, ['funnel', port]);", 'program by path'],
    ];
    for (const [line, kind] of planted) expect(scan(line), line).toContain(kind);
  });
  it('does not count a word in a string, a comment, a property or a type', () => {
    for (const line of ["const READS = /^(search|fetch|get_context)/;", "  { name: 'fetch', title: 'Read a note' },", '// fetch(url) is not used here', 'x.fetch(1);', 'fetch?: typeof fetch;', "import type { AddressInfo } from 'node:net';"]) expect(scan(line), line).toEqual([]);
  });
});

describe('docs/PRIVACY.md stays complete', () => {
  const found = new Map<string, string[]>();
  for (const f of walk(SRC)) {
    const rel = path.relative(SRC, f).split(path.sep).join('/');
    if (rel.startsWith('ui/')) continue;
    const kinds = scan(fs.readFileSync(f, 'utf8'));
    if (kinds.length) found.set(rel, kinds);
  }

  it('every file that can open a connection is listed, and every listed file still can', () => {
    const unlisted = [...found.keys()].filter(f => !Object.hasOwn(DESTINATIONS, f)).map(f => `${f}: ${found.get(f)!.join(', ')}`);
    const stale = Object.keys(DESTINATIONS).filter(f => !found.has(f));
    expect(unlisted, 'a file that can open a connection and is not in DESTINATIONS: add its destination to docs/PRIVACY.md, then here').toEqual([]);
    expect(stale, 'listed but no longer able to open a connection: take it off').toEqual([]);
  });

  it('every destination outside this computer is named in docs/PRIVACY.md', () => {
    const missing = Object.entries(DESTINATIONS).filter(([, e]) => 'doc' in e && !NETWORK.includes(e.doc)).map(([f, e]) => `${f}: ${(e as { doc: string }).doc}`);
    expect(missing).toEqual([]);
  });

  it('a file said to reach only this computer names only this computer when it calls the local client', () => {
    // The local client passes any address that is not on this computer to fetch, so a caller listed as "this computer only" must build
    // its address from 127.0.0.1, or take one from a caller that does. Read: each such call's line names 127.0.0.1 or a variable.
    for (const [f, e] of Object.entries(DESTINATIONS)) {
      if (!('here' in e) || f === 'net/local-fetch.ts') continue;
      for (const line of fs.readFileSync(path.join(SRC, f), 'utf8').split('\n')) {
        const m = /\blocalFetch\s*\(\s*([^,)]+)/.exec(code(line).length ? line : '');
        if (!m) continue;
        expect(m[1], `${f}: ${line.trim().slice(0, 120)}`).toMatch(/127\.0\.0\.1/);
      }
    }
  });
});
