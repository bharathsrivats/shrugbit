/**
 * A vault for live tests with a real AI client. Notes come from a person file (JSON with "notes" and "chest", as written
 * by a code-blind writer); they are saved as the person's shareable notes, the vault is encrypted, the Iron Chest values
 * are added, every sentence is sorted by the local model and the search index is built (as the app does after sorting),
 * one connection is made, and the vault is served until this process is stopped: to apps over HTTP (MCP), and to the
 * person through the app itself (--ui), which keeps sorting and indexing in the background as it does at home. The
 * endpoints and the connection's token are written to an info file for the test to read; the vault is removed on exit.
 * Uses the local model server (Ollama).
 *
 * With --decisions, the person's answers to the review queue (decisions.json from a "person" agent: text, title, chosen
 * tags or "hold") are replayed after sorting, as the Review page records them, so a later day starts where they left off.
 *
 * Usage: npx tsx scripts/live-vault.ts person.json info.json [--port 3590] [--ui 3591] [--silos style,work,...] [--decisions decisions.json]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerRoot, encryptVault, unlock } from '../src/secure/vault-fs.js';
import { addItem, updateItem } from '../src/context/vault.js';
import { addChestItem, type ChestKind } from '../src/chest/chest.js';
import { sweep } from '../src/sentinel/sweep.js';
import { analyzeVault, summarize } from '../src/sentinel/analyze.js';
import { createGrant } from '../src/connect/grants.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { buildIndex } from '../src/understand/indexer.js';
import { createUiServer } from '../src/server.js';
import { KINDS } from '../src/context/doc.js';
import { recordUserMany } from '../src/sentinel/state.js';
import type { Silo } from '../src/context/silo.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };

function chestKind(label: string): ChestKind {
  if (/passport|license|id\b|ssn/i.test(label)) return 'id';
  if (/salary|income/i.test(label)) return 'money';
  if (/password|passcode|pin/i.test(label)) return 'password';
  if (/account|number/i.test(label)) return 'number';
  return 'text';
}

async function main() {
  const [file, info] = [process.argv[2], process.argv[3]];
  if (!file || !info) throw new Error('usage: npx tsx scripts/live-vault.ts person.json info.json');
  const person = JSON.parse(fs.readFileSync(file, 'utf8')) as { notes: Array<{ id: string; title: string; text: string; dated?: string }>; chest?: Array<{ label: string; value: string }> };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-live-'));
  registerRoot(root);
  const cleanup = () => { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* */ } };
  process.on('SIGTERM', () => { cleanup(); process.exit(0); });
  process.on('SIGINT', () => { cleanup(); process.exit(0); });
  // A note's own date when the person file has one (written over months, so "past one-offs" and later facts are real).
  for (const n of person.notes) addItem({ kind: 'note', text: n.text, share: 'personal', title: n.title, ...(n.dated ? { created: `${n.dated}T12:00:00Z` } : {}) }, root);
  const pass = 'live test passphrase, long enough';
  encryptVault(root, { keychain: false, passphrase: pass });
  if (!unlock(root, pass)) throw new Error('could not unlock');
  for (const c of person.chest ?? []) addChestItem({ label: c.label, kind: chestKind(c.label), value: c.value }, root);
  const t0 = Date.now();
  for (let i = 0; i < 6; i++) {
    await sweep(root, {});
    const s = summarize(analyzeVault(root));
    console.log(`sort pass ${i + 1}: ${JSON.stringify(s.spansByState)} (${Math.round((Date.now() - t0) / 1000)} s)`);
    if (!s.spansByState.pending) break;
  }
  const decisionsFile = arg('--decisions', '');
  if (decisionsFile) {
    const decisions = JSON.parse(fs.readFileSync(decisionsFile, 'utf8')) as Array<{ text?: string; title: string; chosen?: string[] | 'hold'; keepNotePrivate?: boolean }>;
    let applied = 0;
    // Read once: a decision changes how a sentence is filed, not which sentences there are.
    const analyzed = analyzeVault(root);
    const answers: Parameters<typeof recordUserMany>[1] = [];
    for (const d of decisions) {
      // "Keep this whole note private", as the Review page records it: the note's sharing level becomes private.
      if (d.keepNotePrivate) {
        const f = analyzeVault(root).find(x => x.file.title === d.title);
        if (f) { updateItem(f.file.id, { share: 'private' }, root); applied++; }
        continue;
      }
      if (!d.text || !d.chosen) continue;
      const a = analyzed.find(x => x.file.title === d.title && x.spans.some(sp => sp.text === d.text));
      const sp = a?.spans.find(x => x.text === d.text);
      if (!a || !sp) continue;
      answers.push({ fileId: a.file.id, key: sp.key, d: d.chosen === 'hold' ? { hold: true } : { tags: d.chosen } });
      applied++;
    }
    recordUserMany(root, answers);
    await sweep(root, {});
    console.log(`replayed ${applied} of ${decisions.length} review decisions: ${JSON.stringify(summarize(analyzeVault(root)).spansByState)}`);
  }
  const ix = await buildIndex(root, {});
  console.log(`index: ${ix.chunks} passages, ${ix.vectorsWritten} vectors (${Math.round((Date.now() - t0) / 1000)} s)`);
  const silos = arg('--silos', 'style,work,learning,interests,shopping,family,other').split(',') as Silo[];
  const { token, grant } = createGrant({ vendor: 'Live assistant', kinds: [...KINDS], shares: ['personal', 'public'], silos, mode: 'read', allowAnswers: true }, root);
  const { port } = await startMcpHttp({ port: Number(arg('--port', '3590')), root });
  const uiPort = Number(arg('--ui', '0'));
  if (uiPort) {
    const ui = createUiServer({ port: uiPort, mcpPort: port, root, autoSweep: true });
    await new Promise<void>(r => ui.listen(uiPort, '127.0.0.1', () => r()));
  }
  fs.writeFileSync(info, JSON.stringify({ url: `http://127.0.0.1:${port}/mcp`, ui: uiPort ? `http://127.0.0.1:${uiPort}` : null, token, grant: grant.id, root, silos }, null, 1), { mode: 0o600 });
  console.log(`serving at http://127.0.0.1:${port}/mcp${uiPort ? ` and the app at http://127.0.0.1:${uiPort}` : ''}; info in ${info}`);
}

main().catch(e => { console.error(e); process.exit(1); });
