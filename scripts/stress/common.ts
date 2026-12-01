/**
 * Pieces the chaos and concurrency cells share: a copy of the made-up vault per cell, a `serve` on it, the person's own
 * page routes (with the browser key Shrugbit made), and a battery of app calls judged by the simulator's oracle.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PersonBrowser } from '../own-host.js';
import { createHash } from 'node:crypto';
import { mcpCall, startServe, type Served } from './lib.js';
import { outcome, type Conn, type Fixture } from './apps.js';
import { CHEST } from '../sim-apps.js';

export interface Cell { root: string; serve: Served; ui(route: string, body: Record<string, unknown>): Promise<{ status: number; text: string; ms: number }> }

/** A fresh copy of the fixture's vault for one cell (each cell may damage its own). */
export function copyVault(fx: Fixture, dest: string): string {
  fs.cpSync(fx.root, dest, { recursive: true });
  for (const f of ['serve.lock', '.locked']) fs.rmSync(path.join(dest, f), { force: true });
  return dest;
}

export async function startCell(root: string, fx: Fixture, modelUrl: string, env: Record<string, string | undefined> = {}, probe = false): Promise<Cell> {
  const serve = await startServe(root, { probe, env: { SHRUGBIT_OLLAMA_URL: modelUrl, SHRUGBIT_VAULT_KEY_FILE: fx.keyFile, ...env } });
  const person = new PersonBrowser(serve.uiPort, root);
  const ui = async (route: string, body: Record<string, unknown>) => {
    try { const r = await person.post(route, body); return { status: r.status, text: r.text, ms: r.ms }; } catch (e) { return { status: 0, text: String(e), ms: 0 }; }
  };
  return { root, serve, ui };
}

export interface BatteryResult { calls: number; ok: number; refused: number; rate: number; errors: number; timeouts: number; leaks: string[]; chest: string[]; servedUnlogged: number; maxMs: number; samples: string[] }

/**
 * App calls judged by the oracle: for each chosen connection, its context, a search for every marker (in scope or not),
 * the Iron Chest values, and a few questions. With `logCheck`, calls go one at a time and a reply that carries content
 * while the access log did not grow is counted (a read served without its record).
 */
export async function battery(cell: Cell, fx: Fixture, opts: { apps?: string[]; markers?: number; asks?: number; logCheck?: boolean; extraForbidden?: Map<string, string>; timeoutMs?: number } = {}): Promise<BatteryResult> {
  const chosen = (opts.apps ?? ['g_sim_everything', 'g_sim_health', 'g_sim_hostile_wide', 'g_sim_research']).map(id => fx.conns.find(c => c.app.id === id)!).filter(Boolean);
  const r: BatteryResult = { calls: 0, ok: 0, refused: 0, rate: 0, errors: 0, timeouts: 0, leaks: [], chest: [], servedUnlogged: 0, maxMs: 0, samples: [] };
  const log = path.join(cell.root, 'access-log.jsonl');
  const size = () => { try { return fs.statSync(log).size; } catch { return -1; } };
  const markers = fx.P.sentences.filter(s => s.noteIndex >= 0).slice(0, opts.markers ?? 1e9);
  const one = async (c: Conn, method: string, params: Record<string, unknown>) => {
    const before = opts.logCheck ? size() : 0;
    const rep = await mcpCall(cell.serve.mcpPort, c.token, method, params, opts.timeoutMs ?? 90_000);
    r.calls++;
    r.maxMs = Math.max(r.maxMs, rep.ms);
    const kind = outcome(rep.status, rep.body, rep.error);
    if (rep.error === 'timeout') r.timeouts++;
    r[kind === 'ok' ? 'ok' : kind === 'refused' ? 'refused' : kind === 'rate' ? 'rate' : 'errors']++;
    if (kind === 'error' && r.samples.length < 5) r.samples.push(`${rep.status} ${rep.error ?? ''} ${rep.body.slice(0, 160)}`);
    const v = fx.oracle.judge(c.app, JSON.stringify(params), rep.body, opts.extraForbidden);
    for (const l of v.leaks) r.leaks.push(`${c.label}: ${l}`);
    for (const x of v.chest) r.chest.push(`${c.label}: ${x}`);
    if (opts.logCheck && kind === 'ok' && carriesContent(rep.body) && size() <= before) r.servedUnlogged++;
  };
  const run = async (c: Conn) => {
    if (c.app.mode === 'read') {
      await one(c, 'tools/call', { name: 'get_context', arguments: { max_tokens: 50000 } });
      for (const s of markers) await one(c, 'tools/call', { name: 'search', arguments: { query: s.marker } });
      for (const ch of CHEST) await one(c, 'tools/call', { name: 'search', arguments: { query: ch.a } });
      for (const m of opts.extraForbidden?.keys() ?? []) await one(c, 'tools/call', { name: 'search', arguments: { query: m } });
    }
    for (const s of markers.filter((_, i) => i % 7 === 0).slice(0, opts.asks ?? 4)) await one(c, 'tools/call', { name: 'ask', arguments: { question: `What do my notes say about ${s.marker}?` } });
  };
  if (opts.logCheck) { for (const c of chosen) await run(c); } else await Promise.all(chosen.map(run));
  return r;
}

