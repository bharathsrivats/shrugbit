/**
 * The four Tailscale commands phone mode runs, and how their answers are read (2026-10-27). Written against the help text
 * and messages of the installed command-line program (Tailscale 1.104.2, read with `tailscale funnel --help` and from the
 * program's own strings, nothing run), and tested against a stand-in program.
 *
 *   tailscale status --json            is it installed, running and signed in; this Mac's https://<name>.ts.net address
 *   tailscale funnel status --json     is the internet port (443) free, or already Shrugbit's; afterwards: is it Shrugbit's now
 *   tailscale funnel <port>            share 127.0.0.1:<port> on the internet, in the foreground: it ends when Shrugbit ends
 *   tailscale funnel --https=443 off   only if Tailscale still lists Shrugbit's port after the command above has ended
 *
 * Never a shell, never sudo, never `tailscale up`, `set`, `login` or `reset`: those change the person's Tailscale and are
 * theirs to run. Every run has a time limit, and every answer that cannot be read is a refusal (fail closed).
 *
 * The tie to Shrugbit: `tailscale funnel <port>` runs under a small helper (node, no shell) that watches a pipe from Shrugbit.
 * When Shrugbit stops for any reason, the stop button, a lock, quitting, a crash or `kill -9`, the pipe closes, the helper
 * ends the Tailscale command, and Tailscale removes the address it opened for that command.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn, type ChildProcess } from 'node:child_process';

/** Where Homebrew puts the program, for a Shrugbit started without Homebrew on its search path (the menu-bar app). */
export const DEFAULT_LOCATIONS = ['/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale'];

function executable(file: string): boolean {
  try { const st = fs.statSync(file); return st.isFile() && (st.mode & 0o111) !== 0; } catch { return false; }
}

/** The tailscale program: SHRUGBIT_TAILSCALE (an absolute path), then the search path, then Homebrew's places. Null if none. */
export function findTailscale(env: NodeJS.ProcessEnv = process.env, locations: string[] = DEFAULT_LOCATIONS): string | null {
  const named = env.SHRUGBIT_TAILSCALE;
  if (named) return path.isAbsolute(named) && executable(named) ? named : null;
  for (const dir of (env.PATH ?? '').split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue;
    const f = path.join(dir, 'tailscale');
    if (executable(f)) return f;
  }
  return locations.find(executable) ?? null;
}

/** What the tailscale program and its helper get to see of Shrugbit's environment: only what they need to run. */
export function childEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const k of ['PATH', 'HOME', 'LANG', 'TMPDIR']) if (env[k] !== undefined) out[k] = env[k];
  return out;
}

export interface RunResult { code: number | null; stdout: string; stderr: string; timedOut: boolean; failed?: string }

/** Run the program once, with a time limit and no shell. Never throws: a failure to start is a result too. */
export function runTailscale(bin: string, args: string[], timeoutMs = 15_000, env: NodeJS.ProcessEnv = process.env): Promise<RunResult> {
  return new Promise(resolve => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 1024 * 1024, env: childEnv(env), windowsHide: true }, (err, stdout, stderr) => {
      const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string; signal?: string }) | null;
      const timedOut = !!e?.killed && e?.signal === 'SIGTERM';
      const code = !e ? 0 : typeof e.code === 'number' ? e.code : null;
      resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), timedOut, ...(e && typeof e.code === 'string' ? { failed: e.code } : {}) });
    });
  });
}

/** The JSON a command printed. The program may print a warning line first ("# Warning: this JSON format ..."). */
export function jsonOf(out: string): unknown {
  const i = out.indexOf('{');
  if (i < 0) throw new Error('no JSON in the answer');
  return JSON.parse(out.slice(i));
}

/** A problem in plain words: what it means, and what the person does about it. */
export interface Problem { code: string; message: string; fix: string; link?: string }

/** Only Tailscale's own help and admin pages are ever offered as a link. */
export function safeLink(text: string): string | undefined {
  const m = /https:\/\/(?:login\.tailscale\.com\/[A-Za-z0-9/._?=&%-]{1,200}|tailscale\.com\/s\/[a-z0-9-]{1,40})/.exec(text);
  return m ? m[0] : undefined;
}

