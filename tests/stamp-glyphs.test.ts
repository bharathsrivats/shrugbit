// A stamp means one thing (T42, 2026-11-12). Colour is never the only signal: every verdict stamp
// has a glyph drawn in CSS before its word, and the class decides the glyph, so the glyph is right by construction only if the class
// means one thing:
//   green + tick     = fine, stayed, on, yes, PASS                  (pill-ok, chip-ok)
//   amber + triangle = needs the person, or is waiting on them       (pill-warn)
//   red + octagon    = stopped, refused or failed                    (pill-bad, chip-no)
//   levels (private, check first, open, sensitive) are not verdicts: they use the share-* or plain styles, never red, no glyph.
// This changes colour classes only: no wording and nothing about what is blocked.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { page, levelClass } from '../src/ui/layout.js';

const dir = path.resolve('src/ui');
const src = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');
const count = (f: string, word: string) => (src(f).match(new RegExp(word, 'g')) ?? []).length;
const html = page({ title: 't', tab: 'start', body: '', nonce: 'n' });

describe('the glyphs', () => {
  it('a tick, a triangle and an octagon are drawn in CSS from the text colour, with no image and no request', () => {
    const rule = (sel: string) => html.split('\n').find(l => l.startsWith(sel)) ?? '';
    expect(rule('.pill-ok::before, .chip-ok::before { clip-path')).toContain('polygon(');
    expect(rule('.pill-warn::before { clip-path')).toContain('polygon(50% 4%, 100% 94%, 0 94%)');
    expect(rule('.pill-bad::before, .chip-no::before { clip-path')).toContain('polygon(30% 0, 70% 0, 100% 30%');
    const base = rule('.pill-ok::before, .pill-warn::before, .pill-bad::before, .chip-ok::before, .chip-no::before {');
    expect(base).toContain('background: currentColor');
    expect(base).toContain("content: ''");
    expect(html).not.toMatch(/::before[^}]*url\(/);
  });
  it('levels and plain stamps carry no glyph', () => {
    expect(html).not.toMatch(/\.share-(public|personal|private)[^{]*::before/);
    expect(html).not.toMatch(/\.pill-plain[^{]*::before/);
  });
  it('an area level is never red and never a verdict: private, check first and open', () => {
    expect(levelClass('locked')).toBe('share-private');
    expect(levelClass('careful')).toBe('share-public');
    expect(levelClass('open')).toBe('pill-plain');
    expect(levelClass('anything else')).toBe('pill-plain');
  });
});

describe('where the colours are used', () => {
  it('no posture or level is drawn with a verdict class anywhere in src/ui', () => {
    for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.ts'))) {
      expect(src(f), f).not.toMatch(/posture[^\n]{0,60}===\s*'locked'\s*\?\s*'pill-(bad|ok|warn)'/);
    }
  });
  it('"not yet", encryption "off", "not running" and "off unless you turn it on" are amber: they wait for the person', () => {
    expect(src('vault.ts')).toContain(`<span class="pill pill-warn">not yet</span>`);
    expect(src('vault.ts')).toContain(`<span class="pill pill-warn">off</span>`);
    expect(src('ask.ts')).toContain(`<span class="pill pill-warn">not running</span>`);
    expect(src('share.ts')).toContain(`<span class="pill pill-warn">off unless you turn it on</span>`);
  });
  it('"sensitive" and "private on a close call" are levels, not red', () => {
    expect(src('tags.ts')).toContain(`<span class="pill share-private">sensitive</span>`);
    expect(src('tags.ts')).toContain(`<span class="pill share-private">private on a close call</span>`);
    expect(src('tags.ts')).not.toMatch(/pill-bad">(sensitive|private on a close call)/);
  });
  it('a legend is a key to the sentence colours: no glyph inside it', () => {
    expect(html).toContain('.legend .pill::before { content: none; }');
    expect(html.indexOf('.legend .pill::before')).toBeGreaterThan(html.indexOf('.pill-bad::before, .chip-no::before { clip-path'));
  });
  it('"avoid" and "more" are the person\'s own instruction about a topic: plain, no glyph, not red, not green', () => {
    expect(src('me.ts')).toContain(`<span class="pill pill-plain">avoid</span>`);
    expect(src('me.ts')).toContain(`<span class="pill pill-plain adv">more</span>`);
  });
  it('"unusual requests" is an alarm that needs the person (it is never a gate): amber in both places, and so is the line under it', () => {
    expect(count('share.ts', 'pill pill-warn" title="\\$\\{esc\\(describeWatch\\(v\\.watch\\[g\\.id\\]\\)\\)\\}">unusual requests')).toBe(2);
    expect(src('share.ts')).not.toMatch(/pill-bad"[^>]*>unusual requests/);
    expect(src('share.ts')).toContain('<div class="warn" style="font-size: var(--t-12);margin-top:0.2rem">');
    expect(html).toContain('.warn { color: var(--warn); }');
  });
  it('a locked area an app reached for and was refused stays red with the octagon', () => {
    expect(src('share.ts')).toContain('<span class="pill pill-bad" title="Cannot be asked for. Nothing was put to you.">');
  });
  it('an app\'s ask that waits for the person is amber, on the Apps log and Start\'s live strip, never green "Allowed" (2026-11-21)', () => {
    expect(src('share.ts')).toContain('${w.waiting ? `<span class="pill pill-warn">${esc(w.result)}</span>`');
    expect(src('live-strip.ts')).toContain(`var out = e.waiting ? '<span class="pill pill-warn">' + t(e.result) + '</span>'`);
  });
  it('the Check page: PASS green, ATTENTION amber, FAIL red', () => {
    expect(src('check.ts')).toContain(`{ PASS: 'pill-ok', ATTENTION: 'pill-warn', FAIL: 'pill-bad' }`);
  });
  it('a failed requirement shows its glyph once: the typed cross is gone from the wishlist', () => {
    expect(src('wishlist.ts')).not.toContain('✗');
  });

  // Every place that can draw a red or amber stamp, pinned: adding one is a decision with a reason, not a copy-paste.
  // ask.ts: a passage of secret sentences carries the same red 'secret: never shared' stamp as on the Me page (a refusal, so red with the octagon).
  // ask.ts also: an answer Shrugbit could not check against the notes carries an amber 'not checked' stamp (audit 2026-11-19, ASK fixes: a caution the person reads, not a refusal, so amber).
  // guard.ts: the enumeration alarm's card "Asked the same thing with many numbers" carries the same amber stamp as "Looks like guessing" beside it (a hold the person can clear, so amber).
  // share.ts and live-strip.ts: an app's ask that only waits for the person (more notes, a proof, something to remember) carries an amber 'Waiting for you' stamp on the Apps log and Start's live strip (review 2026-11-21: it read green 'Allowed', and an ask that waits is not allowed).
  // import.ts: the import result screen (2026-11-21, ledger Q2) shows the lines held as secrets with the same red 'locked' stamp the Me page uses (a refusal, so red with the octagon).
  // chest.ts: the Iron Chest check on a new item (2026-11-22, ledger Q9) shows 'Not stopped' in red when one of its four forms was not stopped: a failure the person must read, so red.
  // share.ts: the refusal rehearsal on connect (ledger R1) shows 'It got this' in red if an app's own grant let the tried line through: a failure, so red (a refusal is green there, as it is the protection working).
  // vault.ts: while encryption is being turned on or off (3865a04), the Encryption heading reads 'changing' in amber, as 'off' beside it does (the files are not yet in their new state: a caution, not a refusal).
  // vault.ts: a vault record that is missing or failed its check (44a5ab6, 2026-11-28) reads 'damaged, locked' in amber, where it read 'on' or 'off' before (the person must act: never green).
  // (file: [pill-bad, chip-no, pill-warn]); layout.ts holds the rules themselves.
  const PINNED: Record<string, [number, number, number]> = {
    'ask.ts': [1, 0, 2], 'check.ts': [2, 0, 1], 'chest.ts': [1, 0, 0], 'guard.ts': [0, 0, 2], 'import.ts': [1, 0, 0], 'me.ts': [1, 0, 0], 'note.ts': [1, 0, 0], 'phone.ts': [3, 0, 1], 'profile.ts': [0, 1, 0],
    'live-strip.ts': [0, 0, 1], 'recall.ts': [1, 0, 0], 'share.ts': [4, 0, 5], 'vault.ts': [0, 0, 4], 'welcome.ts': [1, 0, 0], 'wishlist.ts': [1, 1, 0],
  };
  it('the red and amber stamps are exactly the pinned ones, file by file', () => {
    const seen: Record<string, [number, number, number]> = {};
    for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.ts') && x !== 'layout.ts')) {
      const t: [number, number, number] = [count(f, 'pill-bad'), count(f, 'chip-no'), count(f, 'pill-warn')];
      if (t.some(Boolean)) seen[f] = t;
    }
    expect(seen).toEqual(PINNED);
  });
});
