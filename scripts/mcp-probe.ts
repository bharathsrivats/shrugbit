/**
 * A small MCP client for testing Shrugbit from the command line, or from an AI agent that can run commands (the way an
 * app would call it). It speaks JSON-RPC over the Streamable HTTP endpoint with a bearer token.
 *
 *   npx tsx scripts/mcp-probe.ts [--url http://127.0.0.1:3457/mcp] [--token-file FILE] tools
 *   npx tsx scripts/mcp-probe.ts ... call <tool> '<json arguments>'
 *   npx tsx scripts/mcp-probe.ts ... resources
 *   npx tsx scripts/mcp-probe.ts ... read <uri>
 *
 * The token comes from --token-file or the SHRUGBIT_TOKEN environment variable. Output is the reply as JSON, cut to
 * --max characters (default 6000).
 */
import fs from 'node:fs';

const args = process.argv.slice(2);
const flag = (name: string, def?: string) => {
  const i = args.indexOf(name);
  if (i === -1) return def;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const url = flag('--url', process.env.SHRUGBIT_MCP_URL ?? 'http://127.0.0.1:3457/mcp')!;
const tokenFile = flag('--token-file');
const max = Number(flag('--max', '6000'));
const token = (tokenFile ? fs.readFileSync(tokenFile, 'utf8') : process.env.SHRUGBIT_TOKEN ?? '').trim();
const [cmd, a1, a2] = args;

function usage(): never {
  console.error('usage: mcp-probe.ts [--url URL] [--token-file FILE] tools | call <tool> [json] | resources | read <uri>');
  process.exit(2);
}

async function rpc(method: string, params: Record<string, unknown> = {}) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
  });
  const text = await r.text();
  let body: unknown = text;
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, body };
}

async function main() {
  if (!token) { console.error('no token: pass --token-file or set SHRUGBIT_TOKEN'); process.exit(2); }
  let out;
  switch (cmd) {
    case 'tools': out = await rpc('tools/list'); break;
    case 'call': {
      if (!a1) usage();
      let parsed: Record<string, unknown> = {};
      if (a2) { try { parsed = JSON.parse(a2); } catch { console.error('arguments must be JSON'); process.exit(2); } }
      out = await rpc('tools/call', { name: a1, arguments: parsed });
      break;
    }
    case 'resources': out = await rpc('resources/list'); break;
    case 'read': if (!a1) usage(); out = await rpc('resources/read', { uri: a1 }); break;
    default: usage();
  }
  const s = JSON.stringify(out, null, 1);
  console.log(s.length > max ? `${s.slice(0, max)}\n... (${s.length - max} more characters; use --max)` : s);
}

main().catch(e => { console.error((e as Error).message); process.exit(1); });
