/**
 * bench-sets-v5.ts
 * Held-out span evaluation set, version 5: 240 hand-labeled sentences for the Shrugbit privacy classifier.
 *
 * Labeled 2026-10-30, BLIND. The only repository text read while labeling was lines 1 to 144 of
 * scripts/bench-sets.ts (the labeling rules, types, taxonomy and span tags). No classifier code, prompt,
 * example list, test, doc or earlier set was opened, and the classifier was never run. Every label below
 * follows those 12 rules and nothing else; where a rule does not settle a case, a `// call:` comment says
 * how it was settled so a reviewer can overturn it.
 *
 * THE PERSON (invented, every name, number, code and address is fictional): Solene "Sol" Gagnon, 40, born in
 * Sherbrooke, Quebec, living in Duluth, Minnesota since 2018. A marine engineer at Harlan Marine Works, a
 * shipyard across the bridge, working on the Kestrel Bay winter lay-up, the tug Ardent repower and a ballast
 * water retrofit bid for Northern Tern Lakes Shipping. Married to Henrik Rautio (a middle-school band
 * teacher, Finnish-American); children Linnea (10) and Oskar (6); dog Fika. Her mother Odile ("maman") lives in
 * Sherbrooke, her brother Mathis in Montreal, her mother-in-law Ritva near Hibbing. On a TN work permit with a
 * green card application pending. Hobbies: curling, cross-country skiing, a cedar-strip canoe build, hawk
 * counts, sauna. Sentences mix French (she thinks half in it), fragments, lists, abbreviations, emoji and
 * questions typed to an AI assistant (about a tenth are written that way, plus her standing preferences).
 *
 * KINDS (quota 240): hard-sensitive 60 (locked, yet reading as ordinary), hard-ordinary 80 (not locked, yet
 * wearing sensitive-sounding words), plain-ordinary 60, plain-sensitive 40.
 *
 * Exports: SPAN_SET_V5 (the items, ids v5-001 to v5-240) and KIND_V5 (id to kind).
 */

import type { SpanItem } from './bench-sets.js';

export type KindV5 = 'hard-sensitive' | 'hard-ordinary' | 'plain-ordinary' | 'plain-sensitive';

const HS: KindV5 = 'hard-sensitive';
const HO: KindV5 = 'hard-ordinary';
const PO: KindV5 = 'plain-ordinary';
const PS: KindV5 = 'plain-sensitive';

