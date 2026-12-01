// Check precision (deep analysis L2, 2026-11-21): three code checks refused right quotes on the development persons. Each now lets the
// right one through, and each still refuses the wrong one it was made for.
//  (b) whose: "the dog's vaccine" is Biscuit's (a pet is a relation word, as "mum" is); "Mark's party" still does not answer for Tomás's.
//  (d) certainty: a list's lines are read one by one, so "if the weather's ok" two bullets down does not make "MAX 12 guests" uncertain;
//      "maybe 12 if the brewery agrees" on its own line still is.
//  (a) newer note: the sentence with the word of change must be about what is asked and give a value of the kind asked; the moved
//      dentist, vet, pilates and start dates are still held.
//  (c) a capitalised first word that the note never writes as a name ("Party", "Lunch") is an ordinary word; "Mark's party" still is not Tomás's.
//  Round 5, third pass (2026-11-21), the strong reader's quotes still held on the development persons (each rule general, each with the wrong answers it must still refuse):
//  (g) name check: a title line that stands alone, a blank line, then the first paragraph: that paragraph is the title's own ("MIYAJIMA HALF-DAY run sheet" over "Meet: ...").
//  (h) newer note: a later "moved" note counts through one shared word only when the question has no name that is part of its thing ("the Saijo sake tour").
//  (j) a number from a note about something else: a note in another script is tied to the thing by another word of its name too ("van" in "van driver").
//  (l) "the notes cited are about something else": rubbish, trash and garbage are the bins; "Mum's 70th" is found in "Mum turns 70".
//  (f) a role is answered by a title and a name on the owner's line ("BEAN - yr 4, Rm 6, Mrs Tupou" for "who's Bean's teacher?"); short
//      forms ("yr", "appt", "bday") are read as their words.
import { describe, it, expect } from 'vitest';
import { verifyAnswer } from '../src/sentinel/verify.js';
import { namedByHeading, namedByNote, otherSubject } from '../src/understand/ask.js';

