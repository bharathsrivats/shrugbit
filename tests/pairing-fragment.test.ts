// IMP-QR (2026-11-21, the PM's decision after the referee's review): the QR holds the connector address only, never the pairing code, and
// the public approval page has no fragment handling (no route or reader was added on the internet-facing side). The short code stays typed.
import { describe, it, expect } from 'vitest';
import { renderConsent } from '../src/ui/oauth.js';
import { renderPhone } from '../src/ui/phone.js';
import { PRESETS } from '../src/connect/presets.js';
import { runPage } from './helpers/page-vm.js';

const consent = (phone: boolean) => renderConsent({ clientName: 'Pocket Helper', redirectHost: 'helper.example', kind: 'dcr', clientId: 'c', params: {}, presets: PRESETS.map(p => ({ ...p, remote: true })), phone }, 'n0nce');
const phoneHtml = renderPhone({ workspace: 'P', practice: false, phone: { state: 'ready', url: 'https://m.ts.net', connector: 'https://m.ts.net/mcp', problem: null, steps: [], keepAwake: { available: false, on: false }, faceid: { passkeys: [], enrolling: null, readable: true }, since: null, passphraseNeeded: false, ends: null, closing: false, port: 1, program: 't', workspace: 'P', note: null, window: { open: true, until: null, closedBecause: null, code: '1234 5678' } } as never }, 'n');

describe('the approval page has no fragment handling', () => {
  it('its script never reads the address fragment and never rewrites the history', () => {
    const all = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(consent(true))![1];
    const script = all.slice(all.indexOf('const params =')); // this page's own code, after the shared helpers every page carries
    expect(script).not.toMatch(/location\.hash/);
    expect(script).not.toMatch(/replaceState|history\./);
    expect(script).not.toContain('pair=');
  });
  it('a fragment on the address leaves the code field empty and the history untouched; typing still fills it', () => {
    const pg = runPage(consent(true), { hash: '#pair=1234%205678', path: '/oauth/authorize' });
    expect(pg.el('pair').value).toBe('');
    expect((pg.ctx as any).history.replaced.length).toBe(0);
    pg.el('pair').value = '1111 2222';
    expect(pg.el('pair').value).toBe('1111 2222');
  });
  it('says plainly that the code works once and expires 15 minutes after Allow', () => {
    expect(consent(true)).toContain('works once, and expires 15 minutes after you press Allow');
  });
});

describe('the QR never carries the code', () => {
  it('the Phone page has no pairing fragment, link or query anywhere, and the QR caption names the address only', () => {
    expect(phoneHtml).not.toContain('pair=');
    expect(phoneHtml).toContain('Scan to put this address on your phone, then paste it into your AI app');
  });
});
