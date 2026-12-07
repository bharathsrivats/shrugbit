// The regal layer is looks only. These hold what it promises: motion that cannot dim or hide what is read,
// nothing fetched, no blur and no CSS gradient, a bounded weight, the reduced-motion rule still last, and the sheets as approved.
import { describe, it, expect } from 'vitest';
import { REGAL_CSS, REGAL_ROOT, laurel } from '../src/ui/regal.js';
import { page } from '../src/ui/layout.js';
import { appsGlance } from '../src/ui/share.js';

const rules = REGAL_CSS.replace(/\/\*[\s\S]*?\*\//g, '');
const all = REGAL_ROOT + laurel(true, '') + rules;
const html = page({ title: 't', tab: 'start', body: '', nonce: 'n' });
const style = /<style>([\s\S]*?)<\/style>/.exec(html)![1];

describe('the regal layer', () => {
  it('every transition names only transform or opacity', () => {
    const bad = [...rules.matchAll(/transition:\s*([^;}]+)/g)].flatMap(m => m[1].split(/,(?![^(]*\))/).map(p => p.trim().split(/\s+/)[0])).filter(p => !['transform', 'opacity', 'none'].includes(p));
    expect(bad).toEqual([]);
  });
  it('every keyframe moves only transform or opacity', () => {
    const frames = [...rules.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})+)\s*\}/g)];
    expect(frames.length).toBeGreaterThan(0);
    for (const [, name, body] of frames) for (const m of body.matchAll(/\{([^{}]*)\}/g)) for (const d of m[1].split(';').filter(Boolean)) expect(['transform', 'opacity'], name).toContain(d.split(':')[0].trim());
  });
  it('nothing loops, nothing is blurred, nothing is a CSS gradient or a glow', () => {
    expect(rules).not.toMatch(/\binfinite\b|blur\(|backdrop-filter|will-change|gradient\(|text-shadow|--glow|background-clip:\s*text/);
    expect(rules).not.toMatch(/\.btn-primary[^}]*box-shadow/);
  });
  it('nothing lasts longer than 600 ms', () => {
    const ms = [...all.matchAll(/\b(\d+)ms\b/g)].map(m => Number(m[1]));
    expect(Math.max(...ms)).toBeLessThanOrEqual(600);
  });
  it('every url is a drawing kept in the page', () => {
    for (const m of all.matchAll(/url\(\s*["']?([^"')]{0,30})/g)) expect(m[1]).toMatch(/^(data:image\/svg\+xml,|%23)/);
    expect(all).not.toMatch(/@import|@font-face/);
  });
  it('the laurel goes only to pages that can show one', () => {
    expect(style).toContain('--wreath:url(');
    expect(page({ title: 't', tab: 'guard', body: '', nonce: 'n' })).not.toContain('--wreath:url(');
    expect(page({ title: 't', tab: 'chest', body: '<p class="empty">x</p>', nonce: 'n' })).toContain('--wreath:url(');
    expect(page({ title: 't', tab: 'guard', body: '', nonce: 'n' })).not.toMatch(/https?:\/\/www\.w3\.org\/2000\/svg'/);
  });
  it('stays inside its weight', () => { expect(all.length).toBeLessThan(16_500); });
  it('a page carries it before the reduced-motion rule, which stays last, and carries no source comment', () => {
    expect(style.indexOf('--seal-mini:')).toBeGreaterThan(0);
    expect(style.trim()).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \*, \*::before, \*::after \{ transition: none !important; animation: none !important;? ?\} \}$/);
    expect(style).not.toContain('/*');
  });
  it('the one blur on a wide area is gone', () => { expect(style).not.toMatch(/\.topstrip[^}]*backdrop-filter/); });
  it('the page settles and menus arrive by moving, never by fading', () => {
    for (const name of ['sb-settle', 'lift-in']) expect(new RegExp(`@keyframes ${name} \\{ from \\{([^}]*)\\}`).exec(style)![1]).not.toContain('opacity');
  });
  it('sheets are see-through with no corner pieces, as the owner saw them; the app tiles keep their corners', () => {
    expect(rules).toMatch(/\.card:not\(\.notice\):not\(\.empty\)\{background:transparent;/);
    expect(rules).toMatch(/\.glance-app::before,\.glance-app::after\{content:'';position:absolute;[^}]*double var\(--gold-2\)/);
    expect(rules).toMatch(/\.glance-app::before\{left:5px;top:5px;/);
    expect(rules).toMatch(/\.glance-app::after\{right:5px;bottom:5px;/);
  });
});

describe('the eleven pips on an app tile say what the sentence says, never more', () => {
  const g = (scope: object, extra: object = {}) => ({ id: 'g1', vendor: 'Atlas', created: '2026-12-01T00:00:00Z', expires: '2099-01-01T00:00:00Z', scope: { kinds: ['preference'], shares: ['personal'], silos: ['work', 'learning', 'health'], ...scope }, ...extra }) as never;
  const pips = (html: string) => [...html.matchAll(/<i(?: class="(on|lock)")? title="([^"]*)"><\/i>/g)].map(m => [m[2], m[1] ?? '']);
  it('green only for an area the grant holds and no one closed; private and closed areas in ink', () => {
    const p = new Map(pips(appsGlance([g({})], ['Health'])) as Array<[string, string]>);
    expect(p.size).toBe(11);
    expect([...p].filter(([, c]) => c === 'on').map(([n]) => n)).toEqual(['Work', 'Learning']);
    for (const n of ['Identity', 'Health', 'Money', 'Beliefs and background']) expect(p.get(n)).toBe('lock');
    expect(p.get('Interests')).toBe('');
  });
  it('no pips where areas do not describe the grant: tags, answers only, paused', () => {
    for (const x of [g({ tags: ['t-a'] }), g({}, { mode: 'answers' }), g({}, { paused: true })]) expect(appsGlance([x])).not.toContain('class="areas"');
  });
});
