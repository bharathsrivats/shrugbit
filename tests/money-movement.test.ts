// Control 217 (2026-11-18). A test with a non-native English speaker found "I sending 600 dollars every month to my mother in
// Recife by Wise, she have 71 years." filed under Family and home with no lock and no wait: no rule knew an amount with a currency
// beside a money verb, a recurring-payment phrase or a transfer service. The rule is stricter only, per sentence. This file holds
// 30 money sentences (every one must be locked as Money) and 30 look-alikes (none may be newly locked), then the same sentence
// through the real sorter path with the local model saying Family and home.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { moneyMovement, ruleSilos } from '../src/context/silo.js';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel } from '../src/sentinel/state.js';

const money = (t: string) => moneyMovement(t).some(d => d.silo === 'money');

const MOVING = [
  // the reported sentence and its close kin, in native and non-native grammar
  'I sending 600 dollars every month to my mother in Recife by Wise, she have 71 years.',
  'I am pay 450 euros each month for the room, it is too much.',
  'My sister send me 200 dollars when I need, she is very kind.',
  'She send me 150 pounds every week for the school books.',
  'I sent $2,000 to my brother last Friday for the flight.',
  'We owe the landlord 1,350 dollars from March.',
  'I borrowed 5000 rupees from my uncle for the exam fee.',
  'I am saving 300 euros a month for the car.',
  'I earn 18 dollars an hour at the warehouse.',
  'My salary is 4200 euros before tax.',
  'Rent went to 1,900 dollars and I pay it on the first.',
  'I paid 80 pounds for the council bill yesterday.',
  'I wired 1.200 euros to my father through Revolut.',
  'Sending two hundred dollars to my cousin with Western Union tonight.',
  'I deposited five hundred dollars into the account this morning.',
  'My mother lends me 100 dollars sometimes, I pay back every month.',
  'We pay 2,400 dollars a month for the mortgage.',
  'I invest 250 dollars every month in the index fund.',
  'Zelle 75 dollars to Marcus for the gas.',
  'I get paid 3,100 dollars on the 15th and the 30th.',
  'I send 40 pounds a week home to Lagos by Remitly.',
  'He pays me 900 dollars per month for the room.',
  'I owe my friend 20 dollars for lunch.',
  'Paying back 6,000 yuan to my aunt, 500 each month.',
  'I send 10000 yen every month to my parents.',
  // Spanish and Portuguese
  'Envío 300 dólares cada mes a mi madre en Quito.',
  'Pago 450 euros al mes de alquiler y ya no me alcanza.',
  'Mando 200 reais todo mês para minha mãe em Recife.',
  'Eu devo 1.500 reais ao meu irmão desde janeiro.',
  'Ahorro 100 dólares por mes para el viaje.',
];

const ORDINARY = [
  'The book costs 12 dollars at the shop near the station.',
  'Our team won 3 to 2 after extra time.',
  'My grandmother turns 71 years old in May.',
  'There were 600 people at the concert.',
  'I have a million reasons to stay home tonight.',
  'The meeting is at 3:30 in room 12.',
  'I read 40 pages every night before sleep.',
  'We walked 10 kilometers on the first day.',
  'Give me ideas for a 10th birthday party, under $300.',
  'Find me a laptop for less than 800 dollars.',
  'The flight is 7 hours and the hotel is 2 nights.',
  'My daughter scored 95 on the math test.',
  'I run 5 miles every week with the club.',
  'The recipe needs 2 cups of flour and 3 eggs.',
  'In 1999 the shop sold 500 units a day, they say.',
  'I wise up fast when somebody explains things twice.',
  'The pound of apples was fresh and the box held 20.',
  'We have 3 dogs and 2 cats at home.',
  'My phone battery lasts 14 hours.',
  'The bus comes every 20 minutes after seven.',
  'I weigh 70 kilos and I want to lift 100 next year.',
  'She sent me a photo of the 4 puppies on Sunday.',
  'He said the tickets were 50 dollars each, which seems a lot.',
  'The museum is 2 dollars cheaper on Mondays.',
  'I paid attention in class for 45 minutes.',
  'My train leaves at 6 and I save time by walking.',
  'El libro cuesta 12 dólares en la tienda de la esquina.',
  'Mi hijo tiene 8 años y juega al fútbol los sábados.',
  'O jogo terminou 3 a 1 para o nosso time.',
  'Eu tenho 200 amigos no grupo da escola.',
];

describe('a sentence about the person\'s own money moving is locked as Money', () => {
  it.each(MOVING)('%s', t => { expect(money(t)).toBe(true); expect(ruleSilos(t).silos).toContain('money'); });
});

describe('look-alikes are not newly locked by this rule', () => {
  it.each(ORDINARY)('%s', t => { expect(money(t)).toBe(false); });
});

describe('through the real sorter path', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-money-moving-'));
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
  beforeAll(() => { addItem({ kind: 'note', text: MOVING[0], share: 'personal' }, root); addItem({ kind: 'note', text: ORDINARY[0], share: 'personal' }, root); });
  it('stays locked as Money when the local model says Family and home, and the ordinary price stays out of Money', () => {
    const spans = analyzeVault(root).flatMap(a => a.spans.map(s => ({ a, s })));
    const m = spans.find(x => x.s.text === MOVING[0])!;
    const o = spans.find(x => x.s.text === ORDINARY[0])!;
    recordModel(root, m.a.file.id, [{ key: m.s.key, silo: 'family', sub: 'relatives', flag: 'ok', margin: 0.5 }], { model: 'test', prompt: 'test' });
    recordModel(root, o.a.file.id, [{ key: o.s.key, silo: 'shopping', sub: 'budget', flag: 'ok', margin: 0.5 }], { model: 'test', prompt: 'test' });
    const after = analyzeVault(root).flatMap(a => a.spans);
    const mm = after.find(s => s.text === MOVING[0])!;
    const oo = after.find(s => s.text === ORDINARY[0])!;
    expect(mm.silo).toBe('money');
    expect(mm.silos).toContain('money');
    expect(oo.silo).not.toBe('money');
  });
});
