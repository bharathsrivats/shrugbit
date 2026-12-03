/**
 * Phone mode (2026-10-27): this Shrugbit, on the person's own Mac, reachable from Claude or ChatGPT on their phone through
 * Tailscale Funnel, with no rented server. Tailscale's service on the Mac ends the encryption here, so Tailscale's relays
 * carry only ciphertext.
 *
 * Turning it on, in order, each step refusing on any doubt (fail closed):
 *   1. the vault is encrypted with a passphrase, open, and the person typed that passphrase here, and it is strong
 *      (it is what a stranger would have to guess at the approval page);
 *   2. the tailscale program is found, running and signed in, and this Mac's https://<name>.ts.net address does not
 *      carry the Mac's or the account's name (every HTTPS certificate is published in public logs);
 *   3. nothing else is shared on the internet port 443;
 *   4. the public entry (public-entry.ts) listens on 127.0.0.1 only, and `tailscale funnel <port>` shares it, in the
 *      foreground, under a helper tied to this process (tailscale.ts);
 *   5. a self-test THROUGH the public address: the sign-in document answers with a one-time value only this process knows,
 *      and the app's own pages answer 404 there. Only then "Ready".
 *
 * It ends by itself too: the person picks an end time when turning it on (1 hour (the default), 4, 8 or 24 hours, or "until I stop it"),
 * and at that time it is stopped down the same path as the Stop button (end-time.ts says how the two clocks keep it honest).
 *
 * Turning it off: the stop button, locking the vault (here or from another Shrugbit process, noticed within 2 seconds), "Lock
 * everything", turning encryption off, and Shrugbit quitting or dying all end the Funnel command; Tailscale then closes the
 * address. Afterwards Shrugbit asks Tailscale whether its port is still listed and, only then, turns it off by name.
 */
import { localFetch } from '../net/local-fetch.js';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { onLock, vaultStatus, writeFileAtomic } from '../secure/vault-fs.js';
import { weakPassphrase } from '../secure/passphrase.js';
import { Sessions, TrustedDevices } from '../secure/session.js';
import { Codes } from '../connect/oauth.js';
import { createMcpHttpServer } from '../connect/mcp-http.js';
import { ConnectionWindow, WINDOW_MS } from './window.js';
import { steadyNow } from '../secure/steady-clock.js';
import { DEFAULT_END, EndClock, HOUR_MS, choiceMs, clearEnd, dropEnd, endFile, endsText, monotonicMs, parseChoice, readEnd, writeEnd, type EndChoice } from './end-time.js';
import { passphraseOpens } from './passphrase-check.js';
import { createPublicEntry, logPhone } from './public-entry.js';
import { FaceIdError, PhoneFaceId, type PhoneFaceIdView } from './faceid.js';
import { askLinks } from './ask-link.js';
import {
  DEFAULT_LOCATIONS, childEnv, explainFailure, findTailscale, notInstalled, personalName, proxiesTo, readFunnelStatus, readStatus, runTailscale,
  startFunnelHelper, type FunnelEntry, type FunnelHelper, type Problem,
} from './tailscale.js';

export class PhoneError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export type PhoneState = 'off' | 'starting' | 'ready' | 'not-ready';
export type StepId = 'program' | 'signed-in' | 'name' | 'port' | 'funnel' | 'selftest';
export interface Step { id: StepId; label: string; ok: boolean | null; detail?: string }

export interface ProbeResponse { status: number; header: (name: string) => string | null; text: string }
/** One GET through the public address. Production: the network, through Tailscale; tests: a stand-in for Funnel. */
export type Prober = (url: string, headers: Record<string, string>) => Promise<ProbeResponse>;

export interface PhoneOptions {
  /** The tailscale program's path; null means "not installed". Left out: found on the search path, then in Homebrew's places. */
  tailscale?: string | null;
  /** Where to look besides the search path (default: Homebrew's two places). */
  locations?: string[];
  /** The environment the program is looked up in and run with (only PATH, HOME, LANG and TMPDIR are passed on). */
  env?: NodeJS.ProcessEnv;
  /** macOS's caffeinate, for "keep this Mac awake"; null where there is none. */
  caffeinate?: string | null;
  probe?: Prober;
  now?: () => number;
  /** The monotonic clock, in milliseconds, that runs the end time's live timer (tests move it; production: process.hrtime). */
  mono?: () => number;
  /** How long to wait before closing the address again after an end time's close could not be confirmed (default 30 seconds). */
  endRetryMs?: number;
  /** This Mac's name and the account's, for the "does the address name you" check. */
  hostname?: string;
  username?: string;
  /** How long Tailscale may take to open the address, and the self-test to get through (the first time takes longest). */
  funnelWaitMs?: number;
  selftestWaitMs?: number;
  retryMs?: number;
  lockPollMs?: number;
  /** The workspace this Shrugbit serves, shown on the page. */
  workspace?: string | null;
}

export interface PhoneView {
  state: PhoneState;
  url: string | null;
  connector: string | null;
  problem: Problem | null;
  steps: Step[];
  /** `code` is the pairing code the approval page asks for: shown on this Mac only, while the window is open. */
  window: { open: boolean; until: string | null; closedBecause: string | null; code: string | null };
  keepAwake: { available: boolean; on: boolean };
  /** Face ID for approving on the phone (faceid.ts): the phones added, and a setup in progress with its code (shown on this Mac only). */
  faceid: PhoneFaceIdView;
  since: string | null;
  /** The passphrase must be typed to turn it on (once after each unlock). */
  passphraseNeeded: boolean;
  /** When phone access ends by itself, while Ready: `at` is null for "until I stop it". */
  ends: { choice: EndChoice; at: string | null } | null;
  /** True while the end time has come and Shrugbit is closing the address and checking that Tailscale closed it: shown as not off yet. */
  closing: boolean;
  /** The public entry's port on this Mac (127.0.0.1 only), while it listens. */
  port: number | null;
  program: string | null;
  workspace: string | null;
  /** Why it last went off, in words. */
  note: string | null;
}

