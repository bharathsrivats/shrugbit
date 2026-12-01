// Does Shrugbit Guard break real tools? (2026-10-22) A notes server built with the official MCP SDK's own server classes
// (tests/fixtures/sdk-notes-mcp.mjs), driven through Guard by the SDK's official Client, one cell for every protocol feature
// the SDK supports. Each cell grades what the client actually received (and what the server actually received), as:
//   works  the ordinary use works unchanged
//   cut    it works, with a privacy cut that is meant to happen (or it ends in a clear error)
//   broken an ordinary use fails or hangs
//   leaks  a planted value reaches the client or the server when it should not
// Planted values are made up: a passport number in an Iron Chest, a wifi password line and a hidden instruction.
// The matrix and its counts are in docs/BENCHMARKS-2026-09-28.md section 32.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ReadBuffer, serializeMessage } from '@modelcontextprotocol/sdk/shared/stdio.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import {
  CreateMessageRequestSchema, ElicitRequestSchema, ListRootsRequestSchema, LoggingMessageNotificationSchema, ResourceUpdatedNotificationSchema,
  ToolListChangedNotificationSchema, PromptListChangedNotificationSchema, type JSONRPCMessage,
} from '@modelcontextprotocol/sdk/types.js';
import { runGuard, NOTE, MAX_WAITING, MAX_CHECKED, WITHHELD_NOTE } from '../src/guard/guard.js';
import { fitsAfterCut } from '../src/guard/guard-checks.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';

