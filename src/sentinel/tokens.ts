/**
 * Ledger tokens: words, numbers and single symbols. Deterministic on every machine and in every
 * language, so every count in the ledger can be recomputed by anyone from the text alone.
 * Han, Hiragana and Katakana characters count one each, since those scripts do not separate words.
 * Model tokens differ by model; estimateModelTokens is the usual four-characters-per-token guess.
 */
// Built from a string: the v flag (set subtraction) is ES2024 and the compiler targets ES2022; Node 22 supports it.
const CJK = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}`;
const WORD = String.raw`[[\p{L}\p{M}\p{N}]--[${CJK}]]`;
const TOKEN_RE = new RegExp(String.raw`[${CJK}]|${WORD}+(?:['’]${WORD}+)*|[^\s\p{L}\p{M}\p{N}]`, 'gv');

export function tokenList(text: string): string[] {
  return text.match(TOKEN_RE) ?? [];
}

export function countTokens(text: string): number {
  let n = 0;
  for (const _ of text.matchAll(TOKEN_RE)) n++;
  return n;
}

export function estimateModelTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