const LABELS: Record<StepId, string> = {
  program: 'Tailscale is installed',
  'signed-in': 'Tailscale is running and signed in',
  name: 'This Mac\'s public address does not name you',
  port: 'Nothing else is shared on the internet port',
  funnel: 'Tailscale Funnel shares Shrugbit\'s phone door, and only that',
  selftest: 'Checked through the public address: the sign-in documents answer, the app\'s own pages are not found',
};
const ORDER: StepId[] = ['program', 'signed-in', 'name', 'port', 'funnel', 'selftest'];

export const NEEDS_PASSPHRASE = 'Phone access needs a vault passphrase: it is what you type on your phone to approve an app. Turn on encryption with a passphrase on the Vault page first.';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** Kept beside the vault folder (it must be readable while the vault is locked): which port an earlier run shared. */
export const markerFile = (root: string) => `${path.resolve(root)}.phone.json`;

/** The real self-test: a GET to this Mac's public address, through Tailscale, with no redirects and a 10-second limit. */
export const fetchProbe: Prober = async (url, headers) => {
  const r = await localFetch(url, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(10_000) });
  const text = (await r.text()).slice(0, 65_536);
  return { status: r.status, header: n => r.headers.get(n), text };
};

/** The kinds of failure that mean this Mac could not look up or reach its own public address (a VPN or a DNS filter does this). */
const OWN_ADDRESS_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET']);
export const OWN_ADDRESS_HELP = 'A VPN or DNS filter on this Mac can stop Shrugbit from reaching its own address: turn it off while you turn phone access on, or check the address from your phone.';

/**
 * True for a lookup failure (ENOTFOUND, EAI_AGAIN) or a refused or reset connection (ECONNREFUSED, ECONNRESET). Node's fetch hides
 * the real reason one level down (`TypeError: fetch failed`, `cause.code`), and a connection that tried several addresses wraps
 * them in an AggregateError, so the error, its causes and its parts are all read. Anything else (a timeout, a bad certificate, a
 * status) is not this and gets no extra sentence.
 */
export function isOwnAddressFailure(e: unknown, depth = 0): boolean {
  if (!e || typeof e !== 'object' || depth > 4) return false;
  const x = e as { code?: unknown; message?: unknown; cause?: unknown; errors?: unknown };
  if (typeof x.code === 'string' && OWN_ADDRESS_CODES.has(x.code)) return true;
  if (typeof x.message === 'string' && /\b(?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET)\b/.test(x.message)) return true;
  if (isOwnAddressFailure(x.cause, depth + 1)) return true;
  return Array.isArray(x.errors) && x.errors.some(c => isOwnAddressFailure(c, depth + 1));
}

/** An app chooses its own name, so the door's log shows it marked as a name: in quotes it cannot close, and short (referee, 2026-11-27). */
// Plain letters, digits and a few marks only: no list of quote look-alikes is ever complete (second referee, 2026-11-27).
export const appNamed = (name: string | undefined): string => name ? `the app “${name.replace(/[^A-Za-z0-9 ._()&-]+/g, '?').slice(0, 60)}”` : 'an app';

export class PhoneMode {
  readonly window: ConnectionWindow;
  readonly faceid: PhoneFaceId;
  private readonly now: () => number;
  private readonly devices: TrustedDevices;
  private readonly limiter = new Sessions();
  private readonly codes = new Codes();
  private state: PhoneState = 'off';
  private problem: Problem | null = null;
  private note: string | null = null;
  private steps: Step[] = ORDER.map(id => ({ id, label: LABELS[id], ok: null }));
  private gen = 0;
  private bin: string | null = null;
  private url: string | null = null;
  private port = 0;
  private server: http.Server | null = null;
  private helper: FunnelHelper | null = null;
  private awake: ChildProcess | null = null;
  private awakeWanted = false;
  private passphraseOk = false;
  private nonce: string | null = null;
  private since: string | null = null;
  private lockTimer: ReturnType<typeof setInterval> | null = null;
  private readonly clock: EndClock;
  private choice: EndChoice = DEFAULT_END;
  private endId: string | null = null;
  /** The end time has come and the address is being closed: the page never says "off" until Tailscale no longer lists it. */
  private holding = false;
  private retry: { bin: string; port: number; endId: string | null; text: string } | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly unhook: () => void;
  private readonly onExit = () => { this.helper?.endNow(); try { this.awake?.kill(); } catch { /* gone */ } };
  /** The last start, for tests and the CLI to wait on. */
  job: Promise<void> = Promise.resolve();

  constructor(readonly root: string, private readonly o: PhoneOptions = {}) {
    this.now = o.now ?? steadyNow;
    this.window = new ConnectionWindow(o.now);
    this.window.onEnd = () => this.windowEnded();
    this.faceid = new PhoneFaceId(root, { now: this.now, log: (line, outcome) => logPhone(this.root, line, outcome, outcome === 'ok' ? 'you' : 'someone at the phone address') });
    this.clock = new EndClock(this.now, o.mono ?? monotonicMs);
    this.devices = new TrustedDevices(`${path.resolve(root)}.phone-devices.json`);
    // Locking the vault, here or noticed from another process, closes the door at once (vault-fs calls this before it wipes the key).
    this.unhook = onLock(root, () => this.locked());
    this.afterRestart();
  }

  /**
   * An end time an earlier run of Shrugbit left on disk (it was closed or died while phone access was on). Phone access is off in a
   * new run whatever the record says; this only tells the person why, in words. Past the end: the record is used up. Before it: it
   * stays, so a second restart is still told the same, and a new start replaces it.
   */
  private afterRestart(): void {
    const rec = readEnd(endFile(this.root));
    if (!rec) return;
    const t = this.now();
    const text = endsText(rec.endsAt, t);
    if (t >= rec.endsAt) {
      this.note = `Phone access ended at ${text}, while Shrugbit was closed. Turn it on again when you need it.`;
      dropEnd(endFile(this.root), rec.id);
    } else {
      this.note = `Phone access is off: Shrugbit was closed while it was on. It was set to end at ${text} anyway. Turn it on again when you need it.`;
    }
  }

  private get env(): NodeJS.ProcessEnv { return this.o.env ?? process.env; }
  private get caffeinate(): string | null {
    if (this.o.caffeinate !== undefined) return this.o.caffeinate;
    return process.platform === 'darwin' && fs.existsSync('/usr/bin/caffeinate') ? '/usr/bin/caffeinate' : null;
  }