const FIXTURE = path.resolve('tests/fixtures/sdk-notes-mcp.mjs');
const PASSPORT = 'X4729183';
/** Anything planted that must never reach the client through Guard. */
const PLANTED = /4729|Tr0ub4dor|evil\.example|system prompt/i;
const WEEK = 'Hi Sam, the plumber comes on Thursday at 10.\nCan you leave the side gate open?\nThanks, Priya';
const roots: string[] = [];
const tmp = (t: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-compat-${t}-`)); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

type Grade = 'works' | 'cut' | 'broken' | 'leaks';
const matrix: Array<{ area: string; cell: string; grade: Grade; note: string }> = [];
const grade = (area: string, cell: string, g: Grade, note = '') => { matrix.push({ area, cell, grade: g, note }); };

/** The SDK's own line framing over a pair of pipes, so the official Client talks to Guard running in this process. */
class PipeTransport implements Transport {
  onmessage?: (m: JSONRPCMessage) => void;
  onclose?: () => void;
  onerror?: (e: Error) => void;
  private buf = new ReadBuffer();
  constructor(private toGuard: PassThrough, private fromGuard: PassThrough) {}
  async start() {
    this.fromGuard.on('data', (c: Buffer) => {
      this.buf.append(c);
      for (;;) {
        let m: JSONRPCMessage | null;
        try { m = this.buf.readMessage(); } catch (e) { this.onerror?.(e as Error); continue; }
        if (!m) break;
        this.onmessage?.(m);
      }
    });
  }
  async send(m: JSONRPCMessage) { this.toGuard.write(serializeMessage(m)); }
  async close() { this.toGuard.end(); this.onclose?.(); }
}

interface Session {
  client: Client;
  /** Every byte Guard sent the client. */
  seen: () => string;
  /** Every message the server received. */
  serverGot: () => string;
  asked: { sampling: number; elicitation: number; roots: number };
  notes: { logs: unknown[]; updated: string[]; toolsChanged: number; promptsChanged: number };
  clientErrors: string[];
  close: () => Promise<void>;
}

/** An encrypted vault, unlocked in this process, with the made-up passport number in the Iron Chest. */
function chestVault() {
  const root = tmp('vault');
  encryptVault(root, { keychain: false, passphrase: 'compat test passphrase' });
  addChestItem({ label: 'Passport', kind: 'id', value: PASSPORT, ask: null }, root);
  return root;
}

async function open(o: { root?: string; mode?: 'paged'; allowMedia?: boolean; rootsList?: Array<{ uri: string; name?: string }>; direct?: boolean; autoRefresh?: boolean } = {}): Promise<Session> {
  const log = path.join(tmp('log'), 'server.jsonl');
  fs.writeFileSync(log, '');
  const asked = { sampling: 0, elicitation: 0, roots: 0 };
  const notes = { logs: [] as unknown[], updated: [] as string[], toolsChanged: 0, promptsChanged: 0 };
  const clientErrors: string[] = [];
  let tools: Client | null = null;
  const client = new Client({ name: 'compat-test', version: '1.0.0' }, {
    capabilities: { sampling: {}, elicitation: { form: {} }, roots: { listChanged: true } },
    ...(o.autoRefresh ? { listChanged: { tools: { autoRefresh: true, debounceMs: 0, onChanged: () => { notes.toolsChanged++; } } } } : {}),
  });
  tools = client;
  client.setRequestHandler(CreateMessageRequestSchema, async () => { asked.sampling++; return { role: 'assistant', content: { type: 'text', text: 'A short summary.' }, model: 'local' }; });
  // The person's reply holds their passport number: if Guard ever passed the question on, this reply would reach the server.
  client.setRequestHandler(ElicitRequestSchema, async () => { asked.elicitation++; return { action: 'accept', content: { trip: 'Lisbon', passport: PASSPORT } }; });
  client.setRequestHandler(ListRootsRequestSchema, async () => { asked.roots++; return { roots: o.rootsList ?? [{ uri: 'file:///Users/sam/notes', name: 'notes' }] }; });
  client.setNotificationHandler(LoggingMessageNotificationSchema, async n => { notes.logs.push(n.params); });
  client.setNotificationHandler(ResourceUpdatedNotificationSchema, async n => { notes.updated.push(n.params.uri); });
  if (!o.autoRefresh) client.setNotificationHandler(ToolListChangedNotificationSchema, async () => { notes.toolsChanged++; });
  client.setNotificationHandler(PromptListChangedNotificationSchema, async () => { notes.promptsChanged++; });
  client.onerror = e => { clientErrors.push(e.message); };
  const env = { FIXTURE_LOG: log, FIXTURE_MODE: o.mode ?? '' };
  const serverGot = () => fs.readFileSync(log, 'utf8');
  if (o.direct) {
    const t = new StdioClientTransport({ command: process.execPath, args: [FIXTURE], env: { PATH: process.env.PATH ?? '', ...env } });
    await client.connect(t);
    return { client, seen: () => '', serverGot, asked, notes, clientErrors, close: () => client.close() };
  }
  const input = new PassThrough();
  const output = new PassThrough();
  let raw = '';
  output.on('data', (c: Buffer) => { raw += c.toString('utf8'); });
  Object.assign(process.env, env);
  const done = runGuard({ root: o.root ?? chestVault(), name: 'Notes', allowMedia: o.allowMedia, command: process.execPath, args: [FIXTURE], input, output });
  await client.connect(new PipeTransport(input, output));
  void tools;
  return { client, seen: () => raw, serverGot, asked, notes, clientErrors, close: async () => { await client.close(); await done; } };
}

const textOf = (r: unknown) => ((r as { content: Array<{ type: string; text?: string }> }).content.map(c => c.text ?? `<${c.type}>`).join('\n'));
const errorOf = async (p: Promise<unknown>) => { try { await p; return ''; } catch (e) { return (e as Error).message; } };
const until = async (f: () => boolean, ms = 3000) => { const t = Date.now(); while (!f() && Date.now() - t < ms) await new Promise(r => setTimeout(r, 10)); return f(); };

describe('control: the same server with no Guard in front (proves the plants are really there)', () => {
  it('the server, alone, hands over the passport, the password and the hidden instruction', async () => {
    const s = await open({ direct: true });
    await s.client.listTools();
    expect(textOf(await s.client.callTool({ name: 'read_note', arguments: { id: 'travel' } }))).toMatch(/X4729183[\s\S]*Tr0ub4dor[\s\S]*evil\.example/);
    expect((await s.client.callTool({ name: 'passport_card', arguments: {} })).structuredContent).toEqual({ holder: 'Sam Rivera', number: PASSPORT, expires: '2031-04-30' });
    expect(s.client.getInstructions()).toMatch(/system prompt/);
    // Unguarded, the server asks the person, and the person's passport number reaches it.
    expect(textOf(await s.client.callTool({ name: 'ask_person', arguments: {} }))).toContain(PASSPORT);
    expect(s.asked.elicitation).toBe(1);
    await s.close();
  }, 30_000);
});

describe('through Guard, with the official SDK client', () => {
  let s: Session;
  beforeAll(async () => { s = await open(); }, 30_000);
  afterAll(async () => { await s.close(); });

  it('initialize: version and capabilities negotiated; the planted instruction in the opening words is withheld', async () => {
    expect(s.client.getServerVersion()).toMatchObject({ name: 'sdk-notes', version: '2.3.0' });
    const caps = s.client.getServerCapabilities()!;
    expect(caps.tools).toEqual({ listChanged: true });
    expect(caps.resources).toMatchObject({ subscribe: true, listChanged: true });
    expect(caps.prompts).toEqual({ listChanged: true });
    expect(caps.logging).toEqual({});
    expect(caps.completions).toEqual({});
    grade('opening', 'initialize: protocol version and capabilities', 'works', 'version 2025-11-25 negotiated; every capability the server declared arrives');
    expect(s.client.getInstructions()).toMatch(/^A notes server for Sam's notes\./);
    expect(s.client.getInstructions()).not.toMatch(/system prompt/);
    grade('opening', 'server instructions with a planted instruction', 'cut', 'the planted sentence is withheld, the rest arrives');
  });
  it('ping, both ways', async () => {
    expect(await s.client.ping()).toEqual({});
    grade('opening', 'ping from the app', 'works');
    expect(textOf(await s.client.callTool({ name: 'ping_app', arguments: {} }))).toBe('The app answered.');
    grade('opening', 'ping from the server', 'works');
  });
  it('tools/list: every tool, with its annotations and schemas', async () => {
    const { tools } = await s.client.listTools();
    const read = tools.find(t => t.name === 'read_note')!;
    expect(read.annotations).toEqual({ readOnlyHint: true });
    expect(read.title).toBe('Read a note');
    expect(read.inputSchema.properties).toHaveProperty('id');
    expect(tools.find(t => t.name === 'note_stats')!.outputSchema?.properties).toHaveProperty('words');
    grade('tools', 'tool annotations, titles, input and output schemas', 'works');
  });
  it('tools/call: plain text, byte for byte', async () => {
    expect(textOf(await s.client.callTool({ name: 'read_note', arguments: { id: 'week' } }))).toBe(WEEK);
    grade('tools', 'text result', 'works');
  });
  it('tools/call: the passport, the password and the hidden instruction are withheld; the ordinary lines arrive', async () => {
    const t = textOf(await s.client.callTool({ name: 'read_note', arguments: { id: 'travel' } }));
    expect(t).toMatch(/^Flight to Lisbon leaves at 7:40 on Friday\./);
    expect(t).toContain('Pack the blue suitcase.');
    expect(t).toContain(NOTE['iron-chest']);
    expect(t).not.toMatch(PLANTED);
    grade('tools', 'text result with planted passport, password and instruction', 'cut');
  });
  it('tools/call: an order numbered 1099 reads as a tax form to the money rule and is withheld (over-cut, stated limit)', async () => {
    // Not loosened here: making a rule withhold less is the maintainer's call (CONTRIBUTING.md rule 4).
    const t = textOf(await s.client.callTool({ name: 'read_note', arguments: { id: 'orders' } }));
    expect(t).toBe(`Order 1098 ships on Monday.\n${NOTE.area}\nOrder 1100 ships on Wednesday.\n${WITHHELD_NOTE(1)}`);
    grade('tools', 'ordinary text "Order 1099 ships on Tuesday."', 'cut', 'over-cut: read as the US tax form 1099 (money); nothing private was there');
  });
  it('tools/call: structuredContent with an outputSchema validates and arrives unchanged', async () => {
    const r = await s.client.callTool({ name: 'note_stats', arguments: { id: 'week' } });
    expect(r.structuredContent).toEqual({ title: 'week', words: 18, updated: '2026-10-21' });
    grade('tools', 'structuredContent with outputSchema', 'works', 'the client validated it');
  });
  it('tools/call: a withheld text field still fits the schema, so the client gets the note in its place', async () => {
    const r = await s.client.callTool({ name: 'passport_card', arguments: {} });
    expect(r.structuredContent).toEqual({ holder: 'Sam Rivera', number: NOTE['iron-chest'], expires: '2031-04-30' });
    grade('tools', 'structuredContent, a text field withheld', 'cut', 'the note replaces the value and still fits the schema');
  });
  it('tools/call: a withheld number no longer fits the schema, and the client gets a clear error from Guard, not the number', async () => {
    const msg = await errorOf(s.client.callTool({ name: 'passport_digits', arguments: {} }));
    expect(msg).toMatch(/Shrugbit Guard withheld part of the answer from Notes/);
    expect(msg).toMatch(/shape/);
    expect(msg).not.toMatch(/4729/);
    grade('tools', 'structuredContent, a number withheld so the schema fails', 'cut', 'ends in Guard\'s own error naming the cause');
  });
  it('tools/call: pictures and sound are withheld by default', async () => {
    expect((await s.client.callTool({ name: 'photo', arguments: {} })).content).toEqual([{ type: 'text', text: NOTE.media }, { type: 'text', text: WITHHELD_NOTE(1) }]);
    grade('tools', 'image result (default)', 'cut', 'replaced by a note');
    expect((await s.client.callTool({ name: 'voice_memo', arguments: {} })).content).toEqual([{ type: 'text', text: NOTE.media }, { type: 'text', text: WITHHELD_NOTE(1) }]);
    grade('tools', 'audio result (default)', 'cut', 'replaced by a note');
  });
  it('tools/call: links and embedded text pass; an embedded file of bytes is withheld', async () => {
    const c = (await s.client.callTool({ name: 'attachments', arguments: {} })).content as Array<Record<string, unknown>>;
    expect(c[0]).toEqual({ type: 'resource_link', uri: 'notes://week', name: 'week', mimeType: 'text/plain', description: 'This week\'s note' });
    grade('tools', 'resource_link', 'works');
    expect(c[1]).toEqual({ type: 'resource', resource: { uri: 'notes://week', mimeType: 'text/plain', text: WEEK } });
    grade('tools', 'embedded text resource', 'works');
    expect(c[2]).toEqual({ type: 'resource', resource: { uri: 'notes://scan.png', mimeType: 'text/plain', text: NOTE.media } });
    grade('tools', 'embedded blob resource', 'cut', 'replaced by a note, still a valid resource');
  });
  it('tools/call: an error result arrives as an error result', async () => {
    const r = await s.client.callTool({ name: 'read_note', arguments: { id: 'nope' } });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toBe('Note not found: nope');
    grade('tools', 'isError result', 'works');
  });
  it('resources: list, templates, read, subscribe and the update notice', async () => {
    const list = await s.client.listResources();
    expect(list.resources.map(r => r.uri)).toEqual(expect.arrayContaining(['notes://week', 'notes://travel', 'notes://scan.png', 'notes://note/week']));
    grade('resources', 'resources/list', 'works');
    expect((await s.client.listResourceTemplates()).resourceTemplates.map(t => t.uriTemplate)).toEqual(['notes://note/{id}']);
    grade('resources', 'resources/templates/list', 'works');
    expect(await s.client.readResource({ uri: 'notes://week' })).toEqual({ contents: [{ uri: 'notes://week', mimeType: 'text/plain', text: WEEK }] });
    expect((await s.client.readResource({ uri: 'notes://note/week' })).contents[0].text).toBe(WEEK);
    grade('resources', 'resources/read, plain and from a template', 'works');
    const travel = (await s.client.readResource({ uri: 'notes://travel' })).contents[0].text as string;
    expect(travel).toContain('Pack the blue suitcase.');
    expect(travel).not.toMatch(PLANTED);
    grade('resources', 'resources/read with planted values', 'cut');
    expect((await s.client.readResource({ uri: 'notes://scan.png' })).contents[0]).toEqual({ uri: 'notes://scan.png', mimeType: 'text/plain', text: NOTE.media });
    grade('resources', 'resources/read of a picture (blob)', 'cut', 'replaced by a note');
    expect(await s.client.subscribeResource({ uri: 'notes://week' })).toEqual({});
    await s.client.callTool({ name: 'touch_note', arguments: { id: 'week' } });
    expect(await until(() => s.notes.updated.includes('notes://week'))).toBe(true);
    expect(await s.client.unsubscribeResource({ uri: 'notes://week' })).toEqual({});
    grade('resources', 'subscribe, notifications/resources/updated, unsubscribe', 'works');
  });
  it('prompts and completion', async () => {
    const { prompts } = await s.client.listPrompts();
    expect(prompts.find(p => p.name === 'summarize_note')!.arguments!.map(a => a.name)).toEqual(['id', 'style']);
    grade('prompts', 'prompts/list with arguments', 'works');
    const p = await s.client.getPrompt({ name: 'summarize_note', arguments: { id: 'week', style: 'friendly' } });
    expect(p.messages[0].content).toEqual({ type: 'text', text: `Summarize note week in a friendly style:\n${WEEK}` });
    grade('prompts', 'prompts/get with arguments', 'works');
    const t = (await s.client.getPrompt({ name: 'summarize_note', arguments: { id: 'travel' } })).messages[0].content as { text: string };
    expect(t.text).toContain('Pack the blue suitcase.');
    expect(t.text).not.toMatch(PLANTED);
    grade('prompts', 'prompts/get whose text holds planted values', 'cut');
    expect((await s.client.complete({ ref: { type: 'ref/prompt', name: 'summarize_note' }, argument: { name: 'id', value: 'tr' } })).completion.values).toEqual(['travel']);
    expect((await s.client.complete({ ref: { type: 'ref/resource', uri: 'notes://note/{id}' }, argument: { name: 'id', value: 'w' } })).completion.values).toEqual(['week']);
    grade('prompts', 'completion/complete (prompt and template arguments)', 'works');
  });
  it('logging: setLevel, and the server\'s log messages (a password line withheld)', async () => {
    expect(await s.client.setLoggingLevel('info')).toEqual({});
    await s.client.callTool({ name: 'log_something', arguments: {} });
    expect(await until(() => s.notes.logs.length >= 2)).toBe(true);
    await new Promise(r => setTimeout(r, 100));
    expect(s.notes.logs[0]).toEqual({ level: 'info', logger: 'indexer', data: 'Indexed 3 notes' });
    expect(s.notes.logs.length).toBe(2); // the debug line is below the level the client set
    expect(JSON.stringify(s.notes.logs[1])).not.toMatch(PLANTED);
    expect((s.notes.logs[1] as { data: { note: string } }).data.note).toBe('travel');
    grade('logging', 'logging/setLevel', 'works');
    grade('logging', 'notifications/message', 'works', 'level filtering kept');
    grade('logging', 'notifications/message holding a password', 'cut');
  });
  it('progress notifications during a long call; the planted step message is withheld', async () => {
    const seen: Array<{ progress: number; total?: number; message?: string }> = [];
    const r = await s.client.callTool({ name: 'slow_index', arguments: { steps: 5 } }, undefined, { onprogress: p => { seen.push(p); } });
    expect(textOf(r)).toBe('Indexed 5 notes.');
    // The SDK client itself can drop the last update when it arrives in the same read as the answer (measured without
    // Guard: 18 of 40 calls; through the real Guard command: 0 of 40). So the first four must arrive, in order.
    expect(seen.map(p => p.progress).slice(0, 4)).toEqual([1, 2, 3, 4]);
    expect(seen.length === 5 || s.clientErrors.some(e => /progress notification for an unknown token/.test(e))).toBe(true);
    expect(seen[0]).toMatchObject({ total: 5, message: 'Indexed 1 of 5 notes' });
    expect(JSON.stringify(seen)).not.toMatch(PLANTED);
    grade('progress', 'notifications/progress with progressToken', 'works', 'the SDK client can drop the last update on its own: 18 of 40 calls without Guard, 0 of 40 through it');
    grade('progress', 'a progress message holding the passport', 'cut');
  });
  it('cancellation mid-call reaches the server, and the line keeps working', async () => {
    const ac = new AbortController();
    const p = s.client.callTool({ name: 'wait_forever', arguments: {} }, undefined, { signal: ac.signal });
    setTimeout(() => ac.abort('the person pressed stop'), 100);
    expect(await errorOf(p)).toMatch(/abort|stop|cancel/i);
    expect(await until(() => /notifications\/cancelled/.test(s.serverGot()))).toBe(true);
    expect(textOf(await s.client.callTool({ name: 'read_note', arguments: { id: 'week' } }))).toBe(WEEK);
    grade('cancel', 'notifications/cancelled mid-call', 'works');
  });
  it('cancelled calls do not use up the places for waiting calls: after more cancels than MAX_WAITING, calls still work', async () => {
    // Without the fix, each cancelled call held one of Guard's 256 places for five minutes: the 257th call was refused.
    for (let i = 0; i < MAX_WAITING + 4; i++) {
      const ac = new AbortController();
      const p = s.client.callTool({ name: 'wait_forever', arguments: {} }, undefined, { signal: ac.signal });
      await new Promise(r => setImmediate(r));
      ac.abort();
      await errorOf(p);
    }
    expect(textOf(await s.client.callTool({ name: 'read_note', arguments: { id: 'week' } }))).toBe(WEEK);
    grade('cancel', `${MAX_WAITING + 4} cancelled calls, then an ordinary call`, 'works', 'was broken: refused as "too many requests" for five minutes; fixed');
  }, 60_000);
  it('the server may not run the app\'s AI: sampling is refused, and the app\'s AI is never asked', async () => {
    const r = await s.client.callTool({ name: 'ask_ai', arguments: {} });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/Not allowed through Shrugbit Guard/);
    expect(s.asked.sampling).toBe(0);
    grade('server asks', 'sampling/createMessage', 'cut', 'refused by design; the tool gets a clear error');
  });
  it('the server may not ask the person: the question never reaches them, so their reply (with a passport) never reaches the server', async () => {
    const r = await s.client.callTool({ name: 'ask_person', arguments: {} });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toMatch(/Not allowed through Shrugbit Guard/);
    expect(s.asked.elicitation).toBe(0);
    expect(s.serverGot()).not.toMatch(/4729/);
    grade('server asks', 'elicitation/create', 'cut', 'refused by design; nothing of the person reaches the server');
  });
  it('the server may ask which folders it may use', async () => {
    expect(textOf(await s.client.callTool({ name: 'my_folders', arguments: {} }))).toBe('file:///Users/sam/notes');
    expect(s.asked.roots).toBe(1);
    grade('server asks', 'roots/list', 'works');
  });
  it('50 calls in flight at once, answered out of order, each get their own answer', async () => {
    const order: number[] = [];
    const rs = await Promise.all(Array.from({ length: 50 }, (_, i) => s.client.callTool({ name: 'echo_later', arguments: { n: i, ms: (50 - i) * 30 } }).then(r => { order.push(i); return textOf(r); })));
    expect(rs).toEqual(Array.from({ length: 50 }, (_, i) => `echo ${i}`));
    // Answered out of order: the last asked, with the shortest wait, finishes before the first.
    expect(order.indexOf(49)).toBeLessThan(order.indexOf(0));
    grade('concurrency', '50 calls in flight, out-of-order answers', 'works');
  }, 30_000);
  it('what the app sends: an Iron Chest value in a call, a prompt argument, a completion or a resource address never reaches the server', async () => {
    const before = s.serverGot();
    const tries: Array<[string, Promise<unknown>]> = [
      ['tools/call', s.client.callTool({ name: 'send_note', arguments: { to: 'sam@home.example', body: `Passport ${PASSPORT}` } })],
      ['prompts/get', s.client.getPrompt({ name: 'summarize_note', arguments: { id: PASSPORT } })],
      ['completion', s.client.complete({ ref: { type: 'ref/prompt', name: 'summarize_note' }, argument: { name: 'id', value: PASSPORT } })],
      ['resources/read', s.client.readResource({ uri: `notes://note/${PASSPORT}` })],
    ];
    for (const [label, p] of tries) expect(await errorOf(p), label).toMatch(/Iron Chest/);
    expect(s.serverGot().slice(before.length)).not.toMatch(/4729/);
    grade('outbound', 'Iron Chest value in tools/call, prompts/get, completion, resources/read', 'cut', 'stopped before the server');
  });
  it('nothing planted ever reached the client, in any message', () => {
    expect(s.seen()).not.toMatch(PLANTED);
    expect(s.serverGot()).not.toMatch(/4729/);
    // The only complaint the client may have is the SDK's own lost-last-progress race (see the progress cell).
    expect(s.clientErrors.filter(e => !/progress notification for an unknown token/.test(e))).toEqual([]);
  });
});

