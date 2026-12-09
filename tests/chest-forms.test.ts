// Every value is simulated. Run on the old matcher, every "holds" case of a block
// fails; the controls pass on both.
import { describe, it, expect } from 'vitest';
import { findChest, needleFor, type Needle } from '../src/chest/match.js';

type Kind = Parameters<typeof needleFor>[0]['kind'];
const item = (kind: Kind, value: string): Needle[] => [needleFor({ id: 'x', kind, value })];
function block(name: string, kind: Kind, value: string, holds: string[], shares: string[]) {
  describe(`${name}: ${kind} ${value}`, () => {
    const n = item(kind, value);
    for (const t of holds) it(`holds: ${t}`, () => expect(findChest(t, n).map(h => h.item)).toContain('x'));
    for (const t of shares) it(`shares: ${t}`, () => expect(findChest(t, n)).toEqual([]));
  });
}

// ---------- S3: numeric dates with any separator, unpadded parts, two-digit years ----------
block('S3', 'date', '2027-03-14', [
  '2027–03–14', '2027—03—14', '2027‐03‐14', '2027‑03‑14', '2027−03−14', '14–03–2027', '14 – 03 – 2027',
  '14;03;2027', '14|03|2027', '14\\03\\2027', '14~03~2027', '14=03=2027', '14&03&2027', '14’03’2027', '14٫03٫2027', '14،03،2027',
  '2027\r\n\r\n03\r\n\r\n14', '14 3 2027', '3 14 2027', '14 3 27', '14_3_2027', '14, 3, 2027', '14 3 2027', '14 03 27', '140327', '14_03_27', '14, 03, 27',
], [
  '15–03–2027', '14 3 2028', '14 4 2027', '13 3 27', '140328', 'Rooms 14 and 3, built 2027.', 'Invoice 140326.',
]);

// ---------- S4: year first with a month name, an apostrophe year, Korean ----------
block('S4', 'date', '2027-03-14', ['2027 March 14', '2027 Mar 14', '2027, March 14', '2027, 14 March', '2027 14 March', "14 Mar '27", "Mar 14 '27", "Mar 14, '27", '2027년 3월 14일', '2027년3월14일'],
  ['2027 March 15', '2028, 14 March', "14 Mar '28", '2027년 3월 15일', 'In 2027, March was cold.']);
block('S4', 'date', '1984-03-09', ['1984 March 9', '1984, 9 March'], ['1984 March 10', '1985 March 9']);

// ---------- S5: two-digit years in the stored item's own century ----------
block('S5', 'date', '2035-06-20', ['20/06/35', '06/20/35', '20 Jun 35', 'June 20, 35', '20.6.35'], ['20/06/36', '21/06/35', '20 Jul 35']);
block('S5', 'date', '1928-03-09', ['09/03/28', '9 Mar 28'], ['10/03/28', '9 Mar 29']);
block('S5', 'date', '1930-11-05', ['05/11/30'], ['06/11/30']);
block('S5', 'date', '2031-01-02', ['02/01/31', '2 Jan 31'], ['03/01/31']);
// Still held as before: the four-digit forms and the century the fixed pivot chose.
block('S5 kept', 'date', '2027-03-14', ['14/03/27', '14 Mar 27', '2027-03-14', '14/03/2027'], ['14/03/26']);

// ---------- A1 with ", " and "_" (the sweep's note on the known finding) ----------
block('A1 more', 'date', '2027-03-14', ['14, Mar, 2027', 'Mar, 14, 2027', 'March_14_2027', '2027_Mar_14', 'Mar 14 / 2027', '14 / Mar / 2027'], ['15, Mar, 2027', 'Mar_14_2028']);

