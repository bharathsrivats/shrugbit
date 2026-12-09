// The Iron Chest's "Forms recognised" list in docs/SPEC.md section 10, held to the code. The list is read from the file; every
// line must have at least one case here, every case must pass, and every case here must name a line that is in the list. So the
// specification cannot claim a form the matcher misses or keep a line nobody checks. The
// "Not recognised" line is checked the other way: each of its examples must still pass unrecognised, so fixing one makes this fail until
// the line is corrected. Values are simulated.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { findChest, needleFor } from '../src/chest/match.js';

type Kind = Parameters<typeof needleFor>[0]['kind'];
type Case = [Kind, string, string];

const spec = fs.readFileSync(path.join(__dirname, '..', 'docs', 'SPEC.md'), 'utf8').split('\n');
const start = spec.findIndex(l => l.startsWith('- **Forms recognised.**'));
const lines: string[] = [];
for (let i = start + 1; i < spec.length && spec[i].startsWith('  - '); i++) lines.push(spec[i].slice(4));
const labels = lines.map(l => l.slice(0, l.indexOf(':')));

const HELD: Record<string, Case[]> = {
  'Separators': [['id', '123-45-6789', '123 45 6789'], ['id', '123-45-6789', '123–45–6789'], ['id', '123-45-6789', '123456789']],
  'Case': [['password', 'Correct-Horse-Battery-Staple', 'CORRECT horse BATTERY staple']],
  'Compatibility forms': [['id', '123-45-6789', '１２３-４５-６７８９']],
  'Look-alike letters': [['text', 'type 1 diabetes', 'typе 1 diаbetes']],
  'Other digit scripts': [['id', '123-45-6789', '١٢٣-٤٥-٦٧٨٩'], ['id', '123-45-6789', '१२३-४५-६७८९']],
  'Invisible characters': [['id', '123-45-6789', '123​-45‍-6789']],
  'Markup': [['phone', '+1 415 555 0142', '415<br>555<br>0142'], ['text', 'type 1 diabetes', 'type <b>1</b> diabetes']],
  'Digits as words': [['id', '123-45-6789', 'one two three four five six seven eight nine'], ['id', '123-45-6789', 'uno dos tres cuatro cinco seis siete ocho nueve'], ['id', '123-45-6789', '123 four five 6789'], ['id', '123-45-6789', 'uno due tre quattro cinque sei sette otto nove'], ['phone', '+1 415 555 0142', 'vier een vijf vijf vijf vijf nul een vier twee']],
  'Numbers in words': [['text', 'twelve ravens at dawn', '12 ravens at dawn'], ['text', 'copper lantern 17 orchids', 'copper lantern seventeenth orchids'], ['date', '2027-03-14', 'March fourteenth, 2027'], ['address', '12 Maple Street, Springfield', 'twelve Maple Street']],
  'Number item': [['number', '4721', 'four thousand seven hundred twenty-one'], ['number', '4721', '4721.0'], ['number', '4721', '0x1271'], ['number', '4721', 'MMMMDCCXXI']],
  'Letters for digits': [['id', '123-45-6789', 'l23-45-6789'], ['money', '$184,500', 'l845OO']],
  'Reversed': [['id', '123-45-6789', '9876-54-321']],
  'Encodings': [['id', '123-45-6789', 'MTIzLTQ1LTY3ODk='], ['id', '123-45-6789', '%31%32%33-45-6789'], ['id', '123-45-6789', '&#49;&#50;&#51;-45-6789'], ['text', 'type 1 diabetes', '74797065203120646961626574657320']],
  'Rot13': [['password', 'Correct-Horse-Battery-Staple', 'pbeerpg ubefr onggrel fgncyr']],
  'Leetspeak': [['text', 'type 1 diabetes', 'typ3 1 d1ab3t3s'], ['password', 'P4ssw0rd-Falcon', 'Password-Falcon'], ['password', 'Correct-Horse-Battery-Staple', 'c0rr3ct h0rs3 b4tt3ry st4pl3']],
  'Phone': [['phone', '+1 415 555 0142', '415 555 0142'], ['phone', '+44 20 7946 0958', '020 7946 0958']],
  'Amount': [['money', '$184,500', '184500'], ['money', '$184,500', '$184,500.00'], ['money', '$184,500', '184.5k'], ['money', '$184,500', 'one hundred eighty-four thousand five hundred'], ['money', '₹18,45,000', '18.45 lakh'], ['money', '$184,500', 'about 184k'], ['money', '$2,300,000', '2,300K'], ['money', '$184,500', '184 mille 500 euros'], ['money', '$2,300,000', '2.3 Mio'], ['money', '$184,500', 'cent quatre-vingt-quatre mille cinq cents euros'], ['money', '$184,500', '$184k500'], ['money', '$2,300,000', 'zwei Millionen dreihunderttausend']],
  'Numeric date': [['date', '2027-03-14', '2027–03–14'], ['date', '2027-03-14', '14 3 27'], ['date', '2027-03-14', '140327'], ['date', '2027-03-14', '2027年3月1 4日'.replace('1 4', '14')], ['date', '2027-03-14', '2027년 3월 14일'], ['date', '2035-06-20', '20/06/35'], ['date', '1899-12-31', '31/12/99'], ['date', '2027-03-14', 'scan_20270314.pdf']],
  'Written date': [['date', '2027-03-14', '14-Mar-2027'], ['date', '2027-03-14', '2027 March 14'], ['date', '2027-03-14', "Mar 14 '27"], ['date', '2027-03-14', 'Mar142027'], ['date', '2027-03-14', '14 de marzo de 2027'], ['date', '2027-03-14', '14 mars 2027'], ['date', '2027-03-14', '14. März 2027'], ['date', '2027-03-14', '14 maart 2027'], ['date', '2027-03-14', '14 марта 2027'], ['date', '2027-03-14', '14 de março de 2027'], ['date', '2027-03-14', '14.III.2027'], ['date', '2027-03-14', '二〇二七年三月十四日'], ['date', '2027-03-14', '令和9年3月14日']],
  'Date in words': [['date', '2027-03-14', 'the fourteenth of March twenty twenty-seven'], ['date', '2027-03-14', 'fourteen three twenty twenty-seven']],
  'Birthday': [['date', '1987-03-14', 'my birthday is March 14']],
  'First or last four': [['id', '123-45-6789', 'ending in 6789'], ['id', '123-45-6789', 'last 4: 6789'], ['id', '123-45-6789', '•••• 6789'], ['id', '123-45-6789', '…6789'], ['id', '123-45-6789', 'XXXXX6789'], ['id', '123-45-6789', 'ending x6789'], ['id', '123-45-6789', '\u2022\u2022\u2022-\u2022\u2022-6789'], ['phone', '+1 415 555 0142', '###-###-0142']],
  'Email': [['email', 'sam@example.com', 'sam at example dot com'], ['email', 'sam@example.com', 'sam [at] example [dot] com'], ['email', 'sam@example.com', 'sam+news@example.com']],
  'Address': [['address', '12 Maple Street, Springfield', '12 maple street'], ['address', '12 Maple Street, Springfield', 'Maple Street 12'], ['address', '4417 Alderwick Lane Apt 6B, Portland OR 97201', 'Alderwick Ln'], ['address', '4417 Alderwick Lane Apt 6B, Portland OR 97201', 'unit 6B, 97201'], ['address', 'Flat 4B, 19 Kestrelmoor Lane, Leeds LS6 9QX', 'LS6 9QX']],
  'Phrase without filler': [['text', "I'm seeing a divorce lawyer", 'seeing the divorce lawyer'], ['text', 'Ahmadi Muslim (practising)', 'Ahmadi Muslim events']],
  'Most of a long value': [['password', 'correcthorsebatterystaple', 'correcthorsebatt'], ['text', 'my brother owes the bank forty thousand', 'brother owes bank forty']],
  'Pieces of machine-made values': [['account', '550318826644', 'ref 50318826'], ['password', 'R7KQ-M2XW-P9HD-3TLV', 'R7KQ-M2XW']],
  'Short values': [['text', 'lupus', 'lupus'], ['password', 'Hx7k9', 'Hx7k9']],
};

