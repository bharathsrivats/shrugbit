// "Pin code: 221005" is an Indian postal code, not a secret (2026-10-10). The password rule read "pin"
// followed by a colon as a PIN and made the whole line a secret, so an address held back like a password. Six digits whose
// first is 1 to 8 after "pin code" are now left to the sorter like any address. Every real PIN stays a secret: four digits,
// a UPI or ATM PIN, and a bare "PIN: 221005" (six digits after PIN may be a UPI PIN).
import { describe, it, expect } from 'vitest';
import { ruleSilos } from '../src/context/silo.js';

const secret = (t: string) => ruleSilos(t).secret;

describe('an Indian postal code after "pin code"', () => {
  it('is not a secret', () => {
    for (const t of ['Pin code: 221005', 'Send it to Lanka, Varanasi, Pin code: 221005', 'PIN code: 400 001', 'pin code is 560034']) expect(secret(t), t).toBe(false);
  });
  it('every PIN is still a secret', () => {
    for (const t of ['PIN: 221005', 'PIN: 4821', 'Pin code: 4821', 'UPI PIN 482193', 'ATM pin is 7731', 'pin code: 9821', 'Pin code: 012345', 'Pin code: 2210056', 'card PIN 4821', 'password: Sommer2024']) expect(secret(t), t).toBe(true);
  });
});
