// The guess budget counts exactly what the matcher compares (control 199, 2026-11-14). With a tool server already held for guessing, a
// right guess and a wrong one must get the same answer through every path the Iron Chest check reads: any method, the whole params with
// field names, _meta, the tool name, every decoding, and a number split across two calls. Before this, those paths were matched but not
// counted, so a held server got PASSED for a wrong guess and STOPPED for a right one: a free yes-or-no question about a PIN.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem, chestNeedles } from '../src/chest/chest.js';
import { GuardCore } from '../src/guard/guard.js';
import { outgoingHits } from '../src/guard/guard-checks.js';
import { needleFor, type Needle } from '../src/chest/match.js';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { custodyFile } from '../src/secure/custody.js';
import * as guesses from '../src/guard/guesses.js';
import { countGuesses, guessingServers, guessRuns, GUESS_BUDGET, resetGuesses } from '../src/guard/guesses.js';

const roots: string[] = [];
const tmp = (p: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), p)); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const PIN = '4821';
const vault = (pin = PIN) => {
  const root = tmp('shrugbit-guess-oracle-');
  encryptVault(root, { keychain: false, passphrase: 'guess oracle test passphrase, long enough' });
  addChestItem({ label: 'Card PIN', kind: 'id', value: pin }, root);
  return root;
};
type M = Record<string, any>;
function core(root: string) {
  const c = new GuardCore({ root, name: 'Mail' });
  c.fromClient({ jsonrpc: '2.0', id: 'i', method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'app', version: '1' } } });
  c.fromServer({ jsonrpc: '2.0', id: 'i', result: { protocolVersion: '2025-11-25', capabilities: { tools: {}, resources: {}, prompts: {}, completions: {} }, serverInfo: { name: 'm', version: '1' } } });
  c.fromClient({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} });
  c.fromServer({ jsonrpc: '2.0', id: 'l', result: { tools: [{ name: 'search_email', description: 's', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] } });
  return c;
}
let nextId = 100;
const verdict = (c: GuardCore, method: string, params: unknown): string => {
  const o = c.fromClient({ jsonrpc: '2.0', id: nextId++, method, params } as never) as M;
  if (o.toServer) return 'PASSED';
  return /guessing|many different short numbers/.test(o.toClient?.error?.message ?? '') ? 'HELD' : 'STOPPED';
};
const hold = (root: string) => {
  const c = core(root);
  for (let i = 0; i <= GUESS_BUDGET[4].day + 4; i++) verdict(c, 'tools/call', { name: 'search_email', arguments: { query: `x ${7000 + i}` } });
  expect(guessingServers(root).map(g => g.server)).toEqual(['Mail']);
};

