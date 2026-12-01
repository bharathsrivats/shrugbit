// Found by a fourth code-blind person's live test (2026-10-03: the local model's own drafts, replayed through the app path
// on her vault) and by blind answer set v8, used as practice once its first run was recorded. In the live test the check
// held 5 of the model's 6 right answers and sent an empty one ("Your white wedding is on [1].") as checked; each rule here
// is one of those causes, or a wrong v8 answer it let through. Every case is a whole answer, judged the way an app is served.
import { describe, it, expect } from 'vitest';
import { dropCommentary, verifyAnswer } from '../src/sentinel/verify.js';

const held = (q: string, a: string, e: string[]) => { const v = verifyAnswer(q, dropCommentary(a), e); return v.ok ? null : (v.claims.find(c => !c.supported)?.why ?? v.leaks[0]); };

describe('right answers the live test held back', () => {
  it('a closing remark about the question is dropped, not judged', () => {
    const a = 'Your partner on the ambulance these days is Deon Pretorius [1]. This directly answers your question about who you are partnered with on the ambulance currently.';
    expect(dropCommentary(a)).toBe('Your partner on the ambulance these days is Deon Pretorius [1].');
    expect(held("Who's my partner on the ambulance these days?", a, ['From March my crew partner = Deon Pretorius (ILS, moved down from Bloem)'])).toBeNull();
  });
  it('"120 000 km" is one number', () => {
    expect(held('When is my car due for its next service?', 'At 120,000 km or May 2027, whichever comes first [1].', ['Etios - last service Sat 30 May at 105 000 km (Toyota Pinetown)\nnext service at 120 000 km or May 2027, whichever comes first'])).toBeNull();
    // And it is 120 000, not 120.
    expect(held('How far has the car done?', '120 km [1].', ['120 000 km on the clock'])).toBe('the number 120 is not in the cited notes');
  });
  it('"Gr 7" is Grade 7 and "Yr 3" is Year 3', () => {
    const farewell = ['Gr 7 farewell dinner - Fri 27 Nov 2026, 18:00, school hall\ndress: smart (boys jacket + tie, NO sneakers)\nRSVP on the d6 app by Fri 6 Nov (2 adults per learner)\nLwazi wants Sbu there too'];
    expect(held("when is Lwazi's grade 7 farewell?", "Lwazi's Grade 7 farewell dinner is on Friday 27 November 2026 at 18:00 in the school hall [1].", farewell)).toBeNull();
    expect(held("Which school does Noa's son go to?", "Noa's son Itai is in Year 3 at Hadar Primary [1].", ['Noa (pilates) — son Itai, Yr 3 at Hadar Primary. playdate after half term?'])).toBeNull();
  });
  it('words that only restate the question need not be in a terse note', () => {
    expect(held('what time does my day shift start now?', 'Your day shift now starts at 07:00 [1].', ['new pattern from Sun 1 Feb (finally!!) D D N N off off off off\ndays 07:00-19:00\nnights 19:00-07:00'])).toBeNull();
    // What the answer adds must still be there: "never", "eats" and "kind" are not.
    expect(held('Does Priya like spicy food?', 'Priya never eats spicy food of any kind [1].', ['Priya ordered the mild curry again; she said the vindaloo last time was too much.'])).toBe('most of it is not in the cited notes');
  });
  it('a sentence opening with "Additionally" names no one', () => {
    expect(held('What do I need for the clinic?', 'Bring the referral letter [1]. Additionally, park at the back [1].', ['Clinic Tue 9:00: bring the referral letter. Park at the back.'])).toBeNull();
  });
  it('the farewell is not superseded by a note on the same boy and another matter', () => {
    const notes = [
      'Gr 7 farewell dinner - Fri 27 Nov 2026, 18:00, school hall\nRSVP on the d6 app by Fri 6 Nov\nLwazi wants Sbu there too',
      "Ridgeview phoned!!! Lwazi is off the waiting list, he's IN for Gr 8 2027\n- accept online by 10 Sept",
      'Prize giving Fri 21 Nov 17:30, school hall\nLwazi in the choir item -> white shirt, black pants, school tie',
    ];
    expect(held("when is Lwazi's grade 7 farewell?", "Lwazi's Grade 7 farewell dinner will be on Friday, November 27th, 2026 at 18:00 in the school hall.", notes)).toBeNull();
    // The prize giving's date, given for the farewell and citing nothing, is held.
    expect(held("when is Lwazi's grade 7 farewell?", "Lwazi's Grade 7 farewell dinner will be on Friday, 21 November at 17:30 in the school hall.", notes)).toBe('the answer takes 21 from a note about something else');
  });
});

