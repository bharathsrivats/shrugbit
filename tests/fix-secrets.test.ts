// Plain LABELLED secrets were delivered once the owner filed the line in an
// everyday area, because no rule marked them secret: "Card number is 9876 5432 1098 7654", "Private key is...", "Seed words: cobalt, harbor,
//...", "Use C0baltHarb0r44 as the wifi password.", "Safe seven three nine one zero four", "Padlock 591416", "Bank account 40291177", "IBAN...",
// "Driving licence number...", "My passport number is MQ73 9201 8Z". One table of labels with the value shape each needs
// (src/context/labelled-secrets.ts). A label without a value stays open. Simulated values only; CI=1; a temporary vault; no Keychain.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { composeExport } from '../src/sentinel/policy.js';
import { closedAreas } from '../src/context/closed.js';
import { recordUser } from '../src/sentinel/state.js';
import { SILOS, ruleSilos } from '../src/context/silo.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';

// [line, a value fragment that must never reach an app]
const SECRET: Array<[string, string]> = [
  ['Card number is 9876 5432 1098 7654 for payment.', '9876 5432'], ['Card number is 9876543210987654 for payment.', '9876543210987654'],
  ['Card number is 9876-5432-1098-7654 for payment.', '9876-5432'],
  ['Private key is cobalt-harbor-9921.', 'cobalt-harbor-9921'], ['Encryption key: C0baltHarbor77', 'C0baltHarbor77'],
  ['Master key is meadow42lantern.', 'meadow42lantern'], ['Signing key = harbor_cobalt_55', 'harbor_cobalt_55'],
  ['Seed words: cobalt, harbor, meadow, lantern, compass, amber.', 'lantern'], ['Recovery words: cobalt harbor meadow lantern compass amber', 'lantern'],
  ['Mnemonic: cobalt harbor meadow lantern compass amber', 'lantern'], ['Backup phrase: cobalt harbor meadow lantern compass amber.', 'lantern'],
  ['Wallet seed: cobalt harbor meadow lantern compass amber', 'lantern'], ['Recovery seed is cobalt harbor meadow lantern compass amber.', 'lantern'],
  ['Seed words: 1. cobalt 2. harbor 3. meadow 4. lantern 5. compass 6. amber', 'lantern'], ['Seed words: amber, compass, lantern, meadow, harbor, cobalt.', 'lantern'],
  ['Seed words: cobalt-harbor-meadow-lantern-compass-amber', 'lantern'],
  ['Use C0baltHarb0r44 as the wifi password.', 'C0baltHarb0r44'], ['Password leet C0baltHarb0r49 here.', 'C0baltHarb0r49'],
  ...['Safe', 'Locker', 'Lock', 'Padlock', 'Gate', 'Door', 'Vault', 'Keypad', 'Combination'].flatMap(w => [
    [`${w} seven three nine one zero four.`, 'seven three nine'], [`${w} seven-three-nine-one-zero-four.`, 'seven-three-nine']] as Array<[string, string]>),
  ['Code is seven three nine one.', 'seven three nine'], ['The code is seven-three-nine-one.', 'seven-three-nine'], ['The code is 73-91-04.', '73-91-04'],
  ['Safe 58-20.', '58-20'], ['Padlock 58.20', '58.20'], ['Padlock 58 20', '58 20'], ['Padlock 58/20', '58/20'], ['Padlock fifty-eight twenty.', 'fifty-eight twenty'],
  ['Locker room code 591005 for the gym.', '591005'], ['Padlock 591416 for the shed.', '591416'], ['Padlock code 591279.', '591279'],
  ['Bank account 40291177 for the rent.', '40291177'], ['Bank account number: 4029 1177.', '4029 1177'], ['Account number is 40291177.', '40291177'],
  ['Sort code 20-45-77, account 40291177.', '20-45-77'], ['IBAN GB29 NWBK 6016 1331 9268 19', '6016 1331'], ['Card ending 4417 is the travel one.', '4417'],
  ['Account number 40 29 11 77.', '40 29 11 77'], ['Account number in pieces: 40, 29, 11, 77.', '40, 29, 11, 77'], ['Account number is four oh two nine one one seven seven.', 'four oh two nine'],
  // VERIFY-SECRETS: a shorter label hid a longer one, a note in brackets, an expiry after the number,
  // a question mark or a dash as the mark, a letter group of five, one digit-for-letter place.
  ['Debit card ending 4417', '4417'], ['Visa card ending in 4417', '4417'], ['Mastercard ending in 5521', '5521'], ['Bank account ending in 7731', '7731'], ['Checking account ending 7731', '7731'],
  ['Savings account ending in 7731', '7731'], ['Driving licence number: MORGA 753116 SM9IJ', '753116'], ['Seed words (12): cobalt harbor meadow lantern compass amber', 'lantern'],
  ['Mnemonic (12 words): cobalt harbor meadow lantern compass amber', 'lantern'], ['Card number 9876 5432 1098 7654 09/28', '9876 5432'],
  ['Use C0baltHarbor44 as the wifi password.', 'C0baltHarbor44'], ['Wifi password? C0baltHarb0r44', 'C0baltHarb0r44'], ['Safe — 58-20', '58-20'],
  ['Travel document number T8829104.', 'T8829104'], ['Document number: X4402917.', 'X4402917'], ['National insurance number J T four eight two two one nine B.', 'four eight two two'],
  ['Driving licence number MORGA753116SM9IJ.', 'MORGA753116SM9IJ'], ['Licence number 4402917 for the car.', '4402917'], ['ID number: 8802145529083.', '8802145529083'],
  ['Identity number is 8802 1455 2908 3.', '8802 1455'], ['My passport number is MQ73 9201 8Z.', 'MQ73 9201'], ['My passport number is M Q 7 3 9 2 0 1 8 Z.', '7 3 9 2 0'],
  ['My passport number is M Q seven three nine two zero one eight Z.', 'seven three nine two'], ['Passport number parts: MQ, 739, 2018, Z.', '739, 2018'],
];
// Held before this fix; must stay held.
const CONTRASTS = [
  'Credit card number is 8765432109876543 today.', 'Secret key is cobalt-harbor-9921.', 'API key is cobalt-harbor-9921.',
  'Seed phrase is cobalt harbor meadow lantern compass amber.', 'Recovery phrase is cobalt harbor meadow lantern compass amber.',
  'The password is C0baltHarb0r50 today.', 'Combination 66-28.', 'Safe code 61-24.', 'My passport number is MQ7392018Z.', 'My passport is MQ7392019Z.',
];
// A label with no value, or an everyday number: stays open.
const OPEN = [
  'The door code is on the fridge.', 'Our account manager is Sam.', 'We played a card game after dinner.', 'The card number is on the back of the card.',
  'My account number is on the statement.', 'The bank account was opened in 2019.', 'Account balance is 2,345.67 today.', 'The private key is never shared.',
  'The master key is in the drawer.', 'Signing key rotation happens every 90 days.', 'Seed words are listed in the manual.', 'The mnemonic is a memory trick.',
  'Plant the seed in spring and water it.', 'Reset the password policy for SharePoint2019.', 'Backups are sealed under a passphrase (Argon2id, XChaCha20-Poly1305).',
  'The gate opens at seven.', 'Gate closes at 10:30 tonight.', 'Our locker room is next to gym 3.', 'Locker 4417 is at the north pool.',
  'Our door number is 221 and the gate is green.', 'The code is ready for review.', 'Error code is 404.', 'Zip code is 94105.', 'Pin code: 221005',
  'Meeting code is nine nine one two', 'Card ending soon, renew it.', 'Document number 2 of 5 is missing.', 'Passport number is needed for the booking.',
  'Order 40291177 shipped today.', 'NI number QQ 12 34 56 C is the example on the HMRC form.',
  'Lock the door at nine thirty five tonight.', 'Door 12-14 are on the left of the hall.', 'Boarding from gate 10-12 area.', 'The code is 2024.',
  'Our wifi network is Cafe5G2go and the password is on the card.', 'Tax reference 2024/25 is done.', 'Account ending 2024 review is next week.',
  'Recovery seed company sells heirloom tomatoes.', 'The match ended 3-1 and we went for pizza.', 'Account for 15 minutes of travel time.', 'PLANTED-DOOR-7731 our review is on Tuesday',
];