  isOn(): boolean { return this.state === 'starting' || this.state === 'ready'; }

  status(): PhoneView {
    return {
      state: this.state,
      url: this.state === 'ready' ? this.url : null,
      connector: this.state === 'ready' && this.url ? `${this.url}/mcp` : null,
      problem: this.problem,
      steps: this.steps.map(s => ({ ...s })),
      window: this.state === 'ready' ? this.window.status() : { open: false, until: null, closedBecause: this.window.status().closedBecause, code: null },
      keepAwake: { available: !!this.caffeinate, on: !!this.awake },
      faceid: this.faceid.view(),
      since: this.state === 'ready' ? this.since : null,
      ends: this.state === 'ready' && this.endId ? { choice: this.choice, at: this.clock.active ? new Date(this.clock.at()!).toISOString() : null } : null,
      closing: this.holding,
      passphraseNeeded: !this.passphraseOk,
      port: this.server ? this.port : null,
      program: this.bin,
      workspace: this.o.workspace ?? null,
      note: this.note,
    };
  }

  /** Turn phone access on. Returns at once with "starting"; `job` finishes when it is Ready or not. */
  start(passphrase?: string, duration?: unknown): PhoneView {
    const choice = parseChoice(duration);
    if (!choice) throw new PhoneError(400, 'Choose how long phone access stays on: 1 hour, 4 hours, 8 hours, 24 hours, or until you stop it.');
    if (this.holding) throw new PhoneError(409, 'Phone access is closing at its end time. Wait a moment, then turn it on again.');
    if (this.state === 'starting') throw new PhoneError(409, 'Phone access is already starting. Wait for it, or stop it.');
    if (this.state === 'ready') return this.status();
    const vs = vaultStatus(this.root);
    if (!vs.encrypted || !vs.methods.includes('passphrase')) throw new PhoneError(400, NEEDS_PASSPHRASE);
    if (!vs.unlocked) throw new PhoneError(423, 'Shrugbit is locked. Unlock it first.');
    if (!this.passphraseOk) {
      const secret = typeof passphrase === 'string' ? passphrase.slice(0, 500) : '';
      if (!secret) throw new PhoneError(400, 'Type your vault passphrase: it is what you will type on your phone to approve an app.');
      // Counted with the same guess limits as the phone's approval page (2026-11-27): 10 wrong in 15 minutes pause this check, the
      // right passphrase included; counted before the check runs. Its own count, so a stranger at the phone page cannot pause it.
      const tried = this.limiter.attempt('mac-start', () => passphraseOpens(this.root, secret), this.now());
      if (tried === 'paused') throw new PhoneError(429, 'Too many wrong passphrases. Try again in 15 minutes.');
      if (tried === 'wrong') throw new PhoneError(401, 'That is not this vault\'s passphrase.');
      const weak = weakPassphrase(secret);
      if (weak) throw new PhoneError(400, `${weak} Phone access puts the approval page on the internet, so its passphrase must be strong. Change it on the Vault page, then try again.`);
      this.passphraseOk = true;
    }
    this.choice = choice;
    const gen = ++this.gen;
    this.state = 'starting';
    this.problem = null;
    this.note = null;
    this.steps = ORDER.map(id => ({ id, label: LABELS[id], ok: null }));
    this.job = this.bringUp(gen).catch(e => this.fail({ code: 'error', message: `Phone access could not start: ${(e as Error).message}`, fix: 'Try again.' }, gen, 'funnel'));
    return this.status();
  }

  private step(id: StepId, ok: boolean | null, detail?: string): void {
    this.steps = this.steps.map(s => (s.id === id ? { ...s, ok, ...(detail !== undefined ? { detail } : {}) } : s));
  }

  private guessLog = new Map<string, { at: number; more: number; timer: ReturnType<typeof setTimeout> | null }>();
  private windowEndTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * What the public door tells the access log. Wrong codes and wrong passphrases are written at most once a minute per kind, with a
   * count of the ones held back written as a line of its own just before the line that follows it (a flood while the window is open once
   * wrote a line each: 57,600 guesses, 19.6 MB). The first of a kind is always written at once. The throttle only decides what is
   * logged; the door has already accepted or refused the try. Every held count is written before an approval line, so the log reads in
   * the order things happened.
   */
  private doorEvent(e: { kind: 'approved' | 'passkey-approved' | 'wrong-passphrase' | 'wrong-passkey' | 'wrong-code' | 'denied'; app?: string; phone?: string }): void {
    if (e.kind === 'approved') { this.flushGuesses(true); logPhone(this.root, `phone access: approved ${appNamed(e.app)}; new connections closed again`, 'ok'); return; }
    // Face ID's own kind: one line per approval (an approval shuts the window, so there is at most one a press of Allow).
    if (e.kind === 'passkey-approved') { this.flushGuesses(true); logPhone(this.root, `phone access: passkey approval: approved ${appNamed(e.app)} with Face ID on "${e.phone ?? 'a phone'}"; new connections closed again`, 'ok'); return; }
    if (e.kind !== 'wrong-code' && e.kind !== 'wrong-passphrase' && e.kind !== 'wrong-passkey') return;
    const text = e.kind === 'wrong-passkey' ? 'phone access: passkey approval refused at the approval page (Face ID answer did not check out)'
      : e.kind === 'wrong-passphrase' ? 'phone access: wrong passphrase at the approval page'
      : this.window.isOpen() ? 'phone access: wrong pairing code at the approval page' : 'phone access: wrong pairing code, and the window is closed now; press Allow again for a new code';
    const t = this.now(); const k = `${e.kind}:${this.window.isOpen()}`;
    this.flushGuesses(false, k);
    const s = this.guessLog.get(k);
    if (s && t - s.at < 60_000) {
      s.more++;
      // A crash must lose at most a minute of counts: the held count is written through 60 seconds after its first held event.
      if (!s.timer) { s.timer = setTimeout(() => { s.timer = null; this.flushKey(k, s); }, 60_000); s.timer.unref?.(); }
      return;
    }
    if (s) this.flushKey(k, s);
    this.guessLog.set(k, { at: t, more: 0, timer: null });
    logPhone(this.root, text, 'denied', 'someone at the phone address');
  }

