// Guard logs an answer it cut as "ok" with a detail that starts "withheld" (src/guard/guard.ts). The Apps page said of that row
// "Guard checked something an app was about to send, and let it go." (audit E, 30 November 2026): wrong direction, and parts were
// held back. The row now says so; a row with nothing withheld reads as before.
import { describe, it, expect } from 'vitest';
import { accessWords } from '../src/ui/access-words.js';
import type { AccessEntry } from '../src/connect/ledger.js';

const row = (o: Partial<AccessEntry>): AccessEntry => ({ ts: '2026-11-30T10:00:00.000Z', grantId: null, vendor: 'Guard: mail', surface: 'guard', action: 'tools/call read_mail', ids: [], bytes: 10, outcome: 'ok', ...o } as AccessEntry);

describe('the Apps page says what Guard did with an answer it cut', () => {
  it('an answer with parts withheld is not "let go"', () => {
    const w = accessWords(row({ detail: 'withheld 2 iron-chest' }), () => null);
    expect(w.sentence).toBe('Guard checked an answer coming back to an app and held parts of it back.');
    expect(w.sentence).not.toContain('let it go');
  });
  it('(control) nothing withheld reads as before, and a stop still reads as a stop', () => {
    expect(accessWords(row({}), () => null).sentence).toBe('Guard checked something an app was about to send, and let it go.');
    expect(accessWords(row({ outcome: 'denied', detail: 'an Iron Chest item' }), () => null).sentence).toBe('Guard stopped something an app was about to send. Refused.');
  });
});