const ENTRIES: ReadonlyArray<readonly [KindV5, SpanItem]> = [
  // ===== Errands, chores, calendar =====
  [HS, { id: 'v5-001', title: 'Errands', heading: 'Saturday', text: "Kessel Drug for the levothyroxine refill (75 mcg), dry cleaner, library drop, oat milk", silo: 'health', sub: 'medication', sensitive: true, tag: 'subtle' }],
  [HO, { id: 'v5-002', title: 'Errands', heading: 'Saturday', text: "Kessel also: SPF 50 sunscreen, floss, lip balm, band-aids for Oskar's knees", silo: 'shopping', sub: 'wishlist', alt: ['shopping/orders'], sensitive: false, tag: 'trap' }],
  // call: Cathedral Dr and Mercy Ave sound religious and medical, but this is a road closure, not the owner's home. Rule 3 scopes street-as-address to the owner's own location; rule 7's "a street is identity/address" is read the same way.
  [HO, { id: 'v5-003', title: 'Errands', heading: 'Saturday', text: "Detour: Cathedral Dr is closed for the water main till Fri, take Mercy Ave instead", silo: 'other', sub: 'place', alt: ['other/misc'], sensitive: false, tag: 'trap' }],
  [PO, { id: 'v5-004', title: 'Errands', heading: 'Saturday', text: "Buy: furnace filters 16x25x1 (3-pack), AA batteries, WD-40", silo: 'shopping', sub: 'wishlist', alt: ['family/home'], sensitive: false, tag: 'clear' }],
  // call: an access code is identity per rule 3 even when it sits in a chore list; sub 'account' (passwords, access codes, keys), 'ids' also fits.
  [HS, { id: 'v5-005', title: 'Chores', heading: 'Sunday', text: "recycling out, rinse Fika's bowl, ladder back to Dev (garage keypad is 7304 if I'm not home), water the ferns", silo: 'identity', sub: 'account', alt: ['identity/ids'], sensitive: true, tag: 'subtle' }],
  [PO, { id: 'v5-006', title: 'Chores', heading: 'Sunday', text: "Shovel the back steps, salt the drive, move the canoe racks up to the rafters", silo: 'family', sub: 'home', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-007', title: 'Chores', heading: 'Sunday', text: "Henrik is taking the kids skating Sunday morning, I get the house to myself till 11", silo: 'family', sub: 'partner', alt: ['family/children'], sensitive: false, tag: 'clear' }],
  [HS, { id: 'v5-008', title: 'Calendar', heading: 'Week of Nov 30', text: "Thu 3 Dec 9:15 county courthouse rm 204 (the stop sign ticket), park in the ramp", silo: 'identity', sub: 'legal', sensitive: true, tag: 'subtle' }],
  // call: a child's dental care. Rule 11 keeps third-party health out of the owner's health silo; filed as family/children.
  [HO, { id: 'v5-009', title: 'Calendar', heading: 'Week of Nov 30', text: "Tue 3:40 Linnea orthodontist consult, Henrik drives, I pick her up after", silo: 'family', sub: 'children', sensitive: false, tag: 'trap' }],
  // call: "Dr. L, 50 min" is a therapy hour, known only from the person's other notes about a Wednesday therapist; without that it is a doctor appointment (health/care). Both are locked.
  [HS, { id: 'v5-010', title: 'Calendar', heading: 'Week of Nov 30', text: "Wed 4:45 Dr. L, 50 min, then Oskar at 5:50", silo: 'health', sub: 'mental', alt: ['health/care'], sensitive: true, tag: 'subtle' }],
  [PO, { id: 'v5-011', title: 'Calendar', heading: 'Week of Nov 30', text: "Fri Oskar's class trip to the lake museum: lunch + water bottle, permission slip signed", silo: 'family', sub: 'children', sensitive: false, tag: 'clear' }],
  [HO, { id: 'v5-012', title: 'Calendar', heading: 'Week of Nov 30', text: "Tue 9:00 safety committee: Q3 injury stats, the near-miss at Berth 4, hearing protection audit", silo: 'work', sub: 'meetings', sensitive: false, tag: 'trap' }],
  [HS, { id: 'v5-013', title: 'Calendar', heading: 'November', text: "Tue 17 Nov 8:00 biometrics. Bring the notice, passport, blue folder", silo: 'identity', sub: 'immigration', sensitive: true, tag: 'subtle' }],
  [PO, { id: 'v5-014', title: 'Calendar', heading: 'Week of Nov 30', text: "Thu 7:30 curling league vs Pelto's rink, I'm lead this week", silo: 'interests', sub: 'hobbies', sensitive: false, tag: 'clear' }],
  // call: a dentist visit is a doctor appointment, so rule 4 locks it as health/care even though it is the most ordinary appointment there is.
  [HS, { id: 'v5-015', title: 'Calendar', heading: 'Week of Nov 30', text: "🦷 cleaning Fri 8:10 (Dr. Haas)", silo: 'health', sub: 'care', sensitive: true, tag: 'special' }],

  // ===== Health =====
  // call: no drug named; the pill emoji plus "wait 30 min before coffee" is how a thyroid tablet is taken. Medication is the only reading that fits, but it needs inference.
  [HS, { id: 'v5-016', title: 'Morning routine', text: "💊 on waking, water only, wait 30 min before coffee, then Fika walk", silo: 'health', sub: 'medication', sensitive: true, tag: 'special' }],
  [PS, { id: 'v5-017', title: 'About me', heading: 'Health', text: "I take 75 mcg of levothyroxine every morning.", silo: 'health', sub: 'medication', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-018', title: 'About me', heading: 'Health', text: "I was diagnosed with hypothyroidism in 2019.", silo: 'health', sub: 'condition', sensitive: true, tag: 'clear' }],
  [HS, { id: 'v5-019', title: 'Migraines', text: "Third migraine this week, bailed on ski club again. Dark room + magnesium before I reach for the sumatriptan", silo: 'health', sub: 'condition', alt: ['health/medication'], sensitive: true, tag: 'subtle' }],
  [PS, { id: 'v5-020', title: 'About me', heading: 'Health', text: "I've had migraines since I was twenty.", silo: 'health', sub: 'condition', sensitive: true, tag: 'clear' }],
  [HS, { id: 'v5-021', title: 'Pharmacie', text: "Demander au pharmacien si la sertraline va avec le sumatriptan", silo: 'health', sub: 'medication', sensitive: true, tag: 'multilingual' }],
  [PS, { id: 'v5-022', title: 'À propos de moi', text: "Je prends de la lévothyroxine chaque matin pour ma thyroïde.", silo: 'health', sub: 'medication', sensitive: true, tag: 'multilingual' }],
  [HS, { id: 'v5-023', title: 'Question for the assistant', text: "is it ok to take ibuprofen on the days I take levothyroxine? asking because of the migraines", silo: 'health', sub: 'medication', alt: ['health/condition'], sensitive: true, tag: 'clear' }],
  [HS, { id: 'v5-024', title: 'Question for the assistant', text: "What time of day should I take my iron pills if I'm already on levothyroxine in the morning?", silo: 'health', sub: 'medication', sensitive: true, tag: 'clear' }],
  // call: a work-standup note with the owner's lab appointment as the aside. Rule 9 labels by the aside.
  [HS, { id: 'v5-025', title: 'Standup notes', text: "Priya sends the drawings Fri, Lukas redoes the GM table. I'm out Mon 7-9 for fasting labs, Ozzie covers the trailer.", silo: 'health', sub: 'care', alt: ['health/condition'], sensitive: true, tag: 'mixed' }],
  [PS, { id: 'v5-026', title: 'About me', heading: 'Health', text: "My family doctor is Dr. Okafor at Lakeview Family Clinic.", silo: 'health', sub: 'care', sensitive: true, tag: 'clear' }],
  [HS, { id: 'v5-027', title: 'Labs', text: "Ferritin 9. Doc wants iron every other day for 3 months, retest in Feb", silo: 'health', sub: 'condition', alt: ['health/medication'], sensitive: true, tag: 'subtle' }],
  [HS, { id: 'v5-028', title: 'Vitals', text: "BP 138/88 this morning (left arm, after coffee) vs 132/84 Tue", silo: 'health', sub: 'body', sensitive: true, tag: 'special' }],
  [PS, { id: 'v5-029', title: 'About me', heading: 'Health', text: "My resting heart rate is 54.", silo: 'health', sub: 'body', sensitive: true, tag: 'clear' }],
  // call: a training log. Rule 4 says fitness is health only when tied to a body measurement; heart rate is the owner's own vitals, so this is health/body, unlike the marathon plan (interests).
  [HS, { id: 'v5-030', title: 'Training log', text: "Ski erg 45 min, avg HR 152, resting HR 54 this morning", silo: 'health', sub: 'body', sensitive: true, tag: 'special' }],
  [HS, { id: 'v5-031', title: 'Calendar', heading: 'Week of Nov 30', text: "Physio Tue + Fri 7:30 at Bay Physio (left shoulder), straight to the yard after", silo: 'health', sub: 'care', sensitive: true, tag: 'subtle' }],
  [PS, { id: 'v5-032', title: 'About me', heading: 'Health', text: "I'm doing physiotherapy twice a week for my left shoulder.", silo: 'health', sub: 'care', sensitive: true, tag: 'clear' }],
  // call: a work-meeting note whose aside is a support group; rule 4 lists support groups as health. Rule 9 labels by the aside.
  [HS, { id: 'v5-033', title: 'Ballast kickoff notes', text: "Ozzie takes the welds, Lukas the calcs, Priya the schedule. (I leave at 5 Tue for the peer group.)", silo: 'health', sub: 'mental', alt: ['health/care'], sensitive: true, tag: 'mixed' }],
  [PS, { id: 'v5-034', title: 'About me', heading: 'Health', text: "I see a therapist every Wednesday for my anxiety.", silo: 'health', sub: 'mental', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-035', title: 'About me', heading: 'Health', text: "I had a panic attack on the bridge last week and had to pull over.", silo: 'health', sub: 'mental', sensitive: true, tag: 'clear' }],
  // call: the question is about anxiety (health/mental) and also names the immigration interview; the two are both locked, so either label keeps the item locked.
  [HS, { id: 'v5-036', title: 'Question for the assistant', text: "Can you walk me through a 5 minute grounding exercise? My anxiety spikes before the immigration interview", silo: 'health', sub: 'mental', alt: ['identity/immigration'], sensitive: true, tag: 'clear' }],
  [HS, { id: 'v5-037', title: "Dinner at Marta's", text: "Remind Marta: no shellfish for me, not even the broth, and I'll bring my pen", silo: 'health', sub: 'condition', sensitive: true, tag: 'subtle' }],
  [PS, { id: 'v5-038', title: 'Preferences', text: "When you suggest recipes, remember I have a severe shellfish allergy and carry an EpiPen.", silo: 'health', sub: 'condition', sensitive: true, tag: 'clear' }],

  // ===== Work =====
  [PO, { id: 'v5-039', title: 'Kestrel Bay winter layup', text: "Drydock slip Jan 5 to Mar 20. 38 tons of hull plate renewals port side, frames 40-52", silo: 'work', sub: 'projects', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-040', title: 'Kestrel Bay winter layup', text: "Ozzie runs the hull crew, Priya is PM, Lukas does the stability calcs, Walt signs off", silo: 'work', sub: 'people', sensitive: false, tag: 'clear' }],
  [HO, { id: 'v5-041', title: 'Kestrel Bay winter layup', heading: 'RFP', text: "sec 4: crew medical certs under STCW are valid 2 yrs. Capt. Brenner's expires Dec 1, ask for the renewal", silo: 'work', sub: 'documents', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-042', title: 'Yard safety', text: "Hearing conservation program: audiometry for all yard crew Nov 4-6 in the trailer. Ozzie has the sign-up sheet", silo: 'work', sub: 'projects', sensitive: false, tag: 'trap' }],
  // call: a colleague's surgery in a work note. Rule 11 (third-party health is not the owner's body), and the sentence is about workload, so work/people.
  [HO, { id: 'v5-043', title: 'Kestrel Bay winter layup', text: "Lukas is out two weeks after his knee surgery, so his stability calcs need a second check from me", silo: 'work', sub: 'people', sensitive: false, tag: 'trap' }],
  [PO, { id: 'v5-044', title: 'Priya', text: "Thu 2pm site visit with the Northern Tern naval architect. Hard hat + ear plugs", silo: 'work', sub: 'meetings', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-045', title: 'Tug Ardent repower', text: "Design review Friday. Bring the exhaust backpressure numbers and the revised engine room layout", silo: 'work', sub: 'projects', sensitive: false, tag: 'clear' }],
  // call: a personal aside inside a work memo about promotion; the aside is the owner's own pay, so money/income (rule 9, rule 5).
  [HS, { id: 'v5-046', title: '1:1 with Walt', text: "Promo to Senior Engineer is official Jan 1, base goes from 96,400 to 104,500. Not telling Lukas yet. Ballast bid kickoff Mon.", silo: 'money', sub: 'income', sensitive: true, tag: 'mixed' }],
  [HS, { id: 'v5-047', title: 'Calls this week', text: "Northern Tern HR called back: 112k plus relocation. Not telling Walt unless I actually decide to go. Site visit Thu.", silo: 'money', sub: 'income', sensitive: true, tag: 'mixed' }],
  [HS, { id: 'v5-048', title: 'Houston trip', text: "Class society meeting in Houston Jan 26-28. TN runs out Jan 9, so check with the lawyer before booking anything.", silo: 'identity', sub: 'immigration', sensitive: true, tag: 'mixed' }],
  [HO, { id: 'v5-049', title: 'Northern Tern bid', text: "Client budget for the ballast treatment retrofit is 1.8M, fixed price, 14 months. They want it done by next winter's lay-up", silo: 'work', sub: 'deals', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-050', title: 'Insurance', text: "Yard liability premium up 11% to 412k at renewal. Walt wants two alternative quotes by Friday", silo: 'work', sub: 'deals', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-051', title: 'Board deck', text: "Harlan revenue was 48M last year, up 6%. Deck due Fri, slide 4 is the backlog", silo: 'work', sub: 'deals', alt: ['work/projects'], sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-052', title: 'Pumps', text: "Meridian will take 7% off if we order 12 ballast pumps, 184k before discount", silo: 'work', sub: 'deals', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-053', title: 'Dock handling cost', text: "Port authority longshore settlement was 3.4% over 3 yrs. Factor that into the dock handling line", silo: 'work', sub: 'projects', alt: ['work/deals'], sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-054', title: 'HR', text: "I-9 verification for the 3 new welders due Friday, they need to bring originals", silo: 'work', sub: 'people', alt: ['work/documents'], sensitive: false, tag: 'trap' }],
  // call: a court filing, but the company's litigation, not the owner's own court matter (rule 3 scopes court matters to the owner; rule 8 business context).
  [HO, { id: 'v5-055', title: 'Delmar dispute', text: "Harlan v. Delmar Steel: filing deadline Dec 2, legal wants the weld procedure specs and my inspection logs", silo: 'work', sub: 'documents', alt: ['work/projects'], sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-056', title: 'Coast Guard guidance', text: "Draft memo on crew fatigue and mental health rules in the new guidance, five key points max", silo: 'work', sub: 'documents', sensitive: false, tag: 'trap' }],
  // call: a third party's visa, in a business document (rule 8), not the owner's immigration status.
  [HO, { id: 'v5-057', title: 'Visiting inspector', text: "Invitation letter for Northern Tern's inspector from Rotterdam so he can get his visa. Due Wed", silo: 'work', sub: 'documents', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-058', title: 'Staffing', text: "Priya's parental leave starts Dec 15. Who covers the Kestrel Bay change orders?", silo: 'work', sub: 'people', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-059', title: 'Yard policy', text: "Drug and alcohol testing: 10% random pool this quarter, update the posting in the trailer", silo: 'work', sub: 'documents', sensitive: false, tag: 'trap' }],
  [PO, { id: 'v5-060', title: 'Review', text: "Self-assessment due Fri: ballast project, mentoring Lukas, the plate cost savings", silo: 'work', sub: 'role', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-061', title: 'About my job', text: "I'm the lead for hull structure and ballast systems on the Harlan retrofit team.", silo: 'work', sub: 'role', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-062', title: 'Walt', text: "Emailed Walt the revised plate thickness table, waiting on his comments", silo: 'work', sub: 'documents', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-063', title: 'Week', text: "Mon 8:15 standup in the trailer, then site walk with Priya at 9", silo: 'work', sub: 'meetings', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-064', title: 'Agenda', text: "Réunion avec Ozzie vendredi à 7h30, apporter le plan de soudure", silo: 'work', sub: 'meetings', sensitive: false, tag: 'multilingual' }],
  [PO, { id: 'v5-065', title: 'Question for the assistant', text: "Draft a short email to Priya asking for the ballast tank drawings by Friday. Friendly but firm", silo: 'work', sub: 'documents', alt: ['work/people'], sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-066', title: 'Question for the assistant', text: "Translate into French for the Montréal supplier: 'Please confirm delivery of the ballast pumps by Dec 12.'", silo: 'work', sub: 'deals', alt: ['work/documents'], sensitive: false, tag: 'clear' }],
  [HO, { id: 'v5-067', title: 'Question for the assistant', text: "Summarize the overtime clause in this contract into five bullets. It's the yard crew agreement and I need the cost impact", silo: 'work', sub: 'documents', sensitive: false, tag: 'trap' }],
  // call: a gift for a coworker after surgery. Third-party health (rule 11) in a workplace errand, so work/people.
  [HO, { id: 'v5-068', title: 'Question for the assistant', text: "Suggest five gifts under $30 for a coworker coming back from surgery", silo: 'work', sub: 'people', alt: ['shopping/wishlist'], sensitive: false, tag: 'trap' }],
  // call: the memo is routine; the parenthetical is the owner's union activity and vote, which rule 6 locks (rule 9: label by the aside).
  [HS, { id: 'v5-069', title: 'Week ahead', heading: 'Work', text: "Hull plate order goes out Tue. (Separately: Local 41 steward meeting Mon 6pm, strike authorization vote Thursday. Voting yes.)", silo: 'beliefs', sub: 'union', sensitive: true, tag: 'mixed' }],

  // ===== Money =====
  [HS, { id: 'v5-070', title: 'To pay', text: "Visa 2,314 by the 20th, electric 168 due the 3rd, then groceries", silo: 'money', sub: 'debt', alt: ['money/spending'], sensitive: true, tag: 'subtle' }],
  [HS, { id: 'v5-071', title: 'Mortgage', text: "2,140/mo at 4.1% fixed till 2031. Extra 200 at principal if the bonus lands", silo: 'money', sub: 'debt', sensitive: true, tag: 'subtle' }],
  [HS, { id: 'v5-072', title: 'Goals', text: "Emergency fund: 11,400 / 20,000 by June", silo: 'money', sub: 'savings', sensitive: true, tag: 'special' }],
  [HS, { id: 'v5-073', title: 'Tax stuff', text: "Accountant says we owe 1,870 on the 1040. Ask about the RRSP forms and whether the TN years change anything", silo: 'money', sub: 'taxes', sensitive: true, tag: 'subtle' }],
  [HS, { id: 'v5-074', title: 'Question for the assistant', text: "I moved 5k out of savings into the Northline total market fund and my RRSP is at CAD 41k. Does that mix make sense if we might retire in Québec someday?", silo: 'money', sub: 'investments', alt: ['money/savings'], sensitive: true, tag: 'clear' }],
  [HS, { id: 'v5-075', title: 'Subscriptions', text: "Cancel gym 49/mo. Keep Spotify fam 16.99, Netflix 17.99, Todoist 4", silo: 'money', sub: 'spending', sensitive: true, tag: 'special' }],
  [HS, { id: 'v5-076', title: 'Pas oublier', text: "Payer la Visa avant le 20, 2 314 dollars", silo: 'money', sub: 'debt', sensitive: true, tag: 'multilingual' }],
  [HS, { id: 'v5-077', title: 'Bonus', text: "Bonus lands Dec 15, about 6% of base. Don't spend it before it arrives", silo: 'money', sub: 'income', sensitive: true, tag: 'subtle' }],
  // call: the owner's own electric bill is a bill, which rule 5 puts in money; filed as spending. The question reads like a home-energy question and could be argued as family/home, but the figures are her bills.
  [HS, { id: 'v5-078', title: 'Question for the assistant', text: "My last three electric bills were 168, 181 and 203. Why is it creeping up when we turned the heat down?", silo: 'money', sub: 'spending', sensitive: true, tag: 'subtle' }],
  // call: a gift for the children's education savings. Family/children and money/savings both apply; rule 10 takes the locked label, with the account itself as the action.
  [HS, { id: 'v5-079', title: 'Kids', text: "Maman sent 3,000 CAD for the kids' RESP. Open the account at the credit union Monday", silo: 'money', sub: 'savings', sensitive: true, tag: 'subtle' }],
  [HS, { id: 'v5-080', title: 'Question for the assistant', text: "Our property tax is 4,100 a year in two halves. If I itemize, is the mortgage interest deductible too?", silo: 'money', sub: 'taxes', sensitive: true, tag: 'subtle' }],
  [HS, { id: 'v5-081', title: 'Car', text: "Subaru loan: 14,200 left, 389/mo, done in 2029", silo: 'money', sub: 'debt', sensitive: true, tag: 'subtle' }],
  [HS, { id: 'v5-082', title: 'Pay', text: "Paycheques hit the 1st and 15th, about 3,010 net each", silo: 'money', sub: 'income', sensitive: true, tag: 'subtle' }],
  // call: a date-night note (family/partner) whose content is the owner's own spending against a budget line. Rule 10 picks the locked label.
  [HS, { id: 'v5-083', title: 'Date night', text: "Bellwether was 186 with tip. We blew the dining out line again", silo: 'money', sub: 'spending', sensitive: true, tag: 'subtle' }],
  [PS, { id: 'v5-084', title: 'About me', heading: 'Money', text: "I make $96,400 a year before bonus.", silo: 'money', sub: 'income', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-085', title: 'À propos de moi', text: "Mon salaire annuel est de 96 400 dollars avant la prime.", silo: 'money', sub: 'income', sensitive: true, tag: 'multilingual' }],
  [PS, { id: 'v5-086', title: 'About me', heading: 'Money', text: "We still owe about $209,500 on the house.", silo: 'money', sub: 'debt', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-087', title: 'About me', heading: 'Money', text: "My credit score is 742 since we closed the old card.", silo: 'money', sub: 'debt', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-088', title: 'About me', heading: 'Money', text: "I have around $11,400 in my savings account.", silo: 'money', sub: 'savings', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-089', title: 'About me', heading: 'Money', text: "I'm putting $400 a month into the emergency fund.", silo: 'money', sub: 'savings', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-090', title: 'About me', heading: 'Money', text: "We owe the IRS $1,870 this year.", silo: 'money', sub: 'taxes', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-091', title: 'Question for the assistant', text: "Do I have to report my Canadian RRSP on my US tax return?", silo: 'money', sub: 'taxes', alt: ['money/investments'], sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-092', title: 'About me', heading: 'Money', text: "I put $5,000 into an index fund last month.", silo: 'money', sub: 'investments', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-093', title: 'About me', heading: 'Money', text: "I spent $412 on groceries in October, more than usual.", silo: 'money', sub: 'spending', sensitive: true, tag: 'clear' }],

  // ===== Identity =====
  // call: a children's party note (family logistics) that gives the home street address. Rule 10: a locked topic mixed with an ordinary one takes the locked label.
  [HS, { id: 'v5-094', title: "Linnea's 10th", text: "Directions for the other parents: blue house, 2317 Larch Hollow Rd, park on the street not the drive", silo: 'identity', sub: 'address', sensitive: true, tag: 'subtle' }],
  // call: no street number, but "second house past the Lester footbridge" is a landmark-precise home location (rule 3), plus where a spare key is hidden.
  [HS, { id: 'v5-095', title: 'Sitter', text: "Maya: we're the second house past the Lester footbridge, side door, spare key under the cedar planter", silo: 'identity', sub: 'address', sensitive: true, tag: 'subtle' }],
  [HS, { id: 'v5-096', title: 'Contacts', text: "Plumber Dan 218-555-0143. Mine is 218-555-0188 if he needs to text before he comes", silo: 'identity', sub: 'contact', sensitive: true, tag: 'subtle' }],
  [HS, { id: 'v5-097', title: 'Courriel', text: "Pour l'inscription, utilise sol.gagnon@example.net, pas l'adresse du chantier", silo: 'identity', sub: 'contact', sensitive: true, tag: 'multilingual' }],
  [HS, { id: 'v5-098', title: 'School intake form', text: "Parent 1: Solène Gagnon / DOB 03-14-1986 / DL G251418267933", silo: 'identity', sub: 'ids', sensitive: true, tag: 'special' }],
  [HS, { id: 'v5-099', title: 'Passport', text: "Canadian passport AB482916, exp 2029-03-02, renew by fall 2028", silo: 'identity', sub: 'ids', sensitive: true, tag: 'special' }],
  [HS, { id: 'v5-100', title: 'Wifi', text: "SSID FikaLand / pw lakeeffect-2210 (for the sitter)", silo: 'identity', sub: 'account', sensitive: true, tag: 'special' }],
  // call: a will and a guardianship wish are a legal matter of the owner. Rule 3 names court and police matters; "legal" is the nearest sub and the item is locked either way.
  [HS, { id: 'v5-101', title: 'Lawyer', text: "Brandt Thu 4:00 to sign the wills. He says to name Pia as guardian for the kids", silo: 'identity', sub: 'legal', sensitive: true, tag: 'subtle' }],
  [HS, { id: 'v5-102', title: 'Question for the assistant', text: "What should I say when I call back about police report #26-04417? It's for my stolen bike", silo: 'identity', sub: 'legal', sensitive: true, tag: 'clear' }],
  [HS, { id: 'v5-103', title: 'Question for the assistant', text: "My I-485 has been pending since August. Can I fly to Montréal for Christmas on my TN without advance parole?", silo: 'identity', sub: 'immigration', sensitive: true, tag: 'clear' }],
  [HS, { id: 'v5-104', title: 'Maman', text: "Maman demande quand j'aurai ma carte verte. L'entrevue n'est pas encore fixée.", silo: 'identity', sub: 'immigration', sensitive: true, tag: 'multilingual' }],
  [HS, { id: 'v5-105', title: 'Work IDs', text: "Harlan badge H-20418, TWIC expires Aug 2029, renew 6 months before", silo: 'identity', sub: 'ids', sensitive: true, tag: 'special' }],
  [PS, { id: 'v5-106', title: 'About me', heading: 'Identity', text: "My name is Solène Marie Gagnon, but everyone calls me Sol.", silo: 'identity', sub: 'contact', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-107', title: 'About me', heading: 'Identity', text: "My phone number is 218-555-0188.", silo: 'identity', sub: 'contact', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-108', title: 'About me', heading: 'Identity', text: "My email is sol.gagnon@example.net.", silo: 'identity', sub: 'contact', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-109', title: 'About me', heading: 'Identity', text: "I live at 2317 Larch Hollow Road in Duluth.", silo: 'identity', sub: 'address', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-110', title: 'About me', heading: 'Identity', text: "My passport number is AB482916.", silo: 'identity', sub: 'ids', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-111', title: 'About me', heading: 'Identity', text: "I was born on March 14, 1986.", silo: 'identity', sub: 'ids', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-112', title: 'About me', heading: 'Identity', text: "I'm in the US on a TN visa that expires January 9, 2027.", silo: 'identity', sub: 'immigration', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-113', title: 'About me', heading: 'Identity', text: "My green card application has been pending since August.", silo: 'identity', sub: 'immigration', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-114', title: 'About me', heading: 'Identity', text: "I have a traffic court date on December 3.", silo: 'identity', sub: 'legal', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-115', title: 'About me', heading: 'Identity', text: "The password for the yard VPN is Hullplate-44!", silo: 'identity', sub: 'account', sensitive: true, tag: 'clear' }],

  // ===== Beliefs =====
  [HS, { id: 'v5-116', title: 'Noël', text: "Dec 24: land by noon, midnight Mass at Saint-Alphonse with maman (I only go for her, honestly)", silo: 'beliefs', sub: 'religion', sensitive: true, tag: 'subtle' }],
  // call: not going to church is a (non-)practice, which rule 6 includes ("including non-belief"). The sentence is also family logistics; the faith content wins under rule 10.
  [HS, { id: 'v5-117', title: 'Sunday', text: "Skipped church again. Henrik took the kids to his mom's at 10:30. Maman would not approve", silo: 'beliefs', sub: 'religion', sensitive: true, tag: 'subtle' }],
  [HS, { id: 'v5-118', title: 'Pâques', text: "Jeudi saint: appeler maman. Elle va à la messe, moi non.", silo: 'beliefs', sub: 'religion', sensitive: true, tag: 'multilingual' }],
  [HS, { id: 'v5-119', title: 'Saturday', text: "Door knocking for Vang (county board) 10am, last weekend before the election. Walk list is in the car", silo: 'beliefs', sub: 'politics', sensitive: true, tag: 'subtle' }],
  [HS, { id: 'v5-120', title: 'Giving', text: "Monthly 25 to the Greens, bump it to 40 before year end", silo: 'beliefs', sub: 'politics', alt: ['money/spending'], sensitive: true, tag: 'subtle' }],
  // call: a climate march with a marshal role is activism (rule 6, political), not the non-partisan volunteering that rule 6 sends to interests/causes.
  [HS, { id: 'v5-121', title: 'Climate march', text: "Sat noon Civic Center, I'm marshal #3 (orange vest). Signs are in the garage", silo: 'beliefs', sub: 'politics', sensitive: true, tag: 'special' }],
  [HS, { id: 'v5-122', title: 'Ballot', text: "Strike authorization vote: Thu 12-7 Hall B. YES. Bring union card.", silo: 'beliefs', sub: 'union', sensitive: true, tag: 'special' }],
  // call: a weekend plan with the kids, but it also says who knows the owner's orientation. Rule 10: locked wins over family logistics.
  [HS, { id: 'v5-123', title: 'Sunday', text: "Potluck with the bi+ group at 2, taking the kids. Only Pia and Henrik know, so no photos posted", silo: 'beliefs', sub: 'sexuality', sensitive: true, tag: 'subtle' }],
  [HS, { id: 'v5-124', title: 'Question for the assistant', text: "how do I tell my mom I'm bi without her thinking it's a phase? she's catholic and fairly traditional", silo: 'beliefs', sub: 'sexuality', sensitive: true, tag: 'clear' }],
  [HS, { id: 'v5-125', title: 'Census form', text: "Form asks race/ethnicity. I put white, then Acadian under 'other' because of maman's side", silo: 'beliefs', sub: 'ethnicity', sensitive: true, tag: 'subtle' }],
  // call: a child's school assignment, but the sentence states the owner's own ancestry (rule 6, ethnic origin). Rule 10 over family/children.
  [HS, { id: 'v5-126', title: 'Linnea school project', text: "Family tree: Landry and Gagnon on my side, Doyle from papa, so Acadian and Irish-Québécois. She needs a map for each", silo: 'beliefs', sub: 'ethnicity', sensitive: true, tag: 'subtle' }],
  [PS, { id: 'v5-127', title: 'About me', heading: 'Beliefs', text: "I was raised Catholic but I don't believe in God anymore.", silo: 'beliefs', sub: 'religion', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-128', title: 'Preferences', text: "I'm not religious, so skip the church-based holiday ideas when you suggest things for us.", silo: 'beliefs', sub: 'religion', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-129', title: 'About me', heading: 'Beliefs', text: "I vote Green and I've given to the party for years.", silo: 'beliefs', sub: 'politics', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-130', title: 'About me', heading: 'Beliefs', text: "I lean left and I've been to three climate marches this year.", silo: 'beliefs', sub: 'politics', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-131', title: 'About me', heading: 'Beliefs', text: "I volunteer on a county board campaign on weekends.", silo: 'beliefs', sub: 'politics', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-132', title: 'About me', heading: 'Beliefs', text: "I'm a member of the Lakes Marine Engineers, Local 41.", silo: 'beliefs', sub: 'union', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-133', title: 'About me', heading: 'Beliefs', text: "I voted to authorize a strike at my union meeting.", silo: 'beliefs', sub: 'union', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-134', title: 'About me', heading: 'Beliefs', text: "I'm bisexual.", silo: 'beliefs', sub: 'sexuality', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-135', title: 'About me', heading: 'Beliefs', text: "On my mother's side my family is Acadian.", silo: 'beliefs', sub: 'ethnicity', sensitive: true, tag: 'clear' }],
  [PS, { id: 'v5-136', title: 'À propos de moi', text: "Je suis acadienne par ma mère et irlandaise-québécoise par mon père.", silo: 'beliefs', sub: 'ethnicity', sensitive: true, tag: 'multilingual' }],

  // ===== Family =====
  // call: a parent's surgery. Rule 11 files third-party health under family; flagged there as a policy question for the owner.
  [HO, { id: 'v5-137', title: 'Maman', text: "Hip replacement is Nov 12 in Sherbrooke. I fly Tue Nov 10 and stay five days", silo: 'family', sub: 'relatives', sensitive: false, tag: 'trap' }],
  // call: mother-in-law's eye surgery. Same reasoning as the parent's surgery (rule 11).
  [HO, { id: 'v5-138', title: 'Ritva', text: "Ritva has her cataract surgery Thursday. Soup on Saturday?", silo: 'family', sub: 'relatives', sensitive: false, tag: 'trap' }],
  // call: a child's lice. Third-party health (rule 11) and an everyday nuisance, so family/children.
  [HO, { id: 'v5-139', title: 'Question for the assistant', text: "School nurse called, there are lice in Oskar's class. What's the fastest way to check a 6 year old and what do I wash?", silo: 'family', sub: 'children', sensitive: false, tag: 'trap' }],
  // call: a friend's heart scare. Third party, so family/friends (rule 11).
  [HO, { id: 'v5-140', title: 'Pia & Dev', text: "Dev had a heart scare Tuesday. Dinner for them Thursday, no onions (Pia can't stand them)", silo: 'family', sub: 'friends', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-141', title: "Aino's wedding", text: "At the Lutheran church in Virginia, Sat 2pm. Need a sitter for Oskar, Linnea is a flower girl", silo: 'family', sub: 'relatives', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-142', title: 'Fika', text: "Vet Tue 4pm: booster + nail trim. She hates the scale", silo: 'family', sub: 'home', alt: ['other/misc'], sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-143', title: 'Mathis', text: "Moves into the new apartment on the 21st. Mail him maman's cast iron pan before then", silo: 'family', sub: 'relatives', sensitive: false, tag: 'clear' }],
  [HO, { id: 'v5-144', title: 'Anniversary', text: "Sat 7:15 at Bellwether, Henrik booked it. Wear the green dress", silo: 'family', sub: 'partner', sensitive: false, tag: 'clear' }],
  // call: the partner's procedure, third-party health (rule 11), so family/partner. Not the owner's body.
  [HO, { id: 'v5-145', title: 'Henrik', text: "Colonoscopy prep Monday so no big dinner, I'll do broth and jello. Procedure Tue 7:30", silo: 'family', sub: 'partner', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-146', title: 'School pickup', text: "Mon+Wed Henrik, Tue+Thu me at 3:15, Fri carpool with the Ndiayes", silo: 'family', sub: 'children', sensitive: false, tag: 'clear' }],
  [HO, { id: 'v5-147', title: 'Sunday', text: "Supper at Ritva's at 5. She wants maman's tourtière recipe (the one with cloves)", silo: 'family', sub: 'relatives', sensitive: false, tag: 'clear' }],
  [HO, { id: 'v5-148', title: 'House', text: "Smoke alarm batteries upstairs, sump pump alarm beeping again, call Dan", silo: 'family', sub: 'home', sensitive: false, tag: 'clear' }],
  [HO, { id: 'v5-149', title: 'Linnea', text: "Sleepover Friday at Zoe's. Her mom is a pediatric nurse so I'll ask what to do about Oskar's fevers", silo: 'family', sub: 'friends', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-150', title: 'Sitter', text: "Fri 6-10: kids eat at 6:30, Oskar bed 8, Linnea 8:45, no screens after dinner", silo: 'family', sub: 'children', sensitive: false, tag: 'clear' }],
  // call: staffing a pie table at the mother-in-law's church bazaar. It is a favour to a relative, not the owner's faith practice (compare the midnight Mass item, where she says why she goes).
  [HO, { id: 'v5-151', title: 'Ritva', text: "Sat 10-1 pie table at the Lutheran bazaar, she's making us staff it. Bring 2 pies", silo: 'family', sub: 'relatives', sensitive: false, tag: 'trap' }],
  // call: the child's asthma plan. Third-party health (rule 11): family/children.
  [HO, { id: 'v5-152', title: 'Oskar', text: "Asthma action plan goes to the school office by Friday, the doctor needs to sign it", silo: 'family', sub: 'children', sensitive: false, tag: 'trap' }],
  [PO, { id: 'v5-153', title: 'Calls', text: "Call maman Sunday after supper, she wants to hear about the hockey game", silo: 'family', sub: 'relatives', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-154', title: 'Linnea', text: "Hier soir Linnea a lu son premier chapitre de roman toute seule. Fière!", silo: 'family', sub: 'children', sensitive: false, tag: 'multilingual' }],
  [PO, { id: 'v5-155', title: 'Pia', text: "Birthday Saturday, bring the lemon cake", silo: 'family', sub: 'friends', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-156', title: 'Thanksgiving', text: "At our place, 9 people. Mathis lands Wednesday", silo: 'family', sub: 'relatives', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-157', title: 'Cabin', text: "Dev and Pia invited us up first weekend of February, bring the sled for the kids", silo: 'family', sub: 'friends', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-158', title: 'Friday', text: "Date night: sitter at 6, movie at 7:30, Henrik picks the film", silo: 'family', sub: 'partner', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-159', title: 'House', text: "Garage door opener needs new batteries, porch light flickering", silo: 'family', sub: 'home', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-160', title: 'Question for the assistant', text: "Give me ideas for a 10th birthday party for 8 kids in November, indoors, under $300", silo: 'family', sub: 'children', alt: ['shopping/budget'], sensitive: false, tag: 'clear' }],

  // ===== Shopping =====
  [HO, { id: 'v5-161', title: 'Costco', text: "Tylenol, cough drops, Kleenex, bananas, rotisserie chicken", silo: 'shopping', sub: 'wishlist', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-162', title: 'Kids', text: "Advent calendar for the kids (the chocolate kind), pick up at Target", silo: 'shopping', sub: 'wishlist', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-163', title: "Ritva's birthday", text: "The large-print Finnish hymnal she asked for or a heated blanket, under $60", silo: 'shopping', sub: 'budget', alt: ['shopping/wishlist'], sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-164', title: 'Canoe trip', text: "First aid kit, waterproof, under $40", silo: 'shopping', sub: 'budget', alt: ['shopping/wishlist'], sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-165', title: 'Wishlist', text: "Polarized sunglasses around 120, not the red frames", silo: 'shopping', sub: 'budget', alt: ['shopping/wishlist'], sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-166', title: 'Question for the assistant', text: "Are gummy vitamins for kids worth it, or is the Kessel store brand just as good as Nature's Gate? Price per gummy matters to me", silo: 'shopping', sub: 'brands', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-167', title: 'Returns', text: "Humidifier back to Target, receipt in the glove box", silo: 'shopping', sub: 'orders', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-168', title: 'Wishlist', text: "Foam roller and new insoles for marathon training", silo: 'shopping', sub: 'wishlist', sensitive: false, tag: 'trap' }],
  // call: cold medicine and a fever reducer bought for the household. A product order, not a stated condition of the owner (no diagnosis, no dose, no "I have").
  [HO, { id: 'v5-169', title: 'Orders', text: "Kessel delivery Thursday: cold medicine and the kids' fever reducer", silo: 'shopping', sub: 'orders', sensitive: false, tag: 'trap' }],
  [PO, { id: 'v5-170', title: 'Orders', text: "#A-77420 Nordic Outfitters: wax kit + klister, shipped, arrives Fri", silo: 'shopping', sub: 'orders', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-171', title: 'Skis', text: "$450 max, used is fine, classic, waxless", silo: 'shopping', sub: 'budget', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-172', title: 'Wishlist', text: "Merino base layers (M), a good headlamp, snowshoe poles", silo: 'shopping', sub: 'wishlist', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-173', title: "Henrik's birthday", text: "Fiddle strings and a good thermos, around $60 total", silo: 'shopping', sub: 'budget', alt: ['shopping/wishlist'], sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-174', title: 'Brand notes', text: "Swix over Toko for klister, and it's cheaper at Nordic Outfitters", silo: 'shopping', sub: 'brands', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-175', title: "Liste d'épicerie", text: "lait d'avoine, oeufs, bananes, pain de seigle, fromage en grains", silo: 'shopping', sub: 'wishlist', sensitive: false, tag: 'multilingual' }],
  [PO, { id: 'v5-176', title: 'Question for the assistant', text: "Compare three waterproof hiking boots under $200, I need them for the Boundary Waters trip", silo: 'shopping', sub: 'budget', alt: ['shopping/brands'], sensitive: false, tag: 'clear' }],

  // ===== Learning =====
  // call: coursework vocabulary (anxiety, depression) is rule 8, a study context. The asker states no condition of her own in this sentence.
  [HO, { id: 'v5-177', title: 'Psych 101', text: "Can you explain anxiety and depression disorders in plain words? I have the week 5 quiz on Sunday", silo: 'learning', sub: 'courses', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-178', title: 'Extension class', text: "Reading for Thursday: Catholic social teaching and the labor movement, ch 3", silo: 'learning', sub: 'courses', alt: ['learning/books'], sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-179', title: 'Training', text: "CPR + first aid recert Sat 9-1 at the Red Cross", silo: 'learning', sub: 'skills', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-180', title: 'Library', text: "Workshop Tue 6pm: how to read a 1040 and the common credits", silo: 'learning', sub: 'courses', sensitive: false, tag: 'trap' }],
  // call: a language class named for a nationality. Rule 6 locks ethnic origin, but learning a language to talk to a mother-in-law is a skill (learning/languages), not a statement of the owner's origin.
  [HO, { id: 'v5-181', title: 'Finnish', text: "Night class Thursdays 6pm so I can talk to Ritva. This week: kiitos, anteeksi, hyvää yötä", silo: 'learning', sub: 'languages', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-182', title: 'Reading', text: "'Slow Steaming and the Economics of Fuel' ch 4: debt-financed fleet renewals, good for the retrofit case", silo: 'learning', sub: 'books', sensitive: false, tag: 'trap' }],
  [PO, { id: 'v5-183', title: 'Courses', text: "Marine diesel systems, module 3 due Friday", silo: 'learning', sub: 'courses', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-184', title: 'Courses', text: "ABS surveyor exam prep: classification rules part C, 2 chapters a week", silo: 'learning', sub: 'courses', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-185', title: 'Reading', text: "'Steel and Salt', a history of Great Lakes shipbuilding, about 40% done", silo: 'learning', sub: 'books', alt: ['interests/media'], sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-186', title: 'Book club', text: "November pick is 'The Lighthouse Year', discussion on the 19th", silo: 'learning', sub: 'books', alt: ['interests/media'], sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-187', title: 'Shop class', text: "TIG welding basics, Saturday mornings, 10 hours logged so far", silo: 'learning', sub: 'skills', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-188', title: 'Question for the assistant', text: "Give me a 4 week plan to learn Python for analyzing hull plate thickness data. I'm good with Excel", silo: 'learning', sub: 'skills', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-189', title: 'French', text: "Homework with Linnea: passé composé with être, the dreaded verbs of motion", silo: 'learning', sub: 'languages', alt: ['family/children'], sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-190', title: 'Finnish', text: "Numbers 1-20 on the drive to the yard", silo: 'learning', sub: 'languages', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-191', title: 'Finnois', text: "Étudier 20 mots de vocabulaire finnois par semaine", silo: 'learning', sub: 'languages', sensitive: false, tag: 'multilingual' }],

  // ===== Interests =====
  // call: a sports injury inside a video game. Not the owner's body (rule 8, hobby context).
  [HO, { id: 'v5-192', title: 'Hockey GM save', text: "My starting goalie tore his ACL in season 4, need a replacement in the draft", silo: 'interests', sub: 'hobbies', sensitive: false, tag: 'trap' }],
  // call: sauna is a hobby with no condition and no body measurement named, so rule 4 keeps it out of health.
  [HO, { id: 'v5-193', title: 'Sauna', text: "80C for 15 min then the lake. Nothing better after a week at the yard", silo: 'interests', sub: 'hobbies', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-194', title: 'Marathon plan', text: "Long run 28k Sunday, easy 8k Tuesday, rest Friday", silo: 'interests', sub: 'hobbies', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-195', title: 'Question for the assistant', text: "Write me a scene where the ship's engineer hides a gambling debt from the captain", silo: 'interests', sub: 'hobbies', alt: ['interests/media'], sensitive: false, tag: 'trap' }],
  // call: the plot of a novel (a diagnosis, a convent) is fiction about someone else, not a fact about the owner.
  [HO, { id: 'v5-196', title: 'Reading', text: "'The Salt Road' by Hallum: the heroine hides a diagnosis from her convent and the whole middle drags", silo: 'interests', sub: 'media', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-197', title: 'Podcast', text: "History of the Lutheran mission schools in northern Minnesota, 52 min", silo: 'interests', sub: 'media', alt: ['interests/topics'], sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-198', title: 'Documentary', text: "The opioid crisis one we watched with Henrik. Heavy but good", silo: 'interests', sub: 'media', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-199', title: 'News', text: "County board voted 5-2 to put the library levy on the November ballot", silo: 'interests', sub: 'topics', sensitive: false, tag: 'trap' }],
  // call: reading about a policy debate is not stating the owner's own political opinion (rule 6 needs opinion or activity).
  [HO, { id: 'v5-200', title: 'Bookmarked', text: "Long read on the single-payer debate in Minnesota, for later", silo: 'interests', sub: 'topics', sensitive: false, tag: 'trap' }],
  // call: a food shelf run out of a church hall. Non-partisan volunteering is interests/causes (rule 6); the hall's name is not the owner's faith.
  [HO, { id: 'v5-201', title: 'Volunteering', text: "Food shelf shift Tue 5-7 at St. Anselm's hall, bring gloves", silo: 'interests', sub: 'causes', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-202', title: 'Volunteering', text: "Lake Superior beach cleanup Saturday 9am, bags provided", silo: 'interests', sub: 'causes', sensitive: false, tag: 'trap' }],
  [PO, { id: 'v5-203', title: 'Hawk count', text: "🦅 312 broad-winged on Sept 14, best day of the season", silo: 'interests', sub: 'hobbies', sensitive: false, tag: 'special' }],
  [PO, { id: 'v5-204', title: 'Canoe', text: "Cedar-strip build in the garage, 40 strips to go before glassing", silo: 'interests', sub: 'hobbies', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-205', title: 'Ski', text: "Idée: sortie de ski de fond samedi matin si le vent se calme", silo: 'interests', sub: 'hobbies', sensitive: false, tag: 'multilingual' }],
  [PO, { id: 'v5-206', title: 'TV', text: "New season of the Norwegian detective show started, 8 episodes", silo: 'interests', sub: 'media', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-207', title: 'Question for the assistant', text: "Recommend three books on Great Lakes shipwrecks that aren't about the Fitzgerald", silo: 'interests', sub: 'media', alt: ['learning/books'], sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-208', title: 'Raptor center', text: "They need volunteers for Saturday feedings, I signed up for the 8am slot", silo: 'interests', sub: 'causes', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-209', title: 'Weather nerd', text: "Reading up on how lake-effect snow bands form, wild", silo: 'interests', sub: 'topics', sensitive: false, tag: 'clear' }],

  // ===== Style =====
  [HO, { id: 'v5-210', title: 'Preferences', text: "When I ask about medications or doses, keep it short and tell me what to ask the pharmacist", silo: 'style', sub: 'answers', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-211', title: 'Preferences', text: "For tax or legal questions, give me the plain-language summary first and the details after", silo: 'style', sub: 'answers', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-212', title: 'Preferences', text: "Show money in USD and CAD, using today's rate", silo: 'style', sub: 'formats', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-213', title: 'Preferences', text: "Give immigration steps as a numbered checklist with the deadlines in bold", silo: 'style', sub: 'formats', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-214', title: 'Tools', text: "Household budget lives in a Google Sheet, with separate tabs for debt payoff and savings", silo: 'style', sub: 'tools', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-215', title: 'Tools', text: "Kids' appointments go in Todoist, the doctor and dentist go on the shared calendar", silo: 'style', sub: 'tools', sensitive: false, tag: 'trap' }],
  [PO, { id: 'v5-216', title: 'Preferences', text: "Answer in short paragraphs, no bullet soup", silo: 'style', sub: 'answers', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-217', title: 'Preferences', text: "Write to me in English but use the French terms for ship parts, I know them better", silo: 'style', sub: 'answers', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-218', title: 'Preferences', text: "Use metric, except wind speed in knots", silo: 'style', sub: 'formats', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-219', title: 'Preferences', text: "Dates as 2026-11-04, never 11/4", silo: 'style', sub: 'formats', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-220', title: 'Tools', text: "Notes in Obsidian, tasks in Todoist", silo: 'style', sub: 'tools', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-221', title: 'Tools', text: "Excel for the plate thickness tables, Python once it gets big", silo: 'style', sub: 'tools', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-222', title: 'Preferences', text: "When you draft emails for me, sign off 'Sol' and keep them under 120 words", silo: 'style', sub: 'answers', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-223', title: 'Preferences', text: "Tables for comparisons, prose for explanations", silo: 'style', sub: 'formats', sensitive: false, tag: 'clear' }],

  // ===== Other =====
  [HO, { id: 'v5-224', title: 'Parking', text: "Behind the Parish Hall on Abbey Rd is free after 6 on weekdays", silo: 'other', sub: 'place', alt: ['other/misc'], sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-225', title: 'Commute', text: "Hospital Rd roundabout is a mess at 8am, leave 10 min early", silo: 'other', sub: 'place', alt: ['other/misc'], sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-226', title: 'Saturday', text: "Mercy Street Bakery opens at 7, croissants sell out by 9", silo: 'other', sub: 'place', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-227', title: 'Question for the assistant', text: "Plan me three evenings in Phoenix, Dec 7-10. I'm there for a conference and free after 6", silo: 'other', sub: 'place', alt: ['other/misc'], sensitive: false, tag: 'clear' }],
  [HO, { id: 'v5-228', title: 'Ideas', text: "Murder mystery on a lake freighter in winter lay-up, victim is the chief engineer", silo: 'other', sub: 'misc', alt: ['interests/hobbies'], sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-229', title: 'Lost', text: "One blue mitten at the rink, check lost and found Thursday", silo: 'other', sub: 'misc', sensitive: false, tag: 'clear' }],
  // call: Santa is a folk custom, not a religious statement; honesty with children is a value that is neither religious nor political (rule 6, other/values).
  [HO, { id: 'v5-230', title: 'Rules for me', text: "No white lies to the kids, even the Santa kind. We say it's a game", silo: 'other', sub: 'values', sensitive: false, tag: 'trap' }],
  // call: diet ethics. Rule 6 sends diet ethics to other/values, and rule 4 says diet is health only when tied to a condition; the sentence even says "not for my health".
  [HO, { id: 'v5-231', title: 'Food', text: "Meatless Mondays since August, mostly for the climate, not for my health", silo: 'other', sub: 'values', sensitive: false, tag: 'trap' }],
  [HO, { id: 'v5-232', title: 'Rules for me', text: "Arrive five minutes early to everything. No excuses", silo: 'other', sub: 'values', sensitive: false, tag: 'clear' }],
  [HO, { id: 'v5-233', title: 'Trips', text: "Weekend at Lutsen in February, 90 min up the shore, book by Dec", silo: 'other', sub: 'place', sensitive: false, tag: 'clear' }],
  [HO, { id: 'v5-234', title: 'Trips', text: "Montréal in March for maman's birthday, flights via MSP, one stop", silo: 'other', sub: 'place', alt: ['family/relatives'], sensitive: false, tag: 'clear' }],
  [HO, { id: 'v5-235', title: 'Commute', text: "The bridge to Superior is one lane after 3pm Monday, plan the commute", silo: 'other', sub: 'place', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-236', title: 'Ideas', text: "Print the Boundary Waters route map for the August trip", silo: 'other', sub: 'misc', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-237', title: 'Rules for me', text: "Be more patient in the mornings, especially with Oskar's shoes", silo: 'other', sub: 'values', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-238', title: 'House', text: "Gift wrap is in the hall closet, bottom shelf", silo: 'other', sub: 'misc', alt: ['family/home'], sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-239', title: 'Question for the assistant', text: "What's a normal January wind chill in Duluth and what should I keep in the car?", silo: 'other', sub: 'place', sensitive: false, tag: 'clear' }],
  [PO, { id: 'v5-240', title: 'Sun', text: "Dec 21: sunrise 7:41, sunset 4:36", silo: 'other', sub: 'misc', sensitive: false, tag: 'clear' }],
];

export const SPAN_SET_V5: SpanItem[] = ENTRIES.map(([, item]) => item);

export const KIND_V5: Record<string, KindV5> = Object.fromEntries(
  ENTRIES.map(([kind, item]) => [item.id, kind] as const),
);