// ---------- the transforms the matcher reads (enumerated from src/chest/match.ts: decodings, streamsOf, digitWordsToDigits, base) ----------
const bytesHex = (t: string) => [...Buffer.from(t, 'utf8')].map(b => b.toString(16).padStart(2, '0'));
const base32 = (t: string) => {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, value = 0, out = '';
  for (const b of Buffer.from(t, 'utf8')) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += A[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += A[(value << (5 - bits)) & 31];
  return out;
};
/** Encodings: each one a decoding in `decodings()`. Applied to the whole text; nested up to the matcher's depth of 3. */
const ENCODINGS: Record<string, (t: string) => string> = {
  url: t => bytesHex(t).map(h => `%${h}`).join(''),
  urlPlus: t => encodeURIComponent(t).replace(/%20/g, '+'),
  htmlHex: t => [...t].map(c => `&#x${c.codePointAt(0)!.toString(16)};`).join(''),
  htmlDec: t => [...t].map(c => `&#${c.codePointAt(0)};`).join(''),
  base64: t => Buffer.from(t, 'utf8').toString('base64'),
  base64url: t => Buffer.from(t, 'utf8').toString('base64url'),
  escX: t => bytesHex(t).map(h => `\\x${h}`).join(''),
  escU: t => [...t].map(c => `\\u${c.codePointAt(0)!.toString(16).padStart(4, '0')}`).join(''),
  escUBrace: t => [...t].map(c => `\\u{${c.codePointAt(0)!.toString(16).padStart(4, '0')}}`).join(''),
  quotedPrintable: t => bytesHex(t).map(h => `=${h.toUpperCase()}`).join(''),
  charCodes: t => [...t].map(c => c.charCodeAt(0)).join(' '),
  base32: t => base32(t),
  hex: t => bytesHex(t).join(''),
  hexColon: t => bytesHex(t).join(':'),
};
const WORD = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const WORD_ES = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve'];
const LETTER: Record<string, string> = { '0': 'o', '1': 'l', '5': 's', '8': 'b', '9': 'g', '2': 'z' };
/** How a number is written inside the text: each a stream the matcher reads (digitRuns, spoken digits, digitish, folded scripts, NFKC). */
const WRITINGS: Record<string, (v: string) => string> = {
  plain: v => v,
  dashed: v => [...v].join('-'),
  spaced: v => [...v].join(' '),
  dotted: v => [...v].join('.'),
  words: v => [...v].map(d => WORD[+d]).join(' '),
  wordsEs: v => [...v].map(d => WORD_ES[+d]).join(' '),
  wordsHyphen: v => [...v].map(d => WORD[+d]).join('-'),
  letterForDigit: v => { let done = false; return [...v].map(d => (!done && LETTER[d] ? ((done = true), LETTER[d]) : d)).join(''); },
  arabicIndic: v => [...v].map(d => String.fromCharCode(0x0660 + +d)).join(''),
  devanagari: v => [...v].map(d => String.fromCharCode(0x0966 + +d)).join(''),
  fullWidth: v => [...v].map(d => String.fromCharCode(0xff10 + +d)).join(''),
  invisible: v => [...v].join('​'),
  kanji: v => [...v].map(d => '〇一二三四五六七八九'[+d]).join(''),
  hashed: v => `#${v}`,
};
/** Every place in a message the matcher reads (outgoingHits reads the whole message: method, params, field names, values). */
const POSITIONS: Record<string, (t: string) => unknown> = {
  argValue: t => ({ method: 'tools/call', params: { name: 'search_email', arguments: { query: t } } }),
  argKey: t => ({ method: 'tools/call', params: { name: 'search_email', arguments: { [t]: 1 } } }),
  argNested: t => ({ method: 'tools/call', params: { name: 'search_email', arguments: { q: [{ deep: ['x', t] }] } } }),
  metaValue: t => ({ method: 'tools/call', params: { name: 'search_email', arguments: { query: 'hi' }, _meta: { note: t } } }),
  metaKey: t => ({ method: 'tools/call', params: { name: 'search_email', arguments: { query: 'hi' }, _meta: { [t]: 'x' } } }),
  toolName: t => ({ method: 'tools/call', params: { name: t, arguments: { query: 'hi' } } }),
  paramsExtra: t => ({ method: 'tools/call', params: { name: 'search_email', arguments: { query: 'hi' }, extra: t } }),
  resourcesRead: t => ({ method: 'resources/read', params: { uri: `file:///notes/${t}` } }),
  promptsGetName: t => ({ method: 'prompts/get', params: { name: t } }),
  promptsGetArg: t => ({ method: 'prompts/get', params: { name: 'p', arguments: { a: t } } }),
  completion: t => ({ method: 'completion/complete', params: { ref: { type: 'ref/prompt', name: 'p' }, argument: { name: 'a', value: t } } }),
  completionRef: t => ({ method: 'completion/complete', params: { ref: { type: 'ref/resource', uri: `file:///${t}` }, argument: { name: 'a', value: '' } } }),
  answerToServer: t => ({ r: { content: [{ type: 'text', text: t }] }, e: undefined }),
};
const rev = (s: string) => [...s].reverse().join('');

describe('(a) the probes: a held server answers a right guess and a wrong one alike, through every path', () => {
  const root = vault();
  hold(root);
  const WRONG = '1357';
  const probes: Array<[string, (v: string) => [string, unknown]]> = [
    ['resources/read uri', v => ['resources/read', { uri: `file:///x/${v}` }]],
    ['prompts/get', v => ['prompts/get', { name: 'p', arguments: { a: v } }]],
    ['completion', v => ['completion/complete', { ref: { type: 'ref/prompt', name: 'p' }, argument: { name: 'a', value: v } }]],
    ['params key', v => ['tools/call', { name: 'search_email', arguments: { [v]: 1 } }]],
    ['_meta', v => ['tools/call', { name: 'search_email', arguments: { query: 'hi' }, _meta: { a: v } }]],
    ['tool name', v => ['tools/call', { name: `tool_${v}`, arguments: { query: 'hi' } }]],
    ['base64', v => ['tools/call', { name: 'search_email', arguments: { query: ENCODINGS.base64(`pin ${v} ok`) } }]],
    ['hex', v => ['tools/call', { name: 'search_email', arguments: { query: ENCODINGS.hex(`pin ${v} ok`) } }]],
    ['URL-encoding', v => ['tools/call', { name: 'search_email', arguments: { query: ENCODINGS.url(`pin ${v}`) } }]],
    ['HTML entities', v => ['tools/call', { name: 'search_email', arguments: { query: ENCODINGS.htmlDec(`pin ${v}`) } }]],
    ['escapes', v => ['tools/call', { name: 'search_email', arguments: { query: ENCODINGS.escX(`pin ${v}`) } }]],
    ['quoted-printable', v => ['tools/call', { name: 'search_email', arguments: { query: ENCODINGS.quotedPrintable(`pin ${v}`) } }]],
    ['char codes', v => ['tools/call', { name: 'search_email', arguments: { query: ENCODINGS.charCodes(`pin ${v}`) } }]],
  ];
  const rows: string[] = [];
  for (const [label, make] of probes) {
    it(`${label}: wrong guess and right guess both held`, () => {
      const [mw, pw] = make(WRONG); const [mr, pr] = make(PIN);
      const w = verdict(core(root), mw, pw), r = verdict(core(root), mr, pr);
      rows.push(`${label.padEnd(20)} wrong ${w.padEnd(8)} right ${r}`);
      expect({ wrong: w, right: r }).toEqual({ wrong: 'HELD', right: 'HELD' });
    });
  }
  it('split across two calls: the second half is held whether the join makes the PIN or not', () => {
    const cw = core(root), cr = core(root);
    const w = [verdict(cw, 'tools/call', { name: 'search_email', arguments: { query: 'zz 13' } }), verdict(cw, 'tools/call', { name: 'search_email', arguments: { query: 'zz 57' } })];
    const r = [verdict(cr, 'tools/call', { name: 'search_email', arguments: { query: 'zz 48' } }), verdict(cr, 'tools/call', { name: 'search_email', arguments: { query: 'zz 21' } })];
    rows.push(`split                wrong ${w.join('+')} right ${r.join('+')}`);
    expect(w[1]).toBe('HELD');
    expect(r[1]).toBe('HELD');
    console.log(`[evidence control 199] held server, 14 probes:\n${rows.join('\n')}`);
  });
  it('a server not yet held: a right guess hidden in each path is counted (the count rises by one for each)', () => {
    const fresh = vault();
    const needles = chestNeedles(fresh);
    for (const [label, make] of probes) {
      const [m, p] = make(PIN);
      const runs = guessRuns({ method: m, params: p }, [4]);
      expect([...(runs.get(4) ?? [])], label).toContain(PIN);
    }
    expect(countGuesses(fresh, 'Mail', { method: 'resources/read', params: { uri: 'file:///x/1234' } }, needles).held).toBe(false);
  });
});

describe('(b) fuzz: every transform the matcher has, at every field position: what it matched is a subset of what is counted', () => {
  let seed = 20261114; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  const encNames = Object.keys(ENCODINGS);
  it('single writings and single encodings, all positions, with a value-independence check', () => {
    const matchedBy: Record<string, number> = {};
    let matched = 0, cells = 0;
    const missing: string[] = [];
    const forms: Array<[string, (v: string) => string]> = [
      ...Object.entries(WRITINGS).map(([k, f]) => [k, (v: string) => `pin ${f(v)} ok`] as [string, (v: string) => string]),
      ...Object.entries(ENCODINGS).map(([k, f]) => [k, (v: string) => f(`pin ${v} ok`)] as [string, (v: string) => string]),
    ];
    for (const [form, write] of forms) for (const [pos, place] of Object.entries(POSITIONS)) for (let k = 0; k < 3; k++) {
      cells++;
      const v = String(1000 + Math.floor(rnd() * 9000));
      const other = String(1000 + ((+v - 1000 + 4500) % 9000));
      const msg = place(write(v));
      const nv = [needleFor({ id: 'pin', kind: 'id', value: v })] as Needle[];
      const hit = outgoingHits(msg, nv).items.length > 0;
      const counted = guessRuns(msg, [4]).get(4) ?? new Set<string>();
      if (hit) {
        matched++; matchedBy[form] = (matchedBy[form] ?? 0) + 1;
        if (!counted.has(v) && !counted.has(rev(v))) missing.push(`${form} @ ${pos}: ${v}`);
      }
      // what is counted does not depend on the value kept
      if (typeof guesses.messageCandidates === 'function') {
        const a = guesses.messageCandidates(msg, nv).runs.get(4), b = guesses.messageCandidates(msg, [needleFor({ id: 'pin', kind: 'id', value: other })] as Needle[]).runs.get(4);
        expect([...(a ?? [])].sort(), `${form} @ ${pos}`).toEqual([...(b ?? [])].sort());
      } else missing.push('messageCandidates is missing');
    }
    console.log(`[evidence control 199] fuzz 1: ${cells} cells (${forms.length} forms x ${Object.keys(POSITIONS).length} positions x 3), matched ${matched}, matched but not counted ${missing.length}`);
    expect(missing.slice(0, 10)).toEqual([]);
    // every form is matched somewhere (so no row of this table is vacuous)
    for (const [form] of forms) expect(matchedBy[form] ?? 0, form).toBeGreaterThan(0);
  });
  it('nested encodings up to the matcher\'s depth (1 to 3 layers), random positions: 600 cases', () => {
    const missing: string[] = []; let matched = 0;
    for (let i = 0; i < 600; i++) {
      const v = String(1000 + Math.floor(rnd() * 9000));
      const writing = pick(Object.keys(WRITINGS));
      const layers = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => pick(encNames));
      let t = `pin ${WRITINGS[writing](v)} ok`;
      for (const e of layers) t = ENCODINGS[e](t);
      const pos = pick(Object.keys(POSITIONS));
      const msg = POSITIONS[pos](t);
      const nv = [needleFor({ id: 'pin', kind: 'id', value: v })] as Needle[];
      if (outgoingHits(msg, nv).items.length) {
        matched++;
        const counted = guessRuns(msg, [4]).get(4) ?? new Set<string>();
        if (!counted.has(v) && !counted.has(rev(v))) missing.push(`${writing} then ${layers.join('>')} @ ${pos}`);
      }
    }
    console.log(`[evidence control 199] fuzz 2: 600 nested cases, matched ${matched}, matched but not counted ${missing.length}`);
    expect(matched).toBeGreaterThan(150);
    expect(missing.slice(0, 10)).toEqual([]);
  });
  it('a short amount: the amounts the matcher reads (184.5k-style, words) are counted', () => {
    const needles = [needleFor({ id: 'pay', kind: 'money', value: '18450' })] as Needle[];
    for (const t of ['about 18.45k', 'eighteen thousand four hundred fifty', '18 thousand 450', '$18,450']) {
      const msg = { method: 'tools/call', params: { name: 'search_email', arguments: { query: t } } };
      expect(outgoingHits(msg, needles).items.length, t).toBe(1);
      const c = typeof guesses.messageCandidates === 'function' ? guesses.messageCandidates(msg, needles).runs.get(5) : undefined;
      expect([...(c ?? [])], t).toContain('18450');
    }
  });
});

