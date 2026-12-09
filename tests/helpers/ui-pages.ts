/**
 * Every page of the app, served by the real server from the sample practice vault (src/demo/walkthrough.ts: five notes, two
 * connected apps and two lanes, reads and refusals, an app asking for more, a question waiting on the proofs page, a send Guard
 * held). Used by the tests of the simple view and "Advanced features" (tests/ui-simple-advanced.test.ts), and, run by hand on the
 * commit before those views existed, to record what each page said then (tests/fixtures/ui-before-views.json; see
 * tests/helpers/ui-before-capture.ts).
 *
 * The practice vault lives in a temporary folder that is removed on close. Like the recorded tour (scripts/build-tour-site.ts), it
 * points the product at a stand-in model server and an empty workspace list, so a page says the same thing on every computer.
 */
import fs from 'node:fs';
import { expect } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { startWalkthrough } from '../../src/demo/walkthrough.js';
import { startFakeOllama } from './fake-ollama.js';
import { letBrowserInByLink } from './own-host-open.js';

/** The pages a person can open from the app, by address. A note's own page is added once its address is known ('/note'). */
export const ROUTES = ['/', '/me', '/import', '/tags', '/check', '/phone', '/wishlist', '/chest', '/profile', '/ask', '/share', '/market', '/demo', '/tour', '/verify', '/ledger', '/recall', '/guard', '/risks', '/vault'] as const;

export interface Practice {
  origin: string;
  cookie: string;
  /** The address of one note's own page. */
  noteRoute: string;
  get(route: string): Promise<{ status: number; text: string }>;
  post(route: string, body: unknown, headers?: Record<string, string>): Promise<{ status: number; json: Record<string, unknown> }>;
  /** The folder the practice vault keeps its files in. */
  home: string;
  close(): Promise<void>;
}

const KEYS = ['SHRUGBIT_WORKSPACES_FILE', 'SHRUGBIT_WORKSPACES_DIR', 'SHRUGBIT_OLLAMA_URL', 'SHRUGBIT_FAKE_FDESETUP', 'SHRUGBIT_HOME', 'SHRUGBIT_PRACTICE', 'SHRUGBIT_DEMAND_BOARD', 'SHRUGBIT_DEMO_CHECKOUTS', 'SHRUGBIT_SHOP_URL', 'SHRUGBIT_APP_CONFIGS'] as const;

/** Starts the practice vault. `ports` fixes its five ports (the evidence run uses 4611 to 4615); a test lets the system choose. */
export async function openPractice(ports?: { ui: number; mcp: number; board: number; shops: [number, number] }): Promise<Practice> {
  // The recorded pages were made on a machine with no Touch ID helper built; a tree that has one shows other encryption wording. The pages are compared on a fixed setting so the result does not depend on what has been built here.
  process.env.SHRUGBIT_TOUCHID_HELPER = '';
  const own = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ui-pages-'));
  const before = Object.fromEntries(KEYS.map(k => [k, process.env[k]]));
  const fake = await startFakeOllama();
  process.env.SHRUGBIT_WORKSPACES_FILE = path.join(own, 'workspaces.json');
  process.env.SHRUGBIT_WORKSPACES_DIR = path.join(own, 'workspaces');
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  process.env.SHRUGBIT_FAKE_FDESETUP = 'FileVault is On.';
  const restore = async () => {
    for (const k of KEYS) { const v = before[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await fake.close();
    fs.rmSync(own, { recursive: true, force: true });
  };
  let w: Awaited<ReturnType<typeof startWalkthrough>>;
  try { w = await startWalkthrough(ports); } catch (e) { await restore(); throw e; }
  const home = process.env.SHRUGBIT_HOME ?? '';
  // The practice pages ask for the browser key: arrive through the key link, as a browser does, and carry its cookie.
  const { cookie } = await letBrowserInByLink(w.openUrl);
  // The key is taken only on the own host: the practice vault's address names it (src/demo/walkthrough.ts).
  const origin = new URL(w.url).origin;
  expect(new URL(origin).hostname).toMatch(/^[0-9a-f]{32}\.localhost$/);
  const get = async (route: string) => { const r = await fetch(origin + route, { headers: { Cookie: cookie }, redirect: 'manual' }); return { status: r.status, text: await r.text() }; };
  const post = async (route: string, body: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(origin + route, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie, ...headers }, body: JSON.stringify(body) });
    let json: Record<string, unknown> = {};
    try { json = await r.json() as Record<string, unknown>; } catch { json = {}; }
    return { status: r.status, json };
  };
  const me = await get('/me');
  const noteRoute = /href="(\/note\/[^"]+)"/.exec(me.text)?.[1] ?? '';
  return { origin, cookie, noteRoute, get, post, home, close: async () => { await w.close(); await restore(); } };
}

/** Every page of the practice vault as served, by address ('/note' is one note's own page). */
export async function allPages(p: Practice): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const route of ROUTES) {
    const r = await p.get(route);
    if (r.status !== 200) throw new Error(`${route} answered ${r.status}`);
    out[route] = r.text;
  }
  if (p.noteRoute) { const r = await p.get(p.noteRoute); if (r.status !== 200) throw new Error(`the note page answered ${r.status}`); out['/note'] = r.text; }
  return out;
}
