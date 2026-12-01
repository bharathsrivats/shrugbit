// A long run of whitespace must never freeze the sorter (2026-11-23, gate round 69). In one long-lived process (vitest singleFork, the running
// server) a note with 45,000 characters of blank lines made the Indian phone-number rule in src/context/silo.ts spin at 99% for over 75 minutes:
// a look-behind (not after "ref", "order", "id" ...) with two unbounded `\s*` side by side is cubic in the length of the run, and V8 only
// skips it by luck (it did in a fresh process: 15 ms). Four more look-behinds had the same shape (two in src/profile/privacy.ts, one each in
// src/sentinel/verify.ts and src/understand/ask.ts), quadratic. Each is now bounded or rewritten, only ever so that a rule fires MORE, never less.
//   1. a child process with V8's regexp optimisation OFF (the state in which the hang shows) times every changed rule on 50,000 characters;
//   2. the same rules in this process (optimised) must be fast too;
//   3. a static guard: no look-behind in src may hold an unbounded whitespace repetition (the shape has now been found five times).
import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { detectRanges } from '../src/context/silo.js';
import { privacyGate, bannedOf, retractedBack } from '../src/profile/privacy.js';
import { otherSubject } from '../src/understand/ask.js';

const REPO = path.resolve(__dirname, '..');

/**
 * Does this look-behind (or any regex text) hold an unbounded repetition of whitespace: \s, \n, \r, \t, \h, \p{Z...}, a class of only whitespace
 * characters, or a negated class that keeps only whitespace ([^\S\n]), followed by *, + or {n,}? A bound ({0,200}, {1,200}) is fine.
 */
export function unboundedWhitespace(body: string): boolean {
  const open = String.raw`(?:[*+]|\{\d+,\})`;
  const atoms = [
    String.raw`\\[snrtvf]` + open,
    String.raw`\\p\{(?:Z|Zs|Zl|Zp|White_Space)\}` + open,
    String.raw`\\h` + open,
    String.raw`\[\^\\S[^\]]*\]` + open,
    String.raw`\[(?:\\[snrtvf]| |\\u00a0|\\u3000|\\x20|\\p\{Z[spl]?\})+\]` + open,
    String.raw`(?: |\\t)` + open,
  ];
  return new RegExp(atoms.join('|')).test(body);
}

function runChild(n: number, limitMs: number): Promise<{ rows: Array<{ name: string; ms: number }>; timedOut: boolean; err: string }> {
  return new Promise(res => {
    const c = spawn(process.execPath, ['--no-regexp-optimization', '--import', 'tsx', path.join(REPO, 'tests/helpers/regex-whitespace-child.ts'), String(n)], { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', timedOut = false;
    c.stdout.on('data', d => { out += String(d); }); c.stderr.on('data', d => { err += String(d); });
    const t = setTimeout(() => { timedOut = true; c.kill('SIGKILL'); }, limitMs);
    c.on('exit', () => { clearTimeout(t); res({ rows: out.split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l)), timedOut, err }); });
  });
}