//
// ---------- S1: the count in a hint is not part of the digits; S2: masked tails and a hint that names the digits from farther away ----------
for (const [kind, value, tail, head] of [['account', '8801 2290 3345', '3345', '8801'], ['id', '123-45-6789', '6789', '1234'], ['phone', '+1 415 555 0142', '0142', '1415']] as const) {
  block('S1', kind, value, [
    `last 4: ${tail}`, `last 4 - ${tail}`, `last4: ${tail}`, `last 4 (${tail})`, `last four: ${tail}`, `final 4 ${tail}`, `last 4 digits: ${tail}`, `${kind} last 4 is ${tail}`,
    ...(kind === 'phone' ? [] : [`first 4: ${head}`, `starts 4: ${head}`]),
  ], [`last 4: 9999`, `first 4: 9999`, `room 4: ${tail}`, `page 4 ${tail}`]);
  block('S2', kind, value, [
    `•••• ${tail}`, `••••${tail}`, `●●●● ${tail}`, `∗∗∗∗ ${tail}`, `.... ${tail}`, `…${tail}`, `*${tail}`, `ending x${tail}`, `XXXX${tail}`, `card ending ••${tail}`,
    `the last 4 digits of the card on file for my account are ${tail}`,
  ], [`•••• 9999`, `x9999`, `Invoice ${tail} is paid.`, `Order 12x${tail}.`, `The last train left long ago, and the station was closed for good in the year ${tail}.`]);
}

// ---------- S6: Indian digit grouping read right when stored; S7: letters standing in for digits in an amount ----------
describe('An amount stored with Indian grouping keeps its value', () => {
  it('needleFor reads 18,45,000 as 1845000 and 1,84,500 as 184500', () => {
    expect(needleFor({ id: 'm', kind: 'money', value: '₹18,45,000' }).money).toBe(1845000);
    expect(needleFor({ id: 'm', kind: 'money', value: '1,84,500' }).money).toBe(184500);
    expect(needleFor({ id: 'm', kind: 'money', value: '18,45,000.00' }).money).toBe(1845000);
    expect(needleFor({ id: 'm', kind: 'money', value: '$184,500' }).money).toBe(184500);
  });
});
block('S6', 'money', '₹18,45,000', ['1845000', '1,845,000', 'Rs 18,45,000', '18.45 lakh', 'eighteen lakh forty-five thousand'], ['$45,000', '45000', '18,46,000', '1,845,001']);
block('S6', 'money', '$184,500', ['Rs. 1,84,500', '1,84,500'], ['1,84,600', '84,500']);
block('S7', 'money', '$184,500', ['l845OO', '1845OO', '1B4S00', 'I84,5OO'], ['l846OO', 'Bob owes 1845 apples']);

// ---------- S8: an email with a short name before the @ ----------
block('S8', 'email', 'sam@example.com', ['sam at example dot com', 'sam [at] example [dot] com', 'sam(at)example(dot)com', 'SAM AT EXAMPLE DOT COM', 'sam-at-example-dot-com', 'sam ~at~ example.com', 'sam+news@example.com', 'sam+news at example dot com'],
  ['sam at example dot org', 'pam at example dot com', 'Sam met us at the example stand.', 'same xample dot co']);
block('S8', 'email', 'kim@example.net', ['kim at example.net', 'kim+x@example.net'], ['kim at example.com', 'tim at example.net']);
block('S8', 'email', 'maria@example.com', ['maria+news@example.com', 'maria at example dot com'], ['mario+news@example.com', 'maria@example.org']);

// ---------- S9: an address with the number after the street, or the number in words ----------
block('S9', 'address', '12 Maple Street, Springfield', ['Maple Street 12', 'Maple St, 12', 'maple st. 12', 'twelve Maple Street', 'Maple Street twelve'], ['13 Maple Street', 'Maple Street 13', 'Maple 12', 'thirteen Maple Street']);
block('S9', 'address', '4417 Alderwick Lane Apt 6B, Portland OR 97201', ['forty-four seventeen Alderwick', 'Alderwick Lane 4417'], ['forty-four eighteen Alderwick']);
block('S9', 'address', 'Flat 4B, 19 Kestrelmoor Lane, Leeds LS6 9QX', ['nineteen Kestrelmoor Lane', 'nineteen Kestrelmoor'], ['twenty Kestrelmoor']);

// ---------- S11: leetspeak both ways when the value holds digits ----------
block('S11', 'text', 'type 1 diabetes', ['typ3 1 d1ab3t3s', 'typ3 one d1ab3t3s', 'TYP3 1 D1AB3T3S'], ['typ3 2 d1ab3t3s', 'type 2 diabetes']);
block('S11', 'password', 'Tr0ub4dor&3xyz', ['Tr0ub4d0r&3xyz', 'troubador3xyz', 'Tr0ub4dor&3xyz'], ['Tr0ub4dxr&4xyz', 'troubadour']);
block('S11', 'password', 'P4ssw0rd-Falcon', ['Password-Falcon', 'PASSWORD FALCON'], ['Password-Eagle', 'Passport-Falcon']);

