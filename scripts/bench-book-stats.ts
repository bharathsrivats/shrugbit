/** Shared helpers for the Benchmark Book scripts (bench-book-*.ts): intervals and the run header. Measurement only. */
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';

/** Wilson score interval for k of n (95%). */
export function wilson(k: number, n: number, z = 1.959964): { lo: number; hi: number } {
  if (n === 0) return { lo: 0, hi: 1 };
  const p = k / n; const z2 = z * z;
  const c = (p + z2 / (2 * n)) / (1 + z2 / n);
  const h = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return { lo: Math.max(0, c - h), hi: Math.min(1, c + h) };
}
/** "k of n (p%, 95% Wilson lo to hi%)" plus, for k = 0, the rule-of-three upper bound 3/n. */
export function prop(k: number, n: number): { k: number; n: number; rate: number; wilson95: [number, number]; ruleOfThreeUpper?: number } {
  const w = wilson(k, n);
  return { k, n, rate: n ? k / n : NaN, wilson95: [w.lo, w.hi], ...(k === 0 && n > 0 ? { ruleOfThreeUpper: 3 / n } : {}) };
}
export const sh = (c: string): string => { try { return execSync(c, { encoding: 'utf8' }).trim(); } catch { return ''; } };
export const sha256File = (f: string): string => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
export function header(command: string) {
  return {
    command, commit: sh('git rev-parse --short HEAD'), machine: sh('sysctl -n hw.model'), cores: os.cpus().length, memoryGB: Math.round(os.totalmem() / 2 ** 30),
    node: process.version, loadAtStart: sh('uptime').replace(/^.*load averages?:\s*/, ''), startedAt: new Date().toISOString(),
  };
}
export const loadNow = (): string => sh('uptime').replace(/^.*load averages?:\s*/, '');
export const quantile = (xs: number[], p: number): number => { const s = xs.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