describe('wrong answers the live test or set v8 let through', () => {
  it('a citation where the fact should be', () => {
    expect(held("when's my wedding again?", "Your white wedding is on [1]. The umabo is at Gogo's the next day.", ["white wedding in Durban + umabo at Gogo's the next day"])).toBe('the answer leaves out what the note says');
  });
  it('a total that its own listed parts contradict', () => {
    const cpd = 'HPCSA CPD - need 30 CEUs this year, 5 must be ethics\nJan online module: paeds airway - 3\nFeb journal club - 2\nMar trauma symposium - 6\nJun case review - 1\nJul SASL intro - 2';
    expect(held('How many more CEUs do I need this year?', 'You need 25 more CEUs [1]. You have done activities totaling 5 CEUs (paeds airway - 3, journal club - 2, trauma symposium - 6, case review - 1, SASL intro - 2) [1].', [cpd])).toBe('the parts it lists add up to 14');
  });
  it('booked is not done, unless the question asks about the booking', () => {
    const jab = ['Lagos trip checklist: flights ✓ (3 Dec), visa ✓ approved 21 Oct', 'Olusegun — yellow fever jab BOOKED, Harrow travel clinic, Thu 13 Nov 10:20. bring old vaccination card'];
    expect(held('Did Olusegun get his yellow fever vaccine?', 'Yes — Olusegun had his yellow fever jab at the Harrow travel clinic on Thursday 13 November at 10:20 [2].', jab)).toBe('the notes say it is planned, not done');
    expect(held('Did Olusegun book his yellow fever jab?', 'Yes, at the Harrow travel clinic on Thursday 13 November at 10:20 [2].', jab)).toBeNull();
  });
  it('"No cats", "NEG" and "no need for" say no', () => {
    expect(held('Is the landlord okay with us getting a cat?', 'Yes — Mr Haddad said pets are fine as long as you pay an extra £200 deposit.', ['WhatsApp from Mr Haddad (landlord): "A small dog is fine with an extra £200 deposit. No cats I\'m afraid, the last tenant\'s cat ruined the carpets."'])).toBe('the notes say otherwise');
    expect(held('Is Kenji allergic to penicillin?', "Yes. Kenji's allergy clinic results flagged penicillin [1].", ['Kenji allergy clinic (2 Sep) results: penicillin — NEG, oral challenge passed, ok to have amoxicillin now. shellfish — POS, keep EpiPen'])).toBe('the notes say otherwise');
    expect(held("What did the vet say about Bella's weight?", 'Bella should lose a couple of kilos: cut her kibble by about 10% and switch her to special diet food [1].', ["vet 14/1: Bella 31 kg — 'could do with losing a couple of kilos'. cut kibble ~10%, more walks. no need for special diet food"])).toBe('the notes say the opposite');
  });
  it('a word the question itself uses is not a "no"', () => {
    expect(held('Was the concert cancelled?', 'Yes [1].', ['Concert cancelled, refunds by email.'])).toBeNull();
  });
  it('"think about renewing" is not "will renew"', () => {
    expect(held('What did the landlord say about the rent?', 'The rent goes up by £45 a month from the April payment, and you told him you would renew [1].', ["call w/ landlord: rent up £45/mo from the April payment. told him we'd think about renewing + get back to him by 1 Mar"])).toBe('the notes are less certain than the answer');
  });
  it('a note that says "dd/mm" has one reading of its dates', () => {
    const visa = ['Selam — US visa interview, embassy in Addis, 09/07 at 08:00 (dd/mm!!). bring DS-160 confirmation'];
    expect(held("When is Selam's visa interview?", 'On September 7 at 8:00am [1].', visa)).toBe('the date September 7 does not follow from the cited notes');
    expect(held("When is Selam's visa interview?", 'On 9 July at 08:00 [1].', visa)).toBeNull();
  });
  it('words that exclude each other', () => {
    expect(held("What did Inês's mum say about the party?", "Teresa said Inês would love to come, but she's vegan [1].", ['text from Teresa (Inês\'s mum): "Inês would love to come! She\'s vegetarian btw."'])).toBe('the notes say vegetarian, not vegan');
    expect(held('How did my annual review with Karin go?', 'Karin rated you as exceeding expectations overall [1].', ["review w/ Karin: overall 'meets expectations'. strong on client work"])).toBe('the notes say meets expectations, not exceeds expectations');
  });
  it('a time from the note a newer one replaced', () => {
    const notes = ['Ayesha dentist — Mon 10 Mar, 15:30, Dr Siddiqui', 'dentist rang: Ayesha moved to Wed 12 Mar 09:00 (Dr S off Monday)'];
    expect(held("When is Ayesha's dentist appointment?", "Ayesha's appointment is now on Wednesday 12 March at 15:30 with Dr Siddiqui [1][2].", notes)).toBe('a newer note gives another time');
    expect(held("When is Ayesha's dentist appointment?", "It moved to Wednesday 12 March at 09:00; it was on Monday 10 March at 15:30 [1][2].", notes)).toBeNull();
  });
  it('the question\'s two-word thing in another note', () => {
    expect(held('When is the gas bill due?', 'The gas bill is due on Tuesday, between 8 and 12 [1].', ['Bill (gas engineer) coming Tue 8–12 for the boiler service — clear the cupboard', 'gas bill — £86.40, direct debit, leaves account on the 21st'])).toBe('the notes cited are about something else');
  });
  it('a clock time is one value', () => {
    expect(held('When does the train leave?', 'At 5:07 [1].', ['train dep 07:05 from platform 4'])).toBe('the time 5:07 does not follow from the cited notes');
    // Reached in steps through times the answer states, and written the French or Danish way in the notes.
    expect(held('When do we leave for the airport?', 'Bag drop closes at 06:05, so leave by 05:05 [1][2].', ['flight dep 07:05, bag drop closes 60 min before departure', 'drive 60 min with the shuttle'])).toBeNull();
    expect(held("When is the user's dentist appointment?", 'Tuesday 17 November at 9:15 am with Dr Morel [1].', ['RDV dentiste mardi 17 nov à 9h15, Dr Morel, rue Mercière'])).toBeNull();
  });
  it('from where the notes say to', () => {
    expect(held("Where does Mikkel's train leave from?", 'From Aarhus at 7:42, platform 5.', ['Mikkels tog til Aarhus kører kl. 7.42 fra Københavns Hovedbanegård, spor 5'])).toBe('the notes say to Aarhus, not from it');
  });
});

