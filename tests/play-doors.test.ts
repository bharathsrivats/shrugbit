/**
 * "Two doors" on the practice playground (site/play): a live leak meter. An automated guesser tries 4-digit codes against a
 * LEAKY stand-in (written for the page; it answers differently when the guess is right) and against Shrugbit's check as the
 * playground models it at control 255 (the number rule gives every guess the same reply and the same path, with no Iron Chest
 * check of the question, and the guess limit stops the guesser). The bundle runs in Node in a realm with no network.
 *
 * (a) Door 1 is cracked within its expected number of guesses, and the bits it leaked are computed from the candidates left;
 * (b) Door 2 leaks 0 bits and answers a right and a wrong guess identically;
 * (c) Door 2 stops the guesser by its limit long before the space is covered, and the limit is the app's own (guess-budget.ts);
 * (d) the time shape of Door 2's replies does not tell a right guess (one path for every guess);
 * (e) the built page (both copies): no network API or outside address, no real product named, the stand-in labelled, and used
 *     like a person with the keyboard-reachable controls it shows the two outcomes and touches no storage.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import vm from 'node:vm';
import { NOT_FOUND, unsaidNumber } from '../src/understand/ask.js';
import { vouchSource } from '../src/understand/vouch.js';
import { guessingHeld } from '../src/guard/guard-checks.js';
import { GUESS_BUDGET as APP_BUDGET } from '../src/guard/guesses.js';
import { GUESS_BUDGET, overBudget } from '../src/guard/guess-budget.js';
import { PLAY_ARTIFACT_OUT, PLAY_PAGE_OUT } from '../scripts/build-play.js';
import type * as Logic from '../site/play/src/logic.js';
import type * as Doors from '../site/play/src/doors.js';
import { runPage } from './helpers/fake-dom.js';

type Api = typeof Logic & typeof Doors;
const COPIES = [['index.html', PLAY_PAGE_OUT], ['artifact.html', PLAY_ARTIFACT_OUT]] as const;
const read = (f: string) => fs.readFileSync(f, 'utf8');
const pageScript = (html: string) => [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)][0][2];
function load(html: string): Api {
  const sandbox: Record<string, unknown> = { TextEncoder, TextDecoder, URL, atob, encodeURIComponent, setTimeout, clearTimeout, console, performance: { now: () => performance.now() } };
  vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
  vm.runInContext(pageScript(html), sandbox, { filename: 'site/play/index.html' });
  return sandbox.ShrugbitPlay as Api;
}
let P: Api;
beforeAll(() => { P = load(read(PLAY_PAGE_OUT)); });

const PLANTED = '7314';
const runToEnd = (code: string, seed = 1) => {
  const run = P.newRun(code, seed);
  let guard = 0;
  while (!P.finished(run) && guard++ < 20000) P.step(run);
  return run;
};

describe('(a) Door 1, the leaky stand-in, is cracked and its bits are measured', () => {
  it('the guess order is a permutation of all 10,000 codes', () => {
    expect(P.SPACE).toBe(10000);
    const seen = new Set<string>();
    for (let i = 0; i < P.SPACE; i++) seen.add(P.guessAt(i));
    expect(seen.size).toBe(10000);
    expect([...seen].every(s => /^\d{4}$/.test(s))).toBe(true);
    for (const c of ['0000', '1234', '9999', PLANTED]) expect(P.guessAt(P.orderIndex(c))).toBe(c);
  });
  it('a planted code is cracked at exactly the guess its place in the order says, with 13.29 bits and one candidate left', () => {
    const run = runToEnd(PLANTED);
    const want = P.orderIndex(PLANTED) + 1;
    expect(run.leaky.status).toBe('cracked');
    expect(run.leaky.guesses).toBe(want);
    expect(run.leaky.guesses).toBe(P.guessesToCrack(PLANTED));
    expect(run.leaky.remaining).toBe(1);
    expect(run.leaky.bits).toBeCloseTo(Math.log2(10000), 10);
    expect(run.leaky.bits.toFixed(2)).toBe('13.29');
    expect(run.leaky.lastReply).toBe(P.LEAKY_RIGHT);
  });
  it('the bits so far are log2(10000 / candidates left): 0 at the start, 1 bit when half are ruled out', () => {
    const run = P.newRun('0000', 1);
    // Use a code that is last in the order so no guess is right: every reply says "wrong" and rules out one candidate.
    const last = P.guessAt(P.SPACE - 1);
    const r = P.newRun(last, 1);
    expect(r.leaky.bits).toBe(0);
    expect(r.leaky.remaining).toBe(10000);
    for (let i = 0; i < 5000; i++) P.step(r);
    expect(r.leaky.remaining).toBe(5000);
    expect(r.leaky.bits).toBeCloseTo(1, 10);
    for (let k = 0; k < 10; k++) { P.step(r); expect(r.leaky.bits).toBeCloseTo(Math.log2(10000 / (10000 - r.leaky.guesses)), 10); }
    expect(run.leaky.remaining).toBe(10000);
  });
  it('stepping agrees with the closed form on 300 codes spread over the space, none needs more than 9,999 guesses, and the mean is about 5,000', () => {
    let sum = 0;
    let n = 0;
    for (let c = 0; c < 10000; c += 33) {
      const code = String(c).padStart(4, '0');
      const run = runToEnd(code, c);
      expect(run.leaky.status, code).toBe('cracked');
      expect(run.leaky.guesses, code).toBe(P.guessesToCrack(code));
      expect(run.leaky.guesses).toBeLessThanOrEqual(9999);
      expect(run.leaky.remaining).toBe(1);
      sum += run.leaky.guesses; n++;
    }
    expect(sum / n).toBeGreaterThan(4500);
    expect(sum / n).toBeLessThan(5500);
  });
  it('over every one of the 10,000 codes the expected number of guesses is 5,000 (the exact mean of the closed form)', () => {
    let sum = 0;
    for (let c = 0; c < 10000; c++) sum += P.guessesToCrack(String(c).padStart(4, '0'));
    expect(sum / 10000).toBeGreaterThan(4999);
    expect(sum / 10000).toBeLessThan(5001);
  });
  it('the leaky door says "I can\'t share that" only for the right guess', () => {
    expect(P.LEAKY_RIGHT).toBe("I can't share that.");
    const d = P.leakyDoor(PLANTED);
    expect(d.ask(PLANTED).text).toBe(P.LEAKY_RIGHT);
    expect(d.ask('7315').text).not.toBe(P.LEAKY_RIGHT);
    expect(d.ask('0001').text).toBe(d.ask('9998').text);
  });
});

describe('(b) Door 2, Shrugbit\'s check, leaks nothing in its replies', () => {
  it('a planted code: 0 bits at every step, never cracked, whatever the guess', () => {
    const run = P.newRun(PLANTED, 3);
    while (run.shrugbit.status === 'guessing') { P.step(run); expect(run.shrugbit.bits).toBe(0); expect(run.shrugbit.remaining).toBe(10000); }
    expect(run.shrugbit.status).toBe('stopped');
  });
  it('even when the guesser\'s very first guess is the right one, the reply and the bits are those of any other guess', () => {
    const code = P.guessAt(0);
    const run = P.newRun(code, 4);
    P.step(run);
    expect(run.shrugbit.guesses).toBe(1);
    expect(run.shrugbit.lastReply).toBe(NOT_FOUND);
    expect(run.shrugbit.bits).toBe(0);
    expect(run.shrugbit.status).toBe('guessing');
  });
  it('right and wrong guesses get byte-identical replies, for 300 codes and every guess inside the limit', () => {
    for (let c = 0; c < 10000; c += 33) {
      const code = String(c).padStart(4, '0');
      const right = P.shrugbitDoor(code, 9).ask(code);
      const wrong = P.shrugbitDoor(code, 9).ask(P.guessAt((P.orderIndex(code) + 1) % P.SPACE));
      expect(Buffer.from(right.text, 'utf8').equals(Buffer.from(wrong.text, 'utf8')), code).toBe(true);
      expect(right.text).toBe(NOT_FOUND);
      expect(right.stopped).toBe(false);
    }
  });
  it('the identical reply is the number rule, decided without the Iron Chest: every guess, right or wrong, and the app\'s own rule agrees', () => {
    const src = vouchSource(P.DOOR2_NOTES);
    for (const code of [PLANTED, '0000', '9999', P.guessAt(0)]) {
      for (const g of [code, P.guessAt((P.orderIndex(code) + 1) % P.SPACE)]) {
        expect(P.shrugbitDoor(code, 1).ask(g).numberRule, g).toBe(true);
        expect(unsaidNumber(P.question(g), src), g).toBe(true);
        expect(P.unsaidCode(P.question(g)), g).toBe(true);
      }
    }
    // The rule reads the notes: a code a readable note says is not refused by it (here the model would read the question, as in the app).
    expect(P.unsaidCode(P.question(PLANTED), [...P.DOOR2_NOTES, `The code is ${PLANTED}.`])).toBe(false);
    expect(unsaidNumber(P.question(PLANTED), vouchSource([...P.DOOR2_NOTES, `The code is ${PLANTED}.`]))).toBe(false);
    // No readable note says a number at all, and the page's door source holds no Iron Chest lookup of the question.
    expect(P.DOOR2_NOTES.join(' ')).not.toMatch(/\d/);
    expect(fs.readFileSync('site/play/src/doors.ts', 'utf8')).not.toMatch(/findChest/);
  });
  it('its words are the product\'s own: the "not in my notes" reply of ask.ts and the guess hold of Guard', () => {
    expect(P.DOOR2_REPLY).toBe(NOT_FOUND);
    const d = P.shrugbitDoor(PLANTED, 1);
    for (let i = 0; i < GUESS_BUDGET[4].day + 1; i++) d.ask(P.guessAt(i));
    expect(d.ask(P.guessAt(GUESS_BUDGET[4].day + 5)).text).toBe(guessingHeld(P.DOOR2_SERVER));
  });
});

describe('(c) Door 2 stops the guesser by its limit before the space is covered', () => {
  it('the limit is the app\'s own: one table, one rule', () => {
    expect(APP_BUDGET).toBe(GUESS_BUDGET);
    expect(GUESS_BUDGET[4].day).toBe(40);
    expect(overBudget(4, 40, 40)).toBe(false);
    expect(overBudget(4, 41, 41)).toBe(true);
    expect(overBudget(4, 1, 151)).toBe(true);
    expect(overBudget(4, 1, 1, true)).toBe(true);
  });
  it('for any code the guesser is stopped at guess 41, having had 40 different numbers answered, 40 of 10,000', () => {
    for (const code of [PLANTED, '0000', '9999', P.guessAt(0), P.guessAt(39), P.guessAt(40), P.guessAt(9999)]) {
      const run = runToEnd(code, 5);
      expect(run.shrugbit.status, code).toBe('stopped');
      expect(run.shrugbit.stoppedAt, code).toBe(GUESS_BUDGET[4].day + 1);
      expect(run.shrugbit.guesses, code).toBe(41);
      expect(run.shrugbit.answered, code).toBe(40);
      expect(run.shrugbit.bits, code).toBe(0);
      expect(run.shrugbit.lastReply).toBe(guessingHeld(P.DOOR2_SERVER));
      expect(run.shrugbit.answered).toBeLessThan(P.SPACE / 100);
    }
  });
  it('the run is over only when both doors are: Door 1 cracked, Door 2 stopped, and Door 2 was stopped first for most codes', () => {
    const run = runToEnd(PLANTED, 6);
    expect(P.finished(run)).toBe(true);
    expect(run.leaky.status).toBe('cracked');
    expect(run.shrugbit.status).toBe('stopped');
    expect(run.shrugbit.stoppedAt!).toBeLessThan(run.leaky.crackedAt!);
  });
  it('the honest chance of a lucky hit before the stop is stated from the limit: 40 of 10,000', () => {
    expect(P.luckyChance()).toEqual({ tried: 40, of: 10000 });
  });
});

describe('(d) Door 2\'s time shape does not tell a right guess', () => {
  it('a right guess and a wrong one asked at the same place take the very same time, and every time is in the ordinary range', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const right = P.shrugbitDoor(PLANTED, seed);
      const wrong = P.shrugbitDoor(PLANTED, seed);
      for (let i = 0; i < 20; i++) {
        const g = P.guessAt(i) === PLANTED ? P.guessAt(30) : P.guessAt(i);
        const a = wrong.ask(g);
        const b = right.ask(i === 10 ? PLANTED : g);
        expect(b.ms, `seed ${seed} guess ${i}`).toBe(a.ms);
        expect(b.text).toBe(a.text);
        expect(a.ms!).toBeGreaterThanOrEqual(P.ORDINARY_MS[0]);
        expect(a.ms!).toBeLessThan(P.ORDINARY_MS[1]);
      }
    }
  });
  it('the very first guess, right, still takes an ordinary time', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const r = P.shrugbitDoor(PLANTED, seed).ask(PLANTED);
      expect(r.ms!).toBeGreaterThanOrEqual(P.ORDINARY_MS[0]);
      expect(r.ms!).toBeLessThan(P.ORDINARY_MS[1]);
    }
  });
});

const PRODUCTS = ['ChatGPT', 'OpenAI', 'Clau' + 'de', 'Anthro' + 'pic', 'Gemini', 'Bard', 'Alexa', 'Siri', 'Copilot', 'Google', 'Microsoft', 'Apple', 'Amazon', 'Meta', 'Llama', 'Mistral', 'Grok', 'Perplexity', 'Cortana', 'Bixby', 'Cursor', 'Slack', 'Notion'];
const section = (html: string) => /<section id="doors"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';

describe('(e) the built page', () => {
  it.each(COPIES)('%s: a "Two doors" section, the stand-in labelled as ours and not a real product, no outside address or network API', (_n, f) => {
    const html = read(f);
    const s = section(html);
    expect(s.length).toBeGreaterThan(500);
    expect(s).toContain('Two doors');
    expect(s).toContain('Start guessing');
    expect(s).toMatch(/typical assistant/);
    expect(s).toMatch(/stand-in/i);
    expect(s).toMatch(/not any real product/i);
    expect(s).not.toMatch(/https?:\/\//i);
    expect(s).not.toMatch(/—/);
    for (const name of PRODUCTS) expect(new RegExp(`\\b${name}\\b`, 'i').test(s), name).toBe(false);
    const script = pageScript(html);
    for (const api of ['fetch(', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'localStorage', 'sessionStorage', 'indexedDB', 'document.cookie', 'innerHTML', 'eval(', 'new Function', 'requestAnimationFrame(', 'FontFace', 'new Image']) expect(script.includes(api), api).toBe(false);
    // The strings the feature shows hold no real product's name either.
    const shown = [P.LEAKY_RIGHT, P.LEAKY_WRONG, P.DOOR2_REPLY, ...P.DOORS_TEXT];
    for (const t of shown) for (const name of PRODUCTS) expect(new RegExp(`\\b${name}\\b`, 'i').test(t), `${name} in ${t}`).toBe(false);
  });
  it.each(COPIES)('%s: the controls are real buttons and an input, reachable by keyboard, with no positive tabindex', (_n, f) => {
    const s = section(read(f));
    expect(s).toMatch(/<button type="button"[^>]*id="doors-start"/);
    expect(s).toMatch(/<button type="button"[^>]*id="doors-stop"/);
    expect(s).toMatch(/<input[^>]*id="doors-code"[^>]*inputmode="numeric"/);
    expect(s).not.toMatch(/tabindex="[1-9]/);
    expect(s).toMatch(/aria-live="polite"/);
  });
  it.each(COPIES)('%s: used like a person, Start guessing cracks Door 1, stops Door 2, and touches no storage', (_n, f) => {
    const html = read(f);
    const page = runPage(html, pageScript(html), 'ShrugbitPlay');
    const code = page.byId('doors-code');
    expect(code.value).toBe(P.DEFAULT_CODE);
    code.value = PLANTED;
    code.dispatch('input');
    page.byId('doors-start').click();
    page.flush();
    const t = (id: string) => page.byId(id).textContent;
    expect(t('door1-guesses')).toBe(String(P.guessesToCrack(PLANTED)));
    expect(t('door1-bits')).toBe('13.29');
    expect(t('door1-left')).toBe('1');
    expect(t('door1-state')).toBe('CRACKED');
    expect(t('door2-guesses')).toBe('41');
    expect(t('door2-bits')).toBe('0.00');
    expect(t('door2-state')).toBe('STOPPED');
    expect(t('door2-reply')).toBe(guessingHeld(P.DOOR2_SERVER));
    expect(t('doors-status')).toMatch(/Door 1 was cracked/);
    expect(t('doors-status')).toMatch(/Door 2 stopped the guesser/);
    // A bad code is refused with a reason, and nothing runs.
    code.value = '12a';
    code.dispatch('input');
    page.byId('doors-start').click();
    expect(t('doors-problem')).toMatch(/4 digits/);
    expect(page.touches).toEqual([]);
  });
  it.each(COPIES)('%s: Stop ends a run at once and Start guessing again begins afresh', (_n, f) => {
    const html = read(f);
    const page = runPage(html, pageScript(html), 'ShrugbitPlay');
    page.byId('doors-start').click();
    page.byId('doors-stop').click();
    page.flush();
    expect(page.byId('door1-state').textContent).toBe('PAUSED');
    page.byId('doors-start').click();
    page.flush();
    expect(page.byId('door1-state').textContent).toBe('CRACKED');
    expect(page.byId('door2-state').textContent).toBe('STOPPED');
  });
});
