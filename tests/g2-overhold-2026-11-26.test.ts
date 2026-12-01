// Round 72 of e9ee710: two over-holds of today's password line rule, fixed without releasing a value. Made-up values.
// 1. "passphrase (Argon2id, ...)" in documentation: a scheme name straight after the word is not a value; after a separator it still is.
// 2. Guard read the letters of an allowed picture's base64 as words ("pwd" in a 4032 px HEIC) and cut its bytes; the bytes now pass whole, and a
//    text file sent as bytes is read decoded (a password line there refuses the whole answer).
import { describe, it, expect } from 'vitest';
import { cutPasswordLinesIn } from '../src/guard/line-rule.js';
import { zero } from '../src/guard/guard-checks.js';
import { passwordLines } from '../src/context/password-lines.js';

const held = (t: string) => { const o: { start: number; end: number }[] = []; passwordLines(t, o as never); return o.length > 0; };

describe('a cipher or hash name right after a password word is documentation', () => {
  it('stays open', () => {
    expect(held('Backups are sealed under a passphrase (Argon2id, XChaCha20-Poly1305).')).toBe(false);
    expect(held('The password (bcrypt) is never stored.')).toBe(false);
  });
  it('a value after a separator, or any other value right after the word, is still held', () => {
    for (const t of ['passphrase: Argon2id', 'password = AES256', 'password: sha256', 'passphrase (Zq8!vT2m)', 'password Zq8!vT2m', 'password "Argon2id9x"', 'passphrase: correct horse battery staple']) expect(held(t), t).toBe(true);
  });
});

describe('Guard and allowed media bytes', () => {
  // Pure base64 whose letters read "+pwd/" and a credential-shaped run after it: the shape that broke the HEIC photo.
  const b64 = 'AAAA+pwd/Zq8vT2mAb9QQQQ' + 'A'.repeat(41);
  it('a picture or sound passes byte for byte, nothing cut, nothing refused', () => {
    for (const item of [{ type: 'image', mimeType: 'image/heic', data: b64 }, { type: 'audio', mimeType: 'audio/wav', data: b64 }, { type: 'resource', resource: { uri: 'file:///p.heic', mimeType: 'image/heic', blob: b64 } }]) {
      const counts = zero();
      const r = cutPasswordLinesIn({ content: [item] }, counts);
      expect(r.whole).toBe(false);
      expect(JSON.stringify(r.value)).toContain(b64);
      expect(counts.secret).toBe(0);
    }
  });
  it('the same letters in a text field are still read as words and cut', () => {
    const counts = zero();
    const r = cutPasswordLinesIn({ content: [{ type: 'text', text: b64 }] }, counts);
    expect(JSON.stringify(r.value)).not.toContain(b64);
  });
  it('a text file sent as bytes is read decoded: a password line in it refuses the whole answer', () => {
    const blob = Buffer.from('notes\npassword: Zq8!vT2m\n').toString('base64');
    for (const mimeType of ['text/plain', 'application/json', 'text/markdown; charset=utf-8']) {
      expect(cutPasswordLinesIn({ content: [{ type: 'resource', resource: { uri: 'file:///n.txt', mimeType, blob } }] }, zero()).whole, mimeType).toBe(true);
    }
    expect(cutPasswordLinesIn({ content: [{ type: 'resource', resource: { uri: 'file:///n.txt', mimeType: 'text/plain', blob: Buffer.from('a shopping list\n').toString('base64') } }] }, zero()).whole).toBe(false);
  });
});
