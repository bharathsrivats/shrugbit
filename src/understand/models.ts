/**
 * `shrugbit models status | install`: which models Shrugbit uses, which are on this computer, and a download that starts
 * only after the person types yes.
 *
 * What it guarantees:
 * - It never installs Ollama. With Ollama missing it says how to install it, and stops.
 * - It downloads nothing by itself: `status` only asks the model server on this computer for its list; `install` shows each model with
 * its size and licence and downloads only after the person types "yes" at a terminal. No terminal, any other answer: nothing.
 * - Downloads go only through the model server on this computer (Ollama's own /api/pull). A model server elsewhere is never asked to
 * download, whatever SHRUGBIT_REMOTE_MODEL_OK says.
 *  
 */
import fs from 'node:fs';
import path from 'node:path';
import { discover, endpoint, type Endpoint } from './ollama.js';
import { modelFetch } from './direct.js';

export interface ModelInfo { name: string; use: string; size: string; licence: string; need: 'needed' | 'recommended' | 'automatic filing' | 'optional'; mb: number }

/** The models Shrugbit uses. Sizes as Ollama lists them; licences as `ollama show --license` printed them. */
export const MODELS: readonly ModelInfo[] = [
  { name: 'embeddinggemma:300m-qat-q8_0', use: 'sorting sentences into areas and tags', size: 'about 340 MB', mb: 340, licence: 'Gemma Terms of Use', need: 'needed' },
  { name: 'mxbai-embed-large', use: 'meaning search and the second sorting opinion', size: 'about 670 MB', mb: 670, licence: 'Apache License 2.0', need: 'recommended' },
  { name: 'gemma4:12b', use: 'automatic filing: the reader of whole notes (needs Ollama 0.40.21 or newer)', size: 'about 7.7 GB', mb: 7710, licence: 'Apache License 2.0', need: 'automatic filing' },
  { name: 'qwen3:14b', use: 'automatic filing: the subject check and the second opinion; also the helper (the more accurate one; needs much more memory)', size: 'about 9.3 GB', mb: 9280, licence: 'Apache License 2.0', need: 'automatic filing' },
  { name: 'qwen3:8b', use: 'automatic filing: the zero-question layer; also the helper (smaller)', size: 'about 5.2 GB', mb: 5230, licence: 'Apache License 2.0', need: 'automatic filing' },
  { name: 'granite4:tiny-h', use: 'on-device answers (experimental)', size: 'about 4.2 GB', mb: 4200, licence: 'Apache License 2.0', need: 'optional' },
];

/** Everything the automatic-filing mode needs on this computer: its three language models and the two embedders. `models install automatic-filing` asks for exactly these. */
export const AUTOMATIC_FILING_MODELS: readonly string[] = ['gemma4:12b', 'qwen3:14b', 'qwen3:8b', 'embeddinggemma:300m-qat-q8_0', 'mxbai-embed-large'];

/** The total a list of downloads adds up to, in words: sizes as Ollama lists them, so "about". */
export function totalSize(list: readonly ModelInfo[]): string {
  const mb = list.reduce((a, m) => a + m.mb, 0);
  return mb >= 1000 ? `about ${(mb / 1000).toFixed(1)} GB` : `about ${mb} MB`;
}

export const OLLAMA_HOW = 'Ollama is not installed. Shrugbit never installs it for you. Download it from https://ollama.com/download, open it once, then run: shrugbit models status. Homebrew\'s Ollama 0.40.21 failed to load the sorting model in testing, so use the download.';

const has = (installed: string[], name: string) => installed.some(n => n === name || n === `${name}:latest`);

/** Whether the ollama program is on this computer: on the PATH, or the Mac app. */
export function ollamaInstalled(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    for (const dir of (env.PATH ?? '').split(path.delimiter)) if (dir && fs.existsSync(path.join(dir, 'ollama'))) return true;
    return env.SHRUGBIT_OLLAMA_APP_CHECK === 'off' ? false : fs.existsSync('/Applications/Ollama.app');
  } catch { return false; }
}

