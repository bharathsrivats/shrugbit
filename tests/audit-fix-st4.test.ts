// Audit 2026-11-19, ST-4 (the same as backup-recovery BR-10): a passphrase of twelve emoji was refused as "built on a common password or a
// keyboard run", which is not why. It is still refused (emoji and symbols are not counted toward strength), now for the true reason.
import { describe, it, expect } from 'vitest';
import { newPassphraseProblem, weakPassphrase } from '../src/secure/passphrase.js';

describe('ST-4: too few letters or digits is said as such', () => {
  it.each(['🌻🌻🌼🌼🌷🌷🌹🌹🌺🌺🌸🌸', '!@#$%^&*()_+{}|:<>?', '🌻 sun 🌼 🌷 day 🌹 🌺'])('%s', p => {
    const why = weakPassphrase(p);
    expect(why).toMatch(/at least 8 letters or digits/);
    expect(why).not.toMatch(/common password|keyboard run/);
    expect(newPassphraseProblem(p, p)).toMatch(/at least 8 letters or digits.*Nothing changed\.$/);
  });
  it('the other reasons and the good passphrases are as before', () => {
    expect(weakPassphrase('password1234')).toMatch(/common password/);
    expect(weakPassphrase('🌻 lantern pebble orbit meadow 🌼')).toBeNull();
    expect(weakPassphrase('correct horse battery staple')).toBeNull();
  });
});
