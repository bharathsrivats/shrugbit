/**
 * `shrugbit connect <app>` (2026-11-18): the three steps a person did by hand to connect an AI app, as one command with an undo.
 * 1. a connection (grant) for the app, with the starting scope this product already uses for that app (presets.ts, CONNECT_PRESET:
 *    the Share page's quick-button choice; never wider, and a person widens it only on the Share page);
 * 2. Shrugbit's own entry in the app's settings file, in the form that app reads (kit.ts stdioEntry);
 * 3. Guard in front of the app's other local tool servers (guard/wrap.ts wrapConfig, called, not copied).
 * Steps 2 and 3 are one atomic write of the settings file, after one dated backup next to it and with one undo record, so
 * `--undo` puts the file back byte for byte and ends the connection it made, and nothing else. It refuses a settings file it cannot
 * read as JSON and changes nothing. Only ever run by the person: it changes another app's settings.
 */
import fs from 'node:fs';
import path from 'node:path';
import { hardeningFlags } from '../secure/device-check.js';
import { INSTALL_ROOT, connectionOf, isOwnEntry, planWrap, unwrapConfig, wrapConfig, type Entry, type WrapPlan } from '../guard/wrap.js';
import { SILO_INFO, type Silo } from '../context/silo.js';
import { ensureHome } from '../home.js';
import { createGrant, formatEnd, grantActive, loadGrants, revokeGrant, type Grant } from './grants.js';
import { CONNECT_PRESET, getPreset, presetInput } from './presets.js';
import { stdioEntry } from './kit.js';

/** The name the entry goes under in the app's settings: the one the connect kit shows. */
export const ENTRY_NAME = 'shrugbit';

/** A reason in plain words; nothing was changed. */
export class ConnectRefused extends Error { constructor(m: string) { super(m); this.name = 'ConnectRefused'; } }

export interface ConnectResult {
  status: 'connected' | 'already';
  /** Which program the app was told to start: the built file, or the slower development runner. */
  runner?: 'built' | 'development';
  config: string;
  /** Where the settings were saved before the change (empty when already connected). */
  backup: string;
  grantId: string;
  scope: { preset: string; silos: Silo[]; kinds: string[]; shares: string[]; mode: string; days: number | null; expires: string | null };
  /** Servers now behind Guard, left alone because they were already guarded, and reached over the network (Guard cannot stand in front of those). */
  guarded: string[];
  alreadyGuarded: string[];
  remote: string[];
  /** For `already`: the connection has ended (revoked or expired) and the person is told to undo and connect again. */
  ended?: boolean;
  /** Plain sentences, only when the settings held something that rewriting the file changes (review R3 B-3). Undo still restores every byte. */
  notes?: string[];
}

/**
 * Whether saving this JSON text again would change something the person did not ask to change: a key repeated inside one object
 * (only the last survives) and a whole number too large to be stored exactly (it is rounded). A scan of text that already parsed;
 * it is not a parser and decides nothing but a sentence.
 */
export function resaveChanges(raw: string): { repeatedKeys: boolean; bigNumbers: boolean } {
  const out = { repeatedKeys: false, bigNumbers: false };
  let i = 0;
  const ws = () => { while (i < raw.length && ' \t\r\n'.includes(raw[i])) i++; };
  const str = (): string => {
    const start = i++;
    while (raw[i] !== '"') i += raw[i] === '\\' ? 2 : 1;
    i++;
    return JSON.parse(raw.slice(start, i)) as string;
  };
  const value = (): void => {
    ws();
    const c = raw[i];
    if (c === '{') {
      i++; ws();
      const seen = new Set<string>();
      if (raw[i] === '}') { i++; return; }
      for (;;) {
        ws(); const k = str(); if (seen.has(k)) out.repeatedKeys = true; seen.add(k);
        ws(); i++; // the colon
        value(); ws();
        if (raw[i++] === '}') return;
      }
    } else if (c === '[') {
      i++; ws();
      if (raw[i] === ']') { i++; return; }
      for (;;) { value(); ws(); if (raw[i++] === ']') return; }
    } else if (c === '"') { str(); }
    else {
      const m = /^-?\d+(?![\d.eE])/.exec(raw.slice(i, i + 400));
      if (m && !Number.isSafeInteger(Number(m[0]))) out.bigNumbers = true;
      const t = /^[^,\]}\s]+/.exec(raw.slice(i));
      i += t ? t[0].length : 1;
    }
  };
  try { value(); } catch { /* text that parsed but this scan could not follow: say nothing rather than guess */ }
  return out;
}

