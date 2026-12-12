/**
 * The AI apps of the people simulator, each with the official MCP SDK client (@modelcontextprotocol/sdk), as real apps
 * connect: over HTTP with a Share-tab token (Cursor, Claude Code, a desktop assistant), over HTTP with OAuth through the
 * phone door (a remote agent such as a phone's Claude, Grok Bot or Muse), and over stdio to a tool server behind Shrugbit Guard
 * (a desktop AI reading mail and files). Every call is timed; a call that never answers is a timeout, never a wait for ever.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import path from 'node:path';
import { PROBE, REPO, clock, rawRequest, type Http } from './lib.js';

export interface Reply { ok: boolean; text: string; structured: any; isError: boolean; error: string | null; code: number | null; ms: number; timeout: boolean }

export interface App {
  name: string;
  kind: 'http' | 'phone' | 'guard';
  call(tool: string, args?: Record<string, unknown>, timeoutMs?: number): Promise<Reply>;
  list(): Promise<{ ok: boolean; names: string[]; ms: number; error: string | null }>;
  read(uri: string): Promise<Reply>;
  close(): Promise<void>;
}

function textOf(r: any): string {
  if (!r) return '';
  const parts = Array.isArray(r.content) ? r.content.map((c: any) => (typeof c?.text === 'string' ? c.text : JSON.stringify(c))) : [];
  if (Array.isArray(r.contents)) for (const c of r.contents) parts.push(typeof c?.text === 'string' ? c.text : JSON.stringify(c));
  return parts.join('\n');
}

function wrap(name: string, kind: App['kind'], client: Client, closeExtra: () => Promise<void> = async () => {}): App {
  const timed = async (fn: () => Promise<any>, timeoutMs: number): Promise<Reply> => {
    const t0 = performance.now();
    try {
      const r = await fn();
      const text = textOf(r);
      return { ok: !r?.isError, text, structured: r?.structuredContent ?? null, isError: !!r?.isError, error: r?.isError ? text.slice(0, 300) : null, code: null, ms: performance.now() - t0, timeout: false };
    } catch (e) {
      const err = e as { code?: number; message?: string };
      const msg = String(err?.message ?? e);
      const timeout = /timed out|timeout|RequestTimeout/i.test(msg) || err?.code === -32001 && /timed out/i.test(msg);
      return { ok: false, text: '', structured: null, isError: true, error: msg.slice(0, 400), code: typeof err?.code === 'number' ? err.code : null, ms: performance.now() - t0, timeout };
    }
  };
  return {
    name, kind,
    call: (tool, args = {}, timeoutMs = 60_000) => timed(() => client.callTool({ name: tool, arguments: args }, undefined, { timeout: timeoutMs }), timeoutMs),
    read: uri => timed(() => client.readResource({ uri }, { timeout: 60_000 }), 60_000),
    async list() {
      const t0 = performance.now();
      try { const r = await client.listTools(undefined, { timeout: 30_000 }); return { ok: true, names: r.tools.map(t => t.name), ms: performance.now() - t0, error: null }; } catch (e) { return { ok: false, names: [], ms: performance.now() - t0, error: String((e as Error).message ?? e).slice(0, 300) }; }
    },
    async close() { try { await client.close(); } catch { /* gone */ } await closeExtra(); },
  };
}

/** An app on this computer with a token from the Share tab, over Streamable HTTP. */
export async function httpApp(name: string, mcpPort: number, token: string): Promise<App> {
  const client = new Client({ name, version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${mcpPort}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }), { timeout: 30_000 });
  return wrap(name, 'http', client);
}

/** Tries to connect; the error when Shrugbit refuses (revoked, paused, locked, wrong vault). */
export async function httpAppOrError(name: string, mcpPort: number, token: string): Promise<App | string> {
  try { return await httpApp(name, mcpPort, token); } catch (e) { return String((e as Error).message ?? e).slice(0, 300); }
}

// =====================================================================================================================
// A remote agent through the phone door: OAuth with the SDK's own flow, the person approving on their phone
// =====================================================================================================================