export interface ModelsState { ep: Endpoint; program: boolean; reachable: boolean; installed: string[] }

export async function modelsState(env: NodeJS.ProcessEnv = process.env): Promise<ModelsState> {
  const ep = endpoint(env);
  const program = ollamaInstalled(env);
  if (!ep.local) return { ep, program, reachable: false, installed: [] };
  try {
    const m = await discover(ep, env);
    return { ep, program, reachable: m.reachable, installed: m.reachable ? m.installed : [] };
  } catch { return { ep, program, reachable: false, installed: [] }; }
}

/** Everything `shrugbit models status` prints. */
export function modelsStatusText(s: ModelsState): string {
  const lines: string[] = [];
  if (!s.ep.local) lines.push(`The model server is set to ${s.ep.url}, which is not this computer. This command only looks at and installs on this computer; nothing was asked there.`);
  else if (!s.reachable) lines.push(s.program ? 'Ollama is installed but not running. Open it (or run: ollama serve), then run: shrugbit models status' : OLLAMA_HOW);
  else lines.push('Ollama is running on this computer.');
  lines.push('', 'Models Shrugbit uses (licence as the model\'s publisher gives it; read it before you download):');
  for (const m of MODELS) lines.push(`  ${s.reachable ? (has(s.installed, m.name) ? 'installed ' : 'missing   ') : '          '}${m.name.padEnd(30)} ${m.need.padEnd(16)} ${m.size.padEnd(13)} ${m.licence}  (${m.use})`);
  if (s.reachable) {
    const missing = MODELS.filter(m => (m.need === 'needed' || m.need === 'recommended') && !has(s.installed, m.name));
    lines.push('', missing.length ? `To download what is missing (asks you first): shrugbit models install` : 'Everything needed is installed.', 'For the helper: shrugbit models install qwen3:14b (or qwen3:8b). Nothing is downloaded until you type yes.');
    const afMissing = MODELS.filter(m => AUTOMATIC_FILING_MODELS.includes(m.name) && !has(s.installed, m.name));
    lines.push(afMissing.length ? `Automatic filing needs all of: ${AUTOMATIC_FILING_MODELS.join(', ')}. Missing here: ${afMissing.map(m => m.name).join(', ')}, ${totalSize(afMissing)} in all (shrugbit models install automatic-filing).` : 'Every model automatic filing needs is installed.');
  }
  lines.push('By hand instead: ollama pull NAME');
  return lines.join('\n');
}

export interface InstallOptions {
  env?: NodeJS.ProcessEnv;
  /** Whether a person is at a terminal; without one, nothing is downloaded. */
  tty: boolean;
  ask: (question: string) => Promise<string>;
  say?: (line: string) => void;
  /** How long a silent download is waited for. */
  idleMs?: number;
}

