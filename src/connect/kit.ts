/**
 * The connect kit: how to plug a new connection into each AI app, shown once, next to its token.
 * Install formats follow each vendor's documentation (read 2026-09-28). The Claude
 * Desktop bundle carries no token: Claude Desktop asks for it at install and keeps it in the Keychain.
 */
import { VERSION } from '../version.js';
import { writeZip } from '../import/zip.js';

export interface KitEntry {
  id: string;
  label: string;
  /** What the person does, in one sentence. */
  how: string;
  kind: 'command' | 'link' | 'json' | 'download';
  value: string;
  note?: string;
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

/**
 * Shrugbit's own entry for an app that starts tool servers from its settings file (Claude Desktop, Cursor): one place, used by the
 * kit's note below and by `shrugbit connect` (connect-app.ts), so the two can never drift. `isOwnEntry` (guard/wrap.ts) recognises it.
 */
export function stdioEntry(o: { projectDir: string; token: string; home: string }) {
  return { command: `${o.projectDir}/node_modules/.bin/tsx`, args: [`${o.projectDir}/src/index.ts`, 'mcp'], env: { SHRUGBIT_TOKEN: o.token, SHRUGBIT_HOME: o.home } };
}

export function connectKit(o: { mcpUrl: string; token: string; projectDir: string; home: string }): KitEntry[] {
  const auth = `Bearer ${o.token}`;
  const http = { url: o.mcpUrl, headers: { Authorization: auth } };
  const stdio = { mcpServers: { shrugbit: stdioEntry(o) } };
  return [
    {
      id: 'claude-code', label: 'Claude Code', kind: 'command',
      how: 'Paste this into a terminal once. Claude Code then sees Shrugbit in every project on this Mac.',
      value: `claude mcp add --transport http --scope user shrugbit ${o.mcpUrl} --header "Authorization: ${auth}"`,
    },
    {
      id: 'claude-desktop', label: 'Claude Desktop', kind: 'download',
      how: 'Download the Shrugbit file for Claude Desktop and open it: Claude adds Shrugbit for you. When Claude asks, paste the token (Copy token copies it). Claude stores the token in this Mac\'s Keychain, where your Mac keeps passwords.',
      value: '/connect/shrugbit.mcpb',
      note: `Or, without the extension, add this to claude_desktop_config.json and restart Claude:\n${JSON.stringify(stdio, null, 2)}`,
    },
    {
      id: 'cursor', label: 'Cursor', kind: 'link',
      how: 'Click to add Shrugbit to Cursor. Cursor asks you to confirm.',
      value: `cursor://anysphere.cursor-deeplink/mcp/install?name=shrugbit&config=${encodeURIComponent(b64(JSON.stringify(http)))}`,
    },
    {
      id: 'vscode', label: 'VS Code', kind: 'link',
      how: 'Click to add Shrugbit to VS Code. VS Code asks you to confirm.',
      value: `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: 'shrugbit', type: 'http', ...http }))}`,
    },
    {
      id: 'other', label: 'Any other app that speaks MCP', kind: 'json',
      how: 'Give the app this address and header.',
      value: JSON.stringify({ type: 'http', ...http }, null, 2),
      note: 'ChatGPT and other cloud apps cannot reach Shrugbit on this computer: they connect from their own servers. That needs Shrugbit on a server you control, with HTTPS.',
    },
  ];
}

/** The Claude Desktop extension's server: a stdio-to-HTTP relay with no dependencies. */
export const MCPB_PROXY_JS = String.raw`#!/usr/bin/env node
// Shrugbit for Claude Desktop. Relays MCP messages between Claude and Shrugbit running on this computer.
// It holds no data: every answer comes from Shrugbit, which decides what this connection may see.
'use strict';
const readline = require('node:readline');

const raw = process.env.SHRUGBIT_URL || 'http://127.0.0.1:3457/mcp';
const token = process.env.SHRUGBIT_TOKEN || '';
let target = null;
let direct = false;
try {
  const u = new URL(raw);
  const loopback = ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(u.hostname);
  // A token never travels unencrypted off this computer.
  if ((u.protocol === 'http:' && loopback) || u.protocol === 'https:') target = u.toString();
  direct = loopback;
} catch (e) { target = null; }

// Shrugbit on this computer is reached with a connection of its own (agent: false), never through a proxy named in the environment
// (NODE_USE_ENV_PROXY with HTTP_PROXY would otherwise carry the token and the notes to the proxy). Another address uses fetch.
function post(url, headers, body, ms) {
  if (!direct) return fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(ms) });
  const u = new URL(url);
  const lib = u.protocol === 'https:' ? require('node:https') : require('node:http');
  const data = Buffer.from(body);
  return new Promise((resolve, reject) => {
    let answered = false;
    const req = lib.request(u, { method: 'POST', headers: Object.assign({}, headers, { 'Content-Length': String(data.length) }), agent: false, timeout: ms }, (res) => {
      answered = true;
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('error', reject);
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        resolve({ status: res.statusCode || 0, json: async () => JSON.parse(text) });
      });
    });
    // One bound for the whole call, as before: an idle timer alone restarts with every byte, so an answer that trickles would never end.
    const whole = setTimeout(() => req.destroy(new Error('timeout')), ms);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    // A request to change protocols, or a connection closed with no answer, is a failure too: never a call that waits for ever.
    req.on('upgrade', (r, socket) => { socket.destroy(); reject(new Error('upgrade')); });
    req.on('close', () => { clearTimeout(whole); if (!answered) reject(new Error('closed')); });
    req.on('error', reject);
    req.end(data);
  });
}

const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const fail = (id, message) => { if (id !== undefined && id !== null) out({ jsonrpc: '2.0', id, error: { code: -32003, message } }); };
let version = null;
let chain = Promise.resolve();

async function relay(msg) {
  const id = msg && typeof msg === 'object' ? msg.id : undefined;
  if (!target) return fail(id, 'The Shrugbit address must be http://127.0.0.1 on this computer or an https:// address.');
  if (!token) return fail(id, 'No Shrugbit token. Create a connection for Claude on the Share page in Shrugbit and paste its token in this extension\'s settings.');
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + token };
  if (version) headers['MCP-Protocol-Version'] = version;
  let res;
  try {
    res = await post(target, headers, JSON.stringify(msg), 120000);
  } catch (e) {
    return fail(id, 'Shrugbit is not running on this computer. Start it, then try again.');
  }
  if (res.status === 202) return;
  if (res.status === 401) return fail(id, 'Shrugbit refused this token. It may have been revoked or may have expired. Create a new connection on the Share page.');
  if (res.status === 503) return fail(id, 'Shrugbit is locked. Unlock it on this computer, then try again.');
  let body = null;
  try { body = await res.json(); } catch (e) { body = null; }
  if (!body || typeof body !== 'object') return fail(id, 'Shrugbit sent an unreadable answer (HTTP ' + res.status + ').');
  if (body.jsonrpc !== '2.0') return fail(id, 'Shrugbit said: ' + String(body.error || res.status));
  if (msg && msg.method === 'initialize' && body.result && typeof body.result.protocolVersion === 'string') version = body.result.protocolVersion;
  out(body);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch (e) { return out({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  chain = chain.then(() => relay(msg)).catch(() => fail(msg && msg.id, 'Relay error.'));
});
rl.on('close', () => { chain.then(() => process.exit(0)); });
`;

export function mcpbManifest(defaultUrl: string, version = VERSION) {
  return {
    manifest_version: '0.3',
    name: 'shrugbit',
    display_name: 'Shrugbit',
    version,
    description: 'Your notes, on your terms. Claude sees only what you allowed for this connection in Shrugbit, and every read is logged.',
    author: { name: 'Shrugbit' },
    server: {
      type: 'node',
      entry_point: 'server/index.js',
      mcp_config: {
        command: 'node',
        args: ['${__dirname}/server/index.js'],
        env: { SHRUGBIT_URL: '${user_config.url}', SHRUGBIT_TOKEN: '${user_config.token}' },
      },
    },
    user_config: {
      token: { type: 'string', title: 'Shrugbit connection token', description: 'Create a connection for Claude on the Share page in Shrugbit and paste its token here.', sensitive: true, required: true },
      url: { type: 'string', title: 'Shrugbit address', description: 'Where Shrugbit listens on this computer.', default: defaultUrl, required: true },
    },
    compatibility: { platforms: ['darwin', 'win32'], runtimes: { node: '>=18.0.0' } },
  };
}

/** The .mcpb file: a zip with manifest.json and the relay. No token inside. */
export function mcpbBundle(defaultUrl: string): Uint8Array {
  const te = new TextEncoder();
  return writeZip([
    { path: 'manifest.json', data: te.encode(`${JSON.stringify(mcpbManifest(defaultUrl), null, 2)}\n`) },
    { path: 'server/index.js', data: te.encode(MCPB_PROXY_JS) },
  ], { date: new Date('2026-09-28T00:00:00Z') });
}
