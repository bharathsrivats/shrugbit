/**
 * `shrugbit doctor`: every check a person would otherwise make by hand when something does not work, each with a plain
 * fix. It changes nothing (no downloads, no writes): it reports. Exit code 0 when everything needed is in place, 1 when
 * something that blocks everyday use is missing, so a launcher can stop and show the report.
 */
import { localFetch } from './net/local-fetch.js';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { shrugbitHome, homePaths } from './home.js';
import { plainError } from './cli-args.js';
import { discover, endpoint, type Endpoint, type Models } from './understand/ollama.js';
import { vaultStatus, protectionWords } from './secure/vault-fs.js';
import { syncedFolder, syncedWarning } from './secure/synced.js';
import { secondEmbedder } from './sentinel/pair.js';

export interface Check { name: string; ok: boolean; blocking: boolean; detail: string; fix?: string }

/** The command to install the small sorting model, and the language model, as the report and the Start page both say them. */
export const EMBED_PULL = 'ollama pull embeddinggemma:300m-qat-q8_0';
export const NOTES_PULL = 'ollama pull granite4:tiny-h';

/**
 * The model lines of the report, from one look at the model server. Shared with the Start page's sorter card
 * (src/ui/welcome.ts, 2026-10-27), so the two say the same thing in the same words.
 */
export function modelChecks(m: Models, ep: Endpoint): Check[] {
  if (!m.reachable && m.busy) {
    return [{ name: 'Local AI (Ollama)', ok: false, blocking: false, detail: `${ep.url}: ${m.error ?? 'the model server is busy'}`, fix: 'The model server is installed but busy (it may be loading a model into memory). Wait a minute and run this again.' }];
  }
  if (!m.reachable) {
    return [{ name: 'Local AI (Ollama)', ok: false, blocking: false, detail: `${ep.url}: ${m.error ?? 'not reachable'}`, fix: 'Install Ollama from ollama.com and open it. Shrugbit works without it (notes, Iron Chest, sharing), but sorting by meaning, search by meaning and answers need it.' }];
  }
  return [
    { name: 'Local AI (Ollama)', ok: true, blocking: false, detail: `${ep.url}, ${m.installed.length} models installed${m.loaded.length ? `, ${m.loaded.length} loaded` : ''}` },
    { name: 'Embedding model (sorting and search)', ok: !!m.embed, blocking: false, detail: m.embed && m.sortEmbed && m.sortEmbed !== m.embed ? `${m.embed} (search), ${m.sortEmbed} (sorting)` : m.embed ?? (m.refused?.embed ? 'none on this Mac (the named one uses a cloud service)' : 'none installed'), fix: m.embed ? undefined : (m.refused?.embed ?? `Run: ${EMBED_PULL}   (about 340 MB)`) },
    { name: 'Language model (answers, drafts)', ok: !!m.notes, blocking: false, detail: m.notes ?? (m.refused?.notes ? 'none on this Mac (the named one uses a cloud service)' : 'none installed'), fix: m.notes ? undefined : m.refused?.notes ?? `Run: ${NOTES_PULL}   (about 4 GB; qwen3:1.7b fits a 4 GB server)` },
  ];
}

/**
 * The second sorting model (src/sentinel/pair.ts): with it, a sentence reaches an app without a tap only when both models agree on
 * its tag; without it, one model decides. Reported by the doctor only (the Start page's card is about whether sorting runs at all).
 */
export function pairCheck(m: Models): Check | null {
  if (!m.reachable || !m.sortEmbed) return null;
  const s = secondEmbedder(m.sortEmbed, m.installed);
  return s.model
    ? { name: 'Second sorting model (strict tag sorting)', ok: true, blocking: false, detail: s.model }
    : { name: 'Second sorting model (strict tag sorting)', ok: false, blocking: false, detail: 'not installed: one model decides each tag', fix: `Run: ollama pull ${s.missing}   (about ${s.missing === 'mxbai-embed-large' ? '670' : '340'} MB)` };
}

const portFree = (port: number, host = '127.0.0.1') => new Promise<boolean>(resolve => {
  const s = net.createServer();
  s.once('error', () => resolve(false));
  s.listen(port, host, () => s.close(() => resolve(true)));
});

/** Does a Shrugbit page answer on this port? A 2 s look, nothing sent but the request. */
async function isShrugbit(port: number): Promise<boolean> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 2000);
  try {
    const r = await localFetch(`http://127.0.0.1:${port}/`, { signal: ctl.signal, redirect: 'manual' });
    const text = await r.text();
    return /Shrugbit/.test(text) || String(r.headers.get('location') ?? '').includes('/login');
  } catch { return false; } finally { clearTimeout(t); }
}