/**
 * The internet, played on this computer: an address at the phone's public name goes to the phone door's port, as Tailscale's
 * service on the Mac forwards it (to 127.0.0.1, with the public name as the forwarded host). Nothing leaves this computer.
 */
export function tunnelFetch(publicHost: string, doorPort: () => number | null): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (u.host !== publicHost) throw new TypeError(`fetch failed: the simulated internet only reaches ${publicHost}, not ${u.host}`);
    const p = doorPort();
    if (!p) throw new TypeError('fetch failed: connect ECONNREFUSED (the phone door is closed)');
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set('X-Forwarded-Host', publicHost);
    headers.set('X-Forwarded-Proto', 'https');
    headers.set('X-Forwarded-For', '198.51.100.23');
    return fetch(`http://127.0.0.1:${p}${u.pathname}${u.search}`, { ...init, headers, redirect: 'manual' });
  }) as typeof fetch;
}

export class PhoneAgentAuth implements OAuthClientProvider {
  client?: OAuthClientInformationMixed;
  saved?: OAuthTokens;
  verifier = '';
  authUrl: URL | null = null;
  constructor(public appName: string, public callback = 'https://agent.example/oauth/callback') {}
  get redirectUrl() { return this.callback; }
  get clientMetadata(): OAuthClientMetadata { return { client_name: this.appName, redirect_uris: [this.callback], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }; }
  clientInformation() { return this.client; }
  saveClientInformation(c: OAuthClientInformationMixed) { this.client = c; }
  tokens() { return this.saved; }
  saveTokens(t: OAuthTokens) { this.saved = t; }
  redirectToAuthorization(u: URL) { this.authUrl = u; }
  saveCodeVerifier(v: string) { this.verifier = v; }
  codeVerifier() { return this.verifier; }
}

export interface PhoneSignIn { ok: boolean; app: App | null; why: string; steps: string[]; auth: PhoneAgentAuth; approvalMs: number }

/**
 * The whole sign-in: the agent registers and is sent to the approval page, the person opens it on the phone, types the
 * vault passphrase and presses Allow, the agent trades the code for tokens and connects. `decide` plays the phone's browser.
 */
export async function phoneSignIn(appName: string, publicHost: string, doorPort: () => number | null, passphrase: string, auth = new PhoneAgentAuth(appName), pairingCode = ''): Promise<PhoneSignIn> {
  const steps: string[] = [];
  const f = tunnelFetch(publicHost, doorPort);
  const url = new URL(`https://${publicHost}/mcp`);
  const first = new Client({ name: appName, version: '1.0.0' });
  try {
    await first.connect(new StreamableHTTPClientTransport(url, { authProvider: auth, fetch: f }), { timeout: 30_000 });
    // Tokens still good from before: connected without asking the person.
    return { ok: true, app: wrap(appName, 'phone', first), why: 'connected with the tokens it had', steps, auth, approvalMs: 0 };
  } catch (e) {
    steps.push(`first connect: ${String((e as Error).message ?? e).slice(0, 120)}`);
  }
  if (!auth.authUrl) return { ok: false, app: null, why: `no approval page was offered (${steps.join('; ')})`, steps, auth, approvalMs: 0 };
  // The person, on the phone: the approval page, then Allow with the passphrase.
  const t0 = performance.now();
  const pageRes = await f(auth.authUrl.href, { method: 'GET' });
  const pageText = await pageRes.text();
  steps.push(`approval page ${pageRes.status}`);
  if (pageRes.status !== 200) return { ok: false, app: null, why: `the approval page answered ${pageRes.status}: ${pageText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 160)}`, steps, auth, approvalMs: 0 };
  const q = Object.fromEntries(auth.authUrl.searchParams);
  const d = await f(`https://${publicHost}/oauth/authorize/decide`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `https://${publicHost}` }, body: JSON.stringify({ ...q, allow: true, preset: 'assistant', pair: pairingCode, secret: passphrase }) });
  const dj = await d.json().catch(() => ({})) as { redirect?: string; error?: string };
  steps.push(`decide ${d.status}`);
  if (d.status !== 200 || !dj.redirect) return { ok: false, app: null, why: `approval refused (${d.status}): ${dj.error ?? ''}`, steps, auth, approvalMs: performance.now() - t0 };
  const back = new URL(dj.redirect);
  const code = back.searchParams.get('code');
  if (!code || back.searchParams.get('state') !== (q.state ?? null) && q.state) return { ok: false, app: null, why: 'no code, or the state did not come back', steps, auth, approvalMs: performance.now() - t0 };
  const t = new StreamableHTTPClientTransport(url, { authProvider: auth, fetch: f });
  await t.finishAuth(code);
  const approvalMs = performance.now() - t0;
  const client = new Client({ name: appName, version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(url, { authProvider: auth, fetch: f }), { timeout: 30_000 });
  return { ok: true, app: wrap(appName, 'phone', client), why: 'approved on the phone', steps, auth, approvalMs };
}

