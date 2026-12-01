// D-ARENA (2026-11-21): on a rented server the system allocator kept memory in many arenas, so resident memory grew faster than
// the steady-state limit right after each start. Both deploy files cap it at two arenas for the Shrugbit process.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (p: string) => fs.readFileSync(path.resolve(import.meta.dirname, '..', p), 'utf8');

describe('the server deploy files cap the allocator at two arenas', () => {
  for (const f of ['deploy/docker-compose.yml', 'deploy/standby/docker-compose.yml']) {
    it(`${f} sets MALLOC_ARENA_MAX to 2 in a service environment`, () => {
      const lines = read(f).split('\n').filter(l => /^\s+MALLOC_ARENA_MAX:\s*"2"\s*$/.test(l));
      expect(lines.length).toBe(1);
    });
  }
  it('the image is built on glibc, where the setting has an effect', () => {
    expect(read('deploy/Dockerfile')).toMatch(/^FROM node:[0-9.]+-bookworm-slim/m);
  });
});