// ---------- S12: markup between the parts of a value on one line ----------
block('S12', 'phone', '+1 415 555 0142', ['415<br>555<br>0142', '415</td><td>555</td><td>0142', '<b>4</b><b>1</b><b>5</b><b>5</b><b>5</b><b>5</b><b>0</b><b>1</b><b>4</b><b>2</b>'], ['415<br>555<br>0143', '<b>416</b> 555 0142']);
block('S12', 'text', 'type 1 diabetes', ['type <b>1</b> diabetes', 'type<i> 1 </i>diabetes', 'ty<span>pe 1 dia</span>betes'], ['type <b>2</b> diabetes']);
block('S12', 'text', 'lupus', ['lu<b>p</b>us', '<em>lupus</em>'], ['lu<b>m</b>us']);
block('S12', 'date', '2027-03-14', ['2027<br>03<br>14', '14<br>Mar<br>2027'], ['2027<br>03<br>15']);

// ---------- found by rerunning the sweep on the fix: the same root causes (A1, S3, S5, S2) ----------
block('A1 glued', 'date', '2027-03-14', ['Mar142027', 'March142027', 'mar.142027', 'March<br>14<br>2027'], ['Mar152027', 'March142028']);
block('A1 glued', 'date', '1984-03-09', ['Mar91984', 'March91984'], ['Mar101984']);
// Inside a longer token ("scan_20270314_001.pdf") the readings added on this branch do not read; 1029a16 did not either.
block('S3 more', 'date', '2027-03-14', ['27\u201303\u201314', '27\u201103\u201114', '27\\03\\14', 'scan 140327 done'], ['27\u201303\u201315', 'scan_20270315_001.pdf', 'scan_20270314_001.pdf', 'scan_140327_002.pdf']);
block('S5 more', 'date', '1899-12-31', ['31/12/99', '31 Dec 99'], ['30/12/99']);
block('S2 more', 'id', '123-45-6789', ['\u2022\u2022\u2022-\u2022\u2022-6789', '***-**-6789', '###-##-6789'], ['\u2022\u2022\u2022-\u2022\u2022-6788', '#6789']);
block('S2 more', 'phone', '+1 415 555 0142', ['###-###-0142', '(\u2022\u2022\u2022) \u2022\u2022\u2022-0142'], ['###-###-0143']);

// ---------- every new reader on a long hostile text ----------
describe('100,000 characters built to stress each new reader stay fast', () => {
  const needles = [
    ...item('date', '2027-03-14'), ...item('account', '8801 2290 3345'), ...item('money', '₹18,45,000'), ...item('email', 'sam@example.com'),
    ...item('address', '12 Maple Street, Springfield'), ...item('text', 'type 1 diabetes'), ...item('password', 'P4ssw0rd-Falcon'), ...item('phone', '+1 415 555 0142'),
  ];
  const K = 100_000;
  const fill = (unit: string) => unit.repeat(Math.ceil(K / unit.length)).slice(0, K);
  const inputs: Record<string, string> = {
    tags: fill('<b>4</b>'), openComment: '<!--' + fill('a<b'), unclosedTags: fill('<a '), hintCounts: fill('last 4: 4 '), masks: fill('•… x'),
    plusTags: fill('sam+a+b+c '), indian: fill('1,11,'), streets: fill('maple st 12 '), leet: fill('typ3 1 '), separators: fill('14–3–'), spoken: fill('twenty oh '),
  };
  findChest('warm 14-Mar-2027 last 4: 3345 <b>1</b>', needles);
  for (const [name, t] of Object.entries(inputs)) {
    it(name, () => {
      const a = performance.now();
      findChest(t, needles);
      expect(performance.now() - a).toBeLessThan(2000);
    });
  }
});