/** `shrugbit models install [NAME...]`. Returns what happened in plain words; ok false when nothing was downloaded that was asked for. */
export async function modelsInstall(names: string[], opts: InstallOptions): Promise<{ ok: boolean; pulled: string[]; message: string }> {
  const say = opts.say ?? (() => undefined);
  const s = await modelsState(opts.env);
  if (!s.ep.local) return { ok: false, pulled: [], message: `The model server is set to ${s.ep.url}, which is not this computer. Shrugbit downloads models only through Ollama on this computer. Nothing was downloaded.` };
  if (!s.reachable) return { ok: false, pulled: [], message: s.program ? 'Ollama is installed but not running. Open it, then try again. Nothing was downloaded.' : `${OLLAMA_HOW}\nNothing was downloaded.` };
  // "automatic-filing" stands for every model that mode needs.
  names = [...new Set(names.flatMap(n => n === 'automatic-filing' ? AUTOMATIC_FILING_MODELS : [n]))];
  const unknown = names.filter(n => !MODELS.some(m => m.name === n));
  if (unknown.length) return { ok: false, pulled: [], message: `Not a model Shrugbit lists: ${unknown.join(', ')}. See: shrugbit models status. For any other model use ollama pull yourself. Nothing was downloaded.` };
  const wanted = (names.length ? MODELS.filter(m => names.includes(m.name)) : MODELS.filter(m => m.need === 'needed' || m.need === 'recommended')).filter(m => !has(s.installed, m.name));
  if (!wanted.length) return { ok: true, pulled: [], message: 'Already installed. Nothing was downloaded.' };
  if (!opts.tty) return { ok: false, pulled: [], message: 'A download needs your yes at a terminal. Nothing was downloaded.' };
  say('This will download, through Ollama on this computer, from the Ollama library:');
  for (const m of wanted) say(`  ${m.name}  ${m.size}  licence: ${m.licence}  (${m.use})`);
  say(`Total download: ${totalSize(wanted)} (sizes as Ollama lists them; models already here are not counted).`);
  const answer = (await opts.ask('Type yes to download, anything else to stop: ')).trim().toLowerCase();
  if (answer !== 'yes') return { ok: false, pulled: [], message: 'Stopped. Nothing was downloaded.' };
  const pulled: string[] = [];
  for (const m of wanted) {
    const err = await pull(s.ep, m.name, say, opts.idleMs ?? PULL_IDLE_MS);
    if (err) return { ok: false, pulled, message: `${m.name} did not download: ${err}${pulled.length ? ` (downloaded: ${pulled.join(', ')})` : ''}` };
    pulled.push(m.name);
  }
  return { ok: true, pulled, message: `Downloaded: ${pulled.join(', ')}.` };
}

/** Words from the model server as they may be shown in a terminal: no control characters (they can redraw the screen or set the clipboard). */
const shown = (s: string, max: number): string => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').slice(0, max);
/** A download that says nothing for this long, or sends a line this long, is stopped. */
const PULL_IDLE_MS = 5 * 60_000;
const PULL_LINE_MAX = 1_000_000;

/** One download through Ollama's own API, with its progress. Null when done, else what went wrong. */
async function pull(ep: Endpoint, name: string, say: (line: string) => void, idleMs: number): Promise<string | null> {
  const stop = new AbortController();
  let idle: NodeJS.Timeout | undefined;
  const alive = () => { clearTimeout(idle); idle = setTimeout(() => stop.abort(new Error('the model server said nothing for too long')), idleMs); };
  try {
    alive();
    const r = await modelFetch(`${ep.url}/api/pull`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: name, stream: true }), redirect: 'error', signal: stop.signal });
    if (!r.ok || !r.body) return `the model server answered ${r.status}`;
    const dec = new TextDecoder();
    let buf = '';
    let last = '';
    let done = false;
    for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
      alive();
      buf += dec.decode(chunk, { stream: true });
      if (buf.length > PULL_LINE_MAX) return 'the model server sent a line too long to read';
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let o: { status?: unknown; error?: unknown; total?: unknown; completed?: unknown };
        try { o = JSON.parse(line); } catch { continue; }
        if (typeof o.error === 'string') return shown(o.error, 200);
        const status = typeof o.status === 'string' ? shown(o.status, 80) : '';
        const pct = typeof o.total === 'number' && o.total > 0 && typeof o.completed === 'number' ? ` ${Math.floor((o.completed / o.total) * 100)}%` : '';
        const msg = `${name}: ${status}${pct}`;
        if (msg !== last) { say(msg); last = msg; }
        if (status === 'success') done = true;
      }
    }
    return done ? null : 'the download ended before Ollama said it was complete';
  } catch (e) { return shown((stop.signal.aborted ? stop.signal.reason as Error : e as Error).message, 200); }
  finally { clearTimeout(idle); stop.abort(); }
}
