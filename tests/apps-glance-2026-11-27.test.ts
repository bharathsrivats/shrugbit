// Apps at a glance (UI bold pass 2026-11-27): one tile per connection, built only from the grants the Apps page already lists.
// It must say what the app can read and what it never gets, skip revoked connections and lanes, and draw nothing with no connection.
import { describe, expect, it } from 'vitest';
import { appsGlance } from '../src/ui/share.js';
import type { Grant } from '../src/connect/grants.js';

const later = new Date(Date.now() + 30 * 86400000).toISOString();
const g = (over: Partial<Grant>): Grant => ({
  id: 'g1', vendor: 'Made-up Helper', tokenHint: 'ab12', created: new Date().toISOString(), expires: later,
  scope: { kinds: ['about', 'preference'], shares: ['personal', 'public'], silos: ['work', 'learning'] },
  terms: { noTraining: true, noResale: true, retentionDays: 30 },
  ...over,
} as unknown as Grant);

describe('Apps at a glance', () => {
  it('draws nothing when no app is connected', () => {
    expect(appsGlance([])).toBe('');
  });
  it('says what an app can read and what it never gets', () => {
    const html = appsGlance([g({})]);
    expect(html).toContain('Made-up Helper');
    expect(html).toContain('Can see: ');
    expect(html).toContain('Not allowed: ');
    expect(html).toContain('Private notes; anything that looks like a password or key');
    expect(html).toContain('notes marked personal or public');
    expect(html).toContain('class="basic"');
  });
  it('an answers-only app is shown as never getting any note', () => {
    const html = appsGlance([g({ mode: 'answers' } as Partial<Grant>)]);
    expect(html).toContain('<b>Answers only</b>, never your notes.');
    expect(html).toContain('Any of your notes');
  });
  it('a revoked connection and a lane get no tile; a paused one says it reads nothing now', () => {
    expect(appsGlance([g({ revoked: true } as Partial<Grant>)])).toBe('');
    expect(appsGlance([g({ lane: 'x' } as Partial<Grant>)])).toBe('');
    expect(appsGlance([g({ paused: true } as Partial<Grant>)])).toContain('Nothing now: it is paused.');
  });
  it('escapes the app name', () => {
    expect(appsGlance([g({ vendor: '<b>x</b>' })])).not.toContain('<b>x</b>');
  });
});
