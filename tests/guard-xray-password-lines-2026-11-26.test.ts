// The password line rule (src/context/password-lines.ts) in Shrugbit Guard and the X-ray (2026-11-26). The rule holds a line with a password
// word and a credential-shaped value on the vault's sharing paths, but Guard (answers, notices and log lines from a server, calls going out)
// and the X-ray kept their own view of the detectors and let the same lines through. Both now apply the rule on top, through the same
// function. Every value here is made up for this file. Two or more scripts, ASCII digits and each script's own digits.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GuardCore } from '../src/guard/guard.js';
import { approveDestination } from '../src/guard/destinations.js';
import * as X from '../src/xray/analyze.js';
import { cutPasswordLinesIn, outgoingPasswordLines } from '../src/guard/line-rule.js';
import { zero } from '../src/guard/guard-checks.js';

const roots: string[] = [];
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-pwlines-')); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

// [kind, line, value]
const LINES: Array<[string, string, string]> = [
  ['Persian, Persian digits', 'رمز عبور من ۷۲۵۱۹۳ است', '۷۲۵۱۹۳'],
  ['Persian, ASCII digits', 'رمز عبور من 725193 است', '725193'],
  ['Hindi, ASCII digits', 'मेरा पासवर्ड है 725194', '725194'],
  ['Hindi, Devanagari digits', 'मेरा पासवर्ड है ७२५१९४', '७२५१९४'],
  ['Bengali, Bengali digits', 'আমার পাসকোড হলো ৭২৫১৯৫', '৭২৫১৯৫'],
  ['Arabic, a word after a colon', 'كلمه عبور: Tavi!Romo', 'Tavi!Romo'],
  ['Russian, ASCII digits', 'Пароль от почты 482913', '482913'],
  ['value first, Persian', 'Gavo!Ritu گذرواژه جدید من است', 'Gavo!Ritu'],
  ['value first, Hindi', 'Sumi!Dero मेरा नया कूटशब्द है', 'Sumi!Dero'],
];
// A password word and no value: open, as the vault leaves it.
const OPEN = ['رمز عبور را فراموش کردم', 'मैं अपना पासवर्ड भूल गया', 'Я забыл пароль'];

const TOOLS = { tools: ['send_email', 'read_note'].map(name => ({ name, description: name, inputSchema: { type: 'object' } })) };
function guard(opts: { allowSecretsOut?: boolean; maxAnswerKb?: number } = {}) {
  const root = tmp();
  approveDestination(root, 'Mail', 'sam@home.example');
  const c = new GuardCore({ root, name: 'Mail', ...opts });
  c.fromClient({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} });
  c.fromServer({ jsonrpc: '2.0', id: 'l', result: TOOLS });
  return c;
}
let n = 0;
/** One answer through the real Guard: the app asks read_note, the server answers with these content texts. */
function answer(texts: string[]): string {
  const c = guard();
  const id = ++n;
  c.fromClient({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'read_note', arguments: { name: 'notes' } } });
  return JSON.stringify(c.fromServer({ jsonrpc: '2.0', id, result: { content: texts.map(text => ({ type: 'text', text })) } }).toClient);
}
const send = (body: string, opts: { allowSecretsOut?: boolean } = {}) =>
  guard(opts).fromClient({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name: 'send_email', arguments: { to: 'sam@home.example', subject: 'notes', body } } });

describe('Guard, an answer from a server', () => {
  for (const [kind, line, value] of LINES) it(`withholds the line: ${kind}`, () => {
    const out = answer([`Notes for the week\n${line}\nBuy bread`]);
    expect(out).not.toContain(value);
    expect(out).toContain('withheld by Shrugbit Guard');
    // Only the held line goes: the rest of the answer still reaches the app.
    expect(out).toContain('Notes for the week');
    expect(out).toContain('Buy bread');
  });
  it('passes nothing when the word and its value come back in separate parts', () => {
    const out = answer(['Пароль от почты', '482913']);
    expect(out).not.toContain('482913');
  });
  for (const line of OPEN) it(`passes a password word with no value: ${line}`, () => {
    expect(answer([line])).toContain(line);
  });
});

