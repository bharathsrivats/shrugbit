// The person's own size limit for one tool server (2026-10-27). Guard refuses an answer over 256 KB rather than check it
// (a decision of 2026-10-22; checking holds all traffic). The official filesystem server sends a file's text twice, so
// every file over about 128 KB was refused, with no way to change it short of turning Guard off. `--max-answer-kb <n>`
// (16 to 2048) is the person's setting for one server; the default is unchanged, and every answer is still checked whole.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { GuardCore } from '../src/guard/guard.js';
import { answerLimit, answerRefused, checkAnswer, MAX_CHECKED, type Rules } from '../src/guard/guard-checks.js';
import { parseGuardArgs } from '../src/guard/guard-args.js';

const roots: string[] = [];
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-limit-')); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

const base = ['node', 'shrugbit', 'guard'];
describe('--max-answer-kb, read in order', () => {
  it('takes a whole number of KB', () => {
    expect(parseGuardArgs([...base, '--name', 'Files', '--max-answer-kb', '512']).maxAnswerKb).toBe(512);
  });
  it('is unset by default, so the limit stays 256 KB', () => {
    const g = parseGuardArgs([...base, '--name', 'Files']);
    expect(g.maxAnswerKb).toBeUndefined();
    expect(answerLimit(g.maxAnswerKb)).toBe(MAX_CHECKED);
    expect(MAX_CHECKED).toBe(256 * 1024);
  });
  it('a value that is not a whole number keeps the default, and is reported, never read as another option', () => {
    for (const v of ['abc', '1.5', '-5', '', '--trust-destinations', '512kb']) {
      const g = parseGuardArgs([...base, '--max-answer-kb', v, '--name', 'Files']);
      expect(g.maxAnswerKb, v).toBeUndefined();
      expect(g.badMaxAnswerKb, v).toBe(v);
      expect(g.trustDestinations, v).toBe(false);
      expect(answerLimit(g.maxAnswerKb), v).toBe(MAX_CHECKED);
    }
  });
  it('a server named like it is only a name', () => {
    const g = parseGuardArgs([...base, '--name', '--max-answer-kb', '2048']);
    expect(g.name).toBe('--max-answer-kb');
    expect(g.maxAnswerKb).toBeUndefined();
  });
  it('is brought into range: 16 KB at least, 2 MB at most', () => {
    expect(answerLimit(1)).toBe(16 * 1024);
    expect(answerLimit(0)).toBe(16 * 1024);
    expect(answerLimit(99_999)).toBe(2048 * 1024);
    expect(answerLimit(1024)).toBe(1024 * 1024);
    // Not a whole number: the default, never a guess.
    for (const odd of [12.5, Number.NaN, Infinity, -1.5]) expect(answerLimit(odd), String(odd)).toBe(MAX_CHECKED);
  });
});

const rules = (maxChecked?: number): Rules => ({ needles: [], areas: [], allowMedia: false, ...(maxChecked ? { maxChecked } : {}) });
const answer = (n: number) => ({ content: [{ type: 'text', text: 'All quiet on the western front. '.repeat(Math.ceil(n / 32)).slice(0, n) }] });

describe('the limit in the check', () => {
  it('the default refuses 320 KB; a person\'s 512 checks it', () => {
    expect(checkAnswer(answer(320 * 1024), rules())).toEqual({ ok: false, why: 'too large' });
    const r = checkAnswer(answer(320 * 1024), rules(answerLimit(512)));
    expect(r.ok).toBe(true);
  });
  it('the line size counts against the person\'s limit too', () => {
    expect(checkAnswer(answer(10), rules(answerLimit(512)), 513 * 1024)).toEqual({ ok: false, why: 'too large' });
  });
  it('the refusal names the limit in force and the person\'s way to raise it', () => {
    expect(answerRefused('Files', 'too large')).toBe('The answer from Files was too large for Shrugbit Guard to check (over 256 KB), so it was not passed on. The person can raise this limit for Files with --max-answer-kb (up to 2048).');
    expect(answerRefused('Files', 'too large', answerLimit(512))).toContain('(over 512 KB)');
    expect(answerRefused('Files', 'too large', answerLimit(2048))).toBe('The answer from Files was too large for Shrugbit Guard to check (over 2048 KB), so it was not passed on.');
  });
});

describe('through Guard, for one server', () => {
  const TOOLS = { tools: [{ name: 'read_text_file', description: 'Reads a file.', inputSchema: { type: 'object' } }] };
  const read = (opts: { maxAnswerKb?: number }, bytes: number) => {
    const c = new GuardCore({ root: tmp(), name: 'Files', ...opts });
    c.fromClient({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} });
    c.fromServer({ jsonrpc: '2.0', id: 'l', result: TOOLS });
    c.fromClient({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_text_file', arguments: { path: '/Users/sam/big.txt' } } });
    const msg = { jsonrpc: '2.0', id: 1, result: answer(bytes) };
    return c.fromServer(msg, JSON.stringify(msg).length).toClient as { result?: { content: Array<{ text: string }> }; error?: { message: string } };
  };
  it('a 320 KB file is refused by default, with the way to raise the limit', () => {
    const r = read({}, 320 * 1024);
    expect(r.result).toBeUndefined();
    expect(r.error!.message).toMatch(/over 256 KB.*--max-answer-kb/s);
  });
  it('with --max-answer-kb 512 the same file arrives byte for byte', () => {
    const r = read({ maxAnswerKb: 512 }, 320 * 1024);
    expect(r.error).toBeUndefined();
    expect(r.result!.content[0].text).toBe(answer(320 * 1024).content[0].text);
  });
  it('the person\'s limit is a limit: 600 KB is refused at 512', () => {
    expect(read({ maxAnswerKb: 512 }, 600 * 1024).error!.message).toContain('over 512 KB');
  });
  it('the person may lower it as well: 20 KB is refused at 16', () => {
    expect(read({ maxAnswerKb: 16 }, 20 * 1024).error!.message).toContain('over 16 KB');
    expect(read({}, 20 * 1024).error).toBeUndefined();
  });
});

describe('the command', () => {
  it('`shrugbit guard` with no server shows the option in its usage line', () => {
    const r = spawnSync(process.execPath, ['--import', 'tsx', 'src/index.ts', 'guard', '--name', 'Files'], { env: { ...process.env, SHRUGBIT_HOME: tmp() }, encoding: 'utf8', timeout: 60_000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/--max-answer-kb <16 to 2048, default 256>/);
    expect(r.stderr).toMatch(/--allow-secrets-out/);
  }, 60_000);
});
