import { createHash } from 'node:crypto';
import { ConnectionsDamaged, authenticate, grantActive, laneMatches, loadGrants, type Grant } from './grants.js';
import { appendAccess } from './ledger.js';
import { handleMcp } from './mcp.js';
import { LaneSession } from './lanes.js';
import { vaultStatus } from '../secure/vault-fs.js';
import { homePaths, shrugbitHome } from '../home.js';

/** The most one message may hold, the same as the HTTP transport's body limit (mcp-http.ts MAX_BODY). */
export const MAX_LINE_BYTES = 1024 * 1024;
export const TOO_LARGE = Symbol('too large');
/**
 * One message per line, at most MAX_LINE_BYTES each (2026-11-07, launch audit): readline kept a line of any length in memory while
 * the HTTP transport refuses anything over 1 MB. A longer line is reported once, skipped to its end, and the next line is read.
 */
export async function* stdinLines(input: NodeJS.ReadableStream, max = MAX_LINE_BYTES): AsyncGenerator<string | typeof TOO_LARGE> {
  (input as { setEncoding?: (e: string) => void }).setEncoding?.('utf8');
  let buf = '';
  let bytes = 0;
  let skipping = false;
  const trim = (l: string) => (l.endsWith('\r') ? l.slice(0, -1) : l);
  for await (const chunk of input as AsyncIterable<string | Buffer>) {
    let s = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    for (;;) {
      const nl = s.indexOf('\n');
      const part = nl < 0 ? s : s.slice(0, nl);
      if (!skipping) {
        bytes += Buffer.byteLength(part, 'utf8');
        if (bytes > max) { skipping = true; buf = ''; yield TOO_LARGE; } else buf += part;
      }
      if (nl < 0) break;
      s = s.slice(nl + 1);
      if (skipping) skipping = false; else yield trim(buf);
      buf = '';
      bytes = 0;
    }
  }
  if (!skipping && buf) yield trim(buf);
}

/**
 * MCP over stdio for local clients (Claude Desktop, Claude Code, others).
 * The token comes from SHRUGBIT_TOKEN and is re-checked on every message, so a
 * revoked connection stops working immediately. Only JSON-RPC goes to stdout.
 */
export async function runMcpStdio(root?: string): Promise<void> {
  // The chokepoint (2026-11-26): this process is present in the vault before it reads anything, so no switch runs under it.
  homePaths(root ?? shrugbitHome());
  const token = process.env.SHRUGBIT_TOKEN;
  // A lane's key works only at its lane's address (lanes.ts), never here; a connection with several lanes gets one session
  // for this process, which stays in the first lane a call names.
  const connection = (): Grant | null => { const g = authenticate(token, root); return g && laneMatches(g, null) ? g : null; };
  let session: LaneSession | null = null;
  // A key that was revoked, paused or has ended and keeps calling leaves a line in the person's access record, as over HTTP (mcp-http.ts
  // denied()), against its connection and with no text of hers. At most one line a minute, with a count, so a tool in a loop cannot
  // fill the record (2026-11-19, IE-10).
  let lastRefusal = 0;
  let sinceRefusal = 0;
  const noteRefusedKey = () => {
    if (!token || !token.startsWith('sbt_') || token.length > 200) return;
    try {
      const hash = createHash('sha256').update(token, 'utf8').digest('hex');
      const known = loadGrants(root).find(g => g.tokenHash === hash);
      if (!known || grantActive(known)) return;
      const now = Date.now();
      if (lastRefusal && now - lastRefusal < 60_000) { sinceRefusal++; return; }
      const detail = 'this connection is paused, revoked or ended' + (sinceRefusal ? ` (and ${sinceRefusal} more just before)` : '');
      appendAccess({ grantId: known.id, vendor: known.vendor, ...(known.agent ? { agent: known.agent } : {}), ...(known.lane ? { lane: known.lane } : {}), surface: 'mcp-stdio', action: 'auth', ids: [], bytes: 0, outcome: 'denied', detail }, root);
      lastRefusal = now; sinceRefusal = 0;
    } catch { /* the record is sealed with a locked vault: still a refusal */ }
  };
  try {
    const g = authenticate(token, root);
    if (g && !laneMatches(g, null)) process.stderr.write('Shrugbit: this key is for one lane of an agent and works only at that lane\'s address. Every request will be refused.\n');
    else if (!g) process.stderr.write('Shrugbit: SHRUGBIT_TOKEN is missing, expired or revoked. Every request will be refused.\n');
  } catch (e) {
    // STD-3 (2026-11-28): a damaged connections list is said as itself, never as a locked vault (unlocking would not help).
    process.stderr.write(e instanceof ConnectionsDamaged
      ? 'Shrugbit: the list of connections cannot be read (the file is damaged). Every request will be refused until it is restored from a backup.\n'
      : 'Shrugbit: the vault is locked. Every request will be refused until it is unlocked.\n');
  }
  const id = (m: unknown) => (m && typeof m === 'object' && 'id' in m ? (m as { id: unknown }).id ?? null : null);
  for await (const line of stdinLines(process.stdin)) {
    if (line === TOO_LARGE) {
      process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: `Request too large: Shrugbit reads at most ${MAX_LINE_BYTES} bytes per message` } })}\n`);
      continue;
    }
    if (!line.trim()) continue;
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`);
      continue;
    }
    if (Array.isArray(msg)) {
      process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Batch requests are not supported' } })}\n`);
      continue;
    }
    // A locked vault answers nothing, as over HTTP, also when it was locked from another Shrugbit window (vault-fs follows
    // the person's lock across processes). Before 2026-10-02 this server kept serving after "Lock now".
    const vs = vaultStatus(root ?? shrugbitHome());
    if (vs.encrypted && !vs.unlocked) {
      if (id(msg) !== null) process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: id(msg), error: { code: -32003, message: 'Shrugbit is locked on this computer. Unlock it to continue.' } })}\n`);
      continue;
    }
    let reply: unknown;
    try {
      const grant = connection();
      if (!grant) noteRefusedKey();
      if (grant?.lanes?.length && (!session || session.grantId !== grant.id)) session = new LaneSession('stdio', grant.id);
      reply = await handleMcp(msg, { root, grant, surface: 'mcp-stdio', session: grant?.lanes?.length ? session : null, fromKey: true });
    } catch {
      // Locked between the check and the read, or a file that could not be read: refused, and the server keeps running.
      reply = id(msg) !== null ? { jsonrpc: '2.0', id: id(msg), error: { code: -32003, message: 'Shrugbit could not answer right now. Try again in a moment.' } } : null;
    }
    if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`);
  }
}