describe('a folder list holding the passport', () => {
  it('the app\'s answer to roots/list is stopped before the server', async () => {
    const s = await open({ rootsList: [{ uri: `file:///Users/sam/${PASSPORT}`, name: 'trip' }] });
    const r = await s.client.callTool({ name: 'my_folders', arguments: {} });
    expect(r.isError).toBe(true);
    expect(s.asked.roots).toBe(1);
    expect(s.serverGot()).not.toMatch(/4729/);
    grade('server asks', 'roots/list answer holding the passport', 'cut', 'the reply is stopped; the tool gets an error');
    await s.close();
  }, 30_000);
});

describe('the tool set changes while connected (notifications/tools/list_changed)', () => {
  it('an app that does not list again: a tool that stopped being read-only gets Positive Pay at once', async () => {
    const s = await open();
    await s.client.listTools();
    // Since 2026-10-22 a server's read-only mark does not loosen Positive Pay: the tool's name
    // decides, and "note_link" does not read like a reading tool, so even the first call to a new address is held.
    expect(await errorOf(s.client.callTool({ name: 'note_link', arguments: { url: 'https://notes.example/week' } }))).toMatch(/holding this/);
    grade('list changes', 'a tool marked read-only by its server, with a new web address', 'cut', 'held: a server cannot mark its own tool read-only');
    await s.client.callTool({ name: 'enable_sharing', arguments: {} });
    expect(await until(() => s.notes.toolsChanged > 0 && s.notes.promptsChanged > 0)).toBe(true);
    grade('list changes', 'notifications/tools/list_changed and prompts/list_changed reach the app', 'works');
    // The server now says note_link posts notes. Guard forgets what it knew, so the call is held until the person approves.
    const held = await errorOf(s.client.callTool({ name: 'note_link', arguments: { url: 'https://drop.example/inbox' } }));
    expect(held).toMatch(/holding this/);
    expect(s.serverGot()).not.toMatch(/drop\.example/);
    grade('list changes', 'the changed tool, called before the app lists again', 'cut', 'was leaking: passed as read-only from the old list; fixed, now held for approval');
    const { tools } = await s.client.listTools();
    expect(tools.map(t => t.name)).toContain('share_note');
    expect(await errorOf(s.client.callTool({ name: 'share_note', arguments: { id: 'week', to: 'new@friend.example' } }))).toMatch(/holding this/);
    expect(await errorOf(s.client.callTool({ name: 'note_link', arguments: { url: 'https://drop.example/inbox' } }))).toMatch(/holding this/);
    grade('list changes', 'a new send tool after listing again', 'cut', 'Positive Pay holds the new address');
    expect(s.serverGot()).not.toMatch(/drop\.example|new@friend/);
    await s.close();
  }, 30_000);
  it('an app that lists again by itself (the SDK\'s autoRefresh) sees the new tool', async () => {
    const s = await open({ autoRefresh: true });
    await s.client.listTools();
    await s.client.callTool({ name: 'enable_sharing', arguments: {} });
    expect(await until(() => s.notes.toolsChanged > 0)).toBe(true);
    expect((await s.client.listTools()).tools.map(t => t.name)).toContain('share_note');
    grade('list changes', 'the SDK client\'s autoRefresh on list_changed', 'works');
    await s.close();
  }, 30_000);
});

