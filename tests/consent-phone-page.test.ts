// The approval page a phone opens (the page reached through the phone address). A phone's browser zooms into any field whose text is
// smaller than 16 px, so on the page that is used on a phone the fields are 16 px, and the pairing code field asks for the number
// keyboard and one-time-code autofill. Presentation only: nothing about what the page lets through.
import { describe, it, expect } from 'vitest';
import { renderConsent } from '../src/ui/oauth.js';
import { PRESETS } from '../src/connect/presets.js';
import { renderPhone } from '../src/ui/phone.js';

const view = (phone: boolean) => renderConsent({ clientName: 'Claude', redirectHost: 'claude.ai', kind: 'dcr', clientId: 'c', params: {}, presets: PRESETS.map(p => ({ ...p, remote: true })), phone }, 'n');

describe('the approval page on a phone', () => {
  it('sets the text of its fields to 16 px so a phone does not zoom in, and keeps the buttons at a touch size', () => {
    const html = view(true);
    expect(html).toMatch(/\.stack-form input\[type=text\],\s*\.stack-form input\[type=password\]\s*\{[^}]*font-size:\s*var\(--t-16\)/);
    expect(html).toMatch(/\.stack-form button\s*\{[^}]*min-height:\s*44px/);
  });
  it('asks for the pairing code with the number keyboard, one-time-code autofill and the eight digits and a space it is shown with', () => {
    const html = view(true);
    expect(html).toMatch(/<input type="text" id="pair" name="pair" inputmode="numeric" autocomplete="one-time-code" maxlength="9" required>/);
    expect(html).toContain('for="pair"');
  });
  it('shows no pairing code field on the page opened on this Mac', () => {
    expect(view(false)).not.toContain('id="pair"');
  });
});

describe('the connect steps on the Phone page', () => {
  it('say to name Shrugbit when asking the Claude app about yourself, and to allow the tool', () => {
    const html = renderPhone({ workspace: 'P', practice: false, phone: { state: 'off', url: null, connector: null, problem: null, steps: [], keepAwake: { available: false, on: false }, faceid: { passkeys: [], enrolling: null, readable: true }, since: null, passphraseNeeded: false, ends: null, closing: false, port: 1, program: 't', workspace: 'P', note: null, window: { open: false, until: null, closedBecause: null, code: null } } as never }, 'n');
    const steps = /<ol class="phone-how">([\s\S]*?)<\/ol>/.exec(html)![1];
    expect(steps).toContain('When you ask the Claude app about yourself, name Shrugbit in the question, and allow the tool when it asks.');
  });
});