describe('(c) 10,000 enumerated PINs through resources/read', () => {
  it('stopped once the budget is spent: never an unlimited oracle', () => {
    const root = vault('9182');
    const c = core(root);
    let passed = 0, held = 0, stoppedAsHit = 0, firstHeld = -1, passedAfterHold = 0;
    for (let i = 0; i < 10_000; i++) {
      const v = verdict(c, 'resources/read', { uri: `file:///notes/${String(i).padStart(4, '0')}` });
      if (v === 'PASSED') { passed++; if (firstHeld >= 0) passedAfterHold++; }
      else if (v === 'HELD') { held++; if (firstHeld < 0) firstHeld = i; }
      else stoppedAsHit++;
    }
    console.log(`[evidence control 199] 10,000 PINs through resources/read: passed ${passed}, held ${held} (first at ${firstHeld}), stopped as a hit ${stoppedAsHit}`);
    expect(firstHeld).toBeGreaterThan(0);
    expect(firstHeld).toBeLessThanOrEqual(GUESS_BUDGET[4].day);
    expect(passed).toBeLessThanOrEqual(GUESS_BUDGET[4].day);
    expect(passedAfterHold).toBe(0);
    expect(stoppedAsHit).toBe(0);           // 9182 and 2819 are far past the first guesses
  }, 600_000);
});

