// The word for password in the languages people keep notes in (2026-10-09). A probe of nineteen languages found the rules
// knew it only in English, Japanese and Hindi: a German, Russian, Chinese or Korean password line, and twelve more, was
// left to the sorter alone unless the person had put the value in the Iron Chest. A bank PIN written "card PIN 4821" was
// missed in English too. The lines below are written for this test; every value is made up.
import { describe, it, expect } from 'vitest';
import { ruleSilos } from '../src/context/silo.js';

const secret = (t: string) => ruleSilos(t).secret;
const locks = (t: string) => ruleSilos(t).silos;

describe('a password in other languages', () => {
  it('is a secret when the value after the word holds a digit or a symbol', () => {
    const lines = [
      'WLAN-Passwort: Sommer2024', 'Kennwort fürs Konto = Linde!77', 'Geheimzahl 4821', 'Passwörter: Bank!2290',
      'wachtwoord van de router: Tulp_8812', 'adgangskode til nettet: Hygge2024', 'passord: fjord#55', 'lösenord: Älg2024!',
      'salasana: Kuusi1919', 'hasło do wifi: kot2024', 'heslo: Praha_42', 'jelszó: Duna2020',
      'mot de passe du wifi : soleil2024', 'mdp: soleil', 'contraseña del banco: perro2024', 'contrasena: Luna_77',
      'la clave es Toro2024', 'senha do banco: 1234abcd', 'palavra-passe: Lisboa#9', 'şifre: deniz2024',
      'mật khẩu là bien2024', 'kata sandi: pantai2024', 'пароль от вайфая: qwerty123', 'паролі: Kyiv_2024',
      'κωδικός: Ilios2024', 'wifi密码是88886666', '密碼：Tai_8899', '비밀번호는 1234abcd', '와이파이 암호: Bada2024',
      '비번 7788', 'كلمة المرور: Falcon2024', 'الرقم السري 4821', 'סיסמה: Yam2024', 'รหัสผ่าน: Talay2024',
    ];
    for (const line of lines) expect(secret(line), line).toBe(true);
  });
  it('is locked, not secret, after a colon with a plain word, which the person can release', () => {
    expect(secret('Passwort: vergessen')).toBe(false);
    expect(locks('Passwort: vergessen')).toEqual(['identity']);
    expect(locks('mot de passe : demander à Paul')).toEqual(['identity']);
  });
  it('leaves everyday lines that share the word open', () => {
    const lines = [
      'Passwort vergessen, morgen zurücksetzen', 'Passwort-Manager installieren', 'mot de passe oublié',
      "J'ai changé le mot de passe hier", 'olvidé la contraseña otra vez', 'la clave es la paciencia',
      'la clave del éxito: constancia', 'la parola del giorno: serendipità', 'parola chiave: SEO2024', 'пароль не помню',
      'забыла пароль от почты', '密码忘了', '비밀번호를 잊어버렸어요', '암호화폐 1000만원', '내일 비번이야', '비번: 월, 수',
      'MDP 2024 report', 'Spin class 2024', 'pinned 2024',
    ];
    for (const line of lines) expect(locks(line), line).toEqual([]);
  });
});

describe('a PIN however it is written', () => {
  it('four digits after PIN are a secret, in any language that writes PIN', () => {
    for (const line of ['card PIN 4821', 'PIN 4821', 'PIN-код 4821', 'código PIN 4821', 'code PIN : 4821', 'kod PIN 4821', 'pin no. 4821', 'ATM pin 4821']) {
      expect(secret(line), line).toBe(true);
    }
  });
  it('after UPI, ATM or card, six digits are a PIN; six digits after a bare PIN are left as they were (an Indian postal code)', () => {
    expect(secret('UPI PIN 482915')).toBe(true);
    expect(secret('debit card pin: 482915')).toBe(true);
    expect(locks('Varanasi PIN 221005')).toEqual([]);
  });
});

// Bank accounts and card codes written the usual way (2026-10-09): an IBAN was locked only unbroken or after the word
// "IBAN", so a French or Spanish account written in groups of four was not, and a card's security code was not locked at
// all. Every account below is a published example, valid by its check digits.
describe('an account or a card code written the usual way', () => {
  it('an IBAN in groups of four is locked as bank details, checked by its own check digits', () => {
    for (const line of ['numéro de compte FR76 3000 6000 0112 3456 7890 189', 'mi cuenta ES91 2100 0418 4502 0005 1332', 'rekening NL91 ABNA 0417 1643 00', 'FR76 3000 6000 0112 3456 7890 189 PARI']) {
      expect(locks(line), line).toEqual(['money']);
    }
    // One digit off, letters in groups, a flight: not accounts.
    for (const line of ['FR76 3000 6000 0112 3456 7890 188', 'AB12 CDEF GHIJ KLMN', 'Flight BA12 3456 7890 delayed', 'ISO 9001 2015 AUDIT']) {
      expect(locks(line), line).toEqual([]);
    }
  });
  it("a card's security code is a secret; the word alone is not", () => {
    for (const line of ['CVV: 123', 'cvv 4821', 'CVV2 is 123', 'security code 4471']) expect(secret(line), line).toBe(true);
    expect(locks('the CVV is on the back')).toEqual([]);
  });
});
