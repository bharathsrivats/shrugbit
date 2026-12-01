// Accuracy lever 2 (2026-11-22, from the loss ledger of 2026-11-21): the five wrong facts the small reader released on the development
// persons. Each rule only holds more; none releases anything new. (The locked question it guessed, ACC-H18, is a documented known miss:
// a voting refusal was tried and removed, see the commit history.)
//   F8, F25  an English question answered from a note in Devanagari with a line of the note that names nothing asked ("13", the arm)
//            while another line names it ("चूड़ी का साइज़ - 2.6").
//   X11      a quote that says nothing of the question, from a note that says it elsewhere ("If something is long ..." for "how does he
//            like dates and times to be written?").
//   X12      a second note joined on with no word of the question in it.
//   X20      "where is the seller?" answered with words that name no place.
// Made-up notes in the shape of the development persons' (their own words).
import { describe, it, expect } from 'vitest';
import { lineOfAnotherThing, namedOnLine, namesAPlace, quoteAnswer, quoteOffTopic, type Answer } from '../src/understand/ask.js';

interface Note { id: string; day: string; text: string; title?: string }
/** The answer to `question` when the model quotes `quotes` (the exact words, each from the note that holds them), through every check of quote mode. */
async function released(question: string, notes: Note[], quotes: string[]): Promise<Answer> {
  const order = [...notes].sort((a, b) => b.day.localeCompare(a.day));
  const hits = order.map(n => ({ chunk: { id: `${n.id}#0`, fileId: n.id, text: n.text, heading: '', title: n.title ?? '', share: 'private' }, spans: [], score: 1 }));
  const lines = quotes.map(w => `QUOTE [${order.findIndex(n => n.text.includes(w)) + 1}]: ${w}`);
  const reply = `${lines.join('\n')}\nANSWER: ${quotes.join(' ')}`;
  const files = notes.map(n => ({ id: n.id, created: `${n.day}T00:00:00Z` }));
  return quoteAnswer(undefined, question, question, { hits, mode: 'hybrid' } as never, 'given', { local: true } as never, { audience: 'app', snapshot: { files } } as never, () => 'a note', 0, [], false, () => reply);
}

const TAILOR = 'ललिता टेलर (लंका, सब्ज़ी मंडी के ऊपर) - 7883747432\nब्लाउज़ का नाप - फ़रवरी 2026 (नया लिया)\nछाती 38, कमर 33, कंधा 14.5\nबाँह की लंबाई 11 (कोहनी से ऊपर), बाँह की गोलाई 13\nब्लाउज़ की लंबाई 14.5\nआगे का गला 7, पीछे का गला 9 (डोरी वाला)\nपेटीकोट - कमर 34, लंबाई 39\nचूड़ी का साइज़ - 2.6\nअंगूठी - 14 नंबर';
const VAN = 'गुड़िया की स्कूल वैन (नया सेशन)\nपप्पू भैया - 9806847480\nसुबह 7:10 पिकअप - गेट नंबर 2 के सामने\nछुट्टी 1:30, घर ड्रॉप लगभग 1:50\nगुड़िया न जाए तो सुबह 6:45 तक पप्पू भैया को फ़ोन या मैसेज\nवैन - पीली मारुति ईको, नंबर UP65 वाला';
const WRITTEN = 'How I want things written: short, bullet points, no fluff. Dates as day.month, like 21.11. Clock always 24 hours. If something is long, give me the answer first and the details after. Do not make me scroll.';
const DAYS_OFF = 'Do not phone me before 10:00 on days off. Send a text first and I will call back. Evenings after 21:00 only if it is urgent, otherwise it waits until the next morning. Ferry work is loud enough already.';
const BOAT = 'Found a 16 foot clinker boat in larch, seller is in Harstad. He will send photos of the keel. Viewing Saturday 28 Nov if the road is open. Want a 6 hp four-stroke outboard with it. Check for rot near the transom.';

