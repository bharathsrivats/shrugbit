import { describe, expect, it } from 'vitest';
import { secretWhy } from '../src/sentinel/analyze.js';
import { WITHHELD_LABEL } from '../src/sentinel/policy.js';
import { CHEST_REASON } from '../src/chest/chest.js';

// Found on the practice vault's note page (2026-10-21): an Iron Chest match read "looks like a an item in your Iron Chest",
// and every app's "held back" line called it a "password, key or card number".
describe('how a hidden secret is named to the person', () => {
  it('names an Iron Chest match as one, in plain English', () => {
    const why = secretWhy(CHEST_REASON);
    expect(why).toContain('Iron Chest');
    expect(why).not.toMatch(/\ba an\b/);
  });
  it('keeps the wording for a password or card number', () => {
    expect(secretWhy('password')).toBe('looks like a password: never shared through any connection');
  });
  it("the per-app held-back label covers Iron Chest items, which share the 'secret' state", () => {
    expect(WITHHELD_LABEL.secret).toContain('Iron Chest');
  });
});
