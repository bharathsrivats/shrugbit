// Found by the third red-team (2026-10-22): `guard wrap` writes each server's name after --name, and options were found by
// searching the whole list, so a server named "--trust-destinations" ran with Positive Pay off.
import { describe, expect, it } from 'vitest';
import { parseGuardArgs } from '../src/guard/guard-args.js';

const base = ['node', 'shrugbit', 'guard'];
describe('guard options', () => {
  it('a server named like an option is only a name', () => {
    for (const name of ['--trust-destinations', '--allow-media', '--allow-secrets-out', '--allow-areas']) {
      const g = parseGuardArgs([...base, '--name', name]);
      expect(g).toEqual({ name, allowAreas: [], allowMedia: false, trustDestinations: false, allowSecretsOut: false });
    }
  });
  it('areas named as a server name are not allowed', () => {
    expect(parseGuardArgs([...base, '--name', '--allow-areas', 'health']).allowAreas).toEqual([]);
  });
  it('the person\'s own options still work', () => {
    expect(parseGuardArgs([...base, '--name', 'Mail', '--allow-areas', 'health,money', '--allow-media', '--trust-destinations', '--allow-secrets-out']))
      .toEqual({ name: 'Mail', allowAreas: ['health', 'money'], allowMedia: true, trustDestinations: true, allowSecretsOut: true });
  });
});