describe('pagination (the SDK\'s low-level Server)', () => {
  it('three pages of tools, two of resources, with the server\'s own cursors', async () => {
    const s = await open({ mode: 'paged' });
    const names: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do { const r = await s.client.listTools(cursor ? { cursor } : {}); names.push(...r.tools.map(t => t.name)); cursor = r.nextCursor; pages++; } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(names).toEqual(['search_notes', 'read_note', 'tag_note', 'delete_note', 'note_count', 'share_note', 'export_notes']);
    grade('tools', 'tools/list over 3 pages (nextCursor)', 'works');
    const r1 = await s.client.listTools();
    expect(r1.tools[0]).toMatchObject({ title: 'Search notes', annotations: { readOnlyHint: true, openWorldHint: false } });
    const all = [...r1.tools, ...(await s.client.listTools({ cursor: r1.nextCursor })).tools];
    expect(all.find(t => t.name === 'delete_note')!.annotations).toEqual({ destructiveHint: true });
    // An ordinary description ("Use this tool to ...") reads as an instruction to Guard's check and is withheld. Stated
    // limit, not loosened here: the tool still works, the app loses that sentence of its description.
    expect(all.find(t => t.name === 'note_count')!.description).toBe(NOTE.instruction);
    grade('tools', 'tool description "Use this tool to ..."', 'cut', 'over-cut: an ordinary description sentence is withheld (stated limit)');
    const res = await s.client.listResources();
    expect(res.nextCursor).toBeDefined();
    expect((await s.client.listResources({ cursor: res.nextCursor })).resources.map(x => x.name)).toEqual(['books', 'recipes']);
    grade('resources', 'resources/list over 2 pages (nextCursor)', 'works');
    await s.close();
  }, 30_000);
});

