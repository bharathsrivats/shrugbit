// Audit round 2 of 4b0c4c3: the Iron Chest check after an app's reply does the same work whether or not an item matches. Made-up values.
import { describe, it, expect } from 'vitest';
import { findChest, needleFor, chestWork } from '../src/chest/match.js';

describe('the Iron Chest check after a reply does the same work for a right and a wrong guess', () => {
  const needles = [needleFor({ id: 'a', kind: 'id', value: 'X4729183' })];
  const work = (t: string) => { const c0 = chestWork.compares; findChest(t, needles); return chestWork.compares - c0; };
  it('equal comparisons with an encoded copy present', () => {
    const enc = (s: string) => Buffer.from(s).toString('base64');
    const right = `ref X4729183 and ${enc('copy X4729183 here')}`;
    const wrong = `ref X5829173 and ${enc('copy X5829173 here')}`;
    expect(findChest(right, needles).length).toBe(1);
    expect(findChest(wrong, needles).length).toBe(0);
    expect(work(right)).toBe(work(wrong));
  });
});

describe('the check after a reply takes the same time for a right and a wrong guess (referee of aaa16b0)', () => {
  it('median right/wrong time within 0.97 to 1.03 over 200 alternating trials on twin chests', async () => {
    const { checkInSlice } = await import('../src/chest/chest.js');
    const question = 'is my account number 482916375 still on file?';
    const right = [needleFor({ id: 'a', kind: 'account', value: '482916375' })];
    const wrong = [needleFor({ id: 'a', kind: 'account', value: '739154826' })];
    expect(findChest(question, right).length).toBe(1);
    expect(findChest(question, wrong).length).toBe(0);
    const time = async (n: typeof right) => { const t0 = performance.now(); await checkInSlice(() => findChest(question, n)); return performance.now() - t0; };
    for (let i = 0; i < 10; i++) { await time(right); await time(wrong); }
    const r: number[] = [], w: number[] = [];
    for (let i = 0; i < 200; i++) { if (i % 2) { r.push(await time(right)); w.push(await time(wrong)); } else { w.push(await time(wrong)); r.push(await time(right)); } }
    const med = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return (b[99] + b[100]) / 2; };
    const ratio = med(r) / med(w);
    console.log(`right/wrong median ${med(r).toFixed(3)} / ${med(w).toFixed(3)} ms = ${ratio.toFixed(4)}`);
    expect(ratio).toBeGreaterThanOrEqual(0.97);
    expect(ratio).toBeLessThanOrEqual(1.03);
  }, 30_000);
});