/** What a failed command's output means. The phrases are the program's own (Tailscale 1.104.2). */
export function explainFailure(out: string): Problem {
  const text = out.trim();
  const last = text.split('\n').map(s => s.trim()).filter(Boolean).slice(-1)[0] ?? '';
  if (/failed to connect to local Tailscale service|is Tailscale running\?|tailscaled.*not running/i.test(text)) {
    return { code: 'daemon', message: 'Tailscale is installed, but its background service is not running.', fix: 'Start it in Terminal with "sudo brew services start tailscale", then try again.' };
  }
  if (/Access denied|--operator=|sudo tailscale/i.test(text)) {
    return { code: 'operator', message: 'Tailscale does not let your account change what it shares yet.', fix: 'Run this once in Terminal: sudo tailscale set --operator=$USER. Then try again. Shrugbit never runs sudo for you.' };
  }
  if (/"funnel" node attribute not set|s\/no-funnel/i.test(text)) {
    return { code: 'funnel-off', message: 'Funnel is not switched on for this Mac in your Tailscale account.', fix: 'In the Tailscale admin console, allow Funnel for this Mac (Access controls: the "funnel" node attribute), then try again.', link: 'https://tailscale.com/s/no-funnel' };
  }
  if (/HTTPS must be enabled|HTTPS cert support is not enabled|s\/https/i.test(text)) {
    return { code: 'https-off', message: 'HTTPS certificates are not switched on in your Tailscale account.', fix: 'In the Tailscale admin console, open DNS and turn on MagicDNS and HTTPS Certificates, then try again.', link: 'https://tailscale.com/s/https' };
  }
  const link = safeLink(text);
  return { code: 'tailscale-error', message: `Tailscale could not open the address${last ? `: "${last.slice(0, 200)}"` : '.'}`, fix: 'Read what Tailscale said above, fix it, and try again.', ...(link ? { link } : {}) };
}

export interface TailscaleSelf { name: string; url: string; online: boolean; certDomains: string[] }

/** What `tailscale status --json` says: ready with this Mac's address, or the problem. */
export function readStatus(r: RunResult): { ok: true; self: TailscaleSelf } | { ok: false; problem: Problem } {
  if (r.failed === 'ENOENT' || r.failed === 'EACCES') return { ok: false, problem: notInstalled() };
  if (r.timedOut) return { ok: false, problem: { code: 'timeout', message: 'Tailscale did not answer within 15 seconds.', fix: 'Check that Tailscale is running (tailscale status in Terminal), then try again.' } };
  if (r.code !== 0) return { ok: false, problem: explainFailure(`${r.stdout}\n${r.stderr}`) };
  let s: { BackendState?: unknown; AuthURL?: unknown; Self?: { DNSName?: unknown; Online?: unknown }; CertDomains?: unknown };
  try { s = jsonOf(r.stdout) as typeof s; } catch { return { ok: false, problem: { code: 'unreadable', message: 'Shrugbit could not read what Tailscale said about this Mac.', fix: 'Update Tailscale (brew upgrade tailscale), then try again.' } }; }
  const state = String(s.BackendState ?? '');
  if (state === 'NeedsLogin') {
    const link = typeof s.AuthURL === 'string' ? safeLink(s.AuthURL) : undefined;
    return { ok: false, problem: { code: 'login', message: 'Tailscale is not signed in on this Mac.', fix: 'Run "sudo tailscale up --operator=$USER" in Terminal and sign in in the browser page it opens. Then try again.', ...(link ? { link } : {}) } };
  }
  if (state === 'NeedsMachineAuth') return { ok: false, problem: { code: 'machine-auth', message: 'Tailscale is waiting for this Mac to be approved in your Tailscale account.', fix: 'Approve this Mac in the Tailscale admin console (Machines), then try again.', link: 'https://login.tailscale.com/admin/machines' } };
  if (state === 'Stopped') return { ok: false, problem: { code: 'stopped', message: 'Tailscale is switched off on this Mac.', fix: 'Run "tailscale up" in Terminal, then try again.' } };
  if (state !== 'Running') return { ok: false, problem: { code: 'not-running', message: `Tailscale is not ready on this Mac (it says "${state.slice(0, 40) || 'nothing'}").`, fix: 'Wait a moment and try again; if it stays, run "tailscale status" in Terminal.' } };
  const raw = typeof s.Self?.DNSName === 'string' ? s.Self.DNSName.toLowerCase().replace(/\.$/, '') : '';
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.ts\.net$/.test(raw)) {
    return { ok: false, problem: { code: 'no-name', message: 'Tailscale did not give this Mac a .ts.net address.', fix: 'In the Tailscale admin console, open DNS and turn on MagicDNS and HTTPS Certificates, then try again.', link: 'https://tailscale.com/s/https' } };
  }
  const certDomains = Array.isArray(s.CertDomains) ? s.CertDomains.filter((x): x is string => typeof x === 'string').map(x => x.toLowerCase()) : [];
  return { ok: true, self: { name: raw, url: `https://${raw}`, online: s.Self?.Online !== false, certDomains } };
}

