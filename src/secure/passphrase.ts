/**
 * The roots of the most used passwords (every public breach list starts with them) and keyboard and number runs: an
 * offline guesser with a copied vault tries these first. At today's key setting one rented GPU tries about 5,000 a second,
 * so "password1234" falls in under two minutes (scripts/crack-cost.ts). A heuristic, not a dictionary: two ordinary words
 * and a number ("sunsetguitar42") still pass and still fall in weeks; four or more unrelated words hold for millions of years.
 */
const COMMON = ['password', 'passw0rd', 'qwerty', 'azerty', 'qwertz', 'letmein', 'welcome', 'admin', 'iloveyou', 'monkey', 'dragon', 'sunshine', 'princess', 'football', 'baseball', 'master', 'shadow', 'superman', 'trustno', 'abc123', 'login', 'starwars', 'whatever', 'freedom', 'hello', 'secret', 'changeme', 'default', 'shrugbit', 'vault'];
const RUNS = ['0123456789', '9876543210', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

/** Why a passphrase is too weak for a vault on the internet (sign-in is rate-limited, but the disk may still be copied), or null. */
export function weakPassphrase(p: string): string | null {
  if (p.length < 12) return 'The passphrase needs at least 12 characters.';
  if (new Set(p.toLowerCase()).size < 6) return 'The passphrase repeats too few characters.';
  if (/^(.+?)\1+$/.test(p)) return 'The passphrase is one piece repeated.';
  // Emoji and symbols are not counted toward strength. A passphrase with too few letters or digits is refused for that reason, in its own
  // words; until 2026-11-19 twelve emoji were told they were "built on a common password" (audit ST-4, BR-10). The same ones are refused.
  if (p.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '').length < 8) return 'The passphrase needs at least 8 letters or digits: emoji and symbols do not count toward its strength. Four or more unrelated words work well.';
  // What is left once common roots and runs are taken out must still be worth guessing.
  let rest = p.toLowerCase().normalize('NFKC');
  for (const w of COMMON) rest = rest.split(w).join('');
  for (const r of RUNS) for (let n = r.length; n >= 4; n--) for (let i = 0; i + n <= r.length; i++) rest = rest.split(r.slice(i, i + n)).join('');
  if (rest.replace(/[^\p{L}\p{N}]/gu, '').length < 8) return 'The passphrase is built on a common password or a keyboard run, which a guesser tries first. Four or more unrelated words work well.';
  return null;
}

/**
 * The one check for a NEW passphrase, wherever it is set (the Vault page's "Turn on encryption" and "Set passphrase", the
 * hosted setup, the command line). It asks for the passphrase twice, so a typo cannot lock the person out, and refuses a
 * weak one with a plain reason and a way forward. Opening an existing vault does not use it: only setting a new one does.
 * Returns the sentence to show, or null when the passphrase may be used.
 */
export function newPassphraseProblem(pass: unknown, again: unknown): string | null {
  if (typeof pass !== 'string' || pass === '') return 'Type a passphrase. Nothing changed.';
  if (typeof again !== 'string' || pass !== again) return 'The two passphrases are not the same. Type it again in the second box. Nothing changed.';
  const weak = weakPassphrase(pass);
  if (weak) return `${weak.endsWith('well.') ? weak : `${weak} Four random words in a row work well.`} Nothing changed.`;
  return null;
}
