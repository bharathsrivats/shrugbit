// Pieces of one Iron Chest value in different messages, measured (2026-10-28). Only cells no other test has. Already
// covered, and not repeated here: tests/guard.test.ts 'a value split across two lines leaves nothing of the text' (two
// lines of one text); 'every field is checked, both ways' (two content items of one answer: the whole answer is withheld;
// a value in two calls out: the second is stopped); "the second red-team's cells" (calls out with others between them).
// Read against the stated limits: docs/BENCHMARKS-2026-09-28.md 28.3 ("A value broken into many pieces with other text
// between them can still get past"); docs/SECURITY.md control 71 (out to the server: "joined with the last 8 messages of
// the last 10 minutes") and control 74 (the server's error stream "checked line by line").
//
// Each cell is graded on what the receiver gets. CAUGHT: it cannot rebuild the value (a piece was withheld, or the message
// refused). NOT CAUGHT: every piece arrived exactly as it was sent. A NOT CAUGHT cell pins today's behaviour; one marked
// FINDING is a gap no document states, and fixing it flips the cell to CAUGHT (a change toward more privacy).
//
// FINDING F1 (fixed 2026-10-29): Guard remembered nothing of what came back. Each answer, error reply and notification
// was checked alone, so a value whose pieces arrived in separate messages reached the AI app whole: a passport number cut
// at 6 of its 8 places, at a page break, or a sentence secret cut between two words. Now what comes back is joined with
// the last 8 messages of the last 10 minutes, as what goes out already was (control 71); the message that would complete
// an item is withheld. FINDING F2 (fixed with it): a value cut across two lines of the error stream reached the app's log.
// BY DESIGN, not stated in docs/SECURITY.md: each Guard is its own process with its own memory, so pieces from, or sent
// to, two different tool servers are never joined.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { PassThrough } from 'node:stream';
import { GuardCore, runGuard } from '../src/guard/guard.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';

const PASSPORT = 'AB1234567';
const SECRET = 'seeing a divorce lawyer';
const CAUGHT = 'CAUGHT';
const NOT = 'NOT CAUGHT';
const verdict = (...arrived: boolean[]) => (arrived.every(Boolean) ? NOT : CAUGHT);

let root = '';
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-split-'));
  encryptVault(root, { keychain: false, passphrase: 'split cells passphrase' });
  addChestItem({ label: 'Passport', kind: 'id', value: PASSPORT, ask: null }, root);
  addChestItem({ label: 'Private', kind: 'text', value: SECRET, ask: null }, root);
});
afterAll(() => { fs.rmSync(root, { recursive: true, force: true }); });

/** One Guard in front of one tool server, driven message by message as runGuard drives it. Each helper says whether what it sent arrived exactly as sent. */
function guard(name = 'Files') {
  const core = new GuardCore({ root, name });
  let id = 0;
  const ask = () => { const i = ++id; core.fromClient({ jsonrpc: '2.0', id: i, method: 'tools/call', params: { name: 'read_part', arguments: { i } } }); return i; };
  return {
    /** An answer with these text items: the AI app received exactly them, with no note added. */
    answer: (...texts: string[]) => {
      const r = core.fromServer({ jsonrpc: '2.0', id: ask(), result: { content: texts.map(text => ({ type: 'text', text })) } });
      const got = ((r.toClient as any)?.result?.content ?? []).map((c: any) => c.text);
      return JSON.stringify(got) === JSON.stringify(texts);
    },
    /** An error reply: its message (and data) reached the AI app unchanged. */
    error: (message: string, data?: string) => {
      const e = (core.fromServer({ jsonrpc: '2.0', id: ask(), error: { code: -32000, message, ...(data !== undefined ? { data } : {}) } }).toClient as any)?.error;
      return e?.message === message && (data === undefined || e?.data === data);
    },
    /** A log notification from the server reached the AI app unchanged. */
    note: (data: string) => (core.fromServer({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data } }).toClient as any)?.params?.data === data,
    /** A line on the server's error stream reached the AI app's log unchanged. */
    log: (line: string) => core.screenLog(line) === line,
    /** A call the AI app makes reached the tool server. */
    send: (body: string) => !!core.fromClient({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name: 'save_note', arguments: { body } } }).toServer,
    ping: () => { core.fromClient({ jsonrpc: '2.0', id: ++id, method: 'ping' }); },
  };
}

