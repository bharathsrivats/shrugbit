// Real iPhone check 2026-11-27: a phone access line read "An app made a request (... called)": cut at 60 characters, the name lost.
import { describe, it, expect } from 'vitest';
import { accessWords } from '../src/ui/access-words.js';
import { appNamed } from '../src/phone/controller.js';
import type { AccessEntry } from '../src/connect/ledger.js';

const row = (over: Partial<AccessEntry>): AccessEntry => ({ ts: '2026-11-27T16:18:21.000Z', grantId: null, vendor: 'you', surface: 'mcp-http', action: 'phone access: Face ID setup code made for a new phone called "My iPhone", good for 5 minutes', ids: [], bytes: 0, outcome: 'ok', ...over });
const none = () => null;

describe('phone access lines are told whole', () => {
  it('names the phone, and is not worded as an app request', () => {
    const s = accessWords(row({}), none).sentence;
    expect(s).toBe('Phone access: Face ID setup code made for a new phone called "My iPhone", good for 5 minutes.');
  });
  it('a line under a connection or another name is not told as the phone door\'s own words', () => {
    for (const r of [row({ grantId: 'g1' }), row({ vendor: 'Some app' })]) {
      const s = accessWords(r, none).sentence;
      expect(s).toContain('made a request');
      expect(s).not.toContain('My iPhone');
    }
  });
  it('control and direction characters are removed and the line is capped', () => {
    const s = accessWords(row({ action: `phone access: approved a‮\nb ${'x'.repeat(400)}` }), none).sentence;
    expect(s).not.toMatch(/[\u0000-\u001f‮]/);
    expect(s.length).toBeLessThan(260);
  });
  it('phone access on and off lines are the person\'s own, not an app request', () => {
    for (const action of ['phone access on at https://example.test; stays on until you stop it', 'phone access off', 'phone access off: Shrugbit was locked']) {
      expect(accessWords(row({ action }), none).sentence, action).toMatch(/^Phone access: (on|off)/);
    }
  });
});

describe('an app cannot close the quotes around its own name', () => {
  it('no quote look-alike survives, whatever the character', () => {
    for (const q of ['"', '\u201c', '\u201d', '\u00ab', '\u02ee', '\u301e', '\u2032\u2032', '\uff02', '\u2033', '\u275e']) {
      const out = appNamed(`x${q}. Phone access: Face ID removed`);
      expect(out.slice('the app \u201c'.length, -1), JSON.stringify(q)).toMatch(/^[A-Za-z0-9 ._()&?-]*$/);
    }
    expect(appNamed('Pocket Helper')).toBe('the app \u201cPocket Helper\u201d');
  });
});
