// Who wanted what: counts from Shrugbit's own logs, on the page and on a card made to be shared.
import { describe, it, expect } from 'vitest';
import { appetiteFrom, cardName } from '../src/connect/appetite.js';
import { renderAppetiteSvg } from '../src/ui/receipt.js';
import type { AccessEntry } from '../src/connect/ledger.js';

const NOW = Date.parse('2026-10-30T12:00:00Z');
const at = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
const line = (o: Partial<AccessEntry>): AccessEntry => ({ ts: at(1), grantId: 'g_a', vendor: 'Chat App', surface: 'mcp-http', action: 'search', ids: [], bytes: 0, outcome: 'ok', ...o });

describe('the counts', () => {
  const log: AccessEntry[] = [
    line({ action: 'search', ids: ['n1'] }), line({ action: 'search' }), line({ action: 'fetch', outcome: 'denied' }), line({ action: 'get_context', ids: ['n1', 'n2'] }), line({ action: 'ask', outcome: 'rate_limited' }),
    line({ action: 'request_proof' }), line({ action: 'request_access', detail: 'work, shopping' }), line({ action: 'request_access', outcome: 'denied', detail: 'reached for a locked area: health, money' }),
    line({ action: 'get_offer' }), line({ action: 'search', ts: at(40), ids: ['old'] }),
    line({ grantId: 'g_b', vendor: 'Other App', action: 'search', ids: ['n9'] }),
    line({ grantId: null, vendor: 'download', surface: 'export', action: 'export shareable', ids: ['n1'] }), line({ grantId: 'g_c', vendor: 'Guarded', surface: 'guard', action: 'tools/call x' }),
  ];
  const a = appetiteFrom(log, NOW);

  it('counts what each app asked, got, was refused and reached for, in the window, hungriest first', () => {
    expect(a.apps.map(x => x.app)).toEqual(['Chat App', 'Other App']);
    expect(a.apps[0]).toMatchObject({ asked: 5, got: 2, refused: 2, notes: 2, questions: 1 });
    expect(a.apps[0].wanted.sort()).toEqual(['shopping', 'work']);
    expect(a.apps[0].lockedReach.sort()).toEqual(['health', 'money']);
    expect(a.asked).toBe(6);
    expect(a.got).toBe(3);
  });

  it('leaves out reading its own terms, downloads and Guard', () => {
    expect(a.apps.find(x => x.app === 'Guarded')).toBeUndefined();
    expect(a.apps.find(x => x.app === 'download')).toBeUndefined();
  });

  it('a search counts: its reply holds titles, and a one-line note\'s title is the line', () => {
    const b = appetiteFrom([line({ action: 'search', ids: ['n1', 'n2'] }), line({ action: 'search', ids: ['n2'] })], NOW);
    expect(b.apps[0].notes).toBe(2);
  });
});

describe('the card', () => {
  const a = appetiteFrom([line({ ids: ['n1'] }), line({ grantId: 'g_b', vendor: 'Visit evil.example <script>now</script>', ids: [] })], NOW);

  it('holds no app name unless asked, and no key, id or text from the log', () => {
    const svg = renderAppetiteSvg(a, { names: false, asOf: '2026-10-30' });
    expect(svg).not.toContain('Chat App');
    expect(svg).not.toContain('evil');
    expect(svg).not.toContain('n1');
    expect(svg).toContain('App A');
    expect(svg).not.toMatch(/<script|—/);
  });

  it('with names: letters, digits and spaces only, so no web address or markup travels on the person\'s card', () => {
    const svg = renderAppetiteSvg(a, { names: true, asOf: '2026-10-30' });
    expect(svg).toContain('Chat App');
    expect(svg).not.toContain('evil.example');
    expect(svg).not.toContain('<script');
    expect(cardName('Visit evil.example')).toBe('Visit evilexample');
    expect(cardName('<<<>>>')).toBe('An app');
    expect(cardName('x'.repeat(200)).length).toBeLessThanOrEqual(24);
  });

  it('says so plainly when nobody asked', () => {
    const svg = renderAppetiteSvg(appetiteFrom([], NOW), { names: false, asOf: '2026-10-30' });
    expect(svg).toContain('No connected app asked');
  });
});
