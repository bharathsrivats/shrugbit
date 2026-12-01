/**
 * Workspaces: several vaults on one computer (home and work, or one per client), kept apart by construction. Each
 * workspace is its own folder, with its own notes, Iron Chest, connections, tokens, logs and encryption, served by its
 * own process on its own ports. Nothing in one process can read another workspace's folder by accident: a server is
 * started with exactly one root, and an app's token is checked only against that root's connections.
 *
 * The registry (~/.shrugbit-workspaces.json) holds names, colours, folders and ports, never content. Folder names are
 * random, so a client's name does not appear twice on disk; the registry itself is plain, which `create` says, so a
 * person who must keep a client's name confidential can choose a neutral one ("Client A").
 *
 * The default workspace, "Personal", is the folder Shrugbit has always used (~/.shrugbit, or SHRUGBIT_HOME), on port 3456.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { writeFileAtomic } from './secure/vault-fs.js';
import { defaultHome, legacyAwarePath } from './home.js';
import { withFileLock } from './sentinel/chain.js';

export interface Workspace { id: string; name: string; color: string; root: string; port: number; created: string; default?: boolean }
/** `retired`: the first port of each forgotten workspace, never given out again (H7-4): its server may still run, and apps still hold its address. */
interface Registry { v: 1; workspaces: Workspace[]; retired?: number[] }

export const COLORS = ['#2563eb', '#16a34a', '#d97706', '#9333ea', '#dc2626', '#0891b2', '#db2777', '#4b5563'];
const FIRST_PORT = 3480;

/** Where the registry lives. Not inside any vault: listing workspaces must not need any of them unlocked. */
export const registryPath = (env: NodeJS.ProcessEnv = process.env) => env.SHRUGBIT_WORKSPACES_FILE ?? legacyAwarePath(slug => path.join(os.homedir(), `.${slug}-workspaces.json`));
const workspacesDir = (env: NodeJS.ProcessEnv = process.env) => env.SHRUGBIT_WORKSPACES_DIR ?? path.join(os.homedir(), '.shrugbit-workspaces');

/** The default workspace: the folder Shrugbit used before workspaces existed. */
export function defaultWorkspace(env: NodeJS.ProcessEnv = process.env): Workspace {
  return { id: 'personal', name: 'Personal', color: '#6b7280', root: env.SHRUGBIT_HOME ?? defaultHome(), port: 3456, created: '', default: true };
}

function load(env: NodeJS.ProcessEnv = process.env): Registry {
  let raw: string;
  try { raw = fs.readFileSync(registryPath(env), 'utf8'); } catch { return { v: 1, workspaces: [] }; }
  // A damaged registry is refused, not treated as empty: an empty one would hand out a port or a folder that is in use.
  const j = JSON.parse(raw) as Registry;
  if (!j || j.v !== 1 || !Array.isArray(j.workspaces) || (j.retired !== undefined && !(Array.isArray(j.retired) && j.retired.every(p => Number.isInteger(p))))) throw new Error(`the workspace list at ${registryPath(env)} is damaged; fix or move it`);
  return j;
}

function save(r: Registry, env: NodeJS.ProcessEnv = process.env): void {
  writeFileAtomic(registryPath(env), `${JSON.stringify(r, null, 2)}\n`);
}

/** Every workspace, the default first. */
export function listWorkspaces(env: NodeJS.ProcessEnv = process.env): Workspace[] {
  return [defaultWorkspace(env), ...load(env).workspaces];
}

const clean = (name: string) => name.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
const same = (a: string, b: string) => clean(a).toLowerCase() === clean(b).toLowerCase();

/** Find a workspace by name (any case) or id. */
export function findWorkspace(nameOrId: string, env: NodeJS.ProcessEnv = process.env): Workspace | null {
  return listWorkspaces(env).find(w => w.id === nameOrId || same(w.name, nameOrId)) ?? null;
}

/** Reading the list, changing it and writing it back happen under one lock every Shrugbit process honours, so two at once never lose an entry. */
const locked = <R>(env: NodeJS.ProcessEnv, fn: () => R): R => withFileLock(`${registryPath(env)}.lock`, fn, 'the workspace list is busy in another Shrugbit process; try again in a moment');

/** Make a workspace: a new folder with a random name, the next free pair of ports, a colour. Nothing is copied into it. */
export function createWorkspace(name: string, opts: { color?: string } = {}, env: NodeJS.ProcessEnv = process.env): Workspace {
  const n = clean(name);
  if (!n || [...n].length > 40) throw new Error('a workspace name is 1 to 40 characters');
  if (findWorkspace(n, env)) throw new Error(`there is already a workspace called "${n}"`);
  const id = `w_${randomBytes(6).toString('hex')}`;
  const root = path.join(workspacesDir(env), id);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  try {
    return locked(env, () => {
      // Looked at again under the lock: another create may have finished since the first look.
      if (findWorkspace(n, env)) throw new Error(`there is already a workspace called "${n}"`);
      const r = load(env);
      const used = new Set([...listWorkspaces(env).map(w => w.port), ...(r.retired ?? [])].flatMap(p => [p, p + 1]));
      let port = FIRST_PORT;
      while (used.has(port) || used.has(port + 1)) port += 2;
      const color = opts.color && /^#[0-9a-f]{6}$/i.test(opts.color) ? opts.color : COLORS[r.workspaces.length % COLORS.length];
      const w: Workspace = { id, name: n, color, root, port, created: new Date().toISOString() };
      r.workspaces.push(w);
      save(r, env);
      return w;
    });
  } catch (e) {
    try { fs.rmdirSync(root); } catch { /* not empty or already gone: left alone, it holds nothing of the person's */ }
    throw e;
  }
}

/**
 * Take a workspace off the list. Its folder is NOT deleted: it holds someone's notes, and deleting them stays with the
 * person (the folder's path is returned so they can move it to the Trash themselves, or add it back later).
 */
export function forgetWorkspace(nameOrId: string, env: NodeJS.ProcessEnv = process.env): Workspace {
  const w = findWorkspace(nameOrId, env);
  if (!w) throw new Error(`no workspace called "${nameOrId}"`);
  if (w.default) throw new Error('the Personal workspace cannot be taken off the list');
  locked(env, () => {
    const r = load(env);
    // Only a whole number is a port: a hand-edited one that is not would make the list read as damaged from here on.
    if (Number.isInteger(w.port)) r.retired = [...new Set([...(r.retired ?? []), w.port])];
    r.workspaces = r.workspaces.filter(x => x.id !== w.id);
    save(r, env);
  });
  return w;
}

/** The workspace a server process runs, from the environment `serve --workspace` sets. Null for the default. */
export function activeWorkspace(env: NodeJS.ProcessEnv = process.env): { name: string; color: string } | null {
  const name = env.SHRUGBIT_WORKSPACE_NAME;
  if (!name) return null;
  const color = /^#[0-9a-f]{6}$/i.test(env.SHRUGBIT_WORKSPACE_COLOR ?? '') ? env.SHRUGBIT_WORKSPACE_COLOR! : '#4b5563';
  return { name, color };
}
