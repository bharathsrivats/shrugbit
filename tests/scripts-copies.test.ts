// Copies in notes written in other scripts (2026-10-04). Notes were compared on the letters a to z and digits only, so a
// note written in Japanese or Hindi became an empty string and every such note was an exact copy of the first. With two
// code-blind people's notes, the context an app reads kept 13 of a Japanese person's 19 shared notes (a hotel booking, a
// lesson and a cat-litter line went as "copies" of a fish-cake recipe), and Tidy offered her headache diary as a copy of
// a rubbish-day note. Real copies in those scripts must still be found, including one edited a little.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { compose } from '../src/context/compose.js';
import { tidySuggestions } from '../src/context/tidy.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const vault = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-scripts-copies-')); roots.push(r); return r; };
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const note = (root: string, title: string, text: string, days = 5) => addItem({ kind: 'note', title, text, share: 'personal', shareExplicit: true, created: daysAgo(days) } as never, root);
const included = (root: string) => compose(listContext(root), { maxTokens: 50_000 }).receipt.included.length;

describe('notes in Japanese and Hindi are not all copies of one another', () => {
  it('different notes all reach the context; a copy does not', () => {
    const root = vault();
    note(root, '夕飯', 'ちくわの磯辺揚げ（お弁当用）');
    note(root, '予約', 'ホテルの和食「花水木」個室（予約名：村上）');
    note(root, '猫', '・綿棒、コットン ・ちくわの猫砂（鉱物系）');
    note(root, 'हिसाब', 'दूधवाले का हिसाब महीने के आख़िर में');
    note(root, 'सब्ज़ी', 'आलू, प्याज़, टमाटर, धनिया');
    expect(included(root)).toBe(5);
    note(root, '夕飯 (2)', 'ちくわの磯辺揚げ（お弁当用）');
    note(root, 'सब्ज़ी (2)', 'आलू, प्याज़, टमाटर, धनिया');
    expect(included(root)).toBe(5);
  });
  it('a note of emoji only is a copy only of the same emoji', () => {
    const root = vault();
    note(root, 'one', '🎂🎉');
    note(root, 'two', '🌧️☔');
    expect(included(root)).toBe(2);
  });
  it('Tidy offers the edited copy of a Japanese list, and no unrelated note', () => {
    const root = vault();
    note(root, '買い物', '土曜のスーパー\n・卵、牛乳、納豆、豆腐\n・豚こま（豚汁用 200g）、鶏むね\n・大根、にんじん、ごぼう、ねぎ\n・味噌（なくなりそうなら）\n・ヨーグルト、バナナ', 90);
    note(root, '買い物（コピー）', '・卵、牛乳、納豆、豆腐\n・豚こま（豚汁用200g）、鶏むね\n・大根、にんじん、ごぼう、ねぎ\n・味噌\n・ヨーグルト、バナナ\n・キッチンペーパー', 20);
    note(root, '頭痛ダイアリー', '8/2 左こめかみズキズキ、雨の前に。2時間でマシ\n8/23 軽め、飲まずに寝た', 40);
    note(root, 'ごみの日', '燃えるごみ 月・木\n資源ごみ（びん・缶・古紙） 火', 40);
    const copies = tidySuggestions(root).items.filter(i => i.kind === 'copy').map(i => i.title);
    expect(copies).toEqual(['買い物（コピー）']);
  });
});