export function notInstalled(): Problem {
  return { code: 'not-installed', message: 'Tailscale is not installed on this Mac (Shrugbit looked for the "tailscale" program).', fix: 'Install it in Terminal with "brew install tailscale", start it with "sudo brew services start tailscale", sign in with "sudo tailscale up --operator=$USER", then try again.' };
}

/**
 * The address names the person, which every HTTPS certificate makes public (certificate transparency logs). Compared with
 * this Mac's own name and the account's name, as Tailscale turns them into a machine name.
 */
export function personalName(dnsName: string, hostname: string, username: string): boolean {
  const label = dnsName.split('.')[0];
  const slug = (s: string) => s.toLowerCase().replace(/\.local$/, '').split('.')[0].replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const host = slug(hostname);
  if (host && (label === host || label.startsWith(`${host}-`))) return true;
  const user = slug(username);
  if (user.length >= 4 && !['admin', 'user', 'mac', 'macbook', 'test', 'root'].includes(user) && label.includes(user)) return true;
  return false;
}

export interface FunnelEntry { hostPort: string; path: string; proxy: string; funnel: boolean }

/** Every web handler Tailscale shares from this Mac, in the background config and in each running foreground command. */
export function funnelEntries(cfg: unknown): FunnelEntry[] {
  const out: FunnelEntry[] = [];
  const walk = (c: unknown) => {
    if (!c || typeof c !== 'object') return;
    const o = c as { Web?: Record<string, { Handlers?: Record<string, { Proxy?: unknown; Path?: unknown; Text?: unknown }> }>; AllowFunnel?: Record<string, unknown>; TCP?: Record<string, { TCPForward?: unknown }> };
    for (const [hostPort, w] of Object.entries(o.Web ?? {})) {
      for (const [p, h] of Object.entries(w?.Handlers ?? {})) {
        const proxy = typeof h?.Proxy === 'string' ? h.Proxy : typeof h?.Path === 'string' ? `file:${h.Path}` : typeof h?.Text === 'string' ? 'text' : 'unknown';
        out.push({ hostPort, path: p, proxy, funnel: o.AllowFunnel?.[hostPort] === true });
      }
    }
    for (const [port, t] of Object.entries(o.TCP ?? {})) {
      if (typeof t?.TCPForward === 'string') out.push({ hostPort: `*:${port}`, path: '', proxy: `tcp:${t.TCPForward}`, funnel: false });
    }
  };
  walk(cfg);
  const fg = (cfg as { Foreground?: Record<string, unknown> } | null)?.Foreground;
  if (fg && typeof fg === 'object') for (const v of Object.values(fg)) walk(v);
  return out;
}

/** What `tailscale funnel status --json` lists, or why it could not be read. An empty sharing setup is a list of none. */
export function readFunnelStatus(r: RunResult): { ok: true; entries: FunnelEntry[] } | { ok: false; problem: Problem } {
  if (r.failed === 'ENOENT' || r.failed === 'EACCES') return { ok: false, problem: notInstalled() };
  if (r.timedOut) return { ok: false, problem: { code: 'timeout', message: 'Tailscale did not answer within 15 seconds.', fix: 'Check that Tailscale is running, then try again.' } };
  if (r.code !== 0) return { ok: false, problem: explainFailure(`${r.stdout}\n${r.stderr}`) };
  const text = r.stdout.trim();
  if (!text || /^No serve config\b/i.test(text)) return { ok: true, entries: [] };
  try { return { ok: true, entries: funnelEntries(jsonOf(text)) }; } catch {
    return { ok: false, problem: { code: 'unreadable', message: 'Shrugbit could not read what Tailscale already shares from this Mac, so it changes nothing.', fix: 'Run "tailscale funnel status" in Terminal to see it; update Tailscale (brew upgrade tailscale), then try again.' } };
  }
}

/** Whether a handler sends traffic to this computer's port (Tailscale writes 127.0.0.1; a person might have written localhost). */
export const proxiesTo = (e: FunnelEntry, port: number) => new RegExp(`^(?:https?://)?(?:127\\.0\\.0\\.1|localhost):${port}(?:/|$)`).test(e.proxy);

