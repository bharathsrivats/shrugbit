/**
 * One call of a connected app's tool, through the real app connection (handleMcp, surface mcp-http), on a kept evaluation vault.
 * For an app stand-in that reads the shared document once (get_context) and then uses search and fetch like a real app.
 *
 * The connection is the one scripts/ask-eval.ts makes (a reading app with answers, the everyday areas, personal and public notes, the
 * default token cap). It is made on the first call and kept in the vault (APP-CALL-GRANT), so every later call is the same connection
 * and its reads land in the same ledger. Nothing here changes what the connection may read.
 *
 * Usage: npx tsx scripts/app-call.ts <vault> <tool> '<json arguments>'
 *   npx tsx scripts/app-call.ts vaults/f get_context '{}'
 *   npx tsx scripts/app-call.ts vaults/f search '{"query":"bangle size"}'
 *   npx tsx scripts/app-call.ts vaults/f fetch '{"id":"n_..."}'
 * Prints the text the app receives (every content item), then one line of structuredContent as JSON on stderr.
 */
import fs from 'node:fs';
import path from 'node:path';
import { registerRoot, unlock } from '../src/secure/vault-fs.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import type { Silo } from '../src/context/silo.js';

const EVERYDAY: Silo[] = ['style', 'work', 'learning', 'interests', 'shopping', 'family', 'other'];
const PASS = 'ask evaluation passphrase, long enough';

async function main() {
  const [dir, tool, raw] = process.argv.slice(2);
  if (!dir || !tool) throw new Error("usage: npx tsx scripts/app-call.ts <vault> <tool> '<json arguments>'");
  const root = path.resolve(dir);
  if (!fs.existsSync(path.join(root, 'ASKEVAL-BUILT'))) throw new Error(`${root} is not a vault kept by scripts/ask-eval.ts --vault`);
  const args = raw ? JSON.parse(raw) as Record<string, unknown> : {};
  registerRoot(root);
  if (!unlock(root, PASS)) throw new Error('could not unlock the kept vault');
  const kept = path.join(root, 'APP-CALL-GRANT');
  const id = fs.existsSync(kept) ? fs.readFileSync(kept, 'utf8').trim() : '';
  let grant = loadGrants(root).find(g => g.id === id);
  if (!grant) {
    grant = createGrant({ vendor: 'App stand-in', kinds: [...KINDS], shares: ['personal', 'public'], silos: EVERYDAY, mode: 'read', allowAnswers: true }, root).grant;
    fs.writeFileSync(kept, `${grant.id}\n`);
  }
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }, { root, grant, surface: 'mcp-http' }) as { result?: { content?: Array<{ text?: string }>; structuredContent?: unknown; isError?: boolean }; error?: { message: string } };
  if (r.error) { console.log(`ERROR: ${r.error.message}`); process.exitCode = 1; return; }
  for (const c of r.result?.content ?? []) console.log(String(c.text ?? ''));
  if (r.result?.isError) process.exitCode = 1;
  process.stderr.write(`${JSON.stringify(r.result?.structuredContent ?? null)}\n`);
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