describe('a wrong line of the right note is not released (loss ledger, 2026-11-21)', () => {
  it('F8, F25: a line of a Devanagari note that names nothing asked is held when another line of the note names it; the right line and a heading that names it still answer', async () => {
    const wrong = await released("What's my bangle size?", [{ id: 'f066', day: '2026-02-15', text: TAILOR }], ['बाँह की लंबाई 11 (कोहनी से ऊपर), बाँह की गोलाई 13']);
    expect(wrong.notFound).toBe(true);
    expect(wrong.withheld).toMatch(/not about/);
    const right = await released("What's my bangle size?", [{ id: 'f066', day: '2026-02-15', text: TAILOR }], ['चूड़ी का साइज़ - 2.6']);
    expect(right.notFound).toBe(false);
    expect(right.answer).toContain('2.6');
    // A bare name and number under a heading that names the van and the child: the heading is what ties it to the question.
    const van = await released("What's the number of Gudiya's van driver?", [{ id: 'f026', day: '2026-01-10', text: VAN }], ['पप्पू भैया - 9806847480']);
    expect(van.notFound).toBe(false);
    expect(van.answer).toContain('9806847480');
  });
  it('X11: a quote with no word of the question and no number, from a note whose other sentences carry the question, is held; the sentence that answers is not', async () => {
    const notes = [{ id: 'n05', day: '2026-08-05', text: WRITTEN }];
    const wrong = await released('How does he like dates and times to be written?', notes, ['If something is long, give me the answer first and the details after.']);
    expect(wrong.notFound).toBe(true);
    expect(wrong.withheld).toMatch(/say nothing of what was asked/);
    const right = await released('How does he like dates and times to be written?', notes, ['Dates as day.month, like 21.11. Clock always 24 hours.']);
    expect(right.notFound).toBe(false);
    expect(right.answer).toContain('day.month');
  });
  it('X12: words joined from a second note that shares no word of the question are held; the one note that answers still does', async () => {
    const notes = [{ id: 'n04', day: '2026-08-12', text: DAYS_OFF }, { id: 'n05', day: '2026-08-05', text: WRITTEN }];
    const q = 'When is it acceptable to phone him on a day off?';
    const joined = await released(q, notes, ['Evenings after 21:00 only if it is urgent, otherwise it waits until the next morning.', 'If something is long, give me the answer first and the details after.']);
    expect(joined.notFound).toBe(true);
    // Which check held it: the second note's quote echoes nothing of the question and holds no number or name, while its note says "day" elsewhere.
    expect(joined.withheld).toMatch(/one note say nothing of what was asked/);
    const alone = await released(q, notes, ['Do not phone me before 10:00 on days off.']);
    expect(alone.notFound).toBe(false);
    expect(alone.answer).toContain('10:00');
  });
  it('a second note whose quote holds a number, and no word of the question, is not held for that alone (the number exemption decides)', async () => {
    const notes = [{ id: 'n04', day: '2026-08-12', text: DAYS_OFF }, { id: 'n05', day: '2026-08-05', text: WRITTEN }];
    const a = await released('When is it acceptable to phone him on a day off?', notes, ['Do not phone me before 10:00 on days off.', 'Clock always 24 hours.']);
    expect(a.withheld ?? '').toBe('');
    expect(a.notFound).toBe(false);
    expect(a.answer).toContain('10:00');
  });
  it('X20: a "where" question is not answered with words that name no place; the line with the place still is', async () => {
    const notes = [{ id: 'n10', day: '2026-10-10', text: BOAT }];
    const wrong = await released('where is the seller?', notes, ['He will send photos of the keel. Viewing Saturday 28 Nov if the road is open.']);
    expect(wrong.notFound).toBe(true);
    expect(wrong.withheld).toMatch(/name no place/);
    const right = await released('where is the seller?', notes, ['Found a 16 foot clinker boat in larch, seller is in Harstad.']);
    expect(right.notFound).toBe(false);
    expect(right.answer).toContain('Harstad');
  });
});

describe('the "where" rule is for a part that asks where', () => {
  it('a "where" inside a clause is not judged, and a thing kept "with" someone names where it is', async () => {
    const wifi = await released("what time do we arrive where we're staying?", [{ id: 'n20', day: '2026-10-20', text: 'arrive after 15:00 sharp.' }], ['arrive after 15:00 sharp']);
    expect(wifi.withheld ?? '').toBe('');
    expect(wifi.notFound).toBe(false);
    const key = await released('where is the spare key?', [{ id: 'n21', day: '2026-10-21', text: 'spare key with nan.' }], ['spare key with nan']);
    expect(key.withheld ?? '').toBe('');
    expect(key.notFound).toBe(false);
    // Still held: a "where" part answered with words that name no place.
    const none = await released('where is the seller?', [{ id: 'n10', day: '2026-10-10', text: BOAT }], ['He will send photos of the keel. Viewing Saturday 28 Nov if the road is open.']);
    expect(none.notFound).toBe(true);
  });
});