export async function doctor(opts: { port?: number; root?: string } = {}): Promise<Check[]> {
  const out: Check[] = [];
  const root = opts.root ?? shrugbitHome();
  const port = opts.port ?? 3456;

  // 1. Node
  const major = Number(process.versions.node.split('.')[0]);
  out.push({ name: 'Node.js', ok: major >= 20, blocking: true, detail: `v${process.versions.node}`, fix: major >= 20 ? undefined : 'Install Node.js 20 or newer from nodejs.org, then run this again.' });

  // 2. The vault folder
  let vaultDetail = '';
  let vaultOk = true;
  try {
    const p = homePaths(root);
    const exists = fs.existsSync(p.root);
    const notes = exists && fs.existsSync(p.context) ? fs.readdirSync(p.context).filter(f => !f.startsWith('.')).length : 0;
    const st = exists ? vaultStatus(p.root) : null;
    vaultDetail = exists ? `${p.root} (${notes} ${notes === 1 ? 'note' : 'notes'}, ${st ? protectionWords(st) : 'not encrypted'})` : `${p.root} (will be created on first use)`;
    if (exists && !fs.statSync(p.root).isDirectory()) { vaultOk = false; vaultDetail = `${p.root} is a file, not a folder`; }
    else if (exists) fs.accessSync(p.root, fs.constants.W_OK);
  } catch (e) {
    vaultOk = false;
    vaultDetail = plainError(e, root) ?? `${root}: ${(e as Error).message}`;
  }
  out.push({ name: 'Vault folder', ok: vaultOk, blocking: true, detail: vaultDetail, fix: vaultOk ? undefined : 'Pick a folder you can write to: set SHRUGBIT_HOME to it, or fix the permissions on this one.' });
  // A folder a cloud service copies off this computer (secure/synced.ts): not blocking, but said.
  try {
    const s = syncedFolder(homePaths(root).root);
    if (s) out.push({ name: 'Vault folder sync', ok: false, blocking: false, detail: `in a folder that ${s.provider} copies off this computer`, fix: syncedWarning(s, vaultStatus(homePaths(root).root).encrypted, vaultStatus(homePaths(root).root).state) });
  } catch { /* the vault folder check above already reports a folder that cannot be read */ }

  // 3. Disk space where the vault lives
  try {
    const st = fs.statfsSync(path.dirname(root));
    const freeGb = (st.bavail * st.bsize) / 1e9;
    out.push({ name: 'Free disk', ok: freeGb >= 2, blocking: false, detail: `${freeGb.toFixed(1)} GB free`, fix: freeGb >= 2 ? undefined : 'Free some space: the local models alone need about 1 GB, and a chat import can need another.' });
  } catch { /* some file systems do not report; not worth a warning */ }

  // 4. The local model server and its models
  const ep = endpoint();
  const models = await discover(ep);
  out.push(...modelChecks(models, ep));
  const pair = pairCheck(models);
  if (pair) out.push(pair);

  // 5. Ports: is Shrugbit already running here, or does another program hold the port?
  const running = await isShrugbit(port);
  if (running) {
    out.push({ name: `Shrugbit on port ${port}`, ok: true, blocking: false, detail: `already running: run "shrugbit open" (or double-click Start Shrugbit) to open it in your browser` });
  } else {
    for (const [label, p, needed] of [['Shrugbit page', port, true], ['App endpoint', port + 1, true], ['Demo shops', 3470, false], ['Demo shops', 3471, false], ['Demo board', 3472, false]] as Array<[string, number, boolean]>) {
      const free = await portFree(p);
      out.push({ name: `${label} port ${p}`, ok: free, blocking: needed, detail: free ? 'free' : 'another program has it', fix: free ? undefined : needed ? `Start Shrugbit on another port: SHRUGBIT_PORT=${port + 10} or "shrugbit serve ${port + 10}".` : 'Only the demo shops need this port; everyday use does not.' });
    }
  }

  // 7. Standby sends (referee of a78503e): background sends that keep failing leave the server serving an old copy.
  try {
    const { standbySendTrouble } = await import('./standby/sync.js');
    const t = standbySendTrouble(root);
    if (t) out.push({ name: 'Standby sends', ok: false, blocking: false, detail: t, fix: 'Run "shrugbit standby list" for the reason; "shrugbit standby push" tries again now.' });
  } catch (e) { out.push({ name: 'Standby sends', ok: false, blocking: false, detail: `could not be checked (${(e as Error).message.slice(0, 120)})` }); }

  // 6. Memory
  const gb = os.totalmem() / 1e9;
  out.push({ name: 'Memory', ok: gb >= 8, blocking: false, detail: `${gb.toFixed(0)} GB`, fix: gb >= 8 ? undefined : 'With less than 8 GB, use the small models (qwen3:1.7b and embeddinggemma) and keep the vault under a few thousand notes.' });

  return out;
}

export function formatDoctor(checks: Check[]): string {
  const lines = checks.map(c => `${c.ok ? '  ok ' : c.blocking ? 'STOP ' : 'note '} ${c.name}: ${c.detail}${c.fix ? `\n       fix: ${c.fix}` : ''}`);
  const blocking = checks.filter(c => !c.ok && c.blocking).length;
  const notes = checks.filter(c => !c.ok && !c.blocking).length;
  lines.push('', blocking ? `${blocking} thing${blocking === 1 ? '' : 's'} must be fixed before Shrugbit can run.` : notes ? `Shrugbit can run. ${notes} optional thing${notes === 1 ? '' : 's'} would make it better.` : 'Everything is in place.');
  return lines.join('\n');
}