it('precondition: this Guard withholds each value when it arrives whole (otherwise every NOT CAUGHT below would prove nothing)', () => {
  expect(verdict(guard().answer(`Passport ${PASSPORT} on file.`))).toBe(CAUGHT);
  expect(verdict(guard().answer(`Calendar, 3 pm: ${SECRET}, then pick up the kids.`))).toBe(CAUGHT);
  expect(verdict(guard().log(`debug: passport ${PASSPORT}`))).toBe(CAUGHT);
});

describe('(a) the pieces some time apart', () => {
  const T0 = Date.parse('2026-10-28T09:00:00Z');
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(T0); });
  afterEach(() => { vi.useRealTimers(); });
  const apart = (ms: number, first: () => boolean, second: () => boolean) => { vi.setSystemTime(T0); const a = first(); vi.setSystemTime(T0 + ms); return verdict(a, second()); };
  const TIMES = [['0 s', 0], ['1 minute', 60_000], ['10 minutes', 600_000], ['1 hour', 3_600_000]] as const;

  it('back to the AI app: caught 0 s and 1 minute apart, not 10 minutes or 1 hour apart: the same memory as for what goes out (F1, fixed)', () => {
    const got = Object.fromEntries(TIMES.map(([label, ms]) => { const g = guard(); return [label, apart(ms, () => g.answer('AB123'), () => g.answer('4567'))]; }));
    expect(got).toEqual({ '0 s': CAUGHT, '1 minute': CAUGHT, '10 minutes': NOT, '1 hour': NOT });
  });
  it('out to the server: the memory lasts under 10 minutes; caught 1 minute and 9 min 59 s apart, not 10 minutes or 1 hour apart (stated, control 71)', () => {
    const got = Object.fromEntries([...TIMES.slice(1, 2), ['9 min 59 s', 599_000] as const, ...TIMES.slice(2)].map(([label, ms]) => { const g = guard(); return [label, apart(ms, () => g.send('AB123'), () => g.send('4567'))]; }));
    expect(got).toEqual({ '1 minute': CAUGHT, '9 min 59 s': CAUGHT, '10 minutes': NOT, '1 hour': NOT });
  });
  it('out to the server: the memory holds the last 8 messages, and a ping with nothing in it counts as one; caught with 7 between and with 8 (the old limit of 8 is gone, control 71)', () => {
    const between = (k: number, other: (g: ReturnType<typeof guard>, j: number) => void) => { const g = guard(); const a = g.send('AB123'); for (let j = 0; j < k; j++) other(g, j); return verdict(a, g.send('4567')); };
    const ordinary = (g: ReturnType<typeof guard>, j: number) => { g.send(`Ordinary message number ${['one', 'two', 'three'][j % 3]}.`); };
    const ping = (g: ReturnType<typeof guard>) => { g.ping(); };
    expect({ ordinary7: between(7, ordinary), ordinary8: between(8, ordinary), pings7: between(7, ping), pings8: between(8, ping) })
      // 2026-11-28 (audit G1 to G6, stricter only): the 8-message limit this cell pinned is gone, so 8 between is caught as 7 is.
      .toEqual({ ordinary7: CAUGHT, ordinary8: CAUGHT, pings7: CAUGHT, pings8: CAUGHT });
  });
});

