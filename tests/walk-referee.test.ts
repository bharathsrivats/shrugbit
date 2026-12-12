// Practice vault, sample data.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import vm from 'node:vm';
import { page, withAdvanced, day } from '../src/ui/layout.js';
import { openPractice, allPages, type Practice } from './helpers/ui-pages.js';

const fn = (name: string, js: string) => { const i = js.indexOf(`function ${name}(`); return js.slice(i, js.indexOf('\n', i)); };

describe('one way of writing a moment', () => {
  const ctx = vm.createContext({ Date });
  const js = page({ title: 't', tab: 'share', body: day('2026-01-02T12:00:00.000Z'), nonce: 'n' });
  vm.runInContext(`${fn('localDay', js)}\n${fn('localTime', js)}`, ctx);
  const run = (code: string) => vm.runInContext(code, ctx) as string;
  const year = new Date().getFullYear();
  it('a day is a month and a day, with the year only when it is another one', () => {
    expect(run(`localDay('${year}-03-05T12:00:00')`)).toBe('Mar 5');
    expect(run(`localDay('2019-12-21T12:00:00')`)).toBe('Dec 21, 2019');
  });
  it('a moment is the day and a 12 hour clock, and today is called Today', () => {
    expect(run(`localTime('2019-11-21T21:31:28', false)`)).toBe('Nov 21, 2019, 9:31 PM');
    expect(run(`localTime('2019-11-21T00:05:07', true)`)).toBe('Nov 21, 2019, 12:05:07 AM');
    const today = new Date(); today.setHours(9, 4, 0, 0);
    expect(run(`localTime('${today.toISOString()}', false)`)).toBe('Today 9:04 AM');
  });
});

describe('what apps can see is a visible line, never only a closed line', () => {
  const lines = (tab: string, body: string) => {
    const html = withAdvanced(page({ title: 't', tab: tab as never, body, nonce: 'n' }), false);
    return { said: [...html.matchAll(/<p class="basic fold-line"[^>]*>([^<]*)<\/p>/g)].map(m => m[1]), closed: [...html.matchAll(/<summary class="basic">([^<]*)<\/summary>/g)].map(m => m[1]) };
  };
  it('a note page: each app that could read it with its answer, and whether anyone has read it, stay outside the closed lines', () => {
    const card = (n: string, g: string) => `<div class="card could-read"><h3 style="margin-top:0">${n} <span class="muted" style="x">${g}</span></h3></div>`;
    // In the order the note page draws them (note.ts: who has received anything, then "Who could read this now").
    const r = lines('me', '<p class="hint seen-none">No app has received anything.</p>' + card('SliceBot', 'would get nothing from this note') + card('ShopBot', 'would get the whole note'));
    expect(r.said).toEqual(['Read by: no app', 'SliceBot would get nothing from this note.', 'ShopBot would get the whole note.']);
    expect(r.closed).toEqual(['More', 'More', 'More']);
  });
  it('the access log names the apps in it', () => {
    const row = (who: string) => `<tr><td class="muted">x</td>\n    <td>${who}</td><td>y</td></tr>`;
    expect(lines('share', `<section class="card" id="access-card"><table><tbody>${row('ShopBot')}${row('you')}${row('SliceBot')}${row('ShopBot')}</tbody></table></section>`).said).toEqual(['Access log: ShopBot, SliceBot']);
    expect(lines('share', '<section class="card" id="access-card"><h2>Access log</h2></section>').said).toEqual(['Access log: none yet']);
  });
  it('the profile\'s must-never-reach card has a visible line its script fills, hidden until it has something to say', () => {
    const html = withAdvanced(page({ title: 't', tab: 'profile', body: '<div class="card" id="close-card"><h2>x</h2></div>', nonce: 'n' }), false);
    expect(html).toContain('<p class="basic fold-line" id="close-line" hidden></p><details class="explain fold"><summary class="basic">What must never reach an app</summary>');
  });
});