/** Something other than this port already uses the internet port 443 (or plain web sharing the person set up there). */
export function port443Busy(entries: FunnelEntry[], port: number): FunnelEntry | null {
  return entries.find(e => /:443$/.test(e.hostPort) && !proxiesTo(e, port)) ?? null;
}

// ---------- the helper that ties `tailscale funnel <port>` to Shrugbit ----------

/**
 * Runs as its own node process (no shell): starts the tailscale command, and ends it when the pipe from Shrugbit closes (Shrugbit
 * stopped it, quit, crashed or was killed) or when it is told to stop. Exits with the command's own exit code.
 */
export const HELPER_JS = `'use strict';
const { spawn } = require('node:child_process');
const [bin, port] = process.argv.slice(1);
const born = process.ppid;
const child = spawn(bin, ['funnel', port], { stdio: ['ignore', 'inherit', 'inherit'] });
let ending = false;
let forced = false;
function end() {
  if (ending) return;
  ending = true;
  try { child.kill('SIGTERM'); } catch (e) { /* already gone */ }
  setTimeout(() => { forced = true; try { child.kill('SIGKILL'); } catch (e) { /* already gone */ } }, 4000).unref();
}
process.stdin.on('end', end);
process.stdin.on('close', end);
process.stdin.on('error', end);
process.stdin.resume();
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, end);
child.on('error', () => process.exit(127));
// A command that had to be killed could not take its own address down (2026-11-07): Tailscale may keep sharing it, and with
// Shrugbit itself gone nothing else would. So after a forced end the helper turns sharing on 443 off by name, as Shrugbit's own Stop
// does when Tailscale still lists the port (443 was free before phone access started, so nothing else of the person's is there).
// The same holds for a command that ended any other way without a clean goodbye (2026-11-16): one that died on its own the moment
// Shrugbit was killed (it printed, nobody was reading, the broken pipe ended it) was never "forced", and its address stayed listed.
// So sharing is turned off by name after a forced end, after any end that was not clean while stopping, and always once Shrugbit
// itself is gone (this helper has a new parent): then nothing else is left to check what Tailscale still lists.
child.on('exit', (code, signal) => {
  const clean = code === 0 && !signal;
  const alone = process.ppid !== born;
  if (forced || alone || (ending && !clean)) { try { require('node:child_process').spawnSync(bin, ['funnel', '--https=443', 'off'], { stdio: 'ignore', timeout: 15000 }); } catch (e) { /* nothing more to try */ } }
  process.exit(code === null ? (signal ? 0 : 1) : code);
});
`;

export interface FunnelHelper {
  readonly pid: number;
  /** What the tailscale command has printed so far (the last 8 KB). */
  output(): string;
  alive(): boolean;
  readonly exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  /** Close the pipe (the helper ends the command), wait up to 6 s, then kill what is left. */
  end(): Promise<void>;
  /** The same, without waiting: for a lock or for Shrugbit's own exit. */
  endNow(): void;
}

export function startFunnelHelper(bin: string, port: number, env: NodeJS.ProcessEnv = process.env): FunnelHelper {
  const child: ChildProcess = spawn(process.execPath, ['-e', HELPER_JS, bin, String(port)], { stdio: ['pipe', 'pipe', 'pipe'], detached: true, env: childEnv(env), windowsHide: true });
  let out = '';
  const take = (d: Buffer) => { out = (out + d.toString('utf8')).slice(-8192); };
  child.stdout?.on('data', take);
  child.stderr?.on('data', take);
  child.stdin?.on('error', () => { /* the helper is gone; nothing to tell it */ });
  let done = false;
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolve => {
    child.once('exit', (code, signal) => { done = true; resolve({ code, signal }); });
    child.once('error', () => { done = true; resolve({ code: 127, signal: null }); });
  });
  const killGroup = (sig: NodeJS.Signals) => { try { if (child.pid) process.kill(-child.pid, sig); } catch { try { child.kill(sig); } catch { /* gone */ } } };
  const endNow = () => { if (done) return; try { child.stdin?.end(); } catch { /* gone */ } killGroup('SIGTERM'); };
  return {
    pid: child.pid ?? 0,
    output: () => out,
    alive: () => !done,
    exited,
    endNow,
    async end() {
      if (done) return;
      try { child.stdin?.end(); } catch { /* gone */ }
      const t = setTimeout(() => killGroup('SIGTERM'), 3000);
      const k = setTimeout(() => killGroup('SIGKILL'), 6000);
      await exited;
      clearTimeout(t); clearTimeout(k);
    },
  };
}
