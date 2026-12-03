/**
 * The guided "Start here" tour. Every step runs the real feature underneath:
 * a real file write, the real composer, a real authenticated MCP read over HTTP,
 * and a real zero-knowledge proof. Only the app and the shop are pretend.
 */
import { localFetch } from './net/local-fetch.js';
import path from 'node:path';
import { ensureHome } from './home.js';
import { readText } from './secure/vault-fs.js';
import { addItem, listContext, trashItem, updateItem } from './context/vault.js';
import { inferKind, KINDS, KIND_LABEL } from './context/doc.js';
import { closedAreas } from './context/closed.js';
import { analyzeVault } from './sentinel/analyze.js';
import { composeExport } from './sentinel/policy.js';
import { createGrant, grantActive, loadGrants, revokeGrant, stoppedHere } from './connect/grants.js';
import * as market from './market/market.js';
import { readBudgets, setCategoryBudgets, unusedCredentials } from './verify/holder.js';
import { DEMO_WALLET } from './demo/persona.js';

export const TOUR_APP = 'Demo AI app (tour)';
export const TOUR_DEFAULTS = {
  fact: 'I prefer short answers with numbers.',
  private: 'My blood type is O negative.',
};

export interface TourMemory {
  token?: string;
}

function tourFiles(root: string) {
  return listContext(root).filter(f => f.source === 'tour');
}

/** Steps 1 and 2. Same text twice returns the same note instead of a copy. */
export function tourAdd(step: 'fact' | 'private', text: string, root: string) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) throw new Error('Type something first.');
  if (clean.length > 300) throw new Error('Keep it under 300 characters for the tour.');
  const share = step === 'private' ? 'private' : 'personal';
  let f = tourFiles(root).find(x => x.body === clean && x.share === share);
  if (!f) {
    const kind = inferKind('', {}, clean);
    f = addItem({ kind, text: clean, share, source: 'tour' }, root);
    // You typed it to share it: filing it yourself clears it for sharing. Detectors still lock anything sensitive in it.
    if (step === 'fact') f = updateItem(f.id, { silo: 'other', siloBy: 'user', siloReason: 'you added it in the tour' }, root);
  }
  const p = ensureHome(root);
  return {
    id: f.id,
    section: KIND_LABEL[f.kind],
    share: f.share,
    file: path.join(p.context, f.file),
    content: readText(path.join(p.context, f.file)),
  };
}

/**
 * Step 3. The file an app would receive, and proof that private notes are not in it. It is built by the same sentence gate as every
 * download (`composeExport`, `exportSpanGate`: the Share page's preview and Copy, context.md, `export`) with the same inputs: the
 * analysed vault and the closed areas, every area closed when that record cannot be read. Until 2026-11-21 (TOUR-GATE) it used the
 * plain composer with no gate, so the page's label "exactly what an app would get" could show a line from a closed area that a
 * real download holds back.
 */
export function tourPreview(root: string) {
  const files = listContext(root);
  const { markdown, receipt } = composeExport(analyzeVault(root), 'shareable', { maxTokens: 2000, audience: 'an AI app', closed: closedAreas(root) });
  const privateNotes = files.filter(f => f.share === 'private');
  return {
    markdown,
    notesIncluded: receipt.included.length,
    privateLeftOut: privateNotes.length,
    chosenPrivate: privateNotes.filter(f => f.shareExplicit).length,
    unreviewed: privateNotes.filter(f => !f.shareExplicit).length,
    privateAbsent: privateNotes.every(f => !markdown.includes(f.body.trim())),
    tokens: receipt.tokens,
  };
}