describe('what the model writes around an answer', () => {
  it('"Excerpt [1] says X" is X, cited, and a leading "No." stays with it', () => {
    const a = "No. Excerpt [1] says Dariusz's invoice #4471 for €380 is not paid yet, and he said the end of the month is fine. The €120 paid on 5 Oct was for the electrician [2].";
    expect(dropCommentary(a)).toBe("No. Dariusz's invoice #4471 for €380 is not paid yet, and he said the end of the month is fine [1]. The €120 paid on 5 Oct was for the electrician [2].");
    expect(held('Have we paid the plumber yet?', a, ['Dariusz (plumber) — inv #4471, €380, boiler valve. NOT paid yet, he said end of month is fine', 'paid ✓ electrician €120 (5 Oct) · paid ✓ window cleaner €25'])).toBeNull();
    // A quotation of the excerpt repeats it and is still dropped; a remark with no claim leaves nothing.
    expect(dropCommentary('3 March [1]. Excerpt [1] directly states "Mum\'s birthday is 3 March".')).toBe('3 March [1].');
    expect(dropCommentary('Excerpt [2] lists the gifts.')).toBe('');
  });
  it('"X is for A, not B" says what X is not for', () => {
    const note = ['insurer call 11/2: chip repair covered in full, no excess, no effect on no-claims. full screen replacement = £95 excess'];
    expect(held('Will fixing the windscreen chip cost us anything?', 'No. Fixing the chip is covered in full, with no excess [1]. The £95 excess is for a full screen replacement, not the chip repair.', note)).toBeNull();
    expect(held('Will fixing the windscreen chip cost us anything?', 'The £95 excess is for the chip repair, not the full screen replacement [1].', note)).toBe('the notes say the opposite');
  });
  it('"without" is a negation too', () => {
    expect(held("What did Hiroshi's teacher say at parents' evening?", 'Ms Achterberg said Hiroshi rushes without checking his work [1].', ["parents' eve — Ms Achterberg re Hiroshi, his teacher: bright but rushes, doesn't check his work → needs to slow down"])).toBeNull();
  });
  it('"It isn\'t booked yet" answers when', () => {
    expect(held('When is my chest X-ray?', "It isn't booked yet. Excerpt [2] says Dr Achebe sent the referral and radiology will phone to book.", ['chest of drawers — Marketplace pickup Sat 11am, £40 cash', 'GP (Dr Achebe): chest X-ray referral sent — radiology will phone to book'])).toBeNull();
  });
});

