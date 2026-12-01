// Background model work steps aside while someone waits on the model, and is slowed, never starved.
import { describe, it, expect } from 'vitest';
import { interactive, interactiveBusy, resetInteractive, yieldToInteractive } from '../src/understand/ollama.js';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

describe('model priority', () => {
  it('no waiting when nobody is waiting on the model', async () => {
    // After any answer, background work keeps stepping aside for five seconds (a follow-up question is likely): start
    // from a quiet state, whatever ran before this test.
    resetInteractive();
    const t0 = Date.now();
    await yieldToInteractive(2000);
    expect(Date.now() - t0).toBeLessThan(100);
  });
  it('waits while an answer is being made, and never past its cap', async () => {
    const answer = interactive(async () => { await sleep(300); return 'done'; });
    expect(interactiveBusy()).toBe(true);
    const t0 = Date.now();
    await yieldToInteractive(1200);
    const waited = Date.now() - t0;
    expect(await answer).toBe('done');
    expect(waited).toBeGreaterThanOrEqual(290);
    expect(waited).toBeLessThan(1600);
    expect(interactiveBusy()).toBe(false);
  });
});