export const connectableApps = (configs: Record<string, string>): string[] => Object.keys(configs).filter(a => a in CONNECT_PRESET);
/** An app's name as the person typed it, matched without regard to capitals. */
export function resolveApp(name: string, configs: Record<string, string>): string | null {
  return connectableApps(configs).find(a => a.toLowerCase() === name.trim().toLowerCase()) ?? null;
}

/** The newest modification time of any .ts file under a folder (0 when there is none). */
function newestSource(dir: string): number {
  let newest = 0;
  const walk = (d: string): void => {
    let names: fs.Dirent[];
    try { names = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const n of names) {
      const f = path.join(d, n.name);
      if (n.isDirectory()) walk(f);
      else if (n.isFile() && f.endsWith('.ts')) { try { newest = Math.max(newest, fs.statSync(f).mtimeMs); } catch { /* gone */ } }
    }
  };
  walk(dir);
  return newest;
}

/**
 * Which program the app will start (2026-11-18): the built file (`node dist/index.js mcp`, about 0.3 s to start, needs nothing else)
 * when it exists and no source file is newer than it; otherwise the development runner (`tsx src/index.ts mcp`, about 2.5 s, needs the
 * src folder and the development packages) as before; a built file that is older than the sources is used only when the development
 * runner cannot run at all. `built` says whether the built file is the one chosen.
 */
export function chooseRunner(root: string): { kind: 'built' | 'development'; stale: boolean } {
  const tsx = path.join(root, 'node_modules', '.bin', 'tsx');
  const src = path.join(root, 'src', 'index.ts');
  const built = path.join(root, 'dist', 'index.js');
  const haveBuilt = fs.existsSync(built);
  const canDev = fs.existsSync(tsx) && fs.existsSync(src);
  if (haveBuilt) {
    let builtAt = 0;
    try { builtAt = fs.statSync(built).mtimeMs; } catch { /* treated as stale */ }
    const stale = canDev ? newestSource(path.join(root, 'src')) > builtAt : false;
    if (!stale) return { kind: 'built', stale: false };
    return { kind: 'development', stale: true };
  }
  if (canDev) return { kind: 'development', stale: false };
  throw new ConnectRefused('this copy of Shrugbit has no program an app could start (neither dist/index.js, nor node_modules/.bin/tsx with src/index.ts). Nothing was changed.');
}

/** Shrugbit's own entry for this installation. Always one `isOwnEntry` recognises. */
function ownEntry(token: string, home: string, root: string): { entry: Entry; runner: 'built' | 'development' } {
  const { kind } = chooseRunner(root);
  const built = path.join(root, 'dist', 'index.js');
  const e: Entry = kind === 'development'
    ? stdioEntry({ projectDir: root, token, home })
    : { command: process.execPath, args: [...hardeningFlags(), built, 'mcp'], env: { SHRUGBIT_TOKEN: token, SHRUGBIT_HOME: home } };
  if (!isOwnEntry(e, root)) throw new ConnectRefused('Shrugbit could not build an entry for itself that it recognises. Nothing was changed.');
  return { entry: e, runner: kind };
}

function readable(config: string): void {
  let st: fs.Stats;
  try { st = fs.lstatSync(config); } catch { throw new ConnectRefused(`there is no settings file at ${config}. Open the app once and add or edit a tool server in its settings, which creates it, then run this again. Nothing was changed.`); }
  if (st.isSymbolicLink()) throw new ConnectRefused(`${config} is a link to another file, so Shrugbit will not change it. Nothing was changed.`);
  if (!st.isFile()) throw new ConnectRefused(`${config} is not a file. Nothing was changed.`);
}