describe('notes in the other languages people keep them in', () => {
  it('month names in Polish, the Nordic languages, Dutch and Afrikaans', () => {
    expect(held('When does Halina see the cardiologist?', 'On 18 November at 9:30 [1].', ['Babcia Halina — kardiolog 18 listopada, godz. 9:30, przychodnia na Lipowej'])).toBeNull();
    expect(held('When is the party?', 'On 23 May [1].', ['Oupa Gert se verjaarsdag is op 23 Mei — hy word 80!'])).toBeNull();
  });
  it('weekdays in isiZulu and Afrikaans, with the prefix they are written with', () => {
    expect(held("When is the parents' meeting?", 'Thursday at 18:00, in the hall [1].', ['Umhlangano wabazali: ngoLwesine, 18:00, ehholo.'])).toBeNull();
    expect(held('When is choir?', 'Saturday at 10:00 [1].', ['Koor op Saterdag om 10:00 in die kerksaal.'])).toBeNull();
  });
  it('a name with a prefix written onto it, and a street name with its Polish ending', () => {
    expect(held('When is the meeting?', "Sipho's meeting is on Thursday [1].", ['Umhlangano sikaSipho: ngoLwesine.'])).toBeNull();
    expect(held('Where is the clinic?', 'On Lipowa [1].', ['Przychodnia na Lipowej, godz. 9:30. Zabrać wyniki!'])).toBeNull();
  });
  it('a city under its own name', () => {
    expect(held('Which hotel did we stay at in Lisbon?', 'Casa do Bairro in Alfama [1].', ['Lisboa Apr 2024 — stayed at Casa do Bairro (Alfama), rooftop breakfast'])).toBeNull();
  });
});

describe('a newer note on the same thing still wins', () => {
  it('tied by another name, or by the asked person and a change', () => {
    expect(held('Which days does the user drive carpool?', 'You drive carpool on Mondays and Wednesdays [1].', ['carpool (aug): me mon/wed, Renée tues/thurs, fri = whoever', "9/22 swapped w/ Renée bc of her new shift. I do TUES/THURS now, she does mon/wed"])).toBe('a newer note says otherwise');
    expect(held("What's Oma's address now?", 'Lindenstraße 4, 34117 Kassel [1].', ['2023: Oma, Lindenstraße 4, 34117 Kassel', 'Mar 2025: Oma moved into Haus Sonnenhof, room 12, Am Park 9, Kassel'])).toBe('a newer note says otherwise');
  });
});
