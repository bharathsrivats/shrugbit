/**
 * The product's name, in one place for the running code. The name is set here once; `scripts/rename.ts`
 * changes it everywhere in one command and rewrites the two lines below: today's values move into LEGACY, newest first.
 *
 * LEGACY exists so nothing made under an earlier name is lost: settings variables, the data folder in the home folder,
 * the Keychain item that holds the vault key, and recovery keys that start with the earlier name all keep working.
 * Nothing new is ever written under a LEGACY name.
 *
 * Never derived from these values (they are fixed for good, whatever the product is called): the encryption and
 * signature labels, the vault and backup format tags, the note header key and the session cookie names. The rename
 * script keeps a list of them and refuses to run if a replacement would touch one.
 */
export interface Brand {
  /** How the name is shown to people, in pages, messages and documents. */
  name: string;
  /** The short lowercase form: the command, the package, the data folder in the home folder. */
  slug: string;
  /** The start of every settings variable, before the underscore. */
  envPrefix: string;
}

// scripts/rename.ts rewrites the next two lines; keep each on one line, in this shape.
export const BRAND: Brand = { name: 'Shrugbit', slug: 'shrugbit', envPrefix: 'SHRUGBIT' };
export const LEGACY: readonly Brand[] = [];

/**
 * Where the project lives, as the shareable cards show it ("runs on my own computer · <this>", src/ui/receipt.ts): the one
 * way back to the project from a card someone shared. The same for everyone: never a referral code, an id or anything per
 * person. A placeholder until the project has a public address; it follows a rename by itself until then. Set it here,
 * and only here, as plain text (no query string).
 */
export const PROJECT_URL: string = `${BRAND.slug}`;

/** True for a settings variable of this program, under today's name or any earlier one (what a tool server behind Guard must never receive). */
export function isOwnSetting(key: string, current: Brand = BRAND, legacy: readonly Brand[] = LEGACY): boolean {
  return [current, ...legacy].some(b => key.startsWith(`${b.envPrefix}_`) && key.length > b.envPrefix.length + 1);
}

/** What a recovery key starts with: the name in capitals, letters and digits only. */
export function recoveryPrefix(b: Brand): string {
  return b.name.toUpperCase().replace(/[^A-Z0-9]/g, '');
}
