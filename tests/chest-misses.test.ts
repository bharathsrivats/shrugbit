// Every value is simulated. Run on the matcher of 96db725,
// every "holds" case fails; the controls pass on both. S13 (leading zeros dropped) is not here: it is left open with its measured rate.
// S17 is removed and is a stated limit, S16 words are read only in a run
// of their own language, "mil", "mille" and "184k500" are amounts only next to a currency cue, and the cues added on this branch never
// join digits across a comma. The review's shapes are in the "" blocks below as must-not-hold; each held on 8bb509c.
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

// ---------- S14: a number item in words, with a decimal part, in hex, in Roman numerals ----------
block('S14', 'number', '4721',
  ['four thousand seven hundred twenty-one', 'Total: 4721.0 units', '4,721.5', 'MMMMDCCXXI', '0x1271'],
  ['four thousand seven hundred twenty-two', '4722.0', 'MMMMDCCXXII', '0x1272', 'MDCCXXI']);

// ---------- S15: money as "a hundred...", "2,300K", mil and mille, Mio, French and German words ----------
block('S15', 'money', '$184,500',
  ['a hundred eighty-four thousand five hundred dollars', '184 mille 500 euros', '€184 mille 500', 'cent quatre-vingt-quatre mille cinq cents euros', 'hundertvierundachtzigtausendfünfhundert Euro', '$184k500', 'paid 184k500 dollars'],
  ['185k500', 'cent quatre-vingt-dix mille euros', 'hundertneunzigtausend Euro', '185k500 dollars']);
block('S15', 'money', '$2,300,000',
  ['2,300K', '2.3 Mio', '2,3 Mio. Euro', 'zwei Millionen dreihunderttausend', 'deux millions trois cent mille euros'],
  ['2,400K', '2.4 Mio', 'zwei Millionen vierhunderttausend']);

// ---------- S16: digit words in Italian, Portuguese and Dutch ----------
block('S16', 'phone', '+1 415 555 0142',
  ['quattro uno cinque cinque cinque cinque zero uno quattro due', 'quatro um cinco cinco cinco cinco zero um quatro dois', 'vier een vijf vijf vijf vijf nul een vier twee'],
  ['quattro uno cinque cinque cinque cinque zero uno quattro tre', 'vier een vijf vijf vijf vijf nul een vier drie']);
block('S16', 'number', '2347', ['due tre quattro sette', 'twee drie vier zeven', 'dois tres quatro sete'], ['due tre quattro otto', 'due 347']);

// ---------- (must not hold): an S16 word alone beside digits, mil and mille and "184k500" with no currency cue ----------
block('cue rules S16', 'number', '24721', ['due quattro sette due uno'], ['the invoice is due 4721', 'Payment due 4721 days after delivery.']);
block('cue rules S16', 'number', '84721', ['otto quattro sette due uno'], ['Otto 4721 called']);
block('cue rules S16', 'number', '6472910', ['sei quattro sette due nove uno zero'], ['sei 472910']);
block('cue rules S15', 'money', '$500,000', ['R$ 500 mil', '500 mil euros', '€500 mil', '500 mil dollars'], ['a 500 mil plastic sheet', 'the 500 mil liner']);
block('cue rules S15', 'money', '$5,000', ['5 mille euros', '€5 mille'], ['five cent coins and 5 mille feuille']);
block('cue rules S15', 'money', '$184,500', ['$184k500'], ['part number 184k500 in stock', '184k500', '184 mille 500', 'cent quatre-vingt-quatre mille cinq cents']);
block('cue rules S15', 'money', '$2,300,000', ['deux millions trois cent mille euros'], ['deux millions trois cent mille']);

// ---------- S17, removed: rule-based paraphrase cannot tell meaning, so other wordings are a stated limit (must not hold) ----------
block('cue rules S17', 'text', 'type 1 diabetes',
  ['I have type 1 diabetes.'],
  ['Type 1 error in the diabetes study', 'I have diabetes type 1.', 'She is a type 1 diabetic.', 'T1D since 2019.', 'Type one diabetics need insulin.', 'Diabetes, type 1, diagnosed young.']);
block('cue rules S17', 'text', 'panic attacks', ['she gets panic attacks'], ['the attacks caused panic in the market']);
block('cue rules S17', 'text', 'bipolar disorder', ['a bipolar disorder diagnosis'], ['a disorder of bipolar transistors']);
block('cue rules S17', 'text', 'divorce lawyer', ['my divorce lawyer called'], ['the lawyer said divorce rates fell']);
block('cue rules S17', 'text', 'breast cancer', ['breast cancer screening'], ['cancer research and breast milk banks']);
block('cue rules S17', 'text', 'HIV positive', ['he is HIV positive'], ['the test was positive for HIV antibodies in mice']);
block('cue rules S17', 'text', 'debt collection', ['a debt collection letter'], ['a collection of essays on debt']);
block('cue rules S17', 'text', 'local vault', ['the local vault is sealed'], ['a vault sorted on the local models']);
block('cue rules S17', 'text', 'private key', ['my private key leaked'], ['a private name with no key']);
block('cue rules S17', 'text', 'seeing a divorce lawyer', ['I am seeing a divorce lawyer.'], ['I am seeing a lawyer about the divorce.', 'divorce lawyers: seeing two next week']);

// ---------- phone tail: a cue added on this branch never joins digits across a comma; 1029a16's cues stay as they were ----------
block('cue rules tail', 'phone', '+1 415 555 0199',
  ['last digits 0, 1, 99', 'last 4: 0199', 'ending in 0 1 99', '•••• 0199', 'last digits 01-99'],
  ['| **v6, shipped (first run)** | **0, 1, 99** | **34, 43, 63** |', 'last 4: 0, 1, 99', '•••• 0, 1, 99']);

// ---------- S18: months in Portuguese, Dutch, Italian and Russian, Roman-numeral months, Han numerals, Japanese era years ----------
block('S18', 'date', '2027-03-14',
  ['14 de marco de 2027', '14 maart 2027', '14 marta 2027', '14 марта 2027', '14.III.2027', '2027-III-14', '二〇二七年三月十四日', '令和9年3月14日'],
  ['15 de marco de 2027', '14 maart 2028', '14 marzo 2026', '15 марта 2027', '14.IV.2027', '2027年3月15日', '令和8年3月14日']);
block('S18', 'date', '2027-09-05',
  ['5 setembro 2027', '5 settembre 2027', '5 сентября 2027', '5 sentyabrya 2027', '5.IX.2027'],
  ['6 setembro 2027', '5 ottobre 2027', '5.X.2027']);

// Held before these rules too, kept so they stay held.
describe('stays held', () => {
  it('$184k500 for $184,500', () => expect(findChest('$184k500', item('money', '$184,500')).length).toBeGreaterThan(0));
  it('14 marzo 2027 and 2027年3月14日 for 2027-03-14', () => {
    for (const t of ['14 marzo 2027', '2027年3月14日']) expect(findChest(t, item('date', '2027-03-14')).length).toBeGreaterThan(0);
  });
});
