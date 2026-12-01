// RW-4 (2026-11-28): the agent-priced requests switch read a file with two "on" keys ({"on":false,"on":true}, JSON.parse keeps
// the last), an escaped key or extra fields as on. Only the exact shape Shrugbit writes reads as on now. A byte-order mark is removed
// by the vault's text reader for every file before this check, so a BOM before an exact {"on":true} still reads as on (stated).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agentRewardsOn, setAgentRewards, AGENT_REWARDS_FILE } from '../src/demand/rewards-setting.js';
import { rewardsCard } from '../src/ui/verify.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

describe('rewards switch reads only exact on (RW-4)', () => {
  it('a duplicate key, an escaped key or an extra field reads as off; what Shrugbit writes reads as on', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-rewards-exact-'));
    roots.push(root);
    const f = path.join(root, AGENT_REWARDS_FILE);
    for (const raw of ['{"on":false,"on":true}', '{"on":false,"\\u006fn":true}', '{"on":true,"on":true}', '{"on":true,"extra":1}', '{ "on": true }']) {
      fs.writeFileSync(f, raw);
      expect(agentRewardsOn(root), JSON.stringify(raw)).toBe(false);
    }
    setAgentRewards(true, root);
    expect(agentRewardsOn(root)).toBe(true);
    fs.writeFileSync(f, '{"on":true}');
    expect(agentRewardsOn(root)).toBe(true);
  });
});

describe('the Verify page says receipts outlive a revoked app (RW-3)', () => {
  it('the rewards card states it in plain words', () => {
    const html = rewardsCard({ on: false, usable: true, why: null, requests: 0, answered: 0, refused: 0, credits: 0, note: '', unit: 'credits (simulated)' });
    expect(html).toMatch(/Receipts stay after you revoke the app that asked/);
  });
});