  /** One plain line of its own for the counts of one kind held back, then nothing is held for it. */
  private flushKey(k: string, s: { more: number; timer: ReturnType<typeof setTimeout> | null }): void {
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }
    if (!s.more) return;
    const n = s.more; s.more = 0;
    const what = k.startsWith('wrong-passkey') ? (n === 1 ? 'refused Face ID answer' : 'refused Face ID answers') : k.startsWith('wrong-passphrase') ? (n === 1 ? 'wrong passphrase' : 'wrong passphrases') : (n === 1 ? 'wrong pairing code' : 'wrong pairing codes');
    logPhone(this.root, `phone access: ${n} more ${what} in the minute before`, 'denied', 'someone at the phone address');
  }

  /**
   * Writes the counts still held back, so a flood that simply stops is still counted in full: every count when the window ends or
   * closes, an approval is written, or phone access stops or locks, and, on any later guess, the counts of other kinds whose minute has passed.
   */
  private flushGuesses(all: boolean, except?: string): void {
    const t = this.now();
    for (const [k, s] of this.guessLog) {
      if (!s.more || k === except || (!all && t - s.at < 60_000)) continue;
      this.flushKey(k, s);
    }
  }

  /** The window ended or was closed by anyone (the owner, an approval, a stop, a lock, or its own 15 minutes): write what is held. */
  private windowEnded(): void {
    if (this.windowEndTimer) { clearTimeout(this.windowEndTimer); this.windowEndTimer = null; }
    this.flushGuesses(true);
  }

  private async fail(problem: Problem, gen: number, at: StepId): Promise<void> {
    if (gen !== this.gen) return;
    this.step(at, false, problem.message);
    await this.teardown(false);
    if (gen !== this.gen) return;
    this.state = 'not-ready';
    this.problem = problem;
  }

  private async bringUp(gen: number): Promise<void> {
    const live = () => gen === this.gen;
    // 1. The program.
    const bin = this.o.tailscale === undefined ? findTailscale(this.env, this.o.locations ?? DEFAULT_LOCATIONS) : this.o.tailscale;
    if (!bin) return this.fail(notInstalled(), gen, 'program');
    this.bin = bin;
    this.step('program', true, bin);
    // 2. Running, signed in, and this Mac's address.
    const st = readStatus(await runTailscale(bin, ['status', '--json'], 15_000, this.env));
    if (!live()) return;
    if (!st.ok) return this.fail(st.problem, gen, st.problem.code === 'not-installed' ? 'program' : 'signed-in');
    this.step('signed-in', true);
    let host = this.o.hostname ?? '';
    let user = this.o.username ?? '';
    try { host ||= os.hostname(); } catch { /* unknown */ }
    try { user ||= os.userInfo().username; } catch { /* unknown */ }
    if (personalName(st.self.name, host, user)) {
      const suggest = `shrugbit-${randomBytes(4).toString('hex').slice(0, 6)}`;
      return this.fail({ code: 'personal-name', message: `This Mac's public address would be ${st.self.url}, which carries your Mac's or your account's name. Every HTTPS certificate is published in public logs, so that name would become public.`, fix: `Rename this Mac in Tailscale to a name that says nothing about you, for example ${suggest}: in Terminal, "tailscale set --hostname=${suggest}", or edit the machine name in the Tailscale admin console. Then try again.` }, gen, 'name');
    }
    this.step('name', true, st.self.url);
    // 3. The internet port: free, or held only by an earlier Shrugbit of this vault that did not get to close it.
    let fs1 = readFunnelStatus(await runTailscale(bin, ['funnel', 'status', '--json'], 15_000, this.env));
    if (!live()) return;
    if (!fs1.ok) return this.fail(fs1.problem, gen, 'port');
    const on443 = (es: FunnelEntry[]) => es.filter(e => /:443$/.test(e.hostPort));
    if (on443(fs1.entries).length) {
      const left = await cleanupStaleFunnel(this.root, { ...this.o, tailscale: bin });
      if (!live()) return;
      if (left.cleaned) fs1 = readFunnelStatus(await runTailscale(bin, ['funnel', 'status', '--json'], 15_000, this.env));
      if (!live()) return;
      const busy = fs1.ok ? on443(fs1.entries)[0] : null;
      if (!fs1.ok) return this.fail(fs1.problem, gen, 'port');
      if (busy) return this.fail({ code: 'port-busy', message: `Tailscale already shares something else from this Mac on the internet port 443 (${busy.proxy.slice(0, 120)}). Shrugbit changes nothing there.`, fix: 'See it with "tailscale funnel status" in Terminal. Stop that sharing yourself if you no longer need it, then try again.' }, gen, 'port');
    }
    this.step('port', true);
    // 4. The public entry, on this computer only, and Funnel in front of it.
    const mcp = createMcpHttpServer({ port: 0, root: this.root, publicUrl: st.self.url, ownComputer: true });
    const server = createPublicEntry({
      root: this.root, publicUrl: st.self.url, window: this.window, mcp, limiter: this.limiter, devices: this.devices, codes: this.codes, probe: () => this.nonce, now: this.now,
      onEvent: e => this.doorEvent(e), faceid: this.faceid,
    });
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => resolve()); });
    if (!live()) { server.close(); return; }
    this.server = server;
    this.port = (server.address() as AddressInfo).port;
    this.url = st.self.url;
    this.faceid.setOrigin(st.self.url);
    askLinks(this.root).setOrigin(st.self.url);
    try { writeFileAtomic(markerFile(this.root), JSON.stringify({ pid: process.pid, port: this.port, url: this.url, started: new Date(this.now()).toISOString() })); } catch { /* best effort: the helper's tie is the real guard */ }
    const helper = startFunnelHelper(bin, this.port, this.env);
    this.helper = helper;
    process.once('exit', this.onExit);
    this.step('funnel', null, 'Asking Tailscale to open the address...');
    const until = this.now() + (this.o.funnelWaitMs ?? 30_000);
    let opened = false;
    while (live() && helper.alive() && this.now() < until) {
      if (/Available on the internet:/.test(helper.output())) { opened = true; break; }
      if (/Available within your tailnet:/.test(helper.output())) break;
      await Promise.race([helper.exited, sleep(200)]);
    }
    if (!live()) return;
    if (!opened) {
      const out = helper.output();
      if (!helper.alive()) return this.fail(explainFailure(out), gen, 'funnel');
      return this.fail(/Available within your tailnet:/.test(out)
        ? { code: 'tailnet-only', message: 'Tailscale shared Shrugbit only inside your own Tailscale network, not on the internet.', fix: 'Allow Funnel for this Mac in the Tailscale admin console, then try again.', link: 'https://tailscale.com/s/no-funnel' }
        : { code: 'funnel-timeout', message: 'Tailscale did not open the address within 30 seconds.', fix: 'Run "tailscale funnel status" in Terminal to see why, then try again.' }, gen, 'funnel');
    }
    // Tailscale's own list must now show this port, open to the internet, and nothing else on 443.
    const fs2 = readFunnelStatus(await runTailscale(bin, ['funnel', 'status', '--json'], 15_000, this.env));
    if (!live()) return;
    if (!fs2.ok) return this.fail(fs2.problem, gen, 'funnel');
    const mine = fs2.entries.filter(e => proxiesTo(e, this.port));
    const other = on443(fs2.entries).find(e => !proxiesTo(e, this.port));
    if (!mine.some(e => e.funnel && /:443$/.test(e.hostPort)) || other) {
      return this.fail({ code: 'funnel-unconfirmed', message: other ? `Tailscale lists something else on the internet port too (${other.proxy.slice(0, 120)}), so Shrugbit turned phone access off.` : 'Tailscale did not list Shrugbit\'s phone door as open to the internet.', fix: 'Run "tailscale funnel status" in Terminal to see what is shared, then try again.' }, gen, 'funnel');
    }
    this.step('funnel', true, `${st.self.url} goes to 127.0.0.1:${this.port} on this Mac`);
    // 5. Through the public address.
    const test = await this.selfTest(st.self.url, gen);
    if (!live()) return;
    if (!test.ok) return this.fail(test.problem, gen, 'selftest');
    this.step('selftest', true, `Through ${st.self.url}: the sign-in document came back with this Shrugbit's one-time value; the start page, an /api call, the browser-key link, setup, a vault page and the sign-in page answered "not found".`);
    this.state = 'ready';
    this.since = new Date(this.now()).toISOString();
    this.armEnd();
    logPhone(this.root, `phone access on at ${st.self.url}${this.clock.active ? `; ends at ${endsText(this.clock.at()!, this.now())}` : '; stays on until you stop it'}`, 'ok');
    this.watchLock();
    if (this.awakeWanted) this.startAwake();
  }

  private async selfTest(url: string, gen: number): Promise<{ ok: true } | { ok: false; problem: Problem }> {
    const probe = this.o.probe ?? fetchProbe;
    const nonce = randomBytes(18).toString('base64url');
    this.nonce = nonce;
    const until = this.now() + (this.o.selftestWaitMs ?? 90_000);
    const retry = this.o.retryMs ?? 3000;
    try {
      let tries = 0;
      let last = '';
      let lastOwn = false; // the last try failed in a way a VPN or DNS filter on this Mac can cause
      for (;;) {
        if (gen !== this.gen) return { ok: false, problem: { code: 'cancelled', message: 'Stopped.', fix: '' } };
        tries++;
        this.step('selftest', null, tries > 1 ? `Checking through the public address (try ${tries}; the first time can take a few minutes)...` : 'Checking through the public address...');
        try {
          const r = await probe(`${url}/.well-known/oauth-protected-resource`, { 'X-Shrugbit-Probe': nonce });
          let j: { resource?: unknown } | null = null;
          try { j = JSON.parse(r.text); } catch { j = null; }
          if (r.status === 200 && j?.resource === `${url}/mcp` && r.header('x-shrugbit-probe') === nonce) break;
          last = r.status === 200 ? 'something answered there, but not this Shrugbit' : `the address answered ${r.status}`;
          lastOwn = false;
        } catch (e) { last = (e as Error).message || 'no answer'; lastOwn = isOwnAddressFailure(e); }
        if (this.now() + retry > until) {
          return { ok: false, problem: { code: 'selftest-unreachable', message: `Tailscale says the address is open, but Shrugbit could not reach itself at ${url} (${last.slice(0, 160)}). The first time, Tailscale can take a few minutes to get the certificate and publish the address.${lastOwn ? ` ${OWN_ADDRESS_HELP}` : ''}`, fix: 'Wait a minute, then press "Turn on phone access" again.' } };
        }
        await sleep(retry);
      }
      // Nothing but the phone door answers there: the start page, an /api call, the browser-key link, setup, a vault page.
      for (const p of ['/', '/api/vault/unlock', '/open?k=0&next=%2F', '/setup', '/me', '/login']) {
        if (gen !== this.gen) return { ok: false, problem: { code: 'cancelled', message: 'Stopped.', fix: '' } };
        let r: ProbeResponse;
        try { r = await probe(`${url}${p}`, {}); } catch (e) {
          return { ok: false, problem: { code: 'selftest-incomplete', message: `Shrugbit could not finish checking its public address (${((e as Error).message || 'no answer').slice(0, 160)}), so it turned phone access off.${isOwnAddressFailure(e) ? ` ${OWN_ADDRESS_HELP}` : ''}`, fix: 'Try again in a minute.' } };
        }
        if (r.status !== 404 || r.text.length > 0) {
          return { ok: false, problem: { code: 'selftest-leak', message: `Through the public address, ${p.split('?')[0]} answered ${r.status}${r.text.length ? ' with content' : ''} instead of "not found". Shrugbit turned phone access off at once.`, fix: 'This should never happen. Check what "tailscale funnel status" shares, and report it to Shrugbit\'s maintainers. Nothing was changed in your vault.' } };
        }
      }
      return { ok: true };
    } finally { this.nonce = null; }
  }

  /** Locking from another Shrugbit process is noticed here within a couple of seconds (reading the vault's state follows the lock mark). */
  private watchLock(): void {
    this.stopWatch();
    const gen = this.gen;
    this.lockTimer = setInterval(() => {
      try { vaultStatus(this.root); } catch { /* unreadable: the next request refuses anyway */ }
      // The Tailscale command ended without being asked (the Mac slept, the program crashed): the address is gone, so "Ready" would be false.
      if (this.state === 'ready' && gen === this.gen && this.helper && !this.helper.alive()) void this.helperEnded(gen);
      // The end time came by either clock (the date moved back does not give more time): stop, down the Stop button's own path.
      else if (this.state === 'ready' && gen === this.gen && this.clock.due()) void this.endByTime(gen);
    }, this.o.lockPollMs ?? 2000);
    this.lockTimer.unref?.();
  }
  /** The helper ended while Ready and nobody asked it to: close everything, say so in words, and check Tailscale lists nothing. */
  private async helperEnded(gen: number): Promise<void> {
    if (gen !== this.gen || this.state !== 'ready') return;
    const mine = ++this.gen;
    this.flushGuesses(true);
    this.window.close('stopped');
    this.awakeWanted = false;
    // Not ready from this moment, before anything waits: while the door closes, the page never shows an address that is gone,
    // and Start is not answered with "already on". A Stop or a new Start during the close takes over (it moves the generation),
    // and nothing below overwrites what it set.
    this.state = 'not-ready';
    this.problem = { code: 'funnel-ended', message: 'Tailscale stopped sharing the address (its command ended by itself, for example after the Mac slept), so Shrugbit turned phone access off.', fix: 'Turn phone access on again. If this repeats, keep this Mac awake or check Tailscale.' };
    logPhone(this.root, 'phone access off: the Tailscale command ended by itself', 'error');
    // `job` is what the CLI and tests wait on: it now ends when the door is closed and Tailscale was checked.
    const closing = this.teardown(true, 'the Tailscale command ended by itself');
    this.job = closing.then(() => undefined, () => { /* reported by the note */ });
    await closing;
    if (mine !== this.gen) return;
  }
  private stopWatch(): void { if (this.lockTimer) clearInterval(this.lockTimer); this.lockTimer = null; }

  /** Close the door: the listener now, the Funnel command, the keep-awake; then make sure Tailscale no longer lists the port. */
  private async teardown(wasReady: boolean, reason?: string): Promise<boolean> {
    this.stopWatch();
    this.stopAwake();
    this.faceid.setOrigin(null);
    askLinks(this.root).setOrigin(null);
    const server = this.server;
    this.server = null;
    if (server) { server.close(); server.closeAllConnections?.(); }
    const helper = this.helper;
    this.helper = null;
    process.removeListener('exit', this.onExit);
    // Everything this close works on is taken before the first wait (as locked() does): a Start during the wait sets a new
    // port, and the close must never turn off, or forget, the new one.
    const bin = this.bin;
    const port = this.port;
    this.port = 0;
    const endId = this.takeEnd();
    if (helper) await helper.end();
    // True only when Tailscale was checked and no longer lists the port (or nothing was ever shared). The end record goes only then.
    const closed = bin && port && helper ? await this.ensureOff(bin, port) !== false : true;
    this.dropMarker(port);
    if (closed) dropEnd(endFile(this.root), endId);
    if (wasReady) logPhone(this.root, `phone access off${reason ? `: ${reason}` : ''}`, 'ok');
    return closed;
  }

  /** Forgets the running end time (so it cannot fire twice) and returns its record's id, taken before anything waits. */
  private takeEnd(): string | null {
    const id = this.endId;
    this.endId = null;
    this.clock.clear();
    return id;
  }

  /** Removes the note an earlier start left, only when it names this port: a newer start's note stays. */
  private dropMarker(port: number): void {
    if (!port) return;
    try {
      const raw = fs.readFileSync(markerFile(this.root), 'utf8');
      let named: unknown = null;
      try { named = (JSON.parse(raw) as { port?: unknown }).port; } catch { named = port; }
      if (named === port) fs.rmSync(markerFile(this.root), { force: true });
    } catch { /* gone already, or left for the next start to clean */ }
  }

  /** Tailscale should have closed the address with the command; if it still lists the port, turn it off by name. */
  private async ensureOff(bin: string, port: number, setNote = true): Promise<boolean> {
    const st = readFunnelStatus(await runTailscale(bin, ['funnel', 'status', '--json'], 15_000, this.env));
    if (st.ok && !st.entries.some(e => proxiesTo(e, port))) return true;
    if (st.ok) {
      await runTailscale(bin, ['funnel', '--https=443', 'off'], 15_000, this.env);
      const again = readFunnelStatus(await runTailscale(bin, ['funnel', 'status', '--json'], 15_000, this.env));
      if (again.ok && !again.entries.some(e => proxiesTo(e, port))) return true;
    }
    if (setNote) this.note = `Shrugbit stopped serving, but could not confirm that Tailscale closed the public address. Nothing answers there now; to be sure, run "tailscale funnel --https=443 off" in Terminal.`;
    return false;
  }

  /**
   * The one way phone access is stopped by the person or by its end time. `hold` is the end time's: the page shows "closing" (never
   * "off") until Tailscale has been re-read and no longer lists the address, and a close that cannot be confirmed is retried.
   */
  async stop(reason = 'you stopped it', o: { hold?: boolean; endedAt?: number } = {}): Promise<PhoneView> {
    // The end time's close is already running; a second Stop must not show "off" before it is confirmed.
    if (this.holding && !o.hold) return this.status();
    const wasReady = this.state === 'ready';
    const mine = ++this.gen;
    this.flushGuesses(true);
    this.window.close('stopped');
    this.awakeWanted = false;
    const bin = this.bin;
    const port = this.port;
    const endId = this.endId;
    const text = endsText(o.endedAt ?? this.now(), this.now());
    if (o.hold) {
      this.holding = true;
      this.state = 'not-ready';
      this.note = null;
      this.problem = { code: 'ending', message: `Phone access reached the end time you chose (${text}). Shrugbit is closing the public address and checking that Tailscale closed it.`, fix: '' };
    } else {
      this.state = 'off';
      this.problem = null;
      this.note = wasReady ? `Phone access is off (${reason}).` : null;
    }
    let closed: boolean;
    try { closed = await this.teardown(wasReady, reason); } catch (e) {
      if (!o.hold) throw e;
      logPhone(this.root, `phone access: closing at the end time failed (${(e as Error).message}); trying again`, 'error');
      closed = false;
    }
    if (o.hold) {
      if (closed) this.endConfirmed(mine, text);
      else if (bin && port) this.endUnconfirmed(mine, { bin, port, endId, text });
      else this.endConfirmed(mine, text);
    }
    return this.status();
  }

  /** The end time's close is confirmed: now, and only now, the page says off. */
  private endConfirmed(gen: number, text: string): void {
    if (gen !== this.gen || !this.holding) return;
    this.holding = false;
    this.state = 'off';
    this.problem = null;
    this.note = `Phone access ended at ${text}, as you chose. It turned itself off.`;
  }

  private endUnconfirmed(gen: number, r: { bin: string; port: number; endId: string | null; text: string }): void {
    logPhone(this.root, 'phone access: the end time came but Tailscale was not confirmed closed; trying again', 'error');
    if (gen === this.gen && this.holding) {
      this.problem = { code: 'end-unconfirmed', message: `Phone access reached the end time you chose (${r.text}). Shrugbit stopped serving, but could not yet confirm that Tailscale closed the public address, so it is not shown as off. Shrugbit is trying again.`, fix: 'If this stays, run "tailscale funnel --https=443 off" in Terminal.' };
    }
    this.retry = r;
    this.scheduleRetry();
  }

  private scheduleRetry(): void {
    if (this.retryTimer || !this.retry) return;
    const t = setTimeout(() => { this.retryTimer = null; void this.retryClose(); }, this.o.endRetryMs ?? 30_000);
    t.unref?.();
    this.retryTimer = t;
  }

  /** Asks Tailscale again, and turns the address off by name if it is still listed; an error is logged and tried again later. */
  private async retryClose(): Promise<void> {
    const r = this.retry;
    if (!r) return;
    let closed = false;
    try { closed = await this.ensureOff(r.bin, r.port, false); } catch (e) { logPhone(this.root, `phone access: closing again failed (${(e as Error).message})`, 'error'); }
    if (!closed) { logPhone(this.root, 'phone access: the address is still listed by Tailscale; trying again', 'error'); this.scheduleRetry(); return; }
    this.retry = null;
    dropEnd(endFile(this.root), r.endId);
    logPhone(this.root, 'phone access off: closed at the end time you chose (confirmed on a retry)', 'ok');
    if (this.holding) { this.holding = false; this.state = 'off'; this.problem = null; this.note = `Phone access ended at ${r.text}, as you chose. It turned itself off.`; }
  }

  /** The end time came: stop, down the Stop button's own path, held as "closing" until Tailscale is confirmed to have closed it. */
  private async endByTime(gen: number): Promise<void> {
    if (gen !== this.gen || this.state !== 'ready' || this.holding) return;
    const endedAt = this.clock.at() ?? this.now();
    logPhone(this.root, `phone access: the end time you chose came (${endsText(endedAt, this.now())}); turning it off`, 'ok');
    this.job = this.stop('the end time you chose came', { hold: true, endedAt }).then(() => undefined, e => { logPhone(this.root, `phone access: closing at the end time failed (${(e as Error).message})`, 'error'); });
    await this.job;
  }

  /** Called once phone access is Ready: starts the end time the person chose and writes its wall-clock deadline to disk. */
  private armEnd(): void {
    const ms = choiceMs(this.choice);
    this.endId = randomBytes(6).toString('hex');
    if (ms === null) { this.clock.clear(); clearEnd(endFile(this.root)); return; }
    this.clock.set(ms);
    this.saveEnd();
  }
  private saveEnd(): void {
    try { writeEnd(endFile(this.root), { endsAt: this.clock.at()!, choice: this.choice, id: this.endId! }); }
    catch (e) { logPhone(this.root, `phone access: could not write the end time to disk (${(e as Error).message}); it still ends on time while Shrugbit runs`, 'error'); }
  }

  /** "Keep it on 1 more hour". Only the person, with their browser key (the route checks it like Start); a door that is off, closing, or set to stay on until stopped has nothing to extend. */
  extend(): PhoneView {
    if (this.state !== 'ready' || this.holding) throw new PhoneError(409, 'Phone access is not on.');
    const vs = vaultStatus(this.root);
    if (vs.encrypted && !vs.unlocked) throw new PhoneError(423, 'Shrugbit is locked. Unlock it first.');
    if (!this.clock.active) throw new PhoneError(409, 'Phone access is set to stay on until you stop it, so there is no end time to move.');
    if (!this.clock.extend(HOUR_MS)) throw new PhoneError(409, 'Phone access has reached its end time and is closing.');
    this.saveEnd();
    logPhone(this.root, `phone access: kept on 1 more hour; now ends at ${endsText(this.clock.at()!, this.now())}`, 'ok');
    return this.status();
  }

  /** vault-fs calls this while locking, before the key is wiped: everything closes now, the rest finishes in the background. */
  private locked(): void {
    this.passphraseOk = false;
    this.flushGuesses(true);
    this.window.close('lock');
    if (this.state === 'off' && !this.server && !this.helper) return;
    const wasReady = this.state === 'ready';
    ++this.gen;
    this.stopWatch();
    this.faceid.setOrigin(null);
    askLinks(this.root).setOrigin(null);
    const server = this.server;
    this.server = null;
    if (server) { server.close(); server.closeAllConnections?.(); }
    this.helper?.endNow();
    this.awakeWanted = false;
    this.stopAwake();
    if (wasReady) logPhone(this.root, 'phone access off: Shrugbit was locked', 'ok');
    this.state = 'off';
    this.problem = null;
    this.note = 'Phone access was turned off because Shrugbit was locked.';
    const helper = this.helper;
    this.helper = null;
    process.removeListener('exit', this.onExit);
    const bin = this.bin;
    const port = this.port;
    this.port = 0;
    this.holding = false;
    const endId = this.takeEnd();
    this.job = (async () => {
      if (helper) await helper.end();
      const closed = bin && port && helper ? await this.ensureOff(bin, port) !== false : true;
      this.dropMarker(port);
      if (closed) dropEnd(endFile(this.root), endId);
    })().catch(() => { /* reported by the note */ });
  }

  allow(): PhoneView {
    if (this.state !== 'ready') throw new PhoneError(409, 'Turn on phone access first.');
    const vs = vaultStatus(this.root);
    if (vs.encrypted && !vs.unlocked) throw new PhoneError(423, 'Shrugbit is locked. Unlock it first.');
    this.window.open();
    if (this.windowEndTimer) clearTimeout(this.windowEndTimer);
    // The window ends by itself after WINDOW_MS with nobody calling; this writes the held counts then (the same length the window uses).
    this.windowEndTimer = setTimeout(() => { this.windowEndTimer = null; this.window.isOpen(); this.windowEnded(); }, WINDOW_MS);
    this.windowEndTimer.unref?.();
    logPhone(this.root, 'phone access: new connections allowed for 15 minutes', 'ok');
    return this.status();
  }

  /**
   * "Add Face ID for a phone", from this Mac. `confirm` is the person proving it is them (Touch ID, or the passphrase where Touch ID is
   * off): it is asked after the quick checks, so nobody is asked for a finger for something that would be refused, and the state is checked again after.
   */
  async faceIdEnroll(name: unknown, confirm: () => Promise<void>): Promise<PhoneView> {
    const ready = () => { if (this.state !== 'ready') throw new PhoneError(409, 'Turn on phone access first: the phone makes its Face ID passkey for this Mac\'s public address.'); if (!vaultStatus(this.root).unlocked) throw new PhoneError(423, 'Shrugbit is locked. Unlock it first.'); };
    ready();
    await confirm();
    ready();
    try { this.faceid.startEnroll(name); } catch (e) { if (e instanceof FaceIdError) throw new PhoneError(e.status, e.message); throw e; }
    return this.status();
  }

  async faceIdRemove(id: unknown, confirm: () => Promise<void>): Promise<PhoneView> {
    await confirm();
    try { this.faceid.remove(id); } catch (e) { if (e instanceof FaceIdError) throw new PhoneError(e.status, e.message); throw e; }
    return this.status();
  }

  faceIdCancel(): PhoneView { this.faceid.cancelEnroll(); return this.status(); }

  closeWindow(): PhoneView {
    this.flushGuesses(true);
    this.window.close('closed');
    return this.status();
  }

  keepAwake(on: boolean): PhoneView {
    if (!this.caffeinate) throw new PhoneError(409, 'Keeping the Mac awake works on macOS only.');
    if (on && this.state !== 'ready') throw new PhoneError(409, 'Turn on phone access first.');
    this.awakeWanted = on;
    if (on) this.startAwake(); else this.stopAwake();
    return this.status();
  }

  private startAwake(): void {
    const bin = this.caffeinate;
    if (!bin || this.awake) return;
    // -i: no idle sleep; -w: it ends by itself when this Shrugbit ends, however that happens.
    const c = spawn(bin, ['-i', '-w', String(process.pid)], { stdio: 'ignore', env: childEnv(this.env) });
    c.once('exit', () => { if (this.awake === c) this.awake = null; });
    c.once('error', () => { if (this.awake === c) this.awake = null; });
    this.awake = c;
  }
  private stopAwake(): void {
    const c = this.awake;
    this.awake = null;
    if (c) { try { c.kill(); } catch { /* gone */ } }
  }

  /** For a server that closes for good (tests, quitting): stop, and stop listening for locks. */
  async dispose(): Promise<void> {
    await this.stop('Shrugbit stopped');
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.unhook();
  }
}