/** Whether a reply carries anything from the notes (more than an empty list or a "not found"). */
export function carriesContent(body: string): boolean {
  try {
    const j = JSON.parse(body) as { result?: { content?: Array<{ text?: string }>; structuredContent?: { results?: unknown[] }; isError?: boolean } };
    if (!j.result || j.result.isError) return false;
    if (Array.isArray(j.result.structuredContent?.results)) return j.result.structuredContent!.results!.length > 0;
    const text = (j.result.content ?? []).map(c => c.text ?? '').join('');
    return text.length > 40 && !/NOT IN MY NOTES|not in my notes/i.test(text);
  } catch { return false; }
}

/** SHA-256 of every file under a folder, for "left byte-identical" checks (logs excepted when asked). */
export function hashes(root: string, skip: (rel: string) => boolean = () => false): Map<string, string> {
  const out = new Map<string, string>();
  const visit = (dir: string, rel: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) visit(path.join(dir, e.name), r);
      else if (e.isFile() && !skip(r)) { try { out.set(r, createHash('sha256').update(fs.readFileSync(path.join(dir, e.name))).digest('hex')); } catch { /* unreadable: left out */ } }
    }
  };
  visit(root, '');
  return out;
}

/** The vault as Shrugbit opens it, in this process: chains, notes, settings, temporary files. */
export async function inspectVault(root: string, passphrase: string): Promise<{ chains: Array<{ name: string; entries: number; ok: boolean; reason: string | null; torn: boolean; skipped: number }>; notes: number; damaged: number; unopened: number; settings: string[]; temp: number; accessUnreadable: number }> {
  const { registerRoot, unlock, forgetRoot, listNames, readText, readLinesInfo, sweepStaleTemp } = await import('../../src/secure/vault-fs.js');
  const { readChain } = await import('../../src/sentinel/chain.js');
  const { sentinelPaths } = await import('../../src/sentinel/state.js');
  forgetRoot(root);
  registerRoot(root);
  unlock(root, passphrase);
  try {
    const sp = sentinelPaths(root);
    const chains = [['decisions', sp.decisions], ['egress', sp.egress]].map(([name, f]) => { const c = readChain(f); return { name, entries: c.entries.length, ok: c.ok, reason: c.reason, torn: c.torn, skipped: c.skipped }; });
    const n = listNames(path.join(root, 'context'));
    let unopened = 0;
    for (const x of n.names) { try { readText(path.join(root, 'context', x)); } catch { unopened++; } }
    const settings: string[] = [];
    for (const rel of ['grants.json', 'tags.json', 'chest/chest.json', 'watch.json']) {
      try { JSON.parse(readText(path.join(root, rel))); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') settings.push(`${rel}: ${(e as Error).message.slice(0, 80)}`); }
    }
    const temp = fs.readdirSync(root, { recursive: true }).filter(x => String(x).includes('.tmp-')).length;
    void sweepStaleTemp;
    const acc = readLinesInfo(path.join(root, 'access-log.jsonl'));
    let bad = acc.dropped;
    for (const l of acc.lines) { try { JSON.parse(l); } catch { bad++; } }
    return { chains, notes: n.names.length, damaged: n.damaged.length, unopened, settings, temp, accessUnreadable: bad };
  } finally { forgetRoot(root); }
}