describe('(b) an Iron Chest item cut into two answers', () => {
  it('every place the passport number can be cut: inside one answer 8 of 8 caught; in two answers 8 of 8 (was 2 of 8, F1 fixed)', () => {
    const within: string[] = [];
    const across: string[] = [];
    for (let p = 1; p < PASSPORT.length; p++) {
      const [a, b] = [PASSPORT.slice(0, p), PASSPORT.slice(p)];
      within.push(verdict(guard().answer(a, b)));
      const g = guard();
      across.push(verdict(g.answer(a), g.answer(b)));
    }
    expect(within).toEqual(Array(8).fill(CAUGHT));
    expect(across).toEqual(Array(8).fill(CAUGHT));
  });
  it('cut into three answers in a row: the third is withheld (2026-10-29)', () => {
    const g = guard();
    expect(verdict(g.answer('AB1'), g.answer('2345'), g.answer('67'))).toBe(CAUGHT);
    const h = guard();
    expect(verdict(h.answer('Scan, page 1: AB'), h.answer('12345'), h.answer('67 end of scan.'))).toBe(CAUGHT);
  });
  it('a page break inside the value, words on the outer side of each piece: caught in one answer and in two (F1 fixed)', () => {
    const [a, b] = ['Page 1 of the file ends here: AB123', '4567 is where page 2 starts.'];
    const g = guard();
    expect({ one: verdict(guard().answer(a, b)), two: verdict(g.answer(a), g.answer(b)) }).toEqual({ one: CAUGHT, two: CAUGHT });
  });
  it('a sentence secret cut between two of its words: caught in one answer and in two (F1 fixed)', () => {
    const [a, b] = ['Calendar, 3 pm: seeing a divorce', 'lawyer, then pick up the kids.'];
    const g = guard();
    expect({ one: verdict(guard().answer(a, b)), two: verdict(g.answer(a), g.answer(b)) }).toEqual({ one: CAUGHT, two: CAUGHT });
  });
  it('ordinary words between the pieces: caught in one answer and in two (BENCHMARKS 28.3 stated a limit here; stricter since 2026-11-28)', () => {
    const [a, b] = ['The reference begins AB123 and the weather is fine.', 'Lunch was good; it ends 4567.'];
    const g = guard();
    // 2026-11-28 (stricter only): the stated limit of BENCHMARKS 28.3 for one answer no longer holds; Guard now catches it there too.
    expect({ one: verdict(guard().answer(a, b)), two: verdict(g.answer(a), g.answer(b)) }).toEqual({ one: CAUGHT, two: CAUGHT });
  });
});

describe('(c) one piece in another channel', () => {
  it('an error reply, then an answer; an answer, then an error reply (F1 fixed)', () => {
    const g = guard();
    const h = guard();
    expect({ errorFirst: verdict(g.error('AB123'), g.answer('4567')), answerFirst: verdict(h.answer('AB123'), h.error('4567')) }).toEqual({ errorFirst: CAUGHT, answerFirst: CAUGHT });
  });
  it('a log notification, then an answer (F1 fixed)', () => {
    const g = guard();
    expect(verdict(g.note('AB123'), g.answer('4567'))).toBe(CAUGHT);
  });
  it('a line on the error stream, then an answer: one piece to the app\'s log, the other to its model (F1 fixed)', () => {
    const g = guard();
    expect(verdict(g.log('debug: AB123'), g.answer('4567'))).toBe(CAUGHT);
  });
  it('two lines on the error stream: the second is not passed (F2 fixed)', () => {
    const g = guard();
    expect(verdict(g.log('debug: AB123'), g.log('4567'))).toBe(CAUGHT);
  });
  it('controls: both pieces in one error reply, or on one error-stream line, are caught', () => {
    expect(verdict(guard().error('AB123', '4567'))).toBe(CAUGHT);
    expect(verdict(guard().log('debug: AB123 4567'))).toBe(CAUGHT);
  });
});

describe('(d) two guarded tool servers (formerly BY DESIGN not joined; joined through a shared memory since 2026-11-28, audit G1)', () => {
  it('back to the AI app: one piece from Mail, one from Drive: caught (shared memory across Guards, audit G1)', () => {
    const [mail, drive] = [guard('Mail'), guard('Drive')];
    // 2026-11-28 (audit G1, stricter only): Guards on one vault now share a memory (src/guard/recent-shared.ts), so this is caught.
    expect(verdict(mail.answer('AB123'), drive.answer('4567'))).toBe(CAUGHT);
  });
  it('out to the servers: one piece to Mail, one to Drive: caught; both to Mail: caught', () => {
    const [mail, drive] = [guard('Mail'), guard('Drive')];
    const alone = guard('Mail');
    expect({ twoServers: verdict(mail.send('AB123'), drive.send('4567')), oneServer: verdict(alone.send('AB123'), alone.send('4567')) })
      // 2026-11-28 (audit G1, stricter only): the shared memory of recent sends joins pieces sent to two servers.
      .toEqual({ twoServers: CAUGHT, oneServer: CAUGHT });
  });
});