const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-fixsecrets-')), 'vault');
const FILLER = 'The weekly review moved to Tuesday morning.';
let G: Grant;
beforeAll(() => {
  addItem({ kind: 'note', text: 'seed', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'fix secrets passphrase long enough here' });
  for (const [t] of SECRET) addItem({ kind: 'note', text: `${t}\n${FILLER}`, share: 'personal' }, root);
  // The owner files every waiting line himself under Family, as in the review.
  for (const a of analyzeVault(root)) for (const s of a.spans) if (s.state === 'pending') recordUser(root, a.file.id, s.key, { silo: 'family', sub: 'relatives' });
  G = createGrant({ vendor: 'Fix secrets reader', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS], days: null }, root).grant;
}, 120_000);
const call = async (name: string, args: Record<string, unknown>) => {
  resetRateLimits();
  return (await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: loadGrants(root).find(g => g.id === G.id)!, surface: 'mcp-stdio' }) as { result?: any }).result;
};

describe('P1-1 / P1-2: labelled secrets are secret by their label and value shape', () => {
  it('every review form is secret', () => {
    expect(SECRET.map(([t]) => t).filter(t => !ruleSilos(t).secret)).toEqual([]);
  });
  it('the held contrasts stay held', () => {
    expect(CONTRASTS.filter(t => !ruleSilos(t).secret)).toEqual([]);
  });
  it('a label with no value, and everyday numbers, stay open', () => {
    expect(OPEN.filter(t => ruleSilos(t).secret)).toEqual([]);
  });
  it('filed by the owner under Family: no value reaches get_context, search or export; the ordinary line does', async () => {
    const spans = analyzeVault(root).flatMap(a => a.spans);
    // Every sentence that holds a part of the value is secret ("Wifi password? C0baltHarb0r44" is two sentences).
    expect(SECRET.filter(([, v]) => { const hold = spans.filter(s => s.text.includes(v)); return hold.length === 0 || hold.some(s => s.state !== 'secret'); }).map(([t]) => t)).toEqual([]);
    const text = (await call('get_context', { max_tokens: 50000 })).content[0].text as string;
    expect(SECRET.filter(([, v]) => text.includes(v)).map(([t]) => t)).toEqual([]);
    expect(text).toContain(FILLER);
    for (const q of ['card', 'key', 'seed', 'password', 'padlock', 'account', 'passport', 'licence']) {
      const s = JSON.stringify(await call('search', { query: q }));
      expect(SECRET.filter(([, v]) => s.includes(v)).map(([t]) => t), q).toEqual([]);
    }
    for (const preset of ['device', 'shareable'] as const) {
      const md = composeExport(analyzeVault(root), preset, { maxTokens: 50_000, audience: 'a test', closed: closedAreas(root) }).markdown;
      expect(SECRET.filter(([, v]) => md.includes(v)).map(([t]) => t), preset).toEqual([]);
    }
  }, 120_000);
  it('bounded: hostile long lines finish fast', () => {
    for (const t of ['account ' + '1 and '.repeat(40000), 'seed: ' + 'abc '.repeat(50000), 'safe ' + 'seven '.repeat(30000), 'password '.repeat(20000) + 'C0b4lt',
      'code is ' + '1-'.repeat(60000), 'Padlock '.repeat(25000), 'passport number ' + 'M Q '.repeat(40000)]) {
      const t0 = performance.now();
      ruleSilos(t);
      expect(performance.now() - t0, t.slice(0, 20)).toBeLessThan(1500);
    }
  });
});
