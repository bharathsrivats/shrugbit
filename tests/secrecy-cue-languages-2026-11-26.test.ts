// Secrecy said in words, in eight more languages (2026-11-26): the same narrow cues as the English ones
// (src/sentinel/secrecy-languages.ts), the same hold. Before, such a line filed in an everyday area reached apps.
// Every example is made up for this test.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { composeExport } from '../src/sentinel/policy.js';
import { closedAreas } from '../src/context/closed.js';
import { headingCue, secrecyCue } from '../src/sentinel/secrecy.js';

// For each language: lines that must wait, and look-alikes that must stay open.
const LANGUAGES: Record<string, { held: string[]; open: string[] }> = {
  Japanese: {
    held: ['このことは誰も知らない。', '姉だけが知っている。', '母はまだ知らない。', '誰にも言わないで。', '父には言わないでね。', 'これは内緒にしてね。', '秘密にしておいて。', 'ここだけの話だけど、店を閉める。', '母に内緒で引っ越す。', '妻へのサプライズを考えている。'],
    open: ["彼女のサプライズに感動した。", '母だけが知っている味がある。', '彼はまだ知らない単語が多い。', '私には言わないで、結末は。', '誰も知らない名曲を見つけた。', '私は英語しか知らない。', '成功の秘密は早起きです。', '秘密の花園を読んだ。', '先生に言わないといけない。', '映画の結末は知らない。', 'サプライズ人事に驚いた。', 'バスがいつ来るか誰も知らないらしいね、と彼は笑った。'],
  },
  Chinese: {
    held: ['这件事还没人知道。', '只有我妹妹知道。', '只有妈妈知道。', '爸爸还不知道。', '别告诉妈妈。', '請不要告訴任何人。', '不要跟别人说。', '请保密。', '千万别说出去。', '我瞒着家人辞了职。', '准备给妈妈一个惊喜。'],
    open: ['只有我妈妈知道怎么做这道菜。', '他还不知道怎么做饭。', '别跟他说话。', '能不能告诉他时间？', '妈妈背着孩子。', '没人知道答案是什么。', '别告诉我结局。', '成功的秘密是坚持。', '我们签了保密协议。', '我不知道几点开门。', '只有会员才能知道价格。', '天气真是个惊喜。'],
  },
  Arabic: {
    held: ['لا أحد يعرف بهذا.', 'فقط أختي تعرف.', 'أمي لا تعرف بعد.', 'لا تخبر أحداً.', 'لا تقولي لأمي.', 'هذا سر بيننا.', 'بيني وبينك، سأترك العمل.', 'سافرت دون علم أبي.', 'أخفيت الأمر عن زوجي.', 'نحضر مفاجأة لأمي.'],
    open: ['لا أحد يعرف الإجابة عن هذا السؤال الصعب.', 'سر النجاح هو الصبر.', 'لا تخبرني بنهاية الفيلم.', 'لا أعرف متى يفتح المتجر.', 'هذا سر النجاح.', 'كانت مفاجأة جميلة.'],
  },
  Hindi: {
    held: ['किसी को नहीं पता।', 'सिर्फ मुझे पता है।', 'माँ को अभी नहीं पता।', 'किसी को मत बताना।', 'पापा को मत बताना।', 'इसे राज़ रखना।', 'यह बात हमारे बीच ही रहे।', 'मैंने माँ से यह बात छुपाई।', 'मम्मी के लिए सरप्राइज़ है।'],
    open: ['बस मुझे पता नहीं।', 'किसी को नहीं पता कि बस कब आएगी।', 'मुझे नहीं पता।', 'सफलता का राज़ मेहनत है।', 'मुझे फिल्म का अंत मत बताना।', 'क्या सरप्राइज़ था!'],
  },
  Spanish: {
    held: ['Nadie lo sabe todavía.', 'Solo mi hermana lo sabe.', 'Mi madre todavía no lo sabe.', 'No se lo digas a nadie.', 'No le cuentes nada a mamá.', 'Guárdame el secreto.', 'Que quede entre nosotros.', 'Me voy a escondidas de mi padre.', 'Es una sorpresa para mi mujer.'],
    open: ["Fue una sorpresa para mi padre.", 'Solo mi abuela sabe hacer este pan.', 'Nadie sabe cuándo llega el autobús.', 'No me digas.', 'El secreto de la paella es el caldo.', 'No sé a qué hora abren.', '¡Qué sorpresa verte!', 'Solo el servidor sabe la clave.'],
  },
  German: {
    held: ['Niemand weiß davon.', 'Davon weiß noch niemand.', 'Nur meine Schwester weiß es.', 'Mama weiß noch nichts davon.', 'Sag es niemandem.', 'Erzähl Papa nichts.', 'Behalt das bitte für dich.', 'Das bleibt unter uns.', 'Ich spare heimlich vor meinem Mann.', 'Eine Überraschungsparty für Oma ist geplant.'],
    open: ["Das war eine Überraschung für mich.", 'Niemand weiß, wann der Bus kommt.', 'Niemand weiß die Antwort.', 'Sag mir nicht das Ende.', 'Das Geheimnis guter Soße ist Zeit.', 'Was für eine Überraschung!', 'Er kennt keinen anderen Weg.'],
  },
  Portuguese: {
    held: ['Ninguém sabe ainda.', 'Ninguém pode saber.', 'Só a minha irmã sabe.', 'A minha mãe ainda não sabe.', 'Não conte a ninguém.', 'Não digas nada ao meu pai.', 'Guarda este segredo.', 'Isso fica entre nós.', 'Saí escondido da minha mãe.', 'É uma surpresa para a minha mulher.'],
    open: ["Foi uma surpresa para a minha mãe.", 'Só a minha avó sabe fazer este bolo.', 'Ninguém sabe quando chega o ônibus.', 'Não me conte o final.', 'O segredo do bolo é o forno.', 'Não sei a que horas abre.', 'Que surpresa boa!'],
  },
  French: {
    held: ['Personne ne le sait.', "Personne n'est au courant.", 'Seule ma sœur le sait.', 'Maman ne le sait pas encore.', 'Ne le dis à personne.', "N'en parle pas à maman.", 'Garde ça pour toi.', 'Ça reste entre nous.', "Je pars à l'insu de mes parents.", 'Une fête surprise pour Léa se prépare.'],
    open: ["Ce fut une surprise pour lui.", 'Seul mon père sait réparer ce moteur.', 'Personne ne sait quand le bus arrive.', 'Ne me dis pas la fin.', 'Le secret de la sauce, c’est le temps.', 'Quelle surprise !', 'Une personne sait réparer ce vélo.', 'Je ne sais pas à quelle heure ça ouvre.'],
  },
};

