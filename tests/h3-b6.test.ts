// The doctor's Node.js line uses the same floor as install.sh and package.json engines (20.19 or newer). It said ok for
// any 20.x, so a developer checkout on Node 20.0 to 20.18 was told all was well.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as doc from '../src/doctor.js';

type NodeCheck = (v: string) => { name: string; ok: boolean; blocking: boolean; fix?: string };
const nodeCheck = (doc as unknown as { nodeCheck?: NodeCheck }).nodeCheck;

describe('The doctor wants Node.js 20.19 or newer', () => {
  it('versions below 20.19, and one that cannot be read, are not ok and block, with a fix naming 20.19', () => {
    expect(typeof nodeCheck).toBe('function');
    for (const v of ['20.0.0', '20.5.0', '20.18.3', '19.9.0', '18.20.4', 'v20.18.0', 'garbage', '']) {
      const c = nodeCheck!(v);
      expect(c.ok, v).toBe(false);
      expect(c.blocking, v).toBe(true);
      expect(c.fix, v).toMatch(/20\.19 or newer/);
    }
  });
  it('20.19 and newer are ok (control)', () => {
    for (const v of ['20.19.0', '20.19.5', '20.20.1', '22.0.0', '24.11.1', 'v22.3.0']) expect(nodeCheck!(v).ok, v).toBe(true);
  });
  it('the floor is the one install.sh and package.json say, and the doctor uses it for its own Node line', async () => {
    const root = path.join(__dirname, '..');
    expect(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).engines.node).toBe('>=20.19.0');
    expect(fs.readFileSync(path.join(root, 'install.sh'), 'utf8')).toMatch(/"\$NODE_MINOR" -ge 19/);
    expect(fs.readFileSync(path.join(root, 'src', 'doctor.ts'), 'utf8')).toMatch(/out\.push\(nodeCheck\(process\.versions\.node\)\)/);
  });
});
