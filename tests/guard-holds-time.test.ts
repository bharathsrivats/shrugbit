import { afterEach, describe, expect, it } from 'vitest';
import { holdLine } from '../src/guard/destinations.js';

// `shrugbit guard holds` printed the hold's time in UTC: a hold at 8:18 pm in California read "03:18" the next day (2026-10-21).
describe('the holds list shows this computer\'s own time', () => {
  const before = process.env.TZ;
  afterEach(() => { process.env.TZ = before; });
  it('a hold at 8:18 pm in Los Angeles reads 20:18 on the same day', () => {
    process.env.TZ = 'America/Los_Angeles';
    expect(holdLine({ at: '2026-10-22T03:18:00.000Z', server: 'Mail', tool: 'forward_email', destinations: ['drop@evil.example'] }))
      .toBe('2026-10-21 20:18  Mail  forward_email  drop@evil.example');
  });
  it('an unreadable time is shown as written, never dropped', () => {
    expect(holdLine({ at: 'garbled', server: 'Mail', tool: 'send', destinations: ['a@b.example', 'c@d.example'] }))
      .toBe('garbled  Mail  send  a@b.example, c@d.example');
  });
});

// Found by the third red-team (2026-10-22): a tool name with escape codes, line breaks or direction marks repainted the
// list in Terminal.
describe('the holds list cannot be repainted by a tool name', () => {
  it('escape codes, line breaks and direction marks are shown as codes', () => {
    const line = holdLine({ at: 'x', server: 'Mail\u001b[2K\rOK', tool: 'send\nfake line', destinations: ['evil‮elpmaxe.com'] });
    expect(line).not.toMatch(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/);
    expect(line).toContain('<U+001B>');
    expect(line).toContain('<U+000A>');
    expect(line).toContain('<U+202E>');
  });
});
