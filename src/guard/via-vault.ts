/**
 * Guard for a vault that does not open by itself (2026-10-31). With Touch ID or a passphrase there is no key this process can fetch for itself: the Keychain copy is gone on
 * purpose, and handing the key to every Guard process would undo that. So the checks run inside the Shrugbit that the person opened, and this process only carries messages: the
 * tool server's lines and the AI app's lines go to it over this computer's own loopback, with the local key, and what it decides comes back. The key never leaves that process.
 *
 * When Shrugbit is closed or not running, the core here decides. It cannot read the vault, so it refuses everything, exactly as a locked Guard always has. When the vault is opened
 * again the conversation picks up: what the tool server said it can do is told to the new session, and an answer to a question asked before the close is withheld.
 */
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { GuardCore, type GuardOptions, type Out } from './guard.js';
import { MAX_MESSAGE } from './guard-checks.js';
import { ownerAccess, ownerPost, whyUnconfirmed } from '../secure/owner-call.js';

import { isOwnSetting } from '../brand.js';
type Msg = Record<string, unknown> & { id?: string | number | null; method?: string };
const LAPSED = Symbol('asked before the vault was closed');

const idHint = (line: string): string | number | null | undefined => {
  const m = /"id"\s*:\s*("(?:[^"\\]|\\.)*"|-?\d+)/.exec(line);
  if (!m) return undefined;
  try { return JSON.parse(m[1]) as string | number; } catch { return undefined; }
};