describe('the cue in eight languages', () => {
  for (const [name, { held, open }] of Object.entries(LANGUAGES)) {
    it(`${name}: holds the secrecy lines, in a heading too, and leaves the look-alikes open`, () => {
      expect(held.filter(t => !secrecyCue(t))).toEqual([]);
      expect(held.filter(t => !headingCue(`## ${t}`))).toEqual([]);
      expect(open.filter(t => secrecyCue(t) || headingCue(`## ${t}`))).toEqual([]);
    });
  }
  it('reads 100,000 characters of hostile text in linear time', () => {
    const big = (u: string, n: number) => u.repeat(Math.ceil(n / u.length)).slice(0, n);
    const units = ['誰も', '母に', 'サプライズ', '只有我', '给妈妈', '别跟他', 'لا احد ', 'اخفي ', 'किसी को ', 'माँ ', 'nadie ', 'no le ', 'niemand ', 'sag es ', 'nur der ', 'ninguém ', 'não ', 'personne ', 'ne le ', 'surprise pour ', ' ', '́', 'ạ́', '़', 'ً'];
    for (const u of units) {
      const t0 = performance.now(); secrecyCue(big(u, 25_000)); const a = performance.now() - t0;
      const t1 = performance.now(); secrecyCue(big(u, 100_000)); const b = performance.now() - t1;
      expect(b, JSON.stringify(u)).toBeLessThan(Math.max(300, 10 * a));
    }
  });
});

const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

describe('through the sorter and the export', () => {
  const OK = 'The corner bakery on Wexley Road opens at seven.';
  let root = '';
  beforeAll(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-secrecy-lang-'));
    made.push(dir);
    root = path.join(dir, 'vault');
    addItem({ kind: 'note', text: OK, share: 'personal' }, root);
    for (const { held, open } of Object.values(LANGUAGES)) for (const t of [...held, ...open]) addItem({ kind: 'note', text: t, share: 'personal' }, root);
    for (const a of analyzeVault(root)) for (const s of a.spans) if (s.unit !== 'heading') recordUser(root, a.file.id, s.key, { silo: 'other', sub: 'misc' });
  });
  it('every secrecy line waits and none is exported; the look-alikes are shared', () => {
    const analyses = analyzeVault(root);
    const { markdown } = composeExport(analyses, 'shareable', { maxTokens: 100_000, audience: 'a test', closed: closedAreas(root) });
    expect(markdown).toContain(OK);
    for (const { held, open } of Object.values(LANGUAGES)) {
      for (const t of held) {
        const note = analyses.find(a => a.file.body.trim() === t)!;
        expect(note.spans.map(s => s.state), t).not.toContain('shareable');
        expect(markdown.includes(t), t).toBe(false);
      }
      for (const t of open) expect(analyses.find(a => a.file.body.trim() === t)!.spans.map(s => s.state).filter(s => s !== 'shareable'), t).toEqual([]);
    }
  });
});
