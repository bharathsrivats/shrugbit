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
import { discover, embed, EmbedWillNotLoad, endpoint, loadTest, OLLAMA_WHICH, WILL_NOT_LOAD_FIX, type Endpoint, type Models } from './understand/ollama.js';
import { vaultStatus, protectionWords } from './secure/vault-fs.js';
import { syncedFolder, syncedWarning } from './secure/synced.js';
import { secondEmbedder } from './sentinel/pair.js';
import { AGREEMENT_RULES, modelServerVersion, readerBlocker, wholeNoteConfig } from './sentinel/whole-note-config.js';

export { WILL_NOT_LOAD_FIX };

export interface Check { name: string; ok: boolean; blocking: boolean; detail: string; fix?: string; stops?: string }

/** The command to install the small sorting model, and the language model, as the report and the Start page both say them. */
export const EMBED_PULL = 'ollama pull embeddinggemma:300m-qat-q8_0';
export const NOTES_PULL = 'ollama pull granite4:tiny-h';

/**
 * The model lines of the report, from one look at the model server. Shared with the Start page's sorter card
 * So the two say the same thing in the same words.
 */
export function modelChecks(m: Models, ep: Endpoint): Check[] {
  if (!m.reachable && m.busy) {
    return [{ name: 'Local AI (Ollama)', ok: false, blocking: false, detail: `${ep.url}: ${m.error ?? 'the model server is busy'}`, fix: 'The model server is installed but busy (it may be loading a model into memory). Wait a minute and run this again.' }];
  }
  if (!m.reachable) {
    return [{ name: 'Local AI (Ollama)', ok: false, blocking: false, detail: `${ep.url}: ${m.error ?? 'not reachable'}`, fix: `Install Ollama from ollama.com and open it. Shrugbit works without it (notes, Iron Chest, sharing), but sorting by meaning, search by meaning and answers need it. ${OLLAMA_WHICH}` }];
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

/**
 * A model that is listed is not a model that loads: each embedding model Shrugbit relies on is asked to read one
 * sentence, and one that the server cannot load is reported as such, with the fix. A test that fails for another reason (no answer in
 * time, say) is said as that, not as a load failure. Reads only; nothing is installed or changed.
 */
export async function loadTests(checks: Check[], m: Models, ep: Endpoint): Promise<Check[]> {
  if (!m.reachable) return checks;
  const tested = new Map<string, string | null>();
  const test = async (model: string): Promise<string | null> => {
    if (!tested.has(model)) {
      let bad: string | null = null;
      try { await embed(model, ['This is a short test sentence.'], ep); }
      catch (e) { bad = e instanceof EmbedWillNotLoad ? `${model}: installed but will not load on this Ollama version` : `${model}: installed, but it did not answer a test sentence (${plainError(e) ?? (e as Error).message.slice(0, 120)})`; }
      tested.set(model, bad);
    }
    return tested.get(model)!;
  };
  const out: Check[] = [];
  for (const c of checks) {
    const models = c.name === 'Embedding model (sorting and search)' && c.ok ? [m.sortEmbed, m.embed] : c.name === 'Second sorting model (strict tag sorting)' && c.ok ? [c.detail] : [];
    let bad: string | null = null, which: string | null = null;
    for (const mod of models) { if (mod && !bad) { bad = await test(mod); which = bad ? mod : null; } }
    out.push(bad ? { ...c, ok: false, detail: bad, ...(c.name === 'Embedding model (sorting and search)' ? { stops: which === (m.sortEmbed ?? m.embed) ? 'sort new lines' : 'search by meaning' } : {}), fix: bad.includes('will not load') ? WILL_NOT_LOAD_FIX : 'Open Ollama and run this again; if it keeps failing, restart Ollama.' } : c);
  }
  return out;
}

/**
 * The whole-note reader (sentinel/whole-note.ts), only when the person turned it on: whether its reader and the subject check can run
 * here. When they cannot, the layer files nothing and every line it would read waits for a tap as before; this line says so, and why.
 * It looks at what is installed and at the model server's version, and then loads each reader once with a one-token request that leaves
 * memory at once (loadTest): a reader that is installed but will not load is said in plain words, never "ok".
 */
export async function wholeNoteCheck(root: string | undefined, m: Models, ep: Endpoint, o: { version?: string | null; checkModels?: readonly string[]; /** Seconds a reader is given to load and answer (default 60). */ loadTimeoutMs?: number; load?: typeof loadTest } = {}): Promise<Check | null> {
  const cfg = wholeNoteConfig(root);
  if (!cfg) return null;
  const name = 'Whole-note reader';
  const readers = cfg.readers.map(r => r.model).join(' and ');
  // Rule S2 confirms the tag layer's own deliveries: while its reader cannot run, those wait for a tap too (whole-note-config.ts confirmBuild).
  const waits = AGREEMENT_RULES[cfg.rule].confirmBuild ? 'the lines it would read wait for your tap as before, and so does every line the tag layer would send to an app by itself' : 'the lines it would read wait for your tap as before';
  const Waits = waits[0].toUpperCase() + waits.slice(1);
  if (!m.reachable) return { name, ok: false, blocking: false, detail: `on (rule ${cfg.rule}), but the model server cannot be reached, so it files nothing; ${waits}`, fix: 'Open Ollama and run this again.' };
  const checks = o.checkModels ?? (await import('./sentinel/subject-check.js')).SUBJECT_CHECK_MODELS;
  const version = o.version !== undefined ? o.version : await modelServerVersion(ep.url);
  const why = readerBlocker(cfg, version, m.installed) ?? (checks.some(c => m.installed.some(x => x === c || x === `${c}:latest`)) ? null : `its subject check needs ${checks.join(' or ')}, and none is installed`);
  if (!why) {
    for (const model of [...new Set(cfg.readers.map(r => r.model))]) {
      const t = await (o.load ?? loadTest)(model, ep, o.loadTimeoutMs ?? 60_000);
      if (t.loaded) continue;
      if (!t.tested) return { name, ok: false, blocking: false, detail: `on (rule ${cfg.rule}, reader ${readers}), installed, but not test-loaded: ${t.why}. Until it loads, ${waits}`, fix: 'Run this check again when no other AI model is in use.' };
      return { name, ok: false, blocking: false, detail: `on (rule ${cfg.rule}), but it files nothing: ${t.why}. ${Waits}`, fix: `Close other apps that use memory and run this again; if it still will not load, use the Ollama app from ollama.com, or turn the whole-note reader off. ${OLLAMA_WHICH}` };
    }
    return { name, ok: true, blocking: false, detail: `on (rule ${cfg.rule}, reader ${readers}; it loaded and answered)` };
  }
  const fix = /needs Ollama/.test(why) ? `Install the Ollama app from ollama.com, version ${why.match(/Ollama (\S+) or later/)?.[1] ?? 'shown above'} or later, or turn the whole-note reader off. ${OLLAMA_WHICH}`
    : /is not installed/.test(why) ? `Run: ollama pull ${why.split(' ')[0]}   (or turn the whole-note reader off)`
    : `Run: ollama pull ${checks[0]}   (or turn the whole-note reader off)`;
  return { name, ok: false, blocking: false, detail: `on (rule ${cfg.rule}), but it files nothing: ${why}. ${Waits}`, fix };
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

/**
 * The Node.js line: the same floor as install.sh and package.json engines, 20.19 or newer. It said ok for any 20.x, so a
 * developer checkout on Node 20.0 to 20.18 was told all was well. A version that cannot be read is not ok.
 */
export const NODE_MIN = { major: 20, minor: 19 } as const;
export function nodeCheck(version: string): Check {
  const m = /^v?(\d+)\.(\d+)\.\d+/.exec(String(version));
  const major = m ? Number(m[1]) : 0;
  const minor = m ? Number(m[2]) : 0;
  const ok = !!m && (major > NODE_MIN.major || (major === NODE_MIN.major && minor >= NODE_MIN.minor));
  return { name: 'Node.js', ok, blocking: true, detail: `v${String(version).replace(/^v/, '')}`, fix: ok ? undefined : `Install Node.js ${NODE_MIN.major}.${NODE_MIN.minor} or newer from nodejs.org, then run this again.` };
}

/**
 * The checks a caretaker connection may see, by name, always the same set whatever the person has set: no line that
 * appears only with a setting on (the whole-note reader, a synced vault folder, standby sends), no port probe, and no model load test
 * (a caretaker could otherwise have a 12B model loaded every hour). Names and pass or fail only (mcp.ts caretaker_health).
 */
export const CARETAKER_CHECKS: readonly string[] = ['Node.js', 'Vault folder', 'Free disk', 'Local AI (Ollama)', 'Embedding model (sorting and search)', 'Language model (answers, drafts)', 'Memory'];

function vaultFolderCheck(root: string): Check {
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
  return { name: 'Vault folder', ok: vaultOk, blocking: true, detail: vaultDetail, fix: vaultOk ? undefined : 'Pick a folder you can write to: set SHRUGBIT_HOME to it, or fix the permissions on this one.' };
}

function diskCheck(root: string): Check | null {
  try {
    const st = fs.statfsSync(path.dirname(root));
    const freeGb = (st.bavail * st.bsize) / 1e9;
    return { name: 'Free disk', ok: freeGb >= 2, blocking: false, detail: `${freeGb.toFixed(1)} GB free`, fix: freeGb >= 2 ? undefined : 'Free some space: the local models alone need about 1 GB, and a chat import can need another.' };
  } catch { return null; } // some file systems do not report; not worth a warning
}

function memoryCheck(): Check {
  const gb = os.totalmem() / 1e9;
  return { name: 'Memory', ok: gb >= 8, blocking: false, detail: `${gb.toFixed(0)} GB`, fix: gb >= 8 ? undefined : 'With less than 8 GB, use the small models (qwen3:1.7b and embeddinggemma) and keep the vault under a few thousand notes.' };
}

/** The caretaker's set. The model server is listed (one look, as the Start page does); no model is loaded or asked anything. */
async function caretakerChecks(root: string): Promise<Check[]> {
  const out: Check[] = [nodeCheck(process.versions.node), vaultFolderCheck(root)];
  const disk = diskCheck(root);
  if (disk) out.push(disk);
  const ep = endpoint();
  out.push(...modelChecks(await discover(ep), ep));
  out.push(memoryCheck());
  return out.filter(c => CARETAKER_CHECKS.includes(c.name));
}

export async function doctor(opts: { port?: number; root?: string; /** Only CARETAKER_CHECKS, with no load test, port probe or setting-dependent line. */ caretaker?: boolean } = {}): Promise<Check[]> {
  if (opts.caretaker) return caretakerChecks(opts.root ?? shrugbitHome());
  const out: Check[] = [];
  const root = opts.root ?? shrugbitHome();
  const port = opts.port ?? 3456;

  // 1. Node
  out.push(nodeCheck(process.versions.node));

  // 2. The vault folder
  out.push(vaultFolderCheck(root));
  // A folder a cloud service copies off this computer (secure/synced.ts): not blocking, but said.
  try {
    const s = syncedFolder(homePaths(root).root);
    if (s) out.push({ name: 'Vault folder sync', ok: false, blocking: false, detail: `in a folder that ${s.provider} copies off this computer`, fix: syncedWarning(s, vaultStatus(homePaths(root).root).encrypted, vaultStatus(homePaths(root).root).state) });
  } catch { /* the vault folder check above already reports a folder that cannot be read */ }

  // 3. Disk space where the vault lives
  const disk = diskCheck(root);
  if (disk) out.push(disk);

  // 4. The local model server and its models
  const ep = endpoint();
  const models = await discover(ep);
  const pair = pairCheck(models);
  out.push(...await loadTests([...modelChecks(models, ep), ...(pair ? [pair] : [])], models, ep));
  try { const wn = await wholeNoteCheck(root, models, ep); if (wn) out.push(wn); } catch (e) { out.push({ name: 'Whole-note reader', ok: false, blocking: false, detail: `could not be checked (${(e as Error).message.slice(0, 120)})` }); }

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

  // 7. Standby sends: background sends that keep failing leave the server serving an old copy.
  try {
    const { standbySendTrouble } = await import('./standby/sync.js');
    const t = standbySendTrouble(root);
    if (t) out.push({ name: 'Standby sends', ok: false, blocking: false, detail: t, fix: 'Run "shrugbit standby list" for the reason; "shrugbit standby push" tries again now.' });
  } catch (e) { out.push({ name: 'Standby sends', ok: false, blocking: false, detail: `could not be checked (${(e as Error).message.slice(0, 120)})` }); }

  // 6. Memory
  out.push(memoryCheck());

  return out;
}

export function formatDoctor(checks: Check[]): string {
  const lines = checks.map(c => `${c.ok ? '  ok ' : c.blocking ? 'STOP ' : 'note '} ${c.name}: ${c.detail}${c.fix ? `\n       fix: ${c.fix}` : ''}`);
  const blocking = checks.filter(c => !c.ok && c.blocking).length;
  const notes = checks.filter(c => !c.ok && !c.blocking).length;
  const stopped = checks.find(c => !c.ok && c.stops);
  lines.push('', blocking ? `${blocking} thing${blocking === 1 ? '' : 's'} must be fixed before Shrugbit can run.` : stopped ? `Shrugbit can run, but it cannot ${stopped.stops} until this is fixed: ${stopped.detail}.` : notes ? `Shrugbit can run. ${notes} optional thing${notes === 1 ? '' : 's'} would make it better.` : 'Everything is in place.');
  return lines.join('\n');
}