describe('the new holds are narrow: the pieces they are made of', () => {
  it('a line names a word of the question by its letters, its sound, or the consonants of a word borrowed from English', () => {
    expect(namedOnLine("What's my bangle size?", 'चूड़ी का साइज़ - 2.6')).toEqual(['size']);
    expect(namedOnLine("What's my bangle size?", 'बाँह की लंबाई 11 (कोहनी से ऊपर), बाँह की गोलाई 13')).toEqual([]);
    expect(namedOnLine("When is Pinki Mausi's birthday?", 'पिंकी (मौसी) - 19 दिसंबर')).toContain('pinki');
    expect(namedOnLine('What kurti size do I buy now?', 'Kurti अब L (40) लेना')).toContain('kurti');
  });
  it('lineOfAnotherThing holds only a Devanagari or kana quote that names nothing asked while another line does', () => {
    const wrong = 'बाँह की लंबाई 11 (कोहनी से ऊपर), बाँह की गोलाई 13';
    expect(lineOfAnotherThing("What's my bangle size?", wrong, [''], TAILOR)).toBe('size');
    expect(lineOfAnotherThing("What's my bangle size?", 'चूड़ी का साइज़ - 2.6', [''], TAILOR)).toBeNull();
    // No other line names it either: nothing to hold on (as before).
    expect(lineOfAnotherThing("What's my bangle size?", wrong, [''], wrong)).toBeNull();
    // A question in the note's own script is the business of caselessWordNotIn, not this check.
    expect(lineOfAnotherThing('मेरी चूड़ी का साइज़ क्या है?', wrong, [''], TAILOR)).toBeNull();
    // A plain English quote is not judged by it.
    expect(lineOfAnotherThing("What's my bangle size?", 'The size is 13', [''], TAILOR)).toBeNull();
  });
  it('quoteOffTopic: one quote needs a word of the question or a number, or a note that does not say it elsewhere; two notes: the same, with one word of the question elsewhere in the note enough', () => {
    const q = 'How does he like dates and times to be written?';
    expect(quoteOffTopic(q, [{ n: 1, sentence: 'If something is long, give me the answer first and the details after.' }], [WRITTEN])).toMatch(/say nothing/);
    expect(quoteOffTopic(q, [{ n: 1, sentence: 'Dates as day.month, like 21.11.' }], [WRITTEN])).toBeNull();
    // A number answers without echoing the question.
    expect(quoteOffTopic('When does the party start?', [{ n: 1, sentence: 'Doors open 18:00.' }], ['Party at the flat. Doors open 18:00. The party is for Oskar, the party starts later.'])).toBeNull();
    // The note says it elsewhere only once: not enough to hold.
    expect(quoteOffTopic('Who helps Dad?', [{ n: 1, sentence: 'Marit from the home service comes Tuesday.' }], ["Sunday dinners at Dad's. Marit from the home service comes Tuesday."])).toBeNull();
    expect(quoteOffTopic('When is it acceptable to phone him on a day off?', [{ n: 1, sentence: 'Do not phone me before 10:00 on days off.' }, { n: 2, sentence: 'If something is long, give me the answer first.' }], [DAYS_OFF, WRITTEN])).toMatch(/one note/);
    // Two notes whose quotes hold a time or a list with numbers (development person H, the small reader: H5, H8, H14 were lost to a rule that held
    // any note whose quote shared no word of the question): not held.
    expect(quoteOffTopic("when's the work xmas do this year?", [{ n: 1, sentence: 'FRI 11 DEC, 6.30pm' }, { n: 2, sentence: 'fri 12 dec 6.30' }], ['XMAS DO 2026\nFRI 11 DEC, 6.30pm\nthe vineyard restaurant', 'work xmas do, fri 12 dec 6.30'])).toBeNull();
    expect(quoteOffTopic('what days am I working at the moment?', [{ n: 1, sentence: 'TUE - FRI 8-4.30 MONDAYS OFF (yay)' }, { n: 2, sentence: 'MON - THU 7.45-4.30' }], ['NEW ROSTER from tues 4 aug\nTUE - FRI 8-4.30 MONDAYS OFF (yay)', 'OLD ROSTER\nMON - THU 7.45-4.30'])).toBeNull();
    // A quote that is only a name, and one that is only a number, are not held on their own (the exemption is broad on purpose: a line that opens
    // with a capitalised ordinary word such as "Ferry tickets are in the drawer." counts as a name and passes too: a known precision limit).
    const phone = { n: 1, sentence: 'Do not phone me before 10:00 on days off.' };
    expect(quoteOffTopic('When is it acceptable to phone him on a day off?', [phone, { n: 2, sentence: 'Marit Hansen' }], [DAYS_OFF, 'Marit Hansen. Her day off is Friday.'])).toBeNull();
    expect(quoteOffTopic('When is it acceptable to phone him on a day off?', [phone, { n: 2, sentence: 'butter, sugar, oats' }], [DAYS_OFF, 'butter, sugar, oats. Her day off is Friday.'])).toMatch(/one note/);
    // Notes in a script that cannot be compared are not judged.
    expect(quoteOffTopic('When is it acceptable to phone him on a day off?', [{ n: 1, sentence: 'पप्पू भैया - 9806847480' }], [VAN])).toBeNull();
  });
  it('namesAPlace: a preposition and a place, a place noun, a name; not a time, a day or a bare sentence', () => {
    for (const t of ['seller is in Harstad', 'Meet at the school gate at 8:40', 'Meet: Miyajimaguchi ferry terminal, 8:40 sharp.', "@ Mel's, thurs 15 oct 7.30pm", 'Trampolim Park Maia', 'It is in the top drawer', 'Level 2, spot 14', 'Harstad']) expect(namesAPlace(t), t).toBe(true);
    for (const t of ['He will send photos of the keel. Viewing Saturday 28 Nov if the road is open.', 'on Saturday at 6pm', 'at least 8 hours', 'in the morning, in May']) expect(namesAPlace(t), t).toBe(false);
  });
});