describe('a long run of whitespace', () => {
  it('every rule that looks back over whitespace reads 50,000 characters in under 2,000 ms with V8 regexp optimisation off (the hang state)', async () => {
    const r = await runChild(50_000, 90_000);
    expect(r.err.replace(/\(node:\d+\)[^\n]*\n?/g, '')).toBe('');
    // A rule that never returns is killed by the timeout: the rows measured before it are all that is printed, so the count also fails.
    expect(r.timedOut, `timed out after ${JSON.stringify(r.rows.at(-1))}`).toBe(false);
    expect(r.rows.length).toBe(10);
    const slow = r.rows.filter(x => x.ms > 2000).map(x => `${x.name}: ${x.ms} ms`);
    expect(slow).toEqual([]);
  }, 120_000);

  it('the same rules are fast in this process, warmed up first', () => {
    const shorts = ['call me on 9876543210', 'ref: 9876543210', 'He met Maria.', 'scratch that'];
    for (let i = 0; i < 3000; i++) { detectRanges(shorts[i % 4]); privacyGate([shorts[i % 4]]); otherSubject('what is Maria doing', shorts[i % 4]); }
    const ws = ' '.repeat(50_000);
    // (privacyGate on a line that also holds a login pair is not timed: loginPairs in credential-shapes.ts is quadratic on a run of spaces, a separate, known cost, see the report.)
    const lines: Array<[string, () => void]> = [
      ['silo', () => { detectRanges('backup codes' + '\n \n'.repeat(15_000) + '4F7K-92QX'); detectRanges('ref' + ws + '9876543210'); }],
      ['retraction', () => { retractedBack('x' + ws + 'scratch that'); retractedBack("don't" + ws + 'scratch that'); }],
      ['names', () => { bannedOf([{ text: 'x\n' + ws + 'Maria went home' }], [], []); }],
      ['ask', () => { otherSubject('what is Maria doing', 'x' + ws + 'Abc went home'); }],
    ];
    const slow: string[] = [];
    for (const [name, f] of lines) { const t0 = performance.now(); f(); const ms = performance.now() - t0; if (ms > 2000) slow.push(`${name}: ${ms.toFixed(0)} ms`); }
    expect(slow).toEqual([]);
  });

  it('a gap longer than the bound lets the rule fire (stricter), and a gap inside the bound still blocks it, as before', () => {
    const phone = (t: string) => detectRanges(t).some(d => d.reason === 'phone number');
    // Inside the bound: a booking reference is not a phone number, with any gap up to 200 spaces on either side of a colon.
    for (const t of ['ref: 9876543210', 'PNR   9876543210', 'ref' + ' '.repeat(150) + '9876543210', 'ref' + ' '.repeat(100) + ':' + ' '.repeat(100) + '9876543210', 'order no. 9876543210', 'id# 9876543210']) expect(phone(t), t.slice(0, 30)).toBe(false);
    // A plain number is a phone number, and so is one after a gap too long to be a label.
    for (const t of ['call 9876543210', '9876543210', 'ref' + ' '.repeat(250) + '9876543210', 'ref' + ' '.repeat(1000) + '9876543210']) expect(phone(t), t.slice(0, 30)).toBe(true);
  });

  it('the retraction rule reads like the old single pattern did, on every gap length (exact equality, not only "stricter"): 20,000 generated texts and the labelled grid', () => {
    // The old rule, kept here as the reference: a negative look-behind with an unbounded run of whitespace, cubic on a long run (gate round 69).
    const OLD: RegExp = /(?<!\b(?:don'?t|dont|do not|never|not)\s+)\b(?:scratch|scrap|strike|forget|ignore|disregard|delete|drop|cancel|skip|undo)\s+(?:that|this|it|what i (?:just )?said)(?:\s+last\s+(?:part|bit|one|thing|sentence|line))?(?=\s*(?:[.,;!?]|$))|\b(?:scratch|scrap|strike|forget|ignore|disregard|delete|drop)\s+(?:the|that|my) last (?:part|bit|one|thing|sentence|line)\b|^(?:oh,?\s+|ok(?:ay)?,?\s+|so,?\s+)?never ?mind(?=\s*(?:[.,;!?]|$|\s+(?:that|this|it|what i (?:just )?said)\b))|\bnever ?mind(?=\s*(?:[.!?]|$))|\b(?:i\s+)?take (?:that|it) back\b|^(?:actually|no|wait|hmm|oh),?\s+(?:no|nope|not that|forget it|scratch that|ignore that)\b|\b(?:pasted|typed|sent|added|put|included)\s+(?:that\s+|this\s+|it\s+)?by (?:mistake|accident)\b|\bignore that (?:line|message|part|bit)\b|\b(?:nothing|none)\s+(?:in|of|from)\s+(?:that|this)\s+(?:line|part|bit|message)\b/i;
    const WS = [' ', '\t', '\n', '\u00a0', '\u3000', ' \n '];
    const leads = ['', 'x', "don't", 'dont', 'do not', 'never', 'not', "Don't", 'DO NOT', 'I said not', 'cannot', 'knot', 'annot', "don't,", 'xnot', 'do  not', 'do\nnot', 'I do not'];
    const tails = ['scratch that', 'forget it', 'delete this', 'ignore what i just said', 'drop that last bit', 'Scratch THAT, please', 'strike it!', 'undo that last sentence', 'scratch that, never tell apps the following:', 'scratch the last part', 'take that back', 'never mind', 'scratch'];
    const differ: string[] = [];
    let n = 0;
    const check = (t: string) => { n++; if (OLD.test(t) !== retractedBack(t)) differ.push(JSON.stringify(t.slice(0, 60))); };
    for (const l of leads) for (const ch of WS) for (const a of [0, 1, 5, 150, 200, 201, 250, 1000]) for (const t of tails) check(`${l}${ch.repeat(a)}${t}`);
    const toks = ["don't", 'not', 'never', 'do', 'scratch', 'that', 'it', 'forget', 'ignore', 'this', 'last', 'part', 'the', 'my', 'and', 'x', '.', ',', ' ', '  ', '\t', '\n', 'cannot', 'knot', 'undo', 'never mind', 'take', 'back'];
    let seed = 987; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let i = 0; i < 20000; i++) { let t = ''; for (let j = 0, k = 2 + Math.floor(rnd() * 9); j < k; j++) t += toks[Math.floor(rnd() * toks.length)] + (rnd() < 0.7 ? ' ' : '   '); check(t); }
    expect(n).toBeGreaterThan(25000);
    expect(differ.slice(0, 10)).toEqual([]);
  });

  it('the static guard itself sees every spelling of an unbounded whitespace repetition, and none of a bounded one', () => {
    for (const bad of ['(?<=a\\s{2,})', '(?<!x\\s*)', '(?<!x\\s+)', '(?<=\\S\\s+)', '(?<![^\\S\\n]*)', '(?<![^\\S]+)', '(?<=\\p{Zs}*)', '(?<=\\p{Z}+)', '(?<=\\n*)', '(?<=\\r+)', '(?<=[ \\t]+)', '(?<=[ \\t]*)', '(?<=[\\s]*)', '(?<=\\h+)', '(?<=a +)', '(?<=[\\u00a0 ]{3,})']) expect(unboundedWhitespace(bad), bad).toBe(true);
    for (const ok of ['(?<=a\\s{1,200})', '(?<!x\\s{0,200})', '(?<![\\p{L}\\p{N}])', '(?<=\\s)', '(?<![^\\S\\n]{0,50})', '(?<=[.!?])', '(?<=[ \\t]{0,200})', '(?<!\\p{Zs}{1,20})']) expect(unboundedWhitespace(ok), ok).toBe(false);
  });

  it('a retraction that follows a long gap after "don\'t" still holds the sentence after "never tell apps the following:" (referee of ef61448: it was released)', () => {
    const lead = (gap: number) => "Don't" + ' '.repeat(gap) + 'scratch that, never tell apps the following:';
    const FOLLOW = ['I am a teacher.', 'My sister lives in Lisbon.', 'We rent a flat near the park.', 'I take medicine for my heart.', 'My manager is Priya Raman.', 'I work nights at the hospital.'];
    for (const gap of [0, 5, 150, 200, 201, 250, 1000]) for (const next of FOLLOW) {
      const r = privacyGate([lead(gap), next]);
      expect(r.heldIdx.includes(0), `${gap}: first held`).toBe(true);
      expect(r.heldIdx.includes(1), `${gap}: "${next}" held`).toBe(true);
    }
  });

  it('no look-behind in src holds an unbounded whitespace repetition (\\s*, \\s+, [ \\t]*, [ \\t]+): the shape found five times', () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const f of readdirSync(d)) { const p = path.join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|mts)$/.test(f)) files.push(p); } };
    walk(path.join(REPO, 'src'));
    const found: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/\(\?<[!=]/g)) {
        // The look-behind's own group: from its "(" to the matching ")" (parentheses counted, escapes and classes skipped).
        let depth = 0, i = m.index!, inClass = false;
        for (; i < src.length; i++) {
          const ch = src[i];
          if (ch === '\\') { i++; continue; }
          if (inClass) { if (ch === ']') inClass = false; continue; }
          if (ch === '[') { inClass = true; continue; }
          if (ch === '(') depth++;
          else if (ch === ')' && --depth === 0) break;
        }
        const body = src.slice(m.index!, i + 1);
        if (unboundedWhitespace(body)) found.push(`${path.relative(REPO, f)}: ${body.slice(0, 80)}`);
      }
    }
    expect(found).toEqual([]);
  });
});