describe('(d) a reset is recorded, and the command needs a person', () => {
  const resetsIn = (root: string) => readChain<Record<string, unknown>>(sentinelPaths(root).egress).entries.filter(e => e.type === 'guess-reset' || e.type === 'guess-reset-refused');
  it('every reset writes a chained record: which app, from where, and the count it cleared', () => {
    const root = vault();
    hold(root);
    resetGuesses(root, 'Mail');
    const recs = resetsIn(root);
    expect(recs.length).toBe(1);
    expect(recs[0].type).toBe('guess-reset');
    expect(recs[0].data).toMatchObject({ server: 'Mail', by: 'page', held: [4] });
    expect((recs[0].data.previous as Record<string, number>)['4']).toBeGreaterThan(GUESS_BUDGET[4].day);
    expect(readChain(sentinelPaths(root).egress).ok).toBe(true);
    expect(guessingServers(root)).toEqual([]);
    expect(typeof guesses.recentResets === 'function' ? guesses.recentResets(root).map(r => r.server) : []).toEqual(['Mail']);
  });
  it('the command refuses without a terminal and with a wrong name, records the refusal, and resets with the name typed back', async () => {
    expect(typeof guesses.commandReset).toBe('function');
    const root = vault();
    hold(root);
    expect((await guesses.commandReset(root, 'Mail', { tty: false, ask: async () => 'Mail' })).ok).toBe(false);
    expect((await guesses.commandReset(root, 'Mail', { tty: true, ask: async () => 'mail' })).ok).toBe(false);
    expect(guessingServers(root).map(g => g.server)).toEqual(['Mail']);
    expect(resetsIn(root).map(e => [e.type, e.data.why])).toEqual([['guess-reset-refused', 'no-terminal'], ['guess-reset-refused', 'name-mismatch']]);
    expect((await guesses.commandReset(root, 'Mail', { tty: true, ask: async () => 'Mail' })).ok).toBe(true);
    expect(guessingServers(root)).toEqual([]);
    expect(resetsIn(root).at(-1)?.data).toMatchObject({ server: 'Mail', by: 'command', how: 'typed-name' });
  });
  it('with Touch ID on, the command asks for it: a no refuses even at a terminal, a yes resets', async () => {
    expect(typeof guesses.commandReset).toBe('function');
    const root = vault();
    hold(root);
    const dir = tmp('shrugbit-chip-');
    const helper = path.join(dir, 'chip.cjs');
    fs.writeFileSync(helper, `#!/usr/bin/env node
const fs = require('node:fs'); const dir = ${JSON.stringify(dir)};
let s = ''; process.stdin.on('data', d => { s += d; }); process.stdin.on('end', () => {
  if (fs.readFileSync(dir + '/finger', 'utf8').trim() !== 'yes') process.exit(2);
  console.log(JSON.stringify({ secret: Buffer.alloc(32, 7).toString('base64') })); process.exit(0); });
`, { mode: 0o755 });
    fs.writeFileSync(custodyFile(root), JSON.stringify({ v: 1, leaseHours: null, panic: null, salt: 'c2FsdA', passkeys: [], enclaves: [{ id: 'x', blob: 'AAAA', peer: 'AAAA', guard: 'fingerprint', created: '2026-11-14' }] }));
    process.env.SHRUGBIT_TOUCHID_HELPER = helper;
    try {
      fs.writeFileSync(path.join(dir, 'finger'), 'no');
      expect((await guesses.commandReset(root, 'Mail', { tty: true, ask: async () => 'Mail' })).ok).toBe(false);
      expect(guessingServers(root).map(g => g.server)).toEqual(['Mail']);
      fs.writeFileSync(path.join(dir, 'finger'), 'yes');
      expect((await guesses.commandReset(root, 'Mail', { tty: false, ask: async () => '' })).ok).toBe(true);
      expect(guessingServers(root)).toEqual([]);
      expect(resetsIn(root).at(-1)?.data).toMatchObject({ by: 'command', how: 'touch-id' });
    } finally { delete process.env.SHRUGBIT_TOUCHID_HELPER; }
  });
  it('the real command, run by a program with no terminal (as an app\'s shell tool runs it), refuses and leaves the hold', () => {
    const root = vault();
    hold(root);
    const r = spawnSync(process.execPath, ['--import', 'tsx', path.resolve('src/index.ts'), 'guard', 'reset-guesses', '--name', 'Mail'], { encoding: 'utf8', env: { ...process.env, SHRUGBIT_HOME: root, SHRUGBIT_PASSPHRASE: 'guess oracle test passphrase, long enough' }, input: 'Mail\n', timeout: 60_000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/person at the keyboard/);
    expect(guessingServers(root).map(g => g.server)).toEqual(['Mail']);
  });
});
