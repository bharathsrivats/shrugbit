// The panic page after a wrong code and then the right one: the red
// "That is not the panic code." stayed on screen beside "Done.", so a person in a hurry read both at once. The page's own handler,
// taken from the rendered page and run against a stand-in page: after success the last message is the plain done message, never
// the earlier error; after a failure "Done." is not left showing.
import { describe, expect, it } from 'vitest';
import vm from 'node:vm';
import { renderPanic } from '../src/ui/vault.js';

function handler(): string {
  const html = renderPanic('n');
  const start = html.indexOf("document.getElementById('panic').addEventListener('submit'");
  expect(start).toBeGreaterThan(-1);
  const end = html.indexOf('\n});', start);
  return html.slice(start, end + 4);
}

function run(results: Array<'wrong' | 'right'>) {
  const toasts: Array<{ msg: string; error: boolean }> = [];
  const done = { hidden: true };
  let submit: ((e: unknown) => Promise<void>) | null = null;
  const form = { addEventListener: (_: string, f: (e: unknown) => Promise<void>) => { submit = f; }, reset() {}, code: { value: '' } };
  let i = 0;
  const ctx = vm.createContext({
    document: { getElementById: (id: string) => (id === 'panic' ? form : id === 'panic-done' ? done : null) },
    api: async () => { if (results[i++] === 'wrong') throw new Error('That is not the panic code.'); return { ok: true }; },
    toast: (msg: string, kind?: boolean) => { toasts.push({ msg, error: kind === true }); },
  });
  vm.runInContext(handler(), ctx);
  return { toasts, done, send: () => submit!({ preventDefault() {}, target: form }) };
}

describe('panic page: no stale error beside "Done."', () => {
  it('a wrong code, then the right one: the last message is not the error', async () => {
    const p = run(['wrong', 'right']);
    await p.send(); await p.send();
    expect(p.done.hidden).toBe(false);
    const last = p.toasts.at(-1)!;
    expect(last.error).toBe(false);
    expect(last.msg).not.toMatch(/not the panic code/);
  });
  it('the right code, then a wrong one: "Done." is not left showing beside the error', async () => {
    const p = run(['right', 'wrong']);
    await p.send(); await p.send();
    expect(p.toasts.at(-1)!.error).toBe(true);
    expect(p.done.hidden).toBe(true);
  });
});
