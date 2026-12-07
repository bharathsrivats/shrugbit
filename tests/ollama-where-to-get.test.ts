// Every place that sends a person to ollama.com for Ollama also says which Ollama failed to load the sorting model
// (a list of places made by hand missed one twice).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..');
const walk = (d: string): string[] => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
/** A line that sends a person to get it: a link or the words "ollama.com" (a cloud model's host address in code is not one). */
const sends = (line: string) => /ollama\.com/.test(line) && !/remote_host/.test(line);
const says = /Homebrew\\?'s Ollama 0\.40\.21 failed to load|OLLAMA_WHICH|WILL_NOT_LOAD_FIX/;

describe('wherever a person is sent to get Ollama', () => {
  const files = ['README.md', ...walk('docs').filter(f => f.endsWith('.md')), ...walk('src').filter(f => f.endsWith('.ts'))];
  // The Home screen (src/ui/welcome.ts) is exempt since 2026-12-05: it says only "install Ollama from ollama.com", with no version note.
  const HOME = "src/ui/welcome.ts";
  const sending = files.filter(f => fs.readFileSync(path.join(root, f), 'utf8').split('\n').some(sends));

  it('finds the places', () => { expect(sending).toEqual(expect.arrayContaining(['README.md', 'src/doctor.ts', 'src/ui/welcome.ts'])); });

  it('each such line says it too', () => {
    const bare = sending.filter(f => f !== HOME).flatMap(f => fs.readFileSync(path.join(root, f), 'utf8').split('\n').map((l, i) => ({ l, at: `${f}:${i + 1}` })).filter(x => sends(x.l) && !says.test(x.l)).map(x => x.at));
    expect(bare).toEqual([]);
  });
});
