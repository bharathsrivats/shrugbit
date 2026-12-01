/**
 * The names apps call the person by. A person's own notes say "I" and "my", almost never their own name, so a question an
 * app asks by name ("When is Eilidh's mum's birthday?") found nothing, and its answers were held back because the notes
 * never mention Eilidh (a live test with a second code-blind person, 2026-10-03). The person may give the names here; a
 * question is then read as being about the person. They stay on this computer and are never given to an app.
 */
import path from 'node:path';
import { ensureHome } from '../home.js';
import { readTextIfExists, writeText } from '../secure/vault-fs.js';

const file = (root?: string) => path.join(ensureHome(root).root, 'owner.json');
const NAME = /^[\p{L}][\p{L}' .-]{0,39}$/u;

export function ownerNames(root?: string): string[] {
  try { return ((JSON.parse(readTextIfExists(file(root)) ?? '{}') as { names?: unknown }).names as string[] ?? []).filter(n => typeof n === 'string' && NAME.test(n)); } catch { return []; }
}

/** Up to three names, as typed: "Eilidh, Eilidh Fyfe". An empty list forgets them. */
export function setOwnerNames(names: string[], root?: string): string[] {
  const clean = [...new Set(names.map(n => n.replace(/\s+/g, ' ').trim()).filter(Boolean))];
  if (clean.length > 3) throw new Error('give at most three names');
  const bad = clean.find(n => !NAME.test(n));
  if (bad) throw new Error('a name may hold letters, spaces, hyphens and apostrophes, up to 40 characters');
  writeText(file(root), JSON.stringify({ v: 1, names: clean }));
  return clean;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The question as being about the person: their names, longest first, become "the person" ("Eilidh's" "the person's"). */
export function asAboutThePerson(question: string, names: string[]): string {
  let q = question;
  for (const n of [...names].sort((a, b) => b.length - a.length)) {
    q = q.replace(new RegExp(`(?<![\\p{L}])${escapeRe(n)}(?:['’]s)?(?![\\p{L}])`, 'giu'), m => (/['’]s$/i.test(m) ? "the person's" : 'the person'));
  }
  return q;
}
