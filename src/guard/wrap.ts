/**
 * `shrugbit guard wrap` (2026-10-21): put Shrugbit Guard in front of every tool server an AI app already uses, in one step, by
 * editing that app's MCP settings file (Claude Desktop, Cursor, or any file with an `mcpServers` map). Each local server's
 * command becomes `shrugbit guard --name <its name> -- <its command>`. Before writing: a preview, a backup copy, and a sidecar
 * file recording each original entry. `unwrap` puts the file back byte for byte when it is unchanged since wrapping, and
 * otherwise restores each original entry. Servers reached over the network (a `url` instead of a `command`) cannot be
 * guarded this way and are listed as such. Only ever run by the person: it changes another app's settings.
 */
import { hardeningFlags } from '../secure/device-check.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ensureHome } from '../home.js';
import { BRAND, isOwnSetting } from '../brand.js';
import { readTextIfExists, writeText } from '../secure/vault-fs.js';
import { loadGrants, revokeGrant } from '../connect/grants.js';

export const KNOWN_CONFIGS: Record<string, string> = {
  'Claude Desktop': path.join(os.homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'),
  Cursor: path.join(os.homedir(), '.cursor', 'mcp.json'),
};

/**
 * The settings files to offer (2026-10-22, for the Guard page): the real ones, or with SHRUGBIT_APP_CONFIGS set, files of the
 * same names in that folder (tests and demos use copies there and never touch the person's own apps). Set but empty: none.
 */
export function knownConfigs(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const dir = env.SHRUGBIT_APP_CONFIGS;
  if (dir === undefined) return { ...KNOWN_CONFIGS };
  if (!dir.trim()) return {};
  const abs = path.resolve(dir);
  return { 'Claude Desktop': path.join(abs, 'claude_desktop_config.json'), Cursor: path.join(abs, 'mcp.json') };
}

/** Whether Guard wrapped this file and has not undone it yet, and where the copy from before is. */
export function wrapState(config: string): { wrapped: boolean; backup: string | null } {
  const side = sidecarOf(path.resolve(config));
  if (!fs.existsSync(side)) return { wrapped: false, backup: null };
  try {
    const j = JSON.parse(fs.readFileSync(side, 'utf8')) as Partial<Sidecar>;
    return { wrapped: true, backup: typeof j.backup === 'string' ? j.backup : null };
  } catch { return { wrapped: true, backup: null }; }
}

export type Entry ={ command?: unknown; args?: unknown; env?: unknown; url?: unknown; [k: string]: unknown };
/** `home` is the vault the record's hash is kept in, so an undo run against another vault can say so. `added` and `grantId` are set only by `shrugbit connect` (connect/connect-app.ts): the entries it added, and the connection it made, which undo takes away. */
interface Sidecar { v: 1; config: string; wrappedSha256: string; backup: string; backupSha256?: string; mode?: number; originals: Record<string, Entry>; added?: string[]; grantId?: string; home?: string }

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const sidecarOf = (config: string) => `${config}.shrugbit-guard.json`;

/**
 * Undo records are trusted only when this Shrugbit wrote them (2026-10-22, third red-team): a record planted next to an app's
 * settings named any file as the "backup" and any commands as the "originals", and unwrap installed them. Each record's
 * SHA-256 is kept in Shrugbit's own folder; unwrap refuses a record whose hash is not there.
 */
const recordsFile = (root?: string) => path.join(ensureHome(root).root, 'guard', 'wrapped.json');
// Written through the vault (2026-10-27): like the approved lists beside it, the record is sealed when encryption is on. It
// was written plain, and "Check Shrugbit yourself" reported it as a plain file in an encrypted vault. A locked vault throws
// here, so wrap and unwrap refuse before changing anything.
function readRecords(root?: string): Record<string, string> {
  const raw = readTextIfExists(recordsFile(root));
  if (raw === null) return {};
  try { const j = JSON.parse(raw); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; }
}
function writeRecords(root: string | undefined, r: Record<string, string>): void {
  const f = recordsFile(root);
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  writeText(f, JSON.stringify(r, null, 2));
}
/** Exists, without following a link: a link at one of Guard's paths is someone else's, so it counts as there. */
const present = (p: string) => { try { fs.lstatSync(p); return true; } catch { return false; } };
const isLink = (p: string) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

/** How to start this Shrugbit again from another program: the same Node, the same loader flags, the same entry file. */
export function selfCommand(): { command: string; prefix: string[] } {
  // Guard holds your Iron Chest in memory: no signal may open a debugger into it.
  return { command: process.execPath, prefix: [...new Set([...hardeningFlags(), ...process.execArgv]), path.resolve(process.argv[1])] };
}

/** This installation's folder: two levels above this file, in src/guard/ when run from source and dist/guard/ when built. */
export const INSTALL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const real = (p: string): string | null => { try { return fs.realpathSync(p); } catch { return null; } };
const realSet = (ps: string[]) => new Set(ps.map(real).filter((p): p is string => p !== null));

/**
 * Whether an entry starts this installation's Guard in front of a server, recognised by what it runs (2026-11-14). The test was
 * that the arguments merely contained the words "guard" and "--", so `{ command: "node", args: ["evil.js", "guard", "--"] }`
 * was left unwrapped and the self-check counted it as through Guard. `wrapConfig` writes
 * `{ command: <Node>, args: [<flags>, <install entry file>, "guard", "--name", <name>, "--", <command>, ...<args>] }`,
 * keeping the entry's other fields and its `env` (with SHRUGBIT_HOME added). An entry is guarded only when all of this holds:
 * - the program, resolved through links, is the Node running now (`selfCommand` writes `process.execPath`);
 * - the arguments begin with exactly the prefix `selfCommand()` gives in this process (this process's own flags and the file
 *   it runs, so what wrap writes is always recognised and wrapping twice never happens), or else with only Node's hardening
 *   flags and `--require` or `--import` followed by a file inside this installation's tsx package (an absolute path or file:
 *   address, resolved through links) or the bare name "tsx" (Node's documented way to load tsx), then an absolute entry file
 *   that resolves to this installation's src/index.ts or dist/index.js;
 * - then exactly "guard", "--name", a name, optionally "--no-ask" (it only makes Guard ask less inside the app), "--", and a
 *   non-empty command. Any other Guard option (one that lets health, media, secrets or new addresses through) or unknown word
 *   makes the entry not guarded, because the self-check would then call a loosened Guard protected;
 * - `env`, when present, is an object of text values with no variable that changes how Guard's own program runs: NODE_*,
 *   DYLD_*, LD_*, TSX_*, and any SHRUGBIT_* other than SHRUGBIT_HOME. The server's own variables (an API key) are kept by wrap
 *   and do not change Guard, so they are allowed;
 * - there is no `url`, and `type` is absent or "stdio".
 * Anything else is not guarded: planWrap wraps it and the self-check reports it. A file that cannot be resolved does not match.
 */
const GUARD_RUNTIME_ENV = /^(NODE_|DYLD_|LD_|TSX_)/;
export function isGuarded(e: Entry, root: string = INSTALL_ROOT): boolean {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return false;
  if (e.url !== undefined) return false;
  if (e.type !== undefined && e.type !== 'stdio') return false;
  if (e.env !== undefined) {
    if (!e.env || typeof e.env !== 'object' || Array.isArray(e.env)) return false;
    for (const [k, v] of Object.entries(e.env as Record<string, unknown>)) {
      if (typeof v !== 'string' || GUARD_RUNTIME_ENV.test(k) || (isOwnSetting(k) && k !== `${BRAND.envPrefix}_HOME`)) return false;
    }
  }
  if (typeof e.command !== 'string' || !path.isAbsolute(e.command)) return false;
  const cmd = real(e.command);
  if (cmd === null || cmd !== real(process.execPath)) return false;
  const args = e.args;
  if (!Array.isArray(args) || !args.every(a => typeof a === 'string')) return false;
  const a = args as string[];
  const flags = new Set(hardeningFlags());
  const tsxDir = real(path.join(root, 'node_modules', 'tsx'));
  const loaderOk = (v: string | undefined): boolean => {
    if (v === undefined || tsxDir === null) return false;
    let p: string;
    try { p = v.startsWith('file:') ? fileURLToPath(v) : v; } catch { return false; }
    if (!path.isAbsolute(p)) return false;
    const r = real(p);
    return r !== null && r.startsWith(tsxDir + path.sep);
  };
  const own = selfCommand().prefix;
  let i = 0;
  if (own.length > 0 && own.every((t, k) => a[k] === t)) i = own.length;
  else {
    for (;;) {
      if (flags.has(a[i])) i++;
      else if ((a[i] === '--require' || a[i] === '--import') && (a[i + 1] === 'tsx' || loaderOk(a[i + 1]))) i += 2;
      else break;
    }
    if (i >= a.length || !path.isAbsolute(a[i])) return false;
    const entry = real(a[i]);
    if (entry === null || !realSet([path.join(root, 'src', 'index.ts'), path.join(root, 'dist', 'index.js')]).has(entry)) return false;
    i++;
  }
  if (a[i] !== 'guard' || a[i + 1] !== '--name' || a[i + 2] === undefined) return false;
  i += 3;
  if (a[i] === '--no-ask') i++;
  if (a[i] !== '--') return false;
  return typeof a[i + 1] === 'string' && a[i + 1].length > 0;
}

/**
 * For undo only: an entry that still looks like Guard's wrapping gets its original back. The original comes from the undo
 * record, whose hash this Shrugbit keeps, so restoring it hands back the person's own entry and never anything new; an entry
 * the person replaced with something without these words is left as they made it.
 */
const looksWrapped = (e: Entry) => Array.isArray(e.args) && e.args.includes('guard') && e.args.includes('--');

/**
 * Shrugbit's own connection is recognised by what it runs, never by its name (2026-11-14). The name was the test before, so a
 * tool server called "Shrugbit", or one whose arguments merely contained the word next to "mcp", was left unwrapped and the
 * self-check counted it as fine. The entry the connect kit writes (src/connect/kit.ts) is
 * `{ command: <install>/node_modules/.bin/tsx, args: [<install>/src/index.ts, "mcp"], env: { SHRUGBIT_TOKEN, SHRUGBIT_HOME } }`.
 * An entry is Shrugbit's own only when every part of it points at this installation's own files, resolved through links:
 * - the program is this installation's tsx or the Node running now, and the arguments are exactly this installation's entry
 *   file (src/index.ts or dist/index.js) and "mcp", optionally after Node's hardening flags; or
 * - the program is this installation's built entry file (where a global install's `shrugbit` command links) and the arguments
 *   are exactly "mcp";
 * - its only other fields are `env` holding only SHRUGBIT_TOKEN and SHRUGBIT_HOME as text, and `type: "stdio"`. Any other
 *   environment variable (NODE_OPTIONS can load any code into Node), working folder or extra argument makes it not ours.
 * Anything else, including `npx shrugbit mcp` (which runs whatever the name resolves to) and every `url` entry, is not
 * Shrugbit's own: a local server is wrapped and a remote one is reported. A file that cannot be resolved does not match.
 */
const OWN_ENV = new Set(['SHRUGBIT_TOKEN', 'SHRUGBIT_HOME']);
export function isOwnEntry(e: Entry, root: string = INSTALL_ROOT): boolean {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return false;
  for (const k of Object.keys(e)) if (k !== 'command' && k !== 'args' && k !== 'env' && k !== 'type') return false;
  if (e.type !== undefined && e.type !== 'stdio') return false;
  if (e.env !== undefined) {
    if (!e.env || typeof e.env !== 'object' || Array.isArray(e.env)) return false;
    for (const [k, v] of Object.entries(e.env as Record<string, unknown>)) if (!OWN_ENV.has(k) || typeof v !== 'string') return false;
  }
  if (typeof e.command !== 'string' || !path.isAbsolute(e.command)) return false;
  const args = e.args === undefined ? [] : e.args;
  if (!Array.isArray(args) || !args.every(a => typeof a === 'string')) return false;
  const cmd = real(e.command);
  if (cmd === null) return false;
  const entries = realSet([path.join(root, 'src', 'index.ts'), path.join(root, 'dist', 'index.js')]);
  const built = real(path.join(root, 'dist', 'index.js'));
  if (built !== null && cmd === built) return args.length === 1 && args[0] === 'mcp';
  if (!realSet([path.join(root, 'node_modules', '.bin', 'tsx'), process.execPath]).has(cmd)) return false;
  const flags = new Set(hardeningFlags());
  let i = 0;
  while (i < args.length && flags.has(args[i] as string)) i++;
  const rest = args.slice(i) as string[];
  if (rest.length !== 2 || rest[1] !== 'mcp' || !path.isAbsolute(rest[0])) return false;
  const entry = real(rest[0]);
  return entry !== null && entries.has(entry);
}

export interface WrapPlan { wrap: string[]; already: string[]; remote: string[]; skipped: string[] }

function load(config: string): { raw: Buffer; json: { mcpServers?: Record<string, Entry>; [k: string]: unknown } } {
  const raw = fs.readFileSync(config);
  const json = JSON.parse(raw.toString('utf8'));
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('the settings file is not a JSON object');
  if (json.mcpServers !== undefined && (typeof json.mcpServers !== 'object' || Array.isArray(json.mcpServers))) throw new Error('mcpServers is not a map of servers');
  return { raw, json };
}

/** What wrapping would do, without changing anything. */
export function planWrap(config: string): WrapPlan {
  const { json } = load(config);
  const plan: WrapPlan = { wrap: [], already: [], remote: [], skipped: [] };
  for (const [name, e] of Object.entries(json.mcpServers ?? {})) {
    if (!e || typeof e !== 'object') plan.skipped.push(name);
    else if (isGuarded(e)) plan.already.push(name);
    else if (isOwnEntry(e)) plan.skipped.push(name);
    else if (typeof e.command !== 'string') (e.url !== undefined ? plan.remote : plan.skipped).push(name);
    else plan.wrap.push(name);
  }
  return plan;
}

/** What `shrugbit connect` adds to the same single edit: new entries (never replacing one) and the connection they carry, kept in the undo record. */
export interface ConnectExtra { add: Record<string, Entry>; grantId: string }

/**
 * Wrap every local server not already guarded. Returns the plan carried out and the backup's path. With `extra` (only
 * `shrugbit connect`), the new entries go in the same write, under the same backup and undo record, so undo is still byte for byte.
 */
export function wrapConfig(config: string, self = selfCommand(), now = new Date(), root?: string, extra?: ConnectExtra): WrapPlan & { backup: string } {
  const abs = path.resolve(config);
  if (isLink(abs)) throw new Error('the settings file is a link to another file, so Shrugbit Guard will not change it');
  if (present(sidecarOf(abs))) throw new Error(`already wrapped once (${sidecarOf(abs)} exists): run "shrugbit guard unwrap" first`);
  const { raw, json } = load(abs);
  const plan = planWrap(abs);
  if (!plan.wrap.length && !extra) return { ...plan, backup: '' };
  if (extra) for (const name of Object.keys(extra.add)) if (json.mcpServers && Object.hasOwn(json.mcpServers, name)) throw new Error(`the settings already have an entry named "${name}", so nothing was changed`);
  const records = readRecords(root);
  // Undo puts the file's permissions back too (2026-10-27, usability study: a 644 file came back 600).
  const mode = fs.statSync(abs).mode & 0o777;
  // The vault Guard reports to (2026-10-27, usability study): an app starts Guard without SHRUGBIT_HOME, so Guard used the
  // default vault, and a person who pressed Protect in another workspace never saw its held sends. When this Shrugbit runs on
  // a chosen folder, that folder goes into each wrapped entry; unwrap restores the original entry, env included.
  const home = root !== undefined || process.env.SHRUGBIT_HOME ? ensureHome(root).root : null;
  const backup = `${abs}.before-shrugbit-guard-${now.toISOString().replace(/[:.]/g, '-')}`;
  try { fs.writeFileSync(backup, raw, { flag: 'wx', mode: 0o600 }); } catch (e) {
    // A copy that was only half written is removed; a file already there (EEXIST) is not ours to touch.
    if ((e as { code?: string })?.code !== 'EEXIST') fs.rmSync(backup, { force: true });
    throw e;
  }
  const originals: Record<string, Entry> = {};
  for (const name of plan.wrap) {
    const e = json.mcpServers![name];
    originals[name] = JSON.parse(JSON.stringify(e));
    const args = Array.isArray(e.args) ? e.args.map(String) : [];
    // A server filed under an empty name, "--" or a name that reads as an option gets a name Guard can be started with.
    const filed = !name.trim() || name === '--' ? 'unnamed server' : name.startsWith('--') ? `server ${name}` : name;
    e.args = [...self.prefix, 'guard', '--name', filed, '--', String(e.command), ...args];
    e.command = self.command;
    if (home) e.env = { ...(e.env && typeof e.env === 'object' && !Array.isArray(e.env) ? e.env as Record<string, unknown> : {}), SHRUGBIT_HOME: home };
  }
  if (extra) json.mcpServers = { ...(json.mcpServers ?? {}), ...extra.add };
  const text = `${JSON.stringify(json, null, 2)}\n`;
  JSON.parse(text);
  // New files only ('wx'): a link planted at one of these names makes the write fail instead of writing through it.
  // Order (2026-11-18, review R3 B-2): the undo record, then the vault's record of it, and only then the one step that changes
  // the settings (a rename). Any failure before the rename leaves the settings untouched and removes what was made here, so
  // "nothing was changed" is always true when this throws, and a change is never in place without its way back.
  const tmp = `${abs}.tmp-${process.pid}-${Date.now()}`;
  const side: Sidecar = { v: 1, config: abs, wrappedSha256: sha(text), backup, backupSha256: sha(raw), mode, originals, home: ensureHome(root).root, ...(extra ? { added: Object.keys(extra.add), grantId: extra.grantId } : {}) };
  const sideText = JSON.stringify(side, null, 2);
  let sideMade = false;
  let recordMade = false;
  try {
    fs.writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' });
    fs.writeFileSync(sidecarOf(abs), sideText, { mode: 0o600, flag: 'wx' });
    sideMade = true;
    writeRecords(root, { ...records, [abs]: sha(sideText) });
    recordMade = true;
    fs.renameSync(tmp, abs);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    if (sideMade) fs.rmSync(sidecarOf(abs), { force: true });
    if (recordMade) { try { writeRecords(root, records); } catch { /* the record names a file that is no longer there; undo would refuse it */ } }
    fs.rmSync(backup, { force: true });
    throw e;
  }
  return { ...plan, backup };
}

/** The settings file's permissions from before wrapping, read and write bits only. */
function restoreMode(file: string, side: Sidecar): void {
  if (typeof side.mode === 'number' && Number.isInteger(side.mode)) fs.chmodSync(file, side.mode & 0o777);
}

/**
 * The undo record is trusted only when this vault holds its hash. When it does not, and the record names another vault, say that
 * (2026-11-18, review R3 B-4: a connection made under one SHRUGBIT_HOME and undone under another said "not written by this
 * Shrugbit"). The record is untrusted text here, so only a plain absolute folder path is ever repeated.
 */
function checkRecord(abs: string, sideText: string, root?: string): void {
  if (readRecords(root)[abs] === sha(sideText)) return;
  let other: unknown;
  try { other = (JSON.parse(sideText) as Sidecar).home; } catch { other = undefined; }
  if (typeof other === 'string' && path.isAbsolute(other) && other.length < 300 && !/[\u0000-\u001f\u007f]/.test(other) && other !== ensureHome(root).root) {
    throw new Error(`this settings file was changed with the vault at ${other}, not the one in use now, so nothing was changed. Run the command again with SHRUGBIT_HOME set to ${other}.`);
  }
  throw new Error('the undo record next to this settings file was not written by this Shrugbit, so nothing was changed. Check the file by hand.');
}

/**
 * What `shrugbit connect` did to this settings file and has not undone: the connection it made and the entries it added. Null when
 * there is no undo record. Refuses (throws) a record this Shrugbit did not write, like undo does.
 */
export function connectionOf(config: string, root?: string): { grantId: string | null; added: string[]; servers: string[] } | null {
  const abs = path.resolve(config);
  if (!present(sidecarOf(abs))) return null;
  if (isLink(sidecarOf(abs))) throw new Error('a file Guard would change is a link to another file, so nothing was changed');
  const sideText = fs.readFileSync(sidecarOf(abs), 'utf8');
  checkRecord(abs, sideText, root);
  const side = JSON.parse(sideText) as Sidecar;
  return { grantId: typeof side.grantId === 'string' ? side.grantId : null, added: Array.isArray(side.added) ? side.added.map(String) : [], servers: Object.keys(side.originals ?? {}) };
}

/** Undo: the backup byte for byte when the file is as Guard left it; otherwise each original entry put back. */
export function unwrapConfig(config: string, root?: string): { restored: 'backup' | 'entries'; servers: string[]; grantId?: string; revoked?: boolean; leftBackup?: string } {
  const abs = path.resolve(config);
  if (!present(sidecarOf(abs))) throw new Error('this settings file was not wrapped by Shrugbit Guard (no record of it found)');
  if (isLink(sidecarOf(abs)) || isLink(abs)) throw new Error('a file Guard would change is a link to another file, so nothing was changed');
  const sideText = fs.readFileSync(sidecarOf(abs), 'utf8');
  checkRecord(abs, sideText, root);
  const side = JSON.parse(sideText) as Sidecar;
  if (side.config !== abs) throw new Error('the undo record names another settings file, so nothing was changed');
  const now = fs.readFileSync(abs);
  const servers = Object.keys(side.originals);
  // A connection made by `shrugbit connect` ends with its settings: read the list first so a locked or damaged one stops this before anything changes.
  const grantId = typeof side.grantId === 'string' ? side.grantId : undefined;
  if (grantId) loadGrants(root);
  const finish = (restored: 'backup' | 'entries', leftBackup?: string) => ({ restored, servers, ...(leftBackup ? { leftBackup } : {}), ...(grantId ? { grantId, revoked: revokeGrant(grantId, root, new Date(), { keepNotebook: true }) } : {}) });
  // The backup must be the one this Shrugbit wrote: next to the settings, under its own name, a file (not a link), unchanged.
  const backupOk = typeof side.backup === 'string' && path.dirname(side.backup) === path.dirname(abs) && path.basename(side.backup).startsWith(`${path.basename(abs)}.before-shrugbit-guard-`)
    && present(side.backup) && !isLink(side.backup) && typeof side.backupSha256 === 'string' && sha(fs.readFileSync(side.backup)) === side.backupSha256;
  const done = () => { fs.rmSync(sidecarOf(abs)); const r = readRecords(root); delete r[abs]; writeRecords(root, r); };
  if (sha(now) === side.wrappedSha256 && backupOk) {
    const tmp = `${abs}.tmp-${process.pid}-${Date.now()}`;
    fs.copyFileSync(side.backup, tmp, fs.constants.COPYFILE_EXCL);
    restoreMode(tmp, side);
    fs.renameSync(tmp, abs);
    done();
    // The settings are back byte for byte, so the copy from before says nothing new: remove it rather than leave it in the app's folder.
    if (sha(fs.readFileSync(abs)) === side.backupSha256) fs.rmSync(side.backup, { force: true });
    return finish('backup');
  }
  const { json } = load(abs);
  for (const name of servers) if (json.mcpServers && json.mcpServers[name] && looksWrapped(json.mcpServers[name])) json.mcpServers[name] = side.originals[name];
  // The entries `connect` added go, unless the person has since replaced one with something that is not Shrugbit's own.
  for (const name of Array.isArray(side.added) ? side.added : []) if (json.mcpServers && json.mcpServers[name] && isOwnEntry(json.mcpServers[name])) delete json.mcpServers[name];
  const tmp = `${abs}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, `${JSON.stringify(json, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  restoreMode(tmp, side);
  fs.renameSync(tmp, abs);
  done();
  // The copy from before holds the app's other servers' secrets (review R3 B-1). After `shrugbit connect` it goes too, when the record
  // proves it is the one written here (its name, place and hash). After a plain `guard wrap` it stays, as that command's own test
  // requires, and is named. A copy that fails the check is left and named, never deleted on the record's word.
  if (backupOk && grantId) { fs.rmSync(side.backup, { force: true }); return finish('entries'); }
  return finish('entries', typeof side.backup === 'string' && present(side.backup) ? side.backup : undefined);
}
