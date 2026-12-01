// Two wording follow-ups after the backup and demand-board changes: the Share page asks for as many characters as a new backup needs
// (SEAL_MIN_CHARS), and the Wishlist's interest message no longer prints a count the answer does not carry (a seller sees interest only
// after the week closes).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { SEAL_MIN_CHARS } from '../src/vault/seal.js';

const src = (f: string) => fs.readFileSync(`src/ui/${f}`, 'utf8');

describe('wording that follows the rules behind it', () => {
  it('the Share page asks for the passphrase length a new backup needs', () => {
    const t = src('share.ts');
    expect(t).toContain(`minlength="${SEAL_MIN_CHARS}" placeholder="Passphrase, ${SEAL_MIN_CHARS}+ characters"`);
    expect(t).not.toContain('Passphrase, 8+ characters');
  });
  it('the Wishlist interest message states the weekly rule and prints no count', () => {
    const t = src('wishlist.ts');
    expect(t).toContain("toast('Sent anonymously. A seller sees interest only after the week closes.')");
    expect(t).not.toMatch(/r\.interested\s*\+/);
  });
});