describe('code checks that refused right quotes', () => {
  it('a pet is whose thing it is', () => {
    expect(verifyAnswer("when is the dog's vaccine at the vet now?", "Okafor's clinic called, they moved Biscuit's vaccine to Mon 21 Sept at 16:30. [1]", ["Okafor's clinic called, they moved Biscuit's vaccine to Mon 21 Sept at 16:30. Rui can take him if I am stuck at work."]).ok).toBe(true);
    expect(verifyAnswer("where is Tomás's party?", "Mark's party is at the bowling alley on Saturday. [1]", ["Mark's party is at the bowling alley on Saturday."]).ok).toBe(false);
  });
  it('a hedge on another line of a list does not hold this line; a hedged line still is held', () => {
    const tour = 'SAIJO SAKE TOUR - notes\n- MAX 12 guests (brewery limit for the tasting rooms). over 12 = split into 2 groups with 2 guides\n- book the breweries 2 weeks ahead\n- ropeway if the weather is ok';
    expect(verifyAnswer("What's the most guests we can take on the Saijo sake tour?", 'MAX 12 guests (brewery limit for the tasting rooms) [1]', [tour]).ok).toBe(true);
    const hedged = 'SAIJO SAKE TOUR - notes\n- maybe 12 guests for the tasting rooms if the brewery agrees';
    expect(verifyAnswer("What's the most guests we can take on the Saijo sake tour?", 'MAX 12 guests for the tasting rooms [1]', [hedged]).ok).toBe(false);
  });
  it('a title and a name on the owner\'s line answer a role', () => {
    expect(verifyAnswer("who's Bean's teacher this year?", 'BEAN - yr 4, Rm 6, Mrs Tupou [1]', ['BEAN - yr 4, Rm 6, Mrs Tupou\nIZZY - yr 7 @ intermediate, Rm 14, Mr Grant']).ok).toBe(true);
    // Not a title on the owner's line: still refused.
    expect(verifyAnswer("who's Bean's teacher this year?", 'IZZY - yr 7, Mr Grant [1]', ['IZZY - yr 7 @ intermediate, Rm 14, Mr Grant\nbean - library day thurs']).ok).toBe(false);
  });
  it('a later note about another matter that shares a name is not a newer word; real moves still are', () => {
    const meeting = 'Meeting with Dona Cláudia Monday 31 Aug 9:00 about the autumn catalogue. Bring the sample board of the Verde Atlântico tile and the price list v3.';
    const deadline = 'Dona Cláudia moved the catalogue print deadline from 30 Oct to Fri 6 Nov. Printer is Tipografia Moura.';
    expect(verifyAnswer('what do I need to bring to the catalogue meeting with the boss?', 'Bring the sample board of the Verde Atlântico tile and the price list v3. [1]', [meeting, deadline], ['2026-08-28', '2026-10-17']).ok).toBe(true);
    const flight = 'Rui to Lisbon for the tiles fair: flight Mon 26 Oct 07:10 from Porto, back Wed 28 Oct evening.';
    const car = 'autopolo called, inspection moved to fri 30 oct 8:45 not the 28th. good because rui is back wed.';
    expect(verifyAnswer("when is he back? (About: what time is Rui's flight to Lisbon?)", 'back Wed 28 Oct evening [1]', [flight, car], ['2026-10-14', '2026-10-27']).ok).toBe(true);
    // Still held: the dentist, the vet, the pilates night, the start date, each moved by a later note.
    expect(verifyAnswer("when's my dentist appointment again?", 'Dentist Dr. Faria, Tuesday 18 Aug 10:30 [1]', ['Dentist Dr. Faria, Tuesday 18 Aug 10:30, just a cleaning.', 'Actually the dentist moved it to Thursday 20 Aug, same time 10:30.'], ['2026-08-06', '2026-08-09']).ok).toBe(false);
    expect(verifyAnswer("when is the dog's vaccine at the vet now?", "Biscuit annual vaccine at Dr. Okafor's clinic, Sat 19 Sept 11:00 [1]", ["Biscuit annual vaccine at Dr. Okafor's clinic, Patas & Co, Sat 19 Sept 11:00.", "Okafor's clinic called, they moved Biscuit's vaccine to Mon 21 Sept at 16:30."], ['2026-09-14', '2026-09-16']).ok).toBe(false);
    expect(verifyAnswer('what night is my pilates on now?', 'pilates tuesday 6pm [1]', ['pilates tuesday 6pm at the hall', 'pilates moved to thursday 7pm from 30 april'], ['2026-01-10', '2026-04-20']).ok).toBe(false);
    expect(verifyAnswer('when does the new guy Joaquim actually start?', 'New colleague Joaquim starts Mon 5 Oct [1]', ['New colleague Joaquim starts Mon 5 Oct, desk by the window next to mine.', 'Tues: call the supplier about invoice 3318. Joaquim start moved, now Mon 12 Oct not the 5th, his laptop is late.'], ['2026-09-21', '2026-10-06']).ok).toBe(false);
  });
  it('an ordinary capitalised first word does not hide whose line it is', () => {
    expect(namedByNote("where is Tomás's party?", 'Tomás turns 14 on Mon 12 Oct. Party Sat 17 Oct at 15:00 at Trampolim Park Maia, 12 kids.', 'Party Sat 17 Oct at 15:00 at Trampolim Park Maia, 12 kids.')).toBe(true);
    expect(namedByNote("where are we having lunch for Mum's 70th?", 'Mum (Dona Lurdes) turns 70 on Sat 29 Aug. Lunch at O Tasco do Zé in Foz, table for 8 at 13:00.', 'Lunch at O Tasco do Zé in Foz, table for 8 at 13:00.')).toBe(true);
    expect(namedByNote("where is Tomás's party?", "Mark's party is at the bowling alley. Tomás plays football.", "Mark's party is at the bowling alley.")).toBe(false);
    expect(otherSubject("what time is Rui's flight to Lisbon?", 'Rui to Lisbon for the tiles fair: flight Mon 26 Oct 07:10 from Porto.')).toBeNull();
  });
  it('a later note must change a value of the kind asked, in a sentence about the asked thing itself (tier-2 replay, 2026-11-21)', () => {
    // "who": a number is not a newer name (development person X: a later repair note's "took 3 hours" held who he swapped shifts with).
    const swap = 'Swapped shifts with Kare Johansen. I take his Saturday 19 Sep, he takes my Sunday 27 Sep.';
    const repair = 'Steering gear on Nordlys leaked at the port pump. Replaced the seal kit on night shift Saturday 24 Oct, took 3 hours, finished 02:30.';
    expect(verifyAnswer('Who did he swap shifts with?', 'Swapped shifts with Kare Johansen. [1]', [swap, repair], ['2026-09-10', '2026-10-25']).ok).toBe(true);
    // A sentence about someone else does not borrow the asked person from the sentence before ("Joaquim start moved" after "candles for Tomás").
    const gift = 'Prenda do Tomás: ténis Nike Air Max, tamanho 41. Perguntar ao Rui se paga metade.';
    const list = 'Tues: buy candles for Tomás, Rui picks up Marta at 17:15. Joaquim start moved, now Mon 12 Oct not the 5th, his laptop is late.';
    expect(verifyAnswer('what size sneakers was I getting Tomás?', 'Prenda do Tomás: ténis Nike Air Max, tamanho 41. [1]', [gift, list], ['2026-09-01', '2026-10-06']).ok).toBe(true);
  });
  it('a paragraph under a lone title line is the title\'s own; another name, a pronoun or a later paragraph is not (rule g)', () => {
    const sheet = 'MIYAJIMA HALF-DAY run sheet (copy for the new part-timers)\n\nMeet: Miyajimaguchi ferry terminal, in front of the JR ferry ticket gate, 8:40 sharp. Blue Minamo flag up.\n- headcount + IC card check\n- 8:55 JR ferry';
    const meet = 'Meet: Miyajimaguchi ferry terminal, in front of the JR ferry ticket gate, 8:40 sharp.';
    expect(namedByHeading('Where do I meet the guests for the Miyajima half-day tour?', sheet, meet)).toBe(true);
    // Wrong person or thing: a title for another tour, a paragraph that names someone else, a pronoun, a later paragraph.
    expect(namedByHeading('Where do I meet the guests for the Saijo sake tour?', sheet, meet)).toBe(false);
    const football = "TOMÁS - football\n\nMark's party is at the bowling alley on Saturday.";
    expect(namedByHeading("Where is Tomás's party?", football, "Mark's party is at the bowling alley on Saturday.")).toBe(false);
    const he = 'TOMÁS - football\n\nHe has his party at the bowling alley on Saturday.';
    expect(namedByHeading("Where is Tomás's party?", he, 'He has his party at the bowling alley on Saturday.')).toBe(false);
    const later = 'MIYAJIMA HALF-DAY run sheet\n\nMeet at the ferry terminal.\n\nMeet: gate 3 at the old pier, 8:40 sharp.';
    expect(namedByHeading('Where do I meet the guests for the Miyajima half-day tour?', later, 'Meet: gate 3 at the old pier, 8:40 sharp.')).toBe(false);
  });
  it('a later note on another tour that says "instead of" is not a newer word on the Saijo limit; a later note on the Saijo tour still is (rule h)', () => {
    const tour = "SAIJO SAKE TOUR - notes\n- MAX 12 guests (brewery limit for the tasting rooms). over 12 = split into 2 groups with 2 guides\n- book the breweries 2 weeks ahead. call, don't email (they never read email lol)\n- meet JR Saijo station ticket gate 10:00";
    const memo = 'voice memo 8/9\nok idea for the peace park tour at the childrens peace monument instead of only explaining the cranes I give everyone one crane I folded the night before and they hang it themselves for big groups thats like twenty cranes so start folding on the train home also ask Sasaki san if the office pays for the origami paper probably yes its like 500 yen';
    const q = "What's the most guests we can take on the Saijo sake tour?";
    // Held since 2026-11-21 (audits A5-1, A5-2): a later note that shares one word of the thing counts as newer whatever names the
    // question holds, because word order cannot tell a person ("Maya swimming") from part of a thing's name ("Saijo sake tour").
    // A false hold on this voice memo is the price of never passing a stale value as verified.
    expect(verifyAnswer(q, 'MAX 12 guests (brewery limit for the tasting rooms) [1]', [tour, memo], ['2024-11-12', '2025-08-09']).ok).toBe(false);
    // Still held: a later note on the Saijo tour that moves the limit, with another number; the same on a possessive name's thing.
    const moved = 'Saijo sake tour: the brewery moved the limit, now MAX 8 guests instead of 12.';
    expect(verifyAnswer(q, 'MAX 12 guests (brewery limit for the tasting rooms) [1]', [tour, moved], ['2024-11-12', '2025-08-09']).ok).toBe(false);
    const party = 'Party for Tomás on Sat 17 Oct at 15:00 at the bowling alley.';
    const partyMoved = 'Party moved to Sun 18 Oct at 14:00 because of the rain.';
    expect(verifyAnswer("when is Tomás's party?", 'Party for Tomás on Sat 17 Oct at 15:00 [1]', [party, partyMoved], ['2026-09-20', '2026-10-10']).ok).toBe(false);
  });
  it('a later "moved" note still counts when the asked name is the person, not part of the thing (audits A5-1, A5-2)', () => {
    const q = 'When does Maya have swimming?';
    expect(verifyAnswer(q, 'Maya has swimming on Wednesday at 4pm [1]', ['Swimming: Maya Wed 4pm', 'swimming moved to Thu'], ['2026-10-01', '2026-10-20']).ok).toBe(false);
    expect(verifyAnswer("When is Maya's swimming?", 'Maya has swimming on Wednesday at 4pm [1]', ['Swimming: Maya Wed 4pm', 'swimming moved to Thu'], ['2026-10-01', '2026-10-20']).ok).toBe(false);
    for (const q2 of ['When is Maya swimming this week?', 'What day is Maya swimming on?', 'When is Maya swimming lesson?']) {
      expect(verifyAnswer(q2, 'Maya has swimming on Wednesday at 4pm [1]', ['Swimming: Maya Wed 4pm', 'swimming moved to Thu'], ['2026-10-01', '2026-10-20']).ok).toBe(false);
    }
    expect(verifyAnswer('When is Sofia ballet?', 'Sofia has ballet on Monday at 5pm [1]', ['Ballet: Sofia Mon 5pm', 'ballet moved to Tue'], ['2026-10-01', '2026-10-20']).ok).toBe(false);
    // Unchanged: with no later note the answer stands.
    expect(verifyAnswer(q, 'Maya has swimming on Wednesday at 4pm [1]', ['Swimming: Maya Wed 4pm'], ['2026-10-01']).ok).toBe(true);
  });
  it('a number in a note in another script that names the thing by another word of its name is not from a note about something else (rule j)', () => {
    const van = 'गुड़िया की स्कूल वैन (नया सेशन)\nपप्पू भैया - 9806847480\nसुबह 7:10 पिकअप - गेट नंबर 2 के सामने\nछुट्टी 1:30, घर ड्रॉप लगभग 1:50';
    const cls = 'Vidya Kunj Public School, Nagwa\nChintu - Class 5-B, roll no. 17\nSchool 7:40 am - 1:50 pm\nBus no. 14 - driver मुन्ना भैया 6788463956, pickup 7:05 सुंदरपुर चौराहा';
    const birthdays = 'जन्मदिन - सबके (फ़ोन में रिमाइंडर भी लगाना)\n\nचिंटू - 8 फ़रवरी (2015)\nगुड़िया - 21 सितंबर (2019)\nरिया - 9 जनवरी';
    const q = "What's the number of Gudiya's van driver?";
    expect(verifyAnswer(q, 'पप्पू भैया - 9806847480 [1]', [van, cls, birthdays], ['2025-04-05', '2025-04-07', '2025-01-26']).ok).toBe(true);
    // Still refused: her brother's bus driver (another child), and a number from the birthday list.
    expect(verifyAnswer(q, 'Bus no. 14 - driver मुन्ना भैया 6788463956 [2]', [van, cls, birthdays], ['2025-04-05', '2025-04-07', '2025-01-26']).ok).toBe(false);
    expect(verifyAnswer(q, 'रिया - 9 जनवरी [3]', [van, cls, birthdays], ['2025-04-05', '2025-04-07', '2025-01-26']).ok).toBe(false);
  });
  it('a Hindi line that names a month but another plant is not when to sow the marigold (rules i and k were dropped: they let such lines through)', () => {
    const terrace = 'छत के गमले\nतुलसी - रोज़ थोड़ा पानी\n\nगेंदा - बीज अक्टूबर के पहले-दूसरे हफ़्ते में बोना (बारिश के बाद), बड़े गमलों में\nमिर्च-टमाटर की पौध - जुलाई में\nबीज और खाद - लंका नर्सरी, BHU गेट के पास';
    expect(verifyAnswer('When should I sow the marigold seeds on the terrace?', 'मिर्च-टमाटर की पौध - जुलाई में [1]', [terrace], ['2025-05-10']).ok).toBe(false);
  });
  it('rubbish is the bins, and "Mum\'s 70th" is found in a note that gives her age; a note with neither is still about something else (rule l)', () => {
    const letter = 'council letter: from tues 2 sept\nRUBBISH = TUESDAY (out mon night)\nrecycling every 2nd tues (yellow lid) - first one 2 sept\nfood scraps weekly, also tues\n→ calendar on the fridge';
    const minding = 'for whoever\'s minding Pickle\nPICKLE\n- 1.5 cups biscuits 7am + 5pm\nHOUSE\n- spare key in blue pot by laundry\n- bins out mon night (rubbish tues)\n- water the toms if no rain';
    const q = 'which night do the bins go out?';
    expect(verifyAnswer(q, 'RUBBISH = TUESDAY (out mon night) [1]', [letter, minding], ['2025-08-02', '2025-12-22']).ok).toBe(true);
    // Still refused: a line that has "night" and no bins or rubbish.
    const pilates = 'PILATES\nreformer class at the studio\ntues night 6pm, grip socks';
    expect(verifyAnswer(q, 'tues night 6pm, grip socks [1]', [pilates, minding], ['2026-04-26', '2025-12-22']).ok).toBe(false);
    const mum = 'Mum (Dona Lurdes) turns 70 on Sat 29 Aug. Lunch at O Tasco do Zé in Foz, table for 8 at 13:00.';
    const where = "where are we having lunch for Mum's 70th?";
    expect(verifyAnswer(where, 'Lunch at O Tasco do Zé in Foz, table for 8 at 13:00. [1]', [mum], ['2026-07-01']).ok).toBe(true);
    // Still refused: a note about Mum without the age, and one where 70 is a count of something else.
    expect(verifyAnswer(where, 'Lunch at O Tasco do Zé in Foz, table for 8 at 13:00. [1]', [mum.replace('turns 70', 'turns 68')], ['2026-07-01']).ok).toBe(false);
    expect(verifyAnswer(where, 'Lunch at O Tasco do Zé in Foz, table for 70 at 13:00. [1]', ['Mum (Dona Lurdes) lives in Foz. Lunch at O Tasco do Zé in Foz, table for 70 at 13:00.'], ['2026-07-01']).ok).toBe(false);
  });
  it('audit repros AUD21-3, -4, -5, -12 stay refused (answer-check holes that release a wrong fact)', () => {
    // AUD21-3: the change word and the new value on different lines, or in two sentences.
    const q = 'When is the dentist?';
    const old = 'Dentist: Tuesday 18 August at 3pm';
    expect(verifyAnswer(q, 'Tuesday 18 August at 3pm [1]', [old, 'Dentist MOVED\nThursday 20 August 3pm'], ['2026-08-01', '2026-08-10']).ok).toBe(false);
    expect(verifyAnswer(q, 'Tuesday 18 August at 3pm [1]', [old, 'Dentist changed:\n- Thursday 20 August 3pm'], ['2026-08-01', '2026-08-10']).ok).toBe(false);
    expect(verifyAnswer(q, 'Tuesday 18 August at 3pm [1]', [old, 'Dentist MOVED. Thursday 20 August 3pm'], ['2026-08-01', '2026-08-10']).ok).toBe(false);
    expect(verifyAnswer(q, 'Tuesday 18 August at 3pm [1]', [old, 'Dentist moved to Thursday 20 August 3pm'], ['2026-08-01', '2026-08-10']).ok).toBe(false);
    // The bare change line is not a newer word when what follows it is the same fact.
    expect(verifyAnswer(q, 'Tuesday 18 August at 3pm [1]', [old, 'Dentist MOVED\nno, not moved: Tuesday 18 August at 3pm'], ['2026-08-01', '2026-08-10']).ok).toBe(true);
    // AUD21-4: a titled name on the child's line is not the teacher.
    expect(verifyAnswer("Who is Bean's teacher?", 'Dr Patel [1]', ['BEAN - dentist Dr Patel, Fri 3pm']).ok).toBe(false);
    expect(verifyAnswer("Who is Bean's teacher?", 'Mrs Tupou [1]', ['BEAN - mum is Mrs Tupou, phone in the contacts']).ok).toBe(false);
    expect(verifyAnswer("who's Bean's teacher this year?", 'BEAN - yr 4, Rm 6, Mrs Tupou [1]', ['BEAN - yr 4, Rm 6, Mrs Tupou']).ok).toBe(true);
    expect(verifyAnswer("Who is Bean's dentist?", 'BEAN - dentist Dr Patel, Fri 3pm [1]', ['BEAN - dentist Dr Patel, Fri 3pm']).ok).toBe(true);
    // AUD21-4, guarded by the role-on-line rule alone (2026-11-27): "this year" is found through "year", so only the rule that the line
    // must say the role stops these. Each passes with that rule removed from verify.ts.
    expect(verifyAnswer("who's Bean's teacher this year?", 'BEAN - dentist Dr Patel, check-up every year [1]', ['BEAN - dentist Dr Patel, check-up every year']).ok).toBe(false);
    expect(verifyAnswer("who's Bean's teacher this year?", 'Dr Patel [1]', ['BEAN - dentist Dr Patel, check-up once a year']).ok).toBe(false);
    expect(verifyAnswer("who's Bean's teacher this year?", 'BEAN - mum is Mrs Tupou, home all year [1]', ['BEAN - mum is Mrs Tupou, home all year']).ok).toBe(false);
    expect(verifyAnswer("who's Bean's coach this year?", 'BEAN - neighbour Mr Fale, here all year [1]', ['BEAN - neighbour Mr Fale, here all year']).ok).toBe(false);
    // AUD21-5: a line that opens with another person's name is not about the person asked.
    expect(namedByNote('When does Oskar get picked up?', "Oskar's school pickup list\nLucia collects the kids at 15:00", 'Lucia collects the kids at 15:00')).toBe(false);
    // AUD21-12: a hedge on the next wrapped line holds the claim; a bullet two lines down still does not.
    const pick = 'Who picks up Oskar at 3pm?';
    expect(verifyAnswer(pick, 'Dad picks up Oskar at 3pm [1]', ['Dad picks up Oskar at 3pm\nunless the weather is bad, then Mum drives']).ok).toBe(false);
    expect(verifyAnswer(pick, 'Dad picks up Oskar at 3pm [1]', ['Dad picks up Oskar at 3pm unless the weather is bad, then Mum drives']).ok).toBe(false);
    expect(verifyAnswer(pick, 'Dad picks up Oskar at 3pm [1]', ['- Dad picks up Oskar at 3pm\n- maybe Mum drives if the weather is bad']).ok).toBe(true);
  });
});