async function mcpRead(mcpPort: number, token: string) {
  const r = await localFetch(`http://127.0.0.1:${mcpPort}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }),
  });
  const body = r.status === 200 ? await r.json() as { result?: { content?: Array<{ text: string }>; structuredContent?: { items: number; sha256: string } } } : null;
  return { status: r.status, body };
}

/** Step 4a. Connect a pretend app and let it read through the real MCP endpoint. */
export async function tourConnect(root: string, mcpPort: number, mem: TourMemory) {
  for (const g of loadGrants(root)) if (g.vendor === TOUR_APP && grantActive(g)) revokeGrant(g.id, root);
  const { grant, token } = createGrant({
    vendor: TOUR_APP, kinds: [...KINDS], shares: ['personal', 'public'], days: 1,
  }, root);
  mem.token = token;
  let read;
  try {
    read = await mcpRead(mcpPort, token);
  } catch {
    throw new Error('The connection service is not running. Restart Shrugbit with "serve" and try again.');
  }
  if (read.status !== 200 || !read.body?.result) throw new Error(`The app could not read (HTTP ${read.status}).`);
  const received = read.body.result.content?.[0]?.text ?? '';
  const privateNotes = listContext(root).filter(f => f.share === 'private');
  return {
    app: TOUR_APP,
    connection: grant.id,
    notesRead: read.body.result.structuredContent?.items ?? 0,
    bytes: Buffer.byteLength(received),
    fingerprint: (read.body.result.structuredContent?.sha256 ?? '').slice(0, 16),
    privateLeaked: privateNotes.some(f => received.includes(f.body.trim())),
    received: received.split('\n').slice(0, 14).join('\n'),
  };
}

/** Step 4b. Cut the app off, then let it try again with the same key. */
export async function tourRevoke(root: string, mcpPort: number, mem: TourMemory) {
  if (!mem.token) throw new Error('Connect the demo app first.');
  for (const g of loadGrants(root)) if (g.vendor === TOUR_APP && grantActive(g)) revokeGrant(g.id, root);
  const again = await mcpRead(mcpPort, mem.token);
  return { refused: again.status === 401, status: again.status };
}

/** Step 5. A real zero-knowledge proof to a pretend shop. The shop's own page is where a buyer would pay it. */
export function tourProve(root: string) {
  // The tour's shop asks about a furniture budget: the demo's, stated for the tour when none is (it runs in a practice vault).
  if (readBudgets(root).byCategory.furniture === undefined) setCategoryBudgets(root, { furniture: DEMO_WALLET.budgets.furniture });
  if (!market.loadProfile(root).region) market.updateProfile({ region: DEMO_WALLET.region }, root);
  const prof = market.loadProfile(root);
  if (!unusedCredentials(root, 'region', prof.region)) market.issueCredentials(5, root);
  const rec = market.respondToOffer('o-desk', root);
  const offer = market.OFFERS.find(o => o.id === 'o-desk')!;
  return {
    verified: rec.verified,
    checks: rec.checks,
    learned: rec.learned,
    hidden: rec.hidden,
    yourBudget: readBudgets(root).byCategory.furniture ?? 0,
    minBudget: offer.minBudget,
    price: offer.price,
    firstMatch: rec.firstMatch,
    shopUrl: market.MERCHANTS.find(m => m.id === offer.merchantId)!.url,
    proofBytes: rec.proofBytes,
    proveMs: rec.proveMs,
    verifyMs: rec.verifyMs,
  };
}

export function tourSummary(root: string) {
  const files = listContext(root);
  const prof = market.loadProfile(root);
  return {
    notes: files.length,
    privateNotes: files.filter(f => f.share === 'private').length,
    proofs: Object.values(prof.matches).filter(m => m.verified).length,
    activeConnections: loadGrants(root).filter(g => grantActive(g) && !stoppedHere(g)).length,
  };
}

/** Start over: tour notes go to the trash folder and the tour app loses access. */
export function tourReset(root: string, mem: TourMemory) {
  let removed = 0;
  for (const f of tourFiles(root)) if (trashItem(f.id, root)) removed++;
  for (const g of loadGrants(root)) if (g.vendor === TOUR_APP && grantActive(g)) revokeGrant(g.id, root);
  market.resetSimulatedMerchants(root);
  mem.token = undefined;
  return { removed };
}