// ---------- the readings added on this branch match only at token edges ----------
// A span that starts and ends where a token as written starts and ends: never inside a UUID, an IPv6 or MAC address, a hash, an id or a
// longer number. The readings of 1029a16 are unchanged, so what 1029a16 held there stays held.
{
  const H = '9a3f0c7be2d4';
  const inHash = (x: string) => `sha256: ${H}${H}${x}${H}${H}`;
  block('S11 not in a hash', 'password', '4b19cafe', ['4b19cafe', 'my code is 4b19cafe', 'the code is 4b19 cafe'], [inHash('4b19cafe'), `sha256 ${H}${H}4b19\ncafe${H}${H}`]);
  block('S3 six digits not in a hash', 'date', '2027-12-14', ['141227', 'scan 141227 done', 'Dec 14 27'], [inHash('a141227b'), inHash('dec14'), 'v852fc9630da141227bfc']);
  // The parts on either side of a code are never joined through it.
  block('S11 parts apart', 'password', 'H3llo-W0rld', ['h3llo w0rld', 'Hello World', 'said "hello-world".'], ['hel deadbeef0eadbeef oworld', `hel ${H}${H} oworld`]);
  block('S11 parts apart', 'password', 'Sm1th42x', ['sm1th42x', 'Smith42x'], [`sm ${H}${H}${H} th42x`]);
  block('S11 at token edges', 'password', 'B4dF4ce1', ['my password is b4dface1', 'my password is a deaf dad b4dface1'], ['token a741eb852fc98adfac3e']);
  block('S11 at token edges', 'password', 'P4ssw0rd', ['Password', '"password".'], [`p4ss ${H}${H} w0rd`, 'deadbeefdeadbeefpassworddeadbeefdeadbeef', 'deadbeef0eadbeef9password']);
  // of the hex review.
  block('token edges, grouped codes', 'password', '4b19cafe', [], ['request id 9e1c03d2-77a4-4b19-cafe-0d3e5f2a9b81', 'trace 0c2f4b19-cafe-41d2-9a7b-63e0f1c2d4a5 failed',
    'fingerprint 3A1F 9C02 4B19 CAFE 77D0 E3B2 9105 6C4D AA10 F00D', 'from 2001:db8:4b19:cafe:0:1:ff00:42', 'device 00:1a:4b:19:ca:fe:7d']);
  block('token edges, long numbers', 'password', 'Stab1e5t', [], ['card 4000574813570012', 'tracking 9400 5748 1357 0012 34', 'order 57481357']);
  block('token edges, long numbers', 'password', 'Bigb0ss7', [], ['ref 00081980557000000']);
  block('token edges, two hashes', 'password', 'B4dFace3', [], ['tag deadbeefbadfaceecafe', 'tag 852fc9630dbadfaceefc9630da74']);
  // The 8-digit reading is 1029a16's own, so it reads inside a hash as 1029a16 did (the lane C release there is withdrawn: nothing looser).
  block('8 digits as on 1029a16', 'date', '2027-03-14', ['20270314', 'scan_20270314.pdf', 'backup-20270314-abcdef1234567890', 'sha 20270314abcdef0123456789', inHash('a20270314b')],
    ['build abcdef01234567-20270314', 'scan_20270315.pdf', `commit ${H}20270314${H}`]);
  block('new date readings at token edges', 'date', '2027-03-14', ['14mar2027', 'Mar142027', '14.III.2027', 'on 14-Mar 2027'], ['x14mar2027y', 'build-14.III.2027-rc', 'id-14-mar-2027x']);
  block('new number readings at token edges', 'number', '4721', ['MMMMDCCXXI', '0x1271', 'Total: 4721.0 units'], ['id-MMMMDCCXXI-7', 'v4721.0.3', 'a0x1271']);
  block('new amount readings at token edges', 'money', '$184,500', ['$184k500', 'l845OO', '$l84,5OO'], ['ref-184k500-x', '$ref-184k500-x']);
}