function scopeOf(g: Grant): ConnectResult['scope'] {
  const days = g.expires ? Math.round((Date.parse(g.expires) - Date.parse(g.created)) / 86_400_000) : null;
  return { preset: g.preset ?? '', silos: [...(g.scope.silos ?? [])], kinds: [...g.scope.kinds], shares: [...g.scope.shares], mode: g.mode ?? 'read', days, expires: g.expires ?? null };
}

/**
 * Connect one app. `config` is its settings file. Order, so that a refusal never leaves anything behind: every check that can
 * refuse runs first; then the connection is made; then the one write of the settings; if that write fails the connection is revoked.
 */
export function connectApp(app: string, config: string, o: { root?: string; now?: Date; self?: Parameters<typeof wrapConfig>[1]; installRoot?: string } = {}): ConnectResult {
  const preset = CONNECT_PRESET[app];
  if (!preset || !getPreset(preset)) throw new ConnectRefused(`Shrugbit does not know how to connect "${app}" yet. Nothing was changed.`);
  const abs = path.resolve(config);
  const installRoot = o.installRoot ?? INSTALL_ROOT;
  readable(abs);
  let plan: WrapPlan;
  let json: { mcpServers?: Record<string, Entry> };
  let rawBefore = '';
  try {
    plan = planWrap(abs);
    rawBefore = fs.readFileSync(abs, 'utf8');
    json = JSON.parse(rawBefore);
  } catch (e) { throw new ConnectRefused(`${abs} cannot be read as settings (${(e as Error).message}). Shrugbit changed nothing; fix or restore the file first.`); }
  const existing = connectionOf(abs, o.root);
  if (existing) {
    if (!existing.grantId) throw new ConnectRefused(`Guard was put in front of ${app}'s servers with "shrugbit guard wrap", not "connect". Run "shrugbit guard unwrap --app \\"${app}\\"" first, then connect. Nothing was changed.`);
    const g = loadGrants(o.root).find(x => x.id === existing.grantId);
    return {
      status: 'already', config: abs, backup: '', grantId: existing.grantId,
      scope: g ? scopeOf(g) : { preset, silos: [], kinds: [], shares: [], mode: 'read', days: null, expires: null },
      guarded: existing.servers, alreadyGuarded: plan.already, remote: plan.remote, ended: !g || !grantActive(g),
    };
  }
  const servers = json.mcpServers ?? {};
  if (Object.hasOwn(servers, ENTRY_NAME) || Object.values(servers).some(e => isOwnEntry(e, installRoot))) {
    throw new ConnectRefused(`${app}'s settings already hold a Shrugbit connection that was added by hand. Remove that entry yourself, or keep it and run "shrugbit guard wrap --app \\"${app}\\" --yes" to protect the other servers. Nothing was changed.`);
  }
  const home = ensureHome(o.root).root;
  const { grant, token } = createGrant(presetInput(preset, app), o.root);
  try {
    const { entry, runner } = ownEntry(token, home, installRoot);
    const r = wrapConfig(abs, o.self, o.now, o.root, { add: { [ENTRY_NAME]: entry }, grantId: grant.id });
    const c = resaveChanges(rawBefore);
    const notes = c.repeatedKeys || c.bigNumbers ? [`Your settings contained ${[c.repeatedKeys ? 'a key written twice in one place (the file keeps only the last one)' : '', c.bigNumbers ? 'a whole number too large to store exactly (it is rounded)' : ''].filter(Boolean).join(' and ')}. Saving the file again changes that. "--undo" puts the original back exactly as long as you have not edited the file since.`] : undefined;
    return { status: 'connected', runner, config: abs, backup: r.backup, grantId: grant.id, scope: scopeOf(grant), guarded: r.wrap, alreadyGuarded: r.already, remote: r.remote, ...(notes ? { notes } : {}) };
  } catch (e) {
    try { revokeGrant(grant.id, o.root); } catch { /* the settings were not changed; the unused connection stays refused by its own expiry if this too fails */ }
    throw e instanceof ConnectRefused ? e : new ConnectRefused(`${(e as Error).message}. The settings were not changed and the new connection was ended.`);
  }
}