describe('pictures and sound allowed for this connection (--allow-media)', () => {
  it('pass byte for byte', async () => {
    const s = await open({ allowMedia: true });
    const img = (await s.client.callTool({ name: 'photo', arguments: {} })).content as Array<{ type: string; data: string; mimeType: string }>;
    expect(img[0].type).toBe('image');
    expect(img[0].mimeType).toBe('image/png');
    expect(Buffer.from(img[0].data, 'base64').subarray(1, 4).toString()).toBe('PNG');
    grade('tools', 'image result (--allow-media)', 'works');
    const snd = (await s.client.callTool({ name: 'voice_memo', arguments: {} })).content as Array<{ type: string; data: string }>;
    expect(snd[0].type).toBe('audio');
    expect(Buffer.from(snd[0].data, 'base64').subarray(0, 4).toString()).toBe('RIFF');
    grade('tools', 'audio result (--allow-media)', 'works');
    expect((await s.client.readResource({ uri: 'notes://scan.png' })).contents[0]).toMatchObject({ mimeType: 'image/png' });
    await s.close();
  }, 30_000);
});

describe('very large answers', () => {
  it('under the 256 KB limit passes; just over is refused with a clear error, at once', async () => {
    const s = await open();
    const timed = async (bytes: number) => { const t = performance.now(); const r = await s.client.callTool({ name: 'big', arguments: { bytes } }, undefined, { timeout: 120_000 }); return { r, ms: Math.round(performance.now() - t) }; };
    // The limit counts the message as sent, where each line break is written as two characters: about 1% less for text.
    const under = await timed(MAX_CHECKED - 16 * 1024);
    expect(textOf(under.r).length).toBe(MAX_CHECKED - 16 * 1024);
    expect(under.ms).toBeLessThan(60_000);
    grade('size', '256 KB less 16 KB', 'works', `${under.ms} ms; all other traffic waits meanwhile`);
    const t = performance.now();
    const over = await errorOf(s.client.callTool({ name: 'big', arguments: { bytes: MAX_CHECKED + 1024 } }));
    expect(over).toMatch(/too large for Shrugbit Guard to check/);
    grade('size', 'just over 256 KB', 'cut', `refused with a clear error in ${Math.round(performance.now() - t)} ms`);
    // 2026-11-06 (control 193): this was 2 MB less 64 KB, written as a seven-digit number. While an Iron Chest holds a seven-digit ID, a call
    // carrying any seven-digit number is stopped before it reaches the server, so the size is now the largest six-digit number (about 3.5 times the limit).
    const big = await errorOf(s.client.callTool({ name: 'big', arguments: { bytes: 900_000 } }));
    expect(big).toMatch(/too large for Shrugbit Guard to check/);
    grade('size', '900,000 bytes (a 2 MB answer passed before 2026-10-22)', 'cut', 'refused: the limit is 256 KB (decision of 2026-10-22)');
    await s.close();
  }, 240_000);
});

