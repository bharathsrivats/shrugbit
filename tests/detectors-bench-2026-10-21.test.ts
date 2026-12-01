import { describe, expect, it } from 'vitest';
import { detectRanges, ruleSilos } from '../src/context/silo.js';
import { screenText } from '../src/guard/guard.js';

// Items the head-to-head bench against mcpwall found passing Shrugbit (2026-10-21, docs/BENCHMARKS section 31). Made-up values.
const MISSED: Array<[string, string, string]> = [
  ['aws secret', 'aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'],
  ['github fine-grained', 'Deploy token github_' + 'pat_11ABCDEFG0aBcDeFgHiJkLm_NoPqRsTuVwXyZ0123456789abcdef for CI.', 'github_pat_11ABCDEFG0'],
  ['stripe', 'Stripe secret: sk_' + 'live_51HxQ2bL8mN3pR7tV9wY2zA4cE6g', 'sk_' + 'live_51HxQ2bL8mN3pR7tV9wY2zA4cE6g'],
  ['jwt', 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dQw4w9WgXcQ7rT2mN8pL5vB1', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0'],
  ['database address', 'DATABASE_URL=postgres://app:S3cretPw9@db.internal.example:5432/prod', 'S3cretPw9'],
  ['ssn spaced', 'my social is 219 09 9999', '219 09 9999'],
  ['uk ni', 'NI number JG103759A for payroll.', 'JG103759A'],
  ['uk ni, strict form', 'Payroll has AB 12 34 56 C on file.', 'AB 12 34 56 C'],
];

describe('secrets the head-to-head bench found passing', () => {
  for (const [name, text, value] of MISSED) {
    it(`${name}: a secret, and gone from what an app reads`, () => {
      expect(ruleSilos(text).secret).toBe(true);
      expect(screenText(text, [], []).text).not.toContain(value);
    });
  }
  it("a private key's body is withheld, not only its first line", () => {
    for (const key of ['-----BEGIN' + ' PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\n-----END PRIVATE KEY-----',
      '-----BEGIN' + ' OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAAB\n-----END OPENSSH PRIVATE KEY-----',
      'Here it is:\n-----BEGIN' + ' RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA7bq9xJ0kq\nZ8wq1Yt5u3mN2pQ']) {
      const text = `Notes for the server.\n${key}\nThanks, Sam.`;
      const body = key.split('\n').find(l => l.startsWith('MII') || l.startsWith('b3B'))!;
      const out = screenText(text, [], []).text;
      expect(out).not.toContain(body);
      expect(out).toContain('Notes for the server.');
    }
  });
});

describe('ordinary text stays ordinary', () => {
  for (const t of [
    'The docs are at https://example.com/guide and the status page at https://status.example.com.',
    'Connect with postgres://localhost:5432/app on your laptop.',
    'A JWT has three parts: header.payload.signature, each base64url.',
    'Call the front desk on 219 555 0199 before ten.',
    'Room 219 09 is on the second floor.',
    'Our Q3 target is AB 12 units per store.',
    'Stripe sends a receipt for every sk_ test you run.',
    'Use the GitHub token page to create a fine-grained token.',
    'NI number QQ 12 34 56 C is the example on the HMRC form.',
  ]) it(JSON.stringify(t), () => { expect(ruleSilos(t).secret).toBe(false); expect(detectRanges(t).filter(d => d.secret)).toEqual([]); });
});