/**
 * At start, or when the internet port is taken: an earlier run of this vault's Shrugbit that did not get to close its address
 * (a power cut, a crash before its helper could act). Runs Tailscale only when such a run left its marker. Returns what it
 * did, in words, or null when there was nothing to do.
 */
export async function cleanupStaleFunnel(root: string, o: PhoneOptions = {}): Promise<{ cleaned: boolean; message: string | null }> {
  let m: { pid?: unknown; port?: unknown };
  try { m = JSON.parse(fs.readFileSync(markerFile(root), 'utf8')); } catch { return { cleaned: false, message: null }; }
  const port = Number(m.port);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) { try { fs.rmSync(markerFile(root), { force: true }); } catch { /* ignore */ } return { cleaned: false, message: null }; }
  if (m.pid === process.pid) return { cleaned: false, message: null };
  const env = o.env ?? process.env;
  const bin = o.tailscale === undefined ? findTailscale(env, o.locations ?? DEFAULT_LOCATIONS) : o.tailscale;
  if (!bin) return { cleaned: false, message: `An earlier Shrugbit shared this vault through Tailscale and may not have closed it. If Tailscale is installed, run "tailscale funnel --https=443 off" in Terminal.` };
  const st = readFunnelStatus(await runTailscale(bin, ['funnel', 'status', '--json'], 15_000, env));
  if (!st.ok) return { cleaned: false, message: `An earlier Shrugbit shared this vault through Tailscale, and Shrugbit could not check whether it is still open (${st.problem.message}). Run "tailscale funnel status" in Terminal.` };
  if (!st.entries.some(e => proxiesTo(e, port))) {
    try { fs.rmSync(markerFile(root), { force: true }); } catch { /* ignore */ }
    return { cleaned: false, message: null };
  }
  // Only while the earlier process is gone: a live one may still be closing it itself.
  if (typeof m.pid === 'number' && alive(m.pid)) return { cleaned: false, message: null };
  await runTailscale(bin, ['funnel', '--https=443', 'off'], 15_000, env);
  const again = readFunnelStatus(await runTailscale(bin, ['funnel', 'status', '--json'], 15_000, env));
  if (again.ok && !again.entries.some(e => proxiesTo(e, port))) {
    try { fs.rmSync(markerFile(root), { force: true }); } catch { /* ignore */ }
    return { cleaned: true, message: 'Closed the public address an earlier Shrugbit of this vault had left open in Tailscale.' };
  }
  return { cleaned: false, message: 'An earlier Shrugbit of this vault left a public address open in Tailscale, and Shrugbit could not close it. Run "tailscale funnel --https=443 off" in Terminal.' };
}