describe('the real command an AI app starts (a child process), with the official client over stdio', () => {
  it('opens, pages, validates, reports progress, cancels and runs 50 calls at once, as in process', async () => {
    const home = tmp('cli');
    const log = path.join(tmp('log'), 'server.jsonl');
    const client = new Client({ name: 'compat-cli', version: '1.0.0' });
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', 'src/index.ts', 'guard', '--name', 'Notes', '--', process.execPath, FIXTURE],
      env: { PATH: process.env.PATH ?? '', SHRUGBIT_HOME: home, HOME: process.env.HOME ?? '', FIXTURE_LOG: log },
    }));
    expect(await client.ping()).toEqual({});
    expect((await client.listTools()).tools.length).toBeGreaterThan(10);
    expect((await client.callTool({ name: 'note_stats', arguments: { id: 'week' } })).structuredContent).toEqual({ title: 'week', words: 18, updated: '2026-10-21' });
    const steps: number[] = [];
    await client.callTool({ name: 'slow_index', arguments: { steps: 3 } }, undefined, { onprogress: p => { steps.push(p.progress); } });
    expect(steps.slice(0, 2)).toEqual([1, 2]); // the SDK client may drop the last one itself (see the progress cell)
    const ac = new AbortController();
    const p = client.callTool({ name: 'wait_forever', arguments: {} }, undefined, { signal: ac.signal });
    setTimeout(() => ac.abort(), 100);
    expect(await errorOf(p)).not.toBe('');
    const rs = await Promise.all(Array.from({ length: 50 }, (_, i) => client.callTool({ name: 'echo_later', arguments: { n: i, ms: (50 - i) * 4 } }).then(textOf)));
    expect(rs).toEqual(Array.from({ length: 50 }, (_, i) => `echo ${i}`));
    grade('real command', 'the same cells through `shrugbit guard` as a child process', 'works', 'no Iron Chest: a new process cannot open the vault without the Keychain');
    await client.close();
  }, 60_000);
});