/** Undo `connect`: the settings back as they were, and the connection that was made ended. Nothing else is touched. */
export function disconnectApp(app: string, config: string, root?: string): { restored: 'backup' | 'entries'; servers: string[]; grantId: string; revoked: boolean; leftBackup?: string } {
  const abs = path.resolve(config);
  let rec: ReturnType<typeof connectionOf>;
  try { rec = connectionOf(abs, root); } catch (e) { throw new ConnectRefused((e as Error).message); }
  if (!rec) throw new ConnectRefused(`Shrugbit has not connected ${app} (no record next to ${abs}). Nothing was changed.`);
  if (!rec.grantId) throw new ConnectRefused(`${app} was protected with "shrugbit guard wrap", not "connect". Undo that with "shrugbit guard unwrap --app \\"${app}\\"". Nothing was changed.`);
  const r = unwrapConfig(abs, root);
  return { restored: r.restored, servers: r.servers, grantId: r.grantId ?? rec.grantId, revoked: r.revoked ?? false, ...(r.leftBackup ? { leftBackup: r.leftBackup } : {}) };
}

/** `shrugbit connect <app> --undo --dry-run`: the same checks as the undo, and nothing changed: no settings written, no connection ended. */
export function previewDisconnect(app: string, config: string, root?: string): { grantId: string } {
  const abs = path.resolve(config);
  let rec: ReturnType<typeof connectionOf>;
  try { rec = connectionOf(abs, root); } catch (e) { throw new ConnectRefused((e as Error).message); }
  if (!rec) throw new ConnectRefused(`Shrugbit has not connected ${app} (no record next to ${abs}). Nothing was changed.`);
  if (!rec.grantId) throw new ConnectRefused(`${app} was protected with "shrugbit guard wrap", not "connect". Undo that with "shrugbit guard unwrap --app \\"${app}\\"". Nothing was changed.`);
  return { grantId: rec.grantId };
}

/** The exact moment "N days" ends (N times 24 hours from now), as date and clock time in this computer's time zone. */
export function exactEnd(days: number, now = new Date()): string {
  return formatEnd(new Date(now.getTime() + days * 86_400_000));
}

/** The scope in plain words, for what the command prints. */
export function describeScope(s: ConnectResult['scope']): string {
  const areas = s.silos.map(x => SILO_INFO[x].label).join(', ');
  const days = s.days === null ? 'with no end date' : `for ${s.days} days (${s.days} x 24 hours, until ${exactEnd(s.days)})`;
  return `${s.mode === 'answers' ? 'asks questions and gets short answers' : 'can read'} your public and personal notes in ${areas} ${days}; never private items, the Iron Chest or areas you closed`;
}

/**
 * `shrugbit connect <app> --dry-run`: what would be written, with nothing written: no connection, no backup, no change to the
 * settings, no vault folder made. The token is shown as a placeholder.
 */
export function previewConnect(app: string, config: string, o: { installRoot?: string } = {}): { config: string; runner: 'built' | 'development'; stale: boolean; command: string; args: string[]; plan: WrapPlan; already: boolean } {
  if (!CONNECT_PRESET[app]) throw new ConnectRefused(`Shrugbit does not know how to connect "${app}" yet. Nothing was changed.`);
  const abs = path.resolve(config);
  const root = o.installRoot ?? INSTALL_ROOT;
  readable(abs);
  let plan: WrapPlan;
  try { plan = planWrap(abs); } catch (e) { throw new ConnectRefused(`${abs} cannot be read as settings (${(e as Error).message}). Shrugbit changed nothing; fix or restore the file first.`); }
  const { entry, runner } = ownEntry('<token shown when you connect>', '<your vault folder>', root);
  const r = chooseRunner(root);
  return { config: abs, runner, stale: r.stale, command: String(entry.command), args: (entry.args as string[]), plan, already: !!connectionOf(abs) };
}