export function runGuardViaVault(opts: GuardOptions & { command: string; args: string[]; input?: Readable; output?: Writable; root: string }): Promise<number> {
  const local = new GuardCore(opts);
  const input = opts.input ?? process.stdin;
  const output = opts.output ?? process.stdout;
  const send = (m: unknown) => { output.write(`${JSON.stringify(m)}\n`); };
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !isOwnSetting(k)));
  const child = spawn(opts.command, opts.args, { stdio: ['pipe', 'pipe', 'pipe'], env });
  child.stdin.on('error', () => { /* the server stopped; see 'exit' */ });
  const toServer = (m: unknown) => { if (child.stdin.writable) child.stdin.write(`${JSON.stringify(m)}\n`); };
  // Every request that goes on to the tool server is noted with the session that sent it (null: the core here, while Shrugbit
  // could not answer), so its answer goes back to whoever knows the question. Until 2026-11-06 only a request passed on at
  // once was noted; a call released later (by the person's answer in the app, or by the timer that looks again) was not,
  // and if Shrugbit closed before its answer came, the answer was dropped with no word to the app.
  const route = (r: Out) => {
    for (const m of [r.toClient, ...(r.alsoToClient ?? [])]) if (m) send(m);
    for (const m of [r.toServer, ...(r.alsoToServer ?? [])]) if (m) { const x = m as Msg; if (typeof x.method === 'string' && x.id !== undefined && x.id !== null) asked.set(x.id, session); toServer(m); }
  };

  let session: string | null = null;
  /** Why the vault, open and reachable, would not start a session (2026-11-06: it could not check its protections). Not "locked". */
  let refusal: string | null = null;
  /** Why the running Shrugbit could not be confirmed, so nothing is passed (said to the app, and once to its log). */
  let unconfirmed: string | null = null;
  const remembered = new Map<string, { req: Msg; res?: Msg }>();
  const asked = new Map<string | number, string | null>();
  const post = async (route_: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> } | null> => {
    try {
      // Proven afresh each time (it may have started or stopped since): not shown to be this vault's Shrugbit means closed.
      const to = await ownerAccess(opts.root);
      const why = to ? null : whyUnconfirmed(opts.root);
      if (why && why !== unconfirmed) process.stderr.write(`${why}\n`);
      unconfirmed = why;
      if (!to) return null;
      const r = await ownerPost(to, route_, body, 60_000);
      return { status: r.status, json: await r.json().catch(() => ({})) as Record<string, unknown> };
    } catch { return null; }
  };
  const open = async (): Promise<boolean> => {
    const o = await post('/api/guard/open', { name: opts.name, allowMedia: opts.allowMedia, allowAreas: opts.allowAreas, trustDestinations: opts.trustDestinations, allowSecretsOut: opts.allowSecretsOut, maxAnswerKb: opts.maxAnswerKb, noAsk: opts.noAsk });
    refusal = o && o.status === 503 ? 'Shrugbit cannot check its protections right now, so Shrugbit Guard passes nothing. The person can see why in Shrugbit.' : null;
    if (!o || o.status !== 200 || typeof o.json.session !== 'string') return false;
    const fresh = o.json.session;
    // What the tool server said it can do decides how its tools are read, so a new session hears it again. Nothing it answers goes anywhere.
    // One still waiting for its answer is told too (2026-11-06): the new session then knows the question when the answer comes.
    // What it says back is not passed on: the tool server already has the request.
    for (const { req, res } of remembered.values()) {
      await post('/api/guard/msg', { session: fresh, op: 'fromClient', msg: req });
      if (res) await post('/api/guard/msg', { session: fresh, op: 'fromServer', msg: res, size: JSON.stringify(res).length });
    }
    session = fresh;
    return true;
  };
  /** Asks the open vault; null means it could not answer, and the core here decides. */
  const ask = async (op: string, extra: Record<string, unknown>): Promise<unknown> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!session && !(await open())) return null;
      const r = await post('/api/guard/msg', { session, op, ...extra });
      if (r?.status === 200) return r.json.lapsed === true ? LAPSED : r.json.out;
      session = null;
      if (r?.status !== 404) return null;
    }
    return null;
  };

  // One message at a time, in the order they came: the answers must not cross.
  let chain: Promise<unknown> = Promise.resolve();
  const inOrder = (fn: () => Promise<void>) => { chain = chain.then(fn).catch(() => { /* each step answers for itself */ }); };

  /** `askedAt`: when the line arrived from the AI app, before any waiting here. */
  const fromClient = async (m: Msg, askedAt: number) => {
    const question = typeof m.method === 'string' && m.id !== undefined && m.id !== null;
    const keep = question && (m.method === 'initialize' || m.method === 'tools/list');
    const out = await ask('fromClient', { msg: m, ...(question ? { askedAt } : {}) }) as Out | typeof LAPSED | null;
    // The vault was closed while this question waited here, and opened again: it never reaches the tool server.
    if (out === LAPSED) { send({ jsonrpc: '2.0', id: m.id, error: { code: -32003, message: 'Shrugbit was locked before this question was passed on, so Shrugbit Guard did not pass it on. Ask again.' } }); return; }
    if (out) route(out);
    else {
      const here = local.fromClient(m as never);
      // The core here knows only "locked"; when the vault is open and said why it will not serve, the app is told that instead.
      const e = (here.toClient as { error?: { code?: number; message?: string } } | undefined)?.error;
      const said = refusal ?? unconfirmed;
      if (said && e?.code === -32003) here.toClient = { ...here.toClient, error: { ...e, message: said } } as never;
      route(here);
    }
    // Kept once it has gone on (2026-11-06): a session opened for this very request is told every kept one still waiting, so
    // kept before, it heard this one twice and refused it. Its answer cannot come before this: the steps run one at a time.
    if (keep) remembered.set(String(m.id), { req: m });
  };
  const fromServer = async (m: Msg, size: number) => {
    const id = m.id;
    const kept = id !== undefined && id !== null ? remembered.get(String(id)) : undefined;
    // Kept for the next session only once this answer is dealt with (2026-11-06): a session opened while dealing with it then hears
    // the question alone, so this answer reaches it. Kept at once, the new session took the answer in as history and gave nothing.
    try { await deal(m, size, kept); } finally { if (kept && !m.method) kept.res = m; }
  };
  const deal = async (m: Msg, size: number, kept: { req: Msg; res?: Msg } | undefined) => {
    const id = m.id;
    // Asked before the vault closed: the session that knew about it is gone, so this answer goes nowhere and the app is told why.
    const was = id !== undefined && id !== null ? asked.get(id) : undefined;
    if (id !== undefined && id !== null) asked.delete(id);
    const lapsed = () => typeof was === 'string' && was !== session && !kept;
    const tellLocked = () => send({ jsonrpc: '2.0', id, error: { code: -32003, message: unconfirmed ?? 'Shrugbit was locked before this answer arrived, so Shrugbit Guard passed nothing.' } });
    // Passed on by the core here while Shrugbit could not answer: the same core knows the question.
    if (was === null) { route(local.fromServer(m as never, size)); return; }
    if (lapsed()) { tellLocked(); return; }
    const out = await ask('fromServer', { msg: m, size }) as Out | null;
    // The session can turn out to be gone only on this very call: the new one never heard the question and would drop the answer in silence.
    if (lapsed()) { tellLocked(); return; }
    if (out) { route(out); return; }
    // Shrugbit cannot answer, and the start-up request went through it: the core here hears the request now (only the handshake goes
    // while it is locked; what it would send is not sent again), then decides; anything else is told Shrugbit was locked.
    if (kept && typeof was === 'string') {
      const seen = local.fromClient(kept.req as never);
      if (seen.toServer) { route(local.fromServer(m as never, size)); return; }
      tellLocked();
      return;
    }
    route(local.fromServer(m as never, size));
  };

  readline.createInterface({ input: child.stderr!, crlfDelay: Infinity }).on('line', line => {
    inOrder(async () => {
      const r = await ask('screenLog', { line: line.slice(0, 4000) });
      const checked = r === null ? local.screenLog(line.slice(0, 4000)) : (r as string | { none: true });
      if (typeof checked === 'string') process.stderr.write(`${checked}\n`);
    });
  });
  const ticks = setInterval(() => inOrder(async () => { const r = await ask('overdue', {}); for (const m of (r as Msg[] | null) ?? local.overdue()) send(m); }), 15_000);
  ticks.unref();
  const asks = setInterval(() => inOrder(async () => { const r = await ask('recheck', {}) as Out | null; if (r) route(r); }), 2000);
  asks.unref();

  return new Promise(resolve => {
    let done = false;
    const finish = (code: number) => inOrder(async () => {
      if (done) return;
      done = true;
      clearInterval(ticks);
      clearInterval(asks);
      const r = await ask('serverGone', {}) as Msg[] | null;
      for (const m of r ?? local.serverGone()) send(m);
      resolve(code);
    });
    child.on('error', () => { process.stderr.write(`Shrugbit Guard: could not start "${opts.command}".\n`); finish(1); });
    child.on('exit', code => { setTimeout(() => finish(code ?? 1), 2000).unref(); child.once('close', () => finish(code ?? 1)); });
    readline.createInterface({ input: child.stdout!, crlfDelay: Infinity }).on('line', line => {
      if (!line.trim()) return;
      inOrder(async () => {
        let j: unknown;
        if (line.length <= MAX_MESSAGE) { try { j = JSON.parse(line); } catch { j = undefined; } }
        if (j === undefined) {
          // An answer too large or not readable goes to the session that knows the question (2026-11-06, failure runs): the core here knew
          // nothing of a question that went through the vault, so an app waited in silence for 50 MB answers. Where no session can answer,
          // it is told here, with the same words.
          const hint = idHint(line);
          const id = hint === null ? undefined : hint;
          const out = id === undefined ? null : await ask('unreadable', { id }) as Msg[] | null;
          const msgs = out ?? local.unreadable(id);
          if (!msgs.length && id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32004, message: 'The answer could not be read or was too large for Shrugbit Guard to check, so it was not passed on.' } });
          for (const m of msgs) send(m);
          if (id !== undefined) asked.delete(id);
          return;
        }
        for (const x of Array.isArray(j) ? j : [j]) {
          if (!x || typeof x !== 'object' || Array.isArray(x)) continue;
          await fromServer(x as Msg, line.length);
        }
      });
    });
    const rl = readline.createInterface({ input, crlfDelay: Infinity });
    rl.on('line', line => {
      if (!line.trim()) return;
      const askedAt = Date.now();
      inOrder(async () => {
        let j: unknown;
        if (line.length <= MAX_MESSAGE) { try { j = JSON.parse(line); } catch { j = undefined; } }
        if (j === undefined || j === null || typeof j !== 'object') { send({ jsonrpc: '2.0', id: idHint(line) ?? null, error: { code: -32700, message: 'Parse error' } }); return; }
        for (const x of Array.isArray(j) ? j : [j]) {
          if (!x || typeof x !== 'object' || Array.isArray(x)) { send({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } }); continue; }
          await fromClient(x as Msg, askedAt);
        }
      });
    });
    rl.on('close', () => inOrder(async () => { child.stdin.end(); setTimeout(() => { if (!done) child.kill(); }, 2000).unref(); }));
  });
}
