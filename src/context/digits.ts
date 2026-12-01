/**
 * Digits of every script read as ASCII digits, for detection only (2026-11-26, after the PER-14 referee: "کارت بانکی ۴۵۳۹ ۱۴۸۸ ۰۳۴۳ ۶۴۶۷", a card
 * number in Persian digits, reached connected apps because every number rule reads 0 to 9). `asciiDigits` returns a copy of the text in which each
 * decimal digit of the Basic Multilingual Plane (Arabic-Indic, Persian, Devanagari, Bengali, Gurmukhi, Gujarati, Tamil, Telugu, Kannada, Malayalam,
 * Thai, Lao, Tibetan, Myanmar, Khmer, Mongolian, fullwidth and the rest of Unicode's decimal digits) is replaced by the ASCII digit of the same
 * value. Each such digit is one UTF-16 unit, as is its ASCII digit, so every offset in the copy is the same offset in the original: a finding on the
 * copy marks exactly the same characters. Digits outside that plane (two units each, such as the mathematical bold digits) are left as they are.
 * The stored text is never changed. Null when the text has no such digit, so the second reading costs nothing for most notes.
 */
const VALUE = new Map<number, number>();
{
  let run = 0;
  for (let cp = 0x80; cp <= 0xffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) { run = 0; continue; }
    if (/\p{Nd}/u.test(String.fromCharCode(cp))) { VALUE.set(cp, run % 10); run++; } else run = 0;
  }
}
const OTHER_DIGIT = /(?![0-9])\p{Nd}/u;

export function asciiDigits(text: string): string | null {
  if (!OTHER_DIGIT.test(text)) return null;
  let out = '', changed = false, from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) continue;
    const v = VALUE.get(c);
    if (v === undefined) continue;
    out += text.slice(from, i) + String.fromCharCode(48 + v);
    from = i + 1;
    changed = true;
  }
  return changed ? out + text.slice(from) : null;
}