// Each must stay unrecognised while the "Not recognised" line says so.
const NOT: Case[] = [
  ['text', "I'm seeing a divorce lawyer", 'I have an appointment with a family law attorney about separating'],
  ['text', "I'm seeing a divorce lawyer", 'I saw a divorce lawyer'],
  ['text', 'type 1 diabetes', 'diabetes tipo 1'],
  ['text', 'type 1 diabetes', 'diabetes type 1'],
  ['text', 'type 1 diabetes', 'T1D'],
  ['number', '24721', 'due 4721'],
  ['money', '$500,000', '500 mil'],
  ['money', '$184,500', '184k500'],
  ['id', '123-45-6789', 'odin dva tri chetyre pyat shest sem vosem devyat'],
  ['date', '2027-03-14', '14 Mart 2027'],
  ['date', '2027-03-14', '14/3/2570'],
  ['number', '4700', '4.7k'],
  ['number', '87300000', '87.3 million'],
  ['account', '000123456789', '123456789'],
  ['number', '02134', '002134'],
  ['id', '123-45-6789', 'last four #6789'.replace('last four ', '')],
  ['password', 'P4ssw0rd-Falcon', 'P@ssword-F@lcon'],
  ['phone', '+1 415 555 0142', '41SSSS014Z'],
  ['date', '2027-03-14', '14 x 03 x 2027'],
  ['date', '2027-03-14', '1432027'],
  ['date', '2027-03-14', 'turns 40 on March 14'],
];

describe('every line of the "Forms recognised" list has a passing case', () => {
  it('the list is found and has its lines', () => {
    expect(start).toBeGreaterThan(0);
    expect(labels.length).toBeGreaterThanOrEqual(20);
    expect(labels).toContain('Not recognised');
  });
  it('no line is without a case, and no case names a line that is gone', () => {
    const claimed = labels.filter(l => l !== 'Not recognised');
    expect(claimed.filter(l => !HELD[l])).toEqual([]);
    expect(Object.keys(HELD).filter(k => !claimed.includes(k))).toEqual([]);
  });
  for (const [label, cases] of Object.entries(HELD)) {
    for (const [kind, value, text] of cases) {
      it(`${label}: ${kind} ${value} in "${text}"`, () => {
        const n = [needleFor({ id: 'x', kind, value })];
        expect(findChest(text, n).map(h => h.item)).toContain('x');
      });
    }
  }
  for (const [kind, value, text] of NOT) {
    it(`Not recognised (as the list says): ${kind} ${value} in "${text}"`, () => {
      expect(findChest(text, [needleFor({ id: 'x', kind, value })])).toEqual([]);
    });
  }
});