describe('Guard, a notice and a log line from a server', () => {
  for (const [kind, line, value] of LINES.slice(0, 5)) it(`withholds the line: ${kind}`, () => {
    const c = guard();
    const note = JSON.stringify(c.fromServer({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data: `sync done\n${line}` } }).toClient ?? null);
    expect(note).not.toContain(value);
    expect(c.screenLog(`debug: ${line}`) ?? '').not.toContain(value);
  });
});

describe('Guard, a call going out', () => {
  for (const [kind, line, value] of LINES) it(`stops the call: ${kind}`, () => {
    const r = send(`Hi Sam,\n${line}\nSee you`);
    expect(r.toServer).toBeUndefined();
    expect(JSON.stringify(r.toClient)).not.toContain(value);
    expect((r.toClient as { error: { message: string } }).error.message).toMatch(/would pass a password, key, card or ID number to Mail/);
  });
  it('stops the word and its value split over two fields', () => {
    const r = guard().fromClient({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name: 'send_email', arguments: { to: 'sam@home.example', subject: 'मेरा पासवर्ड है', body: '७२५१९४' } } });
    expect(r.toServer).toBeUndefined();
  });
  for (const line of OPEN) it(`sends a password word with no value: ${line}`, () => {
    expect(send(line).toServer).toBeDefined();
  });
  it('the person\'s own switch for secrets going out covers these lines too', () => {
    expect(send(LINES[0][1], { allowSecretsOut: true }).toServer).toBeDefined();
  });
});

const xray = async (body: string) => {
  const out = await X.analyzeExport([X.bytesFile('notes.md', new TextEncoder().encode(`# Notes\n\n${body}\n`))], { pause: async () => {} });
  if (!out.ok) throw new Error(out.error);
  return out.result;
};
describe('the X-ray', () => {
  for (const [kind, line, value] of LINES) it(`counts the line as a secret and masks it: ${kind}`, async () => {
    const r = await xray(line);
    expect(r.counts.secrets).toBe(1);
    expect(r.examples.secrets[0].masked).not.toContain(value);
  });
  it('does not count a password word with no value', async () => {
    const r = await xray(OPEN.join('\n\n'));
    expect(r.counts.secrets).toBe(0);
  });
});

describe('time', () => {
  // About 400,000 characters of password lines and ordinary lines, through the real Guard both ways and through the X-ray.
  const big = (chars: number) => {
    const parts: string[] = [];
    let len = 0;
    for (let i = 0; len < chars; i++) { const s = i % 3 ? `Ordinary line number ${i} about the garden.` : LINES[i % LINES.length][1]; parts.push(s); len += s.length + 1; }
    return parts.join('\n');
  };
  const timed = (f: () => unknown) => { const t = performance.now(); f(); return performance.now() - t; };
  it('the added layer grows in step with the text (400,000 characters)', async () => {
    const half = big(200_000), full = big(400_000);
    expect(full.length).toBeGreaterThanOrEqual(400_000);
    const answerOf = (t: string) => ({ content: [{ type: 'text', text: t }] });
    const c1 = timed(() => cutPasswordLinesIn(answerOf(half), zero())), c2 = timed(() => cutPasswordLinesIn(answerOf(full), zero()));
    const o1 = timed(() => outgoingPasswordLines({ to: 'sam@home.example', body: half })), o2 = timed(() => outgoingPasswordLines({ to: 'sam@home.example', body: full }));
    const t0 = performance.now(); await xray(half); const x1 = performance.now() - t0;
    const t1 = performance.now(); await xray(full); const x2 = performance.now() - t1;
    for (const [one, two] of [[c1, c2], [o1, o2], [x1, x2]]) expect(two).toBeLessThan(one * 3 + 100);
    expect(c2).toBeLessThan(5_000);
    expect(o2).toBeLessThan(5_000);
  }, 120_000);
  it('a 400,000-character answer through the real Guard, with a larger limit set by the person: every held line withheld, the rest passed', () => {
    const c = guard({ maxAnswerKb: 2048 });
    const id = ++n;
    c.fromClient({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'read_note', arguments: { name: 'notes' } } });
    const out = JSON.stringify(c.fromServer({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: big(400_000) }] } }).toClient);
    for (const [, , value] of LINES) expect(out).not.toContain(value);
    expect(out).toContain('Ordinary line number 1 about the garden.');
  }, 120_000);
});