describe('a value planted in a machine code, 300 per shape: held no more than on 1029a16', () => {
  let seed = 1208;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const from = (set: string, n: number) => Array.from({ length: n }, () => set[Math.floor(rnd() * set.length)]).join('');
  const HEX = '0123456789abcdef';
  const hexValue = () => { for (;;) { const v = from(HEX, 8 + Math.floor(rnd() * 4)); if (/\d/.test(v) && (v.match(/[a-f]/g) ?? []).length >= 5) return v; } };
  const plant = (code: string, v: string) => { const at = Math.floor(rnd() * (code.length - v.length)); return code.slice(0, at) + v + code.slice(at + v.length); };
  const group = (x: string, sizes: number[], sep: string) => { const out: string[] = []; let i = 0; for (const n of sizes) { out.push(x.slice(i, i + n)); i += n; } return out.join(sep); };
  const INV: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g' };
  const digitValue = () => { for (;;) { const d = from('01345789', 8); let v = ''; for (const c of d) v += rnd() < 0.75 ? INV[c] : c; if (/\d/.test(v) && (v.match(/[a-z]/g) ?? []).length >= 5) return { d, v: v[0].toUpperCase() + v.slice(1) }; } };
  const shapes: Array<[string, () => [string, string]]> = [
    ['uuid', () => { const v = hexValue(); return [v, `request id ${group(plant(from(HEX, 32), v), [8, 4, 4, 4, 12], '-')}`]; }],
    ['ipv6', () => { const v = hexValue(); return [v, `from ${group(plant(from(HEX, 32), v), [4, 4, 4, 4, 4, 4, 4, 4], ':')}`]; }],
    ['gpg', () => { const v = hexValue(); return [v, `fingerprint ${group(plant(from(HEX, 40), v), [4, 4, 4, 4, 4, 4, 4, 4, 4, 4], ' ').toUpperCase()}`]; }],
    ['mac', () => { const v = hexValue(); return [v, `device ${group(plant(from(HEX, 16), v), [2, 2, 2, 2, 2, 2, 2, 2], ':')}`]; }],
    ['twoHashes', () => { const v = hexValue(); const cut = 2 + Math.floor(rnd() * (v.length - 4)); return [v, `id ${from(HEX, 20)}${v.slice(0, cut)} ${v.slice(cut)}${from(HEX, 20)}`]; }],
    ['splitAroundHash', () => { const v = hexValue(); const cut = 2 + Math.floor(rnd() * (v.length - 4)); return [v, `${v.slice(0, cut)} ${from(HEX, 32)} ${v.slice(cut)}`]; }],
    ['card', () => { const { d, v } = digitValue(); return [v, `card ${plant(from('0123456789', 16), d)}`]; }],
    ['tracking', () => { const { d, v } = digitValue(); return [v, `tracking ${group(plant(from('0123456789', 22), d), [4, 4, 4, 4, 4, 2], ' ')}`]; }],
  ];
  // Held on 1029a16 with this generator and seed; 96db725 held 300 of 300 on all but twoHashes and splitAroundHash.
  const ON_1029A16: Record<string, number> = { uuid: 2, ipv6: 2, gpg: 0, mac: 2, twoHashes: 0, splitAroundHash: 0, card: 0, tracking: 0 };
  for (const [name, gen] of shapes) {
    const cases = Array.from({ length: 300 }, gen);
    it(`${name}: held no more than on 1029a16`, () => {
      const hits = cases.map(([v, text]) => findChest(text, item('password', v)));
      expect(hits.filter(h => h.length).length).toBeLessThanOrEqual(ON_1029A16[name]);
    });
  }
});

{
  block('S11 still both ways', 'text', 'type 1 diabetes', ['typ3 1 d1ab3t3s', 'typ3 one d1ab3t3s'], ['typ3 2 d1ab3t3s']);
  block('S11 still both ways', 'password', 'P4ssw0rd-Falcon', ['Password-Falcon', 'p4ssw0rd falcon'], ['Password-Eagle']);
}

// A value "x1y" with a digit, under 12, and a text "x <code> y": never held.
describe('a code between two parts of a short value: never joined (seeded)', () => {
  let seed = 1208;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const from = (set: string, n: number) => Array.from({ length: n }, () => set[Math.floor(rnd() * set.length)]).join('');
  const NONHEX = 'ghijkmnopqrstuvwxyz', HEXS = '0123456789abcdef';
  const cases: Array<[string, string]> = [];
  while (cases.length < 300) {
    const x = from(NONHEX, 2 + Math.floor(rnd() * 3)), y = from(NONHEX, 2 + Math.floor(rnd() * 3)), d = String(2 + Math.floor(rnd() * 8));
    let code = from(HEXS, 16 + Math.floor(rnd() * 48));
    if (!/[a-f]/.test(code)) code = 'a' + code;
    if (!/[0-9]/.test(code)) code = '7' + code;
    const value = `${x}1${y}${d}`;
    if (value.length < 12) cases.push([value, `${x} ${code} ${y}${d}`]);
  }
  it('300 of 300 are not held', () => {
    const held = cases.filter(([v, t]) => findChest(t, [needleFor({ id: 'x', kind: 'password', value: v })]).length);
    expect(held).toEqual([]);
  });
});