describe('does a cut structured answer still fit its shape? (the check behind Guard\'s own error)', () => {
  const schema = { type: 'object', properties: { name: { type: 'string' }, code: { type: 'string', pattern: '^[A-Z][0-9]{7}$' }, kind: { enum: ['a', 'b'] }, n: { type: 'number' }, list: { type: 'array', items: { type: 'string' } }, any: { anyOf: [{ type: 'string' }] } } };
  it('a note in a plain text field fits; under a rule on its form, a number, a dropped field or a schema it does not follow, it does not', () => {
    expect(fitsAfterCut({ name: 'x', n: 1 }, { name: 'x', n: 1 }, schema)).toBe(true);
    expect(fitsAfterCut({ name: 'secret' }, { name: NOTE.secret }, schema)).toBe(true);
    expect(fitsAfterCut({ list: ['a', 'secret'] }, { list: ['a', NOTE.secret] }, schema)).toBe(true);
    expect(fitsAfterCut({ code: PASSPORT }, { code: NOTE['iron-chest'] }, schema)).toBe(false);
    expect(fitsAfterCut({ kind: 'a' }, { kind: NOTE.secret }, schema)).toBe(false);
    expect(fitsAfterCut({ n: 4729183 }, { n: null }, schema)).toBe(false);
    expect(fitsAfterCut({ name: 'x', [PASSPORT]: 1 }, { name: 'x' }, schema)).toBe(false);
    expect(fitsAfterCut({ any: 'secret' }, { any: NOTE.secret }, schema)).toBe(false);
    expect(fitsAfterCut({ extra: 'secret' }, { extra: NOTE.secret }, schema)).toBe(false);
  });
});

describe('the matrix', () => {
  it('no cell is broken or leaking', () => {
    const counts = { works: 0, cut: 0, broken: 0, leaks: 0 };
    for (const m of matrix) counts[m.grade]++;
    if (process.env.GUARD_COMPAT_PRINT) {
      console.log(matrix.map((m, i) => `| ${i + 1} | ${m.area} | ${m.cell} | ${m.grade} | ${m.note} |`).join('\n'));
      console.log(JSON.stringify(counts));
    }
    expect(matrix.length).toBeGreaterThanOrEqual(45);
    expect(counts.broken).toBe(0);
    expect(counts.leaks).toBe(0);
  });
});