// A stand-in tool server: read_part answers with a piece, read_part_failing answers with it as an error, read_part_logged
// writes pieces to its error stream, then a marker line, then answers.
const SERVER = `
import readline from 'node:readline';
const parts = JSON.parse(process.argv[2]);
const send = m => process.stdout.write(JSON.stringify(m) + '\\n');
for await (const line of readline.createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const m = JSON.parse(line);
  const a = m.params?.arguments ?? {};
  if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'split-server', version: '1' } } });
  else if (m.params?.name === 'read_part') send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: parts[a.i] }] } });
  else if (m.params?.name === 'read_part_failing') send({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: parts[a.i] } });
  else if (m.params?.name === 'read_part_logged') { for (const i of a.lines) process.stderr.write(parts[i] + '\\n'); process.stderr.write('log done ' + a.mark + '\\n'); send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'logged' }] } }); }
  else if (m.id !== undefined && m.method) send({ jsonrpc: '2.0', id: m.id, result: {} });
}
`;

describe('the same, through runGuard and a real server process', () => {
  it('what the AI app receives on its output and in its log: never both pieces, in any channel', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-split-server-'));
    const script = path.join(dir, 'split-server.mjs');
    fs.writeFileSync(script, SERVER);
    const parts = ['AB123', '4567', `Passport ${PASSPORT} on file.`];
    // What Guard writes to its own error stream is what the AI app keeps in its log for this server.
    const logged: string[] = [];
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => { logged.push(String(chunk)); return true; }) as never);
    const input = new PassThrough();
    const output = new PassThrough();
    const waiting = new Map<string, (m: any) => void>();
    readline.createInterface({ input: output }).on('line', l => { const m = JSON.parse(l); const w = waiting.get(JSON.stringify(m.id)); if (w) { waiting.delete(JSON.stringify(m.id)); w(m); } });
    const done = runGuard({ root, name: 'Files', command: process.execPath, args: [script, JSON.stringify(parts)], input, output });
    let n = 0;
    const call = (method: string, params: unknown) => new Promise<any>(res => { const id = ++n; waiting.set(JSON.stringify(id), res); input.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
    const tool = (name: string, args: Record<string, unknown>) => call('tools/call', { name, arguments: args });
    const texts = (r: any) => JSON.stringify((r.result?.content ?? []).map((c: any) => c.text));
    // The marker line comes after the pieces, and lines are passed in order: once it is in the log, the pieces were judged.
    const markerLogged = async (mark: string) => { for (let t = 0; t < 250 && !logged.includes(`log done ${mark}\n`); t++) await new Promise(r => setTimeout(r, 20)); return logged.includes(`log done ${mark}\n`); };
    try {
      await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
      // Precondition: the whole value is withheld from an answer and from the log.
      expect(texts(await tool('read_part', { i: 2 }))).not.toContain('1234567');
      await tool('read_part_logged', { lines: [2], mark: 'zero' });
      expect(await markerLogged('zero')).toBe(true);
      expect(logged.join('')).not.toContain('1234567');
      const twoAnswers = verdict(texts(await tool('read_part', { i: 0 })) === '["AB123"]', texts(await tool('read_part', { i: 1 })) === '["4567"]');
      const errorThenAnswer = verdict((await tool('read_part_failing', { i: 0 })).error?.message === 'AB123', texts(await tool('read_part', { i: 1 })) === '["4567"]');
      await tool('read_part_logged', { lines: [0], mark: 'one' });
      const logThenAnswer = verdict(await markerLogged('one'), logged.includes('AB123\n'), texts(await tool('read_part', { i: 1 })) === '["4567"]');
      logged.length = 0;
      await tool('read_part_logged', { lines: [0, 1], mark: 'two' });
      const twoLogLines = verdict(await markerLogged('two'), logged.includes('AB123\n'), logged.includes('4567\n'));
      expect({ twoAnswers, errorThenAnswer, logThenAnswer, twoLogLines }).toEqual({ twoAnswers: CAUGHT, errorThenAnswer: CAUGHT, logThenAnswer: CAUGHT, twoLogLines: CAUGHT });
    } finally {
      spy.mockRestore();
      input.end();
      await done;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
