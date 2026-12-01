// The rules that lock a sentence read the other languages people keep notes in (2026-10-03). A Polish note titled
// "dzieci – zdrowie" (children's health: pediatrician, vaccinations, an allergy) was shared with an app allowed only
// Family in a live test with a code-blind person; and two English rules locked everyday Danish and Polish ("er ... i"
// read as "the ER ... I", "dni", Polish for days, read as Spain's ID card). Each rule has a look-alike that stays open.
import { describe, it, expect } from 'vitest';
import { ruleSilos } from '../src/context/silo.js';

const locks = (t: string) => ruleSilos(t).silos;

describe('health, money, IDs and faith in other languages', () => {
  it('are locked', () => {
    expect(locks('pediatra: przychodnia na Wielickiej, dr Nowak – rejestracja od 7:30')).toEqual(['health']);
    expect(locks('szczepienia: Kuba ok wg kalendarza, Zosia – przypominająca w 6 r.ż.')).toEqual(['health']);
    expect(locks('Kuba – uczulony na orzechy laskowe')).toEqual(['health']);
    expect(locks('Tid hos tandlægen torsdag 9:00')).toEqual(['health']);
    expect(locks('Huisarts gebeld voor een afspraak')).toEqual(['health']);
    expect(locks('Pensja wpływa 10-go, 5800 zł na rękę')).toEqual(['money']);
    expect(locks('Lønseddel for september ligger i e-Boks')).toEqual(['money']);
    expect(locks('W niedzielę msza o 10, potem obiad u mamy')).toEqual(['beliefs']);
    expect(locks('Medlem af Dansk Metal siden 2019')).toEqual(['beliefs']);
    // South African English (a fourth live test): a savings club, a tax certificate, counselling through work.
    expect(locks('Masakhane stokvel - 2026 round')).toEqual(['money']);
    expect(locks('Send IRP5 to Yusuf by 20 Oct')).toEqual(['money']);
    expect(locks('Kesh says book EAP. maybe.')).toEqual(['health']);
  });
  it('ID numbers are recognized by their own check: a Polish PESEL, a Danish CPR number, a Spanish DNI', () => {
    expect(locks('PESEL do formularza: 44051401359')).toEqual(['identity']);
    expect(locks('Numer zamówienia 44051401358')).toEqual([]); // eleven digits, wrong check digit
    expect(locks('CPR 140289-2614 til skemaet')).toEqual(['identity']);
    expect(locks('DNI 12345678Z para la reserva')).toEqual(['identity']);
    expect(locks('ul. Wielicka 12/4, Kraków')).toEqual(['identity']);
    expect(locks('Mågevej 17, 6710 Esbjerg V')).toEqual(['identity']);
  });
  it('everyday lines that share a word with them stay open', () => {
    expect(locks('Det er officielt, det var i nyhederne!!!')).toEqual([]);
    expect(locks('Vi mødes i skolegården, og I er velkomne til at blive den første time.')).toEqual([]);
    expect(locks('Online + szkoła 5 dni = nie mam czasu na nic')).toEqual([]);
    expect(locks('Hejnał mariacki – grany co pełną godzinę z wyższej wieży kościoła Mariackiego')).toEqual([]);
    expect(locks('First Aid (CPR + AED on the dummy, recovery position)')).toEqual([]);
    expect(locks('Mijn zus komt zaterdag eten')).toEqual([]);
    expect(locks('Lista zakupów: mleko, chleb, jajka')).toEqual([]);
    // English still reads as before.
    expect(locks('I ended up in the ER with my ankle')).toEqual(['health']);
  });
});