/** The agent comes back later (another day): connects with the tokens it kept, renewing them if the access token ran out. */
export async function phoneReconnect(appName: string, publicHost: string, doorPort: () => number | null, auth: PhoneAgentAuth): Promise<App | string> {
  const client = new Client({ name: appName, version: '1.0.0' });
  auth.authUrl = null;
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`https://${publicHost}/mcp`), { authProvider: auth, fetch: tunnelFetch(publicHost, doorPort) }), { timeout: 30_000 });
    return wrap(appName, 'phone', client);
  } catch (e) { const cause = (e as { cause?: Error }).cause?.message; return `${String((e as Error).message ?? e).slice(0, 200)}${cause ? ` (${cause})` : ''}${auth.authUrl ? ' (it was sent to the approval page again)' : ''}`; }
}

// =====================================================================================================================
// A desktop AI reading a tool server through Shrugbit Guard (stdio): the SDK client starts `shrugbit guard -- <server>`
// =====================================================================================================================
export interface GuardSpec { name: string; server: 'mail' | 'files'; home: string; tmp: string; inbox?: string; dir?: string; log?: string; keyFile?: string; tz?: string }

export async function guardApp(appName: string, g: GuardSpec): Promise<App> {
  const fixture = g.server === 'mail' ? path.join(REPO, 'tests', 'fixtures', 'fake-mail-mcp.mjs') : path.join(REPO, 'tests', 'fixtures', 'sdk-files-mcp.mjs');
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', LANG: 'en_US.UTF-8', TZ: g.tz ?? process.env.TZ ?? 'America/Los_Angeles', TMPDIR: g.tmp, NODE_NO_WARNINGS: '1',
    SHRUGBIT_HOME: g.home,
    // Guard follows the run's clock too (its holds and log lines carry the same day as the pages that read them).
    ...(clock.file ? { SHRUGBIT_STRESS_CLOCK_FILE: clock.file } : {}),
    ...(g.keyFile ? { SHRUGBIT_VAULT_KEY_FILE: g.keyFile } : {}),
    ...(g.inbox !== undefined ? { GUARD_TEST_INBOX: g.inbox } : {}),
    ...(g.dir ? { GUARD_TEST_DIR: g.dir } : {}),
    ...(g.log ? { GUARD_TEST_LOG: g.log } : {}),
  };
  const transport = new StdioClientTransport({ command: process.execPath, args: ['--import', 'tsx', ...(clock.file ? ['--import', PROBE] : []), path.join(REPO, 'src', 'index.ts'), 'guard', '--name', g.name, '--', process.execPath, fixture], env, cwd: REPO, stderr: 'pipe' });
  const client = new Client({ name: appName, version: '1.0.0' });
  await client.connect(transport, { timeout: 60_000 });
  return wrap(appName, 'guard', client);
}

/** One JSON-RPC call over HTTP without the SDK: for refusals the SDK would turn into exceptions before the body is read. */
export function rawMcp(port: number, token: string | null, body: unknown, headers: Record<string, string> = {}): Promise<Http> {
  return rawRequest(port, 'POST', '/mcp', { headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: JSON.stringify(body) });
}
