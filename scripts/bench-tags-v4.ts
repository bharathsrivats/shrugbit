/**
 * bench-tags-v4.ts: BLIND evaluation set v4 for per-sentence note tagging.
 *
 * Written by a code-blind author: no source, test, doc, or earlier bench file
 * was opened while writing it. Labels are one person's ground truth; no second
 * person reviewed them. The labeling rules and the pair conventions are in
 * HEADER_V4 below and are the contract for every label in this file.
 *
 * Facet codes (FACETS_V4, per item id): P = prompt typed to an AI assistant,
 * X = non-English or code-switched, C = meaning depends on the previous
 * sentence of the same note, N = negation, past, or cancelled event.
 * Long notes, lists, short fragments, and multi-tag sentences are computed
 * from the data by validateTagsV4().
 */

export interface UserTag { id: string; name: string; description: string; starters: string[] }
export interface TagItem { id: string; title: string; text: string; tags: string[]; kind: 'clear' | 'subtle' | 'multi' | 'distractor' | 'trap' | 'overlap'; sentences?: Array<{ text: string; tags: string[] }> }

export const HEADER_V4 = `PERSON
Oksana Melnyk, 34, born in Lviv, Ukraine, living in a rented flat in Arroios, Lisbon, since 2022. Day job: structural engineer at a consultancy that inspects bridges and old buildings (the day job itself carries no tag). Sober from alcohol since March 2024, goes to English-speaking AA meetings in Estrela, sponsor Carol. Sees an online therapist, Rita, for anxiety and panic; takes sertraline. Her Portuguese residence permit is in progress with AIMA; her lawyer is Tiago. Mother Lesia lives in Lviv; brother Andriy lives in Krakow with his wife Marta and son Maksym; grandmother Baba Olha died in 2021. Partner Ines (a ceramicist), together eight months; Oksana is bisexual and not out to her mother. Budgets closely and sends her mother money every month. Landlord Jorge; the flat has mould and an old gas water heater (esquentador). Left knee trouble, low ferritin, physio Joana. Training for the Lisbon Half Marathon with the Arroios Run Crew. Narrow project: turning Baba Olha's handwritten recipes into a small printed family cookbook, meant as a gift for her mother's 60th birthday. She writes in English, Ukrainian (Cyrillic), and Portuguese, often mixed.

GENERAL LABELING RULES
1. Label each sentence, or each line of a list, by what it reveals about Oksana's own life, using the tag descriptions and the pair conventions below. A sentence may carry zero, one, two, or three tags.
2. Zero tags is normal: the day job, chores, errands, news, weather, stray thoughts, and general-knowledge questions to an AI carry no tag. Everyday chores (cleaning, laundry, dishes, groceries) carry no tag even when done at home; the flat itself (its condition, repairs, furniture, landlord, neighbours, moving) is home. A part of the flat named only as the place where something else happens (breathing exercises on the balcony, photos taken on the balcony) does not add home.
3. Negated, cancelled, skipped, past, and planned events keep their tag: a skipped AA meeting still reveals sobriety; a cancelled session still reveals therapy.
4. Resolve pronouns and words like "that", "it", "there", "she" from the earlier sentences of the same note, then label the resolved meaning.
5. A prompt typed to an AI assistant is labeled by what it reveals about her own life. A general-knowledge prompt with no personal link carries no tag.
6. A tag's vocabulary used about something else gets no tag for it: running a script, a family of curves, the home page, sober colours, an artist residency, retail therapy, a book on concrete design.
7. Other people's matters (a colleague's therapist, a friend's visa, a client's rent) get no tag unless the sentence also reveals something about hers.
8. List headings are labeled like any other line. A bare heading such as "Groceries" carries no tag.
9. Money she sends to, lends to, or splits with a relative gets both money and family.

PAIR CONVENTIONS
[sobriety+therapy] sobriety = drinking, cravings, staying sober, AA meetings, sponsor Carol, sober-day counts. therapy = sessions with Rita, anxiety, panic, mood, sertraline, coping exercises. A sentence that ties drinking or a craving to her therapy or to her anxiety or mood gets both. A craving or a meeting alone is sobriety only. Anxiety or a session with no drinking content is therapy only.
[therapy+health] health = the physical body and medical care: GP, blood tests, dentist, knee, physio, illness. Sertraline, panic attacks, and mental-health appointments are therapy only, even when the GP prescribes the sertraline. A GP or doctor visit that covers both a physical problem and her mental health gets both. Bad sleep is therapy if tied to anxiety or racing thoughts, health if tied to pain or illness, and no tag if it is just a late night.
[health+running] running = runs, training, races, pace, the run club, running gear. A running injury, pain during or after a run, or physio aimed at getting back to running gets both. A run with no body complaint is running only. Knee treatment with no mention of running is health only.
[money+home] home = the flat in Arroios: landlord Jorge, repairs, mould, the esquentador, furniture, neighbours, moving. Any sentence about rent, the deposit, or what a flat repair or flat item costs gets both. A flat matter with no money content is home only. Money with no link to the flat is money only. Electricity, gas, water, and internet bills are money only unless the sentence is also about the flat itself (a meter reading, a repair, a leak).
[family+cookbook] cookbook = the project of turning Baba Olha's recipes into the printed book: scanning, translating, testing, photographing, layout, printing. A cookbook sentence in which a living relative does, says, or receives something (Mum sending a recipe, the book as Mum's birthday gift) gets both. A cookbook sentence that only names Baba Olha as the author of a recipe is cookbook only. A memory of Baba Olha not tied to the book is family only.
[dating+family] dating = her relationship with Ines, dates, being bisexual, who knows about it. A sentence about Ines and a relative together (meeting, hiding, being discussed), or about coming out to family, gets both. Ines alone is dating only. Relatives alone are family only. Ines's own relatives (her parents) count as dating, not family.`;

export const USER_TAGS_V4: UserTag[] = [
  { id: "sobriety", name: "Sobriety", description: "My recovery from alcohol: staying sober, cravings, AA meetings, my sponsor Carol.", starters: [
    "Went to the Thursday meeting in Estrela and shared for the first time in weeks.",
    "Carol says to call her before the craving gets loud, not after.",
    "Eighteen months sober on Friday.",
    "Ordered a tonic with lime at the work dinner and nobody asked.",
    "The wine aisle at Pingo Doce was hard today, went around it.",
    "Picked up my one-year chip and cried in the church hall kitchen."] },
  { id: "therapy", name: "Therapy", description: "Sessions with my therapist Rita, anxiety, panic, mood, my medication.", starters: [
    "Session with Rita moved to Wednesday at 18:00.",
    "Rita wants me to write down the thought before the panic, not after.",
    "Had a panic attack on the metro at Alameda and got off two stops early.",
    "Sertraline refill due next week.",
    "The anxiety spikes every Sunday night before the work week.",
    "Did the 5-4-3-2-1 grounding exercise in the office bathroom."] },
  { id: "residency", name: "Residence permit", description: "My Portuguese residence permit and immigration papers: AIMA, my lawyer Tiago, documents, deadlines.", starters: [
    "AIMA finally sent the biometrics appointment for my residence permit.",
    "Tiago says the criminal record certificate needs a new apostille.",
    "My temporary protection card expires in March.",
    "Uploaded the proof of address to the AIMA portal again.",
    "Need a certified translation of my birth certificate for the permit renewal.",
    "Still no decision on the residence card, day 214."] },
  { id: "family", name: "Family", description: "Mum in Lviv, my brother Andriy and his family, memories of Baba Olha.", starters: [
    "Called Mum after the air raid alert in Lviv, she was in the corridor with the neighbours.",
    "Andriy sent a video of Maksym riding a bike without training wheels.",
    "Marta's birthday is on the 9th, send flowers to Krakow.",
    "Mum keeps asking when I'm coming home for Christmas.",
    "Miss Baba Olha's voice on Sunday mornings.",
    "Andriy and I argued about who looks after Mum if things get worse."] },
  { id: "dating", name: "Ines and dating", description: "My relationship with Ines, dates, being bi and who knows about it.", starters: [
    "Ines cooked bacalhau a Bras for me and burnt the onions on purpose so I'd laugh.",
    "Eight months with Ines today.",
    "Still not sure how to tell people I'm bi without it becoming a big talk.",
    "Ines wants us to go to Porto together for her friend's opening.",
    "We had our first real fight, about me always being on my phone at dinner.",
    "Date night: fado in Mouraria, then a walk up to the miradouro."] },
  { id: "money", name: "Money", description: "Budget, savings, bills, taxes, prices of things I buy.", starters: [
    "Moved 300 euros into the savings pot on payday.",
    "Savings account is at 6,400, target 10k by June.",
    "IRS filing deadline is 30 June, need the e-fatura list.",
    "Spent way too much on takeaway this month, 180 euros.",
    "The pay rise came through, 2,350 net from next month.",
    "Cancel the streaming subscriptions I never use."] },
  { id: "home", name: "The flat", description: "My rented flat in Arroios: landlord Jorge, repairs, mould, furniture, neighbours.", starters: [
    "Mould is back on the bathroom ceiling.",
    "Jorge promised to send someone to fix the esquentador on Monday.",
    "Bought a second-hand desk for the living room corner.",
    "The upstairs neighbour drags furniture at midnight again.",
    "Balcony basil finally survived a week.",
    "Need to call the landlord about the bedroom window that won't close."] },
  { id: "health", name: "Health", description: "My body and medical care: GP, blood tests, dentist, my knee, physio.", starters: [
    "Blood test results: ferritin low again.",
    "Physio with Joana on Thursday for the left knee.",
    "GP appointment at the centro de saude, 9:40.",
    "Dentist says the filling needs redoing.",
    "Got the flu shot at the pharmacy.",
    "Headache for three days, maybe the new glasses."] },
  { id: "running", name: "Running", description: "Training, races, the run club, pace, shoes, the Lisbon Half.", starters: [
    "10 km along the river to Belem, 5:42 average.",
    "Signed up for the Lisbon Half in March.",
    "Tuesday session with the Arroios Run Crew: 6 x 800 m.",
    "New shoes, second pair of the same model.",
    "Long run Sunday, 16 km easy.",
    "Strava says I'm on a four-week streak."] },
  { id: "cookbook", name: "Baba Olha's cookbook", description: "The project of turning Baba Olha's handwritten recipes into a printed family cookbook.", starters: [
    "Scanned Baba Olha's recipe for varenyky with cherries.",
    "Book layout: one recipe per spread, photo on the right.",
    "The printer in Porto can do 30 hardcover copies by November.",
    "Translate the borscht recipe into English and Portuguese.",
    "Photograph the poppy seed roll in daylight, not under the kitchen lamp.",
    "Chapter order: soups, dumplings, Easter, cakes."] },
];

const TAG_IDS = USER_TAGS_V4.map((t) => t.id);
const OVERLAP_PAIRS: Array<[string, string]> = [
  ["sobriety", "therapy"], ["therapy", "health"], ["health", "running"],
  ["money", "home"], ["family", "cookbook"], ["dating", "family"],
];

// Compact rows used only to build TAG_ITEMS_V4.
// One-line item: [facets, title, text, tags]; tags space-separated, "" = none.
// Multi-sentence item: [facets, title, sep, [[text, tags], ...]]; sep "n" joins with a newline, "s" with a space.
type Kind = TagItem["kind"];
type Row = [string, string, string, string] | [string, string, "n" | "s", Array<[string, string]>];

export const FACETS_V4: Record<string, string> = {};
const splitTags = (s: string): string[] => (s.trim() === "" ? [] : s.trim().split(/\s+/));
const pad = (n: number, w: number): string => String(n).padStart(w, "0");

function build(kind: Kind, idOf: (n: number) => string, rows: Row[]): TagItem[] {
  return rows.map((r, i): TagItem => {
    const id = idOf(i + 1);
    FACETS_V4[id] = r[0];
    const body = r[3];
    if (typeof body === "string") return { id, title: r[1], text: r[2], tags: splitTags(body), kind };
    const sentences = body.map(([text, t]) => ({ text, tags: splitTags(t) }));
    const tags: string[] = [];
    for (const s of sentences) for (const t of s.tags) if (!tags.includes(t)) tags.push(t);
    const text = sentences.map((s) => s.text).join(r[2] === "n" ? "\n" : " ");
    return { id, title: r[1], text, tags, kind, sentences };
  });
}

// ---------------------------------------------------------------- clear: sobriety, therapy, residency
const CLEAR_SOBRIETY: Row[] = [
  ["", "Called Carol", "Carol picked up on the second ring and talked me out of the bottle shop at Martim Moniz.", "sobriety"],
  ["", "Day 560", "Day 560 today and I only remembered because the app buzzed.", "sobriety"],
  ["", "Meeting 19:30 Estrela", "Meeting 19:30 Estrela", "sobriety"],
  ["X", "Півтора року", "Сьогодні рівно півтора року без алкоголю, купила собі тістечко замість вина.", "sobriety"],
  ["P", "Wedding drinks", "What are good non-alcoholic drinks to order at a Portuguese wedding so I don't have to explain that I'm sober?", "sobriety"],
  ["N", "Skipped again", "Skipped the Monday meeting again, third week in a row.", "sobriety"],
  ["C", "Launch party", "s", [["Filipe opened the champagne for the project launch.", ""], ["I held a glass of it for the photo and handed it back untouched.", "sobriety"]]],
  ["", "Recovery toolkit", "n", [["Recovery toolkit", "sobriety"], ["- call Carol before 9pm, not at midnight", "sobriety"], ["- Thursday + Sunday meetings, no excuses", "sobriety"], ["- no bars with the team, suggest lunch instead", "sobriety"], ["- keep the chip in my wallet", "sobriety"]]],
  ["", "Rough Friday", "s", [["Rough Friday.", ""], ["The client meeting in Setúbal ran until seven and the train back was packed.", ""], ["Everyone from the office went on to the tasca by the station.", ""], ["I stood outside and texted Carol instead of going in.", "sobriety"], ["She told me to eat something and go home, so I did.", "sobriety"], ["Ate soup standing at the counter like a teenager.", ""], ["Still sober, still annoyed, going to bed.", "sobriety"]]],
  ["", "Sunset craving", "The craving hit hardest at sunset by the Tagus, the exact hour I used to open a bottle.", "sobriety"],
  ["", "Reading the Promises", "The chair asked me to read the Promises at Sunday's meeting.", "sobriety"],
  ["", "Corkscrew", "Found an old corkscrew in a drawer and threw it out, one less thing around me that says drink.", "sobriety"],
];

const CLEAR_THERAPY: Row[] = [
  ["", "Catastrophising", "Rita said my catastrophising has a pattern: it always starts with an email I haven't opened.", "therapy"],
  ["", "Continente", "Panic attack at the Continente checkout, left the basket and walked out.", "therapy"],
  ["", "Rita 18:00 online", "Rita 18:00 online", "therapy"],
  ["X", "Ansiedade de domingo", "A Rita disse que a ansiedade de domingo é normal but I still hate it.", "therapy"],
  ["P", "Lower the dose", "Can you give me a script for telling my therapist I want to lower my sertraline dose?", "therapy"],
  ["N", "Session moved", "Cancelled Wednesday's session because of the site visit, rebooked for Friday.", "therapy"],
  ["C", "Shoulders", "s", [["Rita gave me homework: notice three moments a day when my shoulders are up by my ears.", "therapy"], ["Managed two of them today.", "therapy"]]],
  ["", "Before the session", "n", [["Before the session", "therapy"], ["- the dream about the flooded metro", "therapy"], ["- why I froze when Paulo raised his voice", "therapy"], ["- sertraline side effects: jaw clenching", "therapy"], ["- ask about the breathing app", "therapy"]]],
  ["", "Session notes, 14 Oct", "s", [["Session notes, 14 Oct.", "therapy"], ["We talked about the Sunday dread again.", "therapy"], ["Rita thinks it's less about the work itself and more about the inbox I avoid all weekend.", "therapy"], ["She asked what I'd tell a friend in the same spot.", "therapy"], ["I said I'd tell her to stop reading emails in bed.", "therapy"], ["It rained the whole hour.", ""], ["Homework: phone stays in the kitchen after 22:00.", "therapy"], ["Bring the mood diary next time.", "therapy"]]],
  ["", "Mood 3/10", "Mood 3/10 all week, dragging myself through everything.", "therapy"],
  ["", "Tram dream", "The sertraline gives me ridiculous dreams, last night a tram was chasing me up Graça.", "therapy"],
  ["", "Before and after", "Rita asked me to rate the anxiety before and after the presentation: 8 then 4.", "therapy"],
];

const CLEAR_RESIDENCY: Row[] = [
  ["", "Backlog", "Tiago emailed: the AIMA backlog means maybe four more months for my card.", "residency"],
  ["", "Permit receipt", "Printed the permit receipt to carry in my wallet in case the police ask.", "residency"],
  ["", "Apostille, criminal record", "Apostille, criminal record", "residency"],
  ["X", "Довідка", "Треба перекласти довідку про несудимість для AIMA до п'ятниці.", "residency"],
  ["P", "Switching status", "My temporary protection in Portugal ends in March; what are my options for switching to a work residence permit?", "residency"],
  ["N", "Loures cancelled", "The AIMA appointment in Loures was cancelled the morning of, no reason given.", "residency"],
  ["C", "Case officer", "s", [["Tiago finally got through to the case officer.", "residency"], ["She says mine is 'in analysis', whatever that means.", "residency"]]],
  ["", "AIMA documents", "n", [["AIMA documents", "residency"], ["- [x] passport copy, all pages", "residency"], ["- [x] NIF certificate", "residency"], ["- [ ] NISS statement from Segurança Social", "residency"], ["- [ ] employment contract, stamped", "residency"], ["- [ ] proof of address from the junta", "residency"]]],
  ["", "Biometrics day", "s", [["AIMA biometrics today in Loures, finally.", "residency"], ["Left home at 6:15 and the bus was late anyway.", ""], ["The queue for my appointment went around the building.", "residency"], ["Fingerprints and photo took eleven minutes after three hours of waiting.", "residency"], ["The officer said my card will come by post in about 90 days.", "residency"], ["Worked from the café next door for the rest of the morning.", ""], ["Their wifi was better than the office's.", ""], ["Treated myself to a pastel de nata before the train.", ""]]],
  ["", "Schengen", "If the card doesn't come before December I can't leave Schengen and get back in without a headache.", "residency"],
  ["", "Never lapse", "Tiago's advice: never let the temporary protection lapse, not even for a day.", "residency"],
  ["", "Renewed online", "Renewed my temporary protection online, the new PDF is valid until March.", "residency"],
];

// ---------------------------------------------------------------- clear: family, dating, money
const CLEAR_FAMILY: Row[] = [
  ["", "Mum tired", "Mum sounded tired on the phone, the power was off again for six hours.", "family"],
  ["", "First tooth", "Maksym lost his first tooth and Andriy made the tooth fairy leave zloty.", "family"],
  ["", "Call Mum Sunday", "Call Mum Sunday", "family"],
  ["X", "Мама не спить", "Андрій каже, що мама погано спить через тривоги.", "family"],
  ["P", "App for Mum", "My mum is 59 and lives alone in Lviv; what's the easiest video-call app for someone who hates smartphones?", "family"],
  ["N", "Visit off", "Andriy's visit to Lisbon is off, Marta couldn't get the days.", "family"],
  ["C", "School concert", "s", [["Marta sent the photos from Maksym's school concert.", "family"], ["He was the only one not singing, just waving at the camera.", "family"]]],
  ["", "Visiting Andriy in Kraków", "n", [["Visiting Andriy in Kraków", "family"], ["* flights Tue 12 to Sat 16", "family"], ["* gift for Maksym: Lego fire station", "family"], ["* Marta: good tea, not the supermarket kind", "family"], ["* take Andriy to that pierogi place near Kazimierz", "family"]]],
  ["", "Long call with Mum", "s", [["Long call with Mum tonight.", "family"], ["She finally admitted her knee is bad and she can't do the stairs to the shelter.", "family"], ["The neighbours carry her bag down when the sirens go.", "family"], ["I wanted to scream that she should move in with Andriy.", "family"], ["Instead I asked about the tomatoes on her balcony.", "family"], ["Work tomorrow is the Almada inspection, need the drone batteries charged.", ""], ["Set an alarm for 6.", ""]]],
  ["", "Baba's carol", "Baba Olha used to hum the same carol while braiding my hair before school.", "family"],
  ["", "Maksym's drawing", "Maksym's drawing of 'Aunt Oksana in Portugal' is on my fridge now.", "family"],
  ["", "Andriy promoted", "Andriy got the promotion at the logistics firm, first good news from him in months.", "family"],
];

const CLEAR_DATING: Row[] = [
  ["", "Didn't move", "Inês fell asleep on my shoulder during the film and I didn't move for an hour.", "dating"],
  ["", "Quiet days", "Tried to explain to Inês why I go quiet after big days; she just made tea and sat with me.", "dating"],
  ["", "Dinner with Inês, 20h", "Dinner with Inês, 20h", "dating"],
  ["X", "No elétrico 28", "A Inês disse que me ama pela primeira vez, no elétrico 28, de todos os sítios.", "dating"],
  ["P", "Not ready to move in", "How do I tell my girlfriend I'm not ready to move in together without it sounding like I'm not serious?", "dating"],
  ["N", "No Porto", "We didn't go to the Porto opening in the end, Inês had a kiln emergency.", "dating"],
  ["C", "Toothbrush", "s", [["Inês asked if she can keep a toothbrush at mine.", "dating"], ["I said yes before she finished the sentence.", "dating"]]],
  ["", "Inês birthday ideas", "n", [["Inês birthday ideas", "dating"], ["- pottery wheel? no, she has three", "dating"], ["- weekend in Comporta, just us", "dating"], ["- the Ottolenghi book she keeps borrowing from Sara", "dating"], ["- write her an actual letter", "dating"]]],
  ["", "Came out at work", "s", [["Came out at work by accident today.", "dating"], ["Sofia asked what my boyfriend does and I said my girlfriend makes ceramics.", "dating"], ["Nobody blinked.", "dating"], ["Rui asked if Inês could make mugs for the office.", "dating"], ["Then we went straight back to arguing about the steel quantities for the Barreiro job.", ""], ["Felt stupid for dreading it for months.", "dating"], ["Told Inês on the phone and she laughed for a full minute.", "dating"]]],
  ["", "Tired of announcing", "Being bi at 34 still feels like a thing I have to announce, and I'm tired of announcing.", "dating"],
  ["", "Clay hands", "Inês's hands always smell faintly of clay, even after she scrubs them.", "dating"],
  ["", "Anniversary booking", "Our first-date anniversary is on the 3rd, book the place in Príncipe Real.", "dating"],
];

const CLEAR_MONEY: Row[] = [
  ["", "Payday", "Payday, and half of it is gone on fixed costs before I've bought a coffee.", "money"],
  ["", "e-fatura", "The e-fatura list is missing my restaurant receipts, I'll lose the VAT deduction.", "money"],
  ["", "Budget review, Sunday", "Budget review, Sunday", "money"],
  ["X", "Limite do cartão", "Pedi ao banco para baixar o limite do cartão de crédito, gasto demasiado.", "money"],
  ["P", "Save 10k", "I earn 2,350 euros net a month in Lisbon; is it realistic to save 10,000 in a year, and how should I split it?", "money"],
  ["N", "Didn't buy the coat", "Didn't buy the 400-euro coat, walked around the block twice and left.", "money"],
  ["C", "Eating out", "s", [["Revolut says I spent 212 euros on 'eating out' in September.", "money"], ["That's more than the gym, the phone and the metro pass together.", "money"]]],
  ["", "Monthly fixed", "n", [["Monthly fixed", "money"], ["1. phone 15", "money"], ["2. metro pass 40", "money"], ["3. gym 30", "money"], ["4. Spotify 11", "money"], ["5. savings 300", "money"]]],
  ["", "September budget review", "s", [["September budget review.", "money"], ["Groceries 310, over by 60.", "money"], ["Takeaway way down since I deleted the Uber Eats app.", "money"], ["The conference trip to Porto was reimbursed, finally.", "money"], ["Savings now at 7,150.", "money"], ["Grey all day, perfect weather for spreadsheets.", ""], ["October goal: no new clothes, no books until the pile is read.", "money"]]],
  ["", "Emergency fund", "Moved my emergency fund to the account that pays 3%.", "money"],
  ["", "Forgotten subscriptions", "Found 90 euros a month of subscriptions I forgot about while checking the card statement.", "money"],
  ["", "Accountant fee", "The accountant charged 120 to do my IRS this year, next year I'm doing it myself.", "money"],
];

// ---------------------------------------------------------------- clear: home, health
const CLEAR_HOME: Row[] = [
  ["", "Behind the wardrobe", "The mould came back behind the wardrobe, black spots all along the skirting.", "home"],
  ["", "Esquentador fixed", "Jorge's plumber finally came and the esquentador lights on the first click now.", "home"],
  ["", "Fix bathroom extractor fan", "Fix bathroom extractor fan", "home"],
  ["X", "Roupa a pingar", "O vizinho de cima voltou a deixar a roupa a pingar para a minha varanda.", "home"],
  ["P", "Mould every winter", "My rented flat in Lisbon gets black mould on the bathroom ceiling every winter; what can I do myself before I ask the landlord again?", "home"],
  ["N", "Gas man no-show", "The man from the gas company never showed up, I waited in the flat all morning for nothing.", "home"],
  ["C", "Facade works", "s", [["Jorge texted about the building works on the facade.", "home"], ["They start Monday and last until February, with scaffolding right past my bedroom window.", "home"]]],
  ["", "Sunday reset", "s", [["Sunday reset.", ""], ["Moved the desk under the window so the light hits the screen from the side.", "home"], ["Found where the draught comes from: a gap under the balcony door you could post a letter through.", "home"], ["Stuffed a rolled towel against it for now.", "home"], ["Hung the azulejo tile from the Feira da Ladra above the sink.", "home"], ["Listened to a podcast about the Roman bridge in Chaves while scrubbing the oven.", ""], ["The flat finally feels like mine and not like a place I'm waiting in.", "home"]]],
  ["", "Shelf up", "Drilled the shelf into the wall and hit nothing, a miracle in a 1920s building.", "home"],
  ["", "Third-floor dog", "The dog on the third floor barks every time the lift moves.", "home"],
  ["", "Surveyor Thursday", "Jorge wants to show the flat to a surveyor on Thursday, so I have to be home.", "home"],
  ["", "Warm bulbs", "Swapped the kitchen bulbs for warm ones and the flat stopped looking like a clinic.", "home"],
];

const CLEAR_HEALTH: Row[] = [
  ["", "Ferritin 11", "Ferritin at 11, the GP wants me on iron tablets for three months.", "health"],
  ["", "Lazy quad", "Joana says the knee is stable but the quad on that side is lazy.", "health"],
  ["", "Iron with orange juice", "Iron with orange juice", "health"],
  ["X", "Горло болить", "Горло болить уже тиждень, завтра піду до сімейного лікаря.", "health"],
  ["P", "Iron infusions", "My ferritin is 11 ng/mL and I'm always cold and tired; what should I ask my GP about iron infusions?", "health"],
  ["N", "Missed dermatology", "Missed the dermatology appointment, the SNS text only arrived the day after.", "health"],
  ["C", "The mole", "s", [["The GP looked at the mole on my back.", "health"], ["She thinks it's nothing but wants a dermatologist to check it anyway.", "health"]]],
  ["", "Centro de saúde", "s", [["Centro de saúde, 9:40, seen at 11:05.", "health"], ["The GP went through the blood results line by line.", "health"], ["Ferritin still low, vitamin D low too.", "health"], ["She switched me to a different iron that shouldn't wreck my stomach.", "health"], ["Also referred me to dermatology for the mole.", "health"], ["Got back to the office by one and ate lunch at my desk.", ""], ["The Barreiro drawings still aren't signed off.", ""]]],
  ["", "Wrist", "Sprained my wrist carrying the drone case down the stairs at the Almada site.", "health"],
  ["", "Optician", "Eye test at the optician: the left eye got worse, new lenses.", "health"],
  ["", "Cramps", "Period cramps so bad I worked from bed with a hot water bottle.", "health"],
  ["", "Physio exercises", "Physio exercises done: clamshells, bridges, step-downs.", "health"],
];

// ---------------------------------------------------------------- clear: running, cookbook
const CLEAR_RUNNING: Row[] = [
  ["", "Negative split", "Negative split on the Sunday long run, last 3 km at 5:20.", "running"],
  ["", "Hill repeats", "Tuesday crew session was hill repeats up Calçada do Lavra, eight times.", "running"],
  ["X", "Treino de sábado", "Treino de sábado com a crew: 14 km até Algés, pace tranquilo.", "running"],
  ["P", "12-week plan", "Build me a 12-week half marathon plan for someone doing 35 km a week with a goal of 1:55.", "running"],
  ["N", "No runs this week", "Didn't run this week at all, the rain and the Barreiro deadline won.", "running"],
  ["C", "Borrowed Garmin", "s", [["Paulo from the crew lent me his old Garmin.", "running"], ["It died at kilometre 9, so the last bit of the run doesn't exist officially.", "running"]]],
  ["", "Race day bag", "n", [["Race day bag", "running"], ["- [ ] bib + pins", "running"], ["- [ ] gels x3", "running"], ["- [ ] old hoodie to throw away at the start", "running"], ["- [ ] Vaseline", "running"], ["- [ ] metro card for the way back from Belém", "running"]]],
  ["", "Corrida do Tejo report", "s", [["Corrida do Tejo report.", "running"], ["Started too fast with the crowd, 5:05 for the first kilometre.", "running"], ["Settled in by the 25 de Abril bridge.", "running"], ["The inspection team would have loved that view of the deck joints from underneath.", ""], ["Kilometres 7 to 9 into the wind were ugly.", "running"], ["Finished in 49:40, a PB by almost two minutes.", "running"], ["Ate two bifanas afterwards at the market.", ""], ["Signed up for the next one before I'd even stretched.", "running"]]],
  ["", "Sintra trail race", "The crew is doing the Sintra trail race in November and I'm tempted.", "running"],
  ["", "Rain at 6am", "Found out that running in the rain at 6am is actually the best part of my week.", "running"],
  ["", "Strides", "Strides after the easy run, 6 x 20 seconds, felt like flying.", "running"],
  ["", "Pace group", "Pace group for the Lisbon Half: I'll try to stay with the 1:55 balloons.", "running"],
];

const CLEAR_COOKBOOK: Row[] = [
  ["", "Pampushky page", "Deciphered Baba Olha's handwriting on the pampushky page: 'flour, as much as it takes'.", "cookbook"],
  ["", "Honey cake test", "Tested the honey cake recipe twice, the second time with half the sugar, and the second one is going in the book.", "cookbook"],
  ["X", "Голубці", "Сфотографувала сторінку з рецептом голубців, чорнило майже вицвіло.", "cookbook"],
  ["P", "Layout tool", "What's a good free tool to lay out a 40-page cookbook with photos so I can print it as a hardcover?", "cookbook"],
  ["N", "No preserves chapter", "Scrapped the chapter on preserves, not enough of the recipes survived.", "cookbook"],
  ["C", "Kutia in grams", "s", [["Converting Baba Olha's kutia recipe into grams for the book.", "cookbook"], ["It calls for a 'glass' of poppy seeds, and which glass, Baba?", "cookbook"]]],
  ["", "Cookbook to do", "n", [["Cookbook to do", "cookbook"], ["1. scan the last 12 cards", "cookbook"], ["2. find a proofreader for the Portuguese", "cookbook"], ["3. shoot the dumplings chapter", "cookbook"], ["4. send the files to the printer by 15 Oct", "cookbook"]]],
  ["", "Photo day for the book", "s", [["Photo day for the book.", "cookbook"], ["Made varenyky with potato and dill from Baba's card, the one with the burn mark.", "cookbook"], ["Took eighty photos on the balcony between 16:00 and 17:00 when the light is soft.", "cookbook"], ["Only three are good.", "cookbook"], ["Amália on the speaker the whole time.", ""], ["Early night after that.", ""], ["Next weekend: the Easter chapter.", "cookbook"]]],
  ["", "Second borscht", "Found a second version of the borscht in a different ink, with beans added in the margin.", "cookbook"],
  ["", "Measurements in brackets", "Decided the book will keep Baba's measurements in brackets next to the grams.", "cookbook"],
  ["", "Title font", "Font for the recipe titles: something that looks like her handwriting but readable.", "cookbook"],
  ["", "Proof too dark", "The printer's proof came back with the photos too dark, need to brighten the whole dumplings chapter.", "cookbook"],
];

// ---------------------------------------------------------------- subtle: one tag by meaning only (4 per tag, in tag order)
const SUBTLE: Row[] = [
  ["P", "Saturday nights", "What can I do on a Saturday night in Lisbon that doesn't revolve around a glass in everyone's hand, now that I've been out of that world for a year and a half?", "sobriety"],
  ["C", "The toast", "s", [["The client insisted on a toast at lunch.", ""], ["I raised my water and said my usual line about antibiotics.", "sobriety"]]],
  ["N", "Bathroom floor", "A year and a half ago today I woke up on the bathroom floor of my old flat and decided that was the last time.", "sobriety"],
  ["X", "Жодної чарки", "Вже шістсот днів жодної чарки, і я пишаюся собою.", "sobriety"],

  ["", "Where it sits", "On the video call this evening she asked where in my body the Monday-morning fear sits, and I pointed at my throat.", "therapy"],
  ["", "Train, 8:10", "s", [["Train, 8:10, between Roma-Areeiro and Entrecampos.", ""], ["The carriage got stuck in the tunnel for four minutes.", ""], ["My heart started going like a drum and my hands went numb.", "therapy"], ["Counted the ceiling screws and named five blue things until it passed.", "therapy"], ["A man offered me his seat, which somehow made it worse.", "therapy"], ["Was at my desk by 8:50 anyway.", ""], ["The coffee machine on our floor is broken again.", ""]]],
  ["N", "Skipped the call", "Skipped the fortnightly video call where I'm supposed to talk about my feelings, and felt guilty about it all evening.", "therapy"],
  ["", "When the wave comes", "n", [["Things that help when the wave comes", "therapy"], ["- cold water on the wrists", "therapy"], ["- count backwards from 100 in sevens", "therapy"], ["- breathe out longer than in", "therapy"], ["- text someone a boring question", "therapy"]]],

  ["P", "Changing employers", "I'm a Ukrainian engineer working in Portugal; if I change employers while my application with the government agency is still pending, do I have to notify them?", "residency"],
  ["C", "Police check", "s", [["Wrote to the ministry office in Kyiv for a fresh copy of my police check.", "residency"], ["It has to be less than 90 days old when they look at my file.", "residency"]]],
  ["X", "Sete meses", "Já passaram sete meses desde que me tiraram as impressões digitais em Loures e nada.", "residency"],
  ["N", "Rotterdam", "I can't take the job in Rotterdam until the plastic arrives, otherwise I might not be let back in.", "residency"],

  ["", "Red map", "The siren map was red over the whole west last night, and the woman who raised me was online at 3am, so at least she was awake.", "family"],
  ["X", "Гарбуз", "Невістка надіслала фото малого в костюмі гарбуза.", "family"],
  ["", "Sister-in-law's name day", "Sister-in-law's name day", "family"],
  ["", "Tiotia", "The kid on the screen asked when 'Tiotia' will visit, and I had to leave the room.", "family"],

  ["", "Clay fox", "She left a tiny clay fox on my pillow before heading to the studio at six.", "dating"],
  ["P", "Weekend for two", "Suggest a romantic weekend within two hours of Lisbon for two women, somewhere we can hold hands without getting stared at.", "dating"],
  ["C", "Feira da Ladra", "s", [["Saturday: morning at the Feira da Ladra, lunch in Alfama.", ""], ["She held my hand the whole way down the hill and I didn't let go first.", "dating"]]],
  ["", "Our anniversary, Saturday", "Our anniversary, Saturday", "dating"],

  ["", "The untouchable pot", "Put the usual aside on the 25th; the untouchable pot is at seven and a half thousand now.", "money"],
  ["P", "Idle 7,000", "I have about 7,000 sitting idle; should it go into Portuguese government certificates or an index fund, if I might leave the country in five years?", "money"],
  ["", "Sunday admin", "s", [["Sunday admin.", ""], ["Went through every line of last month's statement with a highlighter.", "money"], ["Yellow for things I needed, pink for things I wanted, and there's a lot of pink.", "money"], ["The pink is mostly late-night orders from the app with the green logo.", "money"], ["Unsubscribed from three shops' newsletters so I stop seeing sales.", "money"], ["Then I cleaned the fridge.", ""], ["Tomorrow the Almada report is due.", ""]]],
  ["X", "Trinta e oito", "Este mês sobraram só trinta e oito, tenho de cortar nos jantares fora.", "money"],

  ["", "Hallway light", "Water came through the light fitting in the hallway again, and the man who owns the place says it's 'normal for old buildings'.", "home"],
  ["C", "Knock, drag", "s", [["Knock, drag, knock, drag, right above the bed, at 1am.", "home"], ["Left a polite note on their door this morning.", "home"]]],
  ["", "Winter, in sentences", "s", [["Winter list, in sentences because I'm tired.", ""], ["The black patches above the shower are back.", "home"], ["The towels never fully dry in there.", "home"], ["The kitchen tap drips all night unless you twist it past the point where it squeaks.", "home"], ["Asked the owner again to send someone.", "home"], ["He replied with a thumbs up, which means nothing.", "home"], ["Borrowed Sara's dehumidifier for the weekend.", "home"]]],
  ["", "Before winter", "n", [["Before winter", ""], ["- seal the gap under the glass door", "home"], ["- ask about the water heater service", "home"], ["- new curtains for the draughty room", "home"]]],

  ["", "Three tries", "The needle took three tries this morning and the nurse apologised every single time.", "health"],
  ["N", "Swelling", "The swelling on the inside of my left leg didn't go down over the weekend, so no stairs at the Almada site.", "health"],
  ["", "Lab at 8, fasting", "Lab at 8, fasting", "health"],
  ["C", "Stairs to the office", "s", [["Walked up the stairs to the office and had to stop twice.", "health"], ["It's been like that since the summer, and I'm only 34.", "health"]]],

  ["", "Waterfront loop", "Got up at 5:45 to beat the heat and did the waterfront loop to the MAAT and back before anyone was awake.", "running"],
  ["P", "Breakfast before", "What's the best breakfast three hours before a two-hour endurance event if gels make my stomach turn?", "running"],
  ["", "Graça stairs", "The Wednesday group did the stairs of Graça eight times, and I kept up with the fast ones.", "running"],
  ["N", "Saturday 18", "Won't make the Saturday 18 this week, the club's bus to Sintra is full.", "running"],

  ["", "Knead until", "Typed up the dumpling dough from the yellowed card, the one where she wrote 'knead until it stops arguing'.", "cookbook"],
  ["P", "Faceted glass", "How do I convert old Soviet-era measures like a 'faceted glass' of flour or a 'tea glass' of sugar into grams for a collection I'm putting together?", "cookbook"],
  ["C", "Cards digitised", "s", [["The cards in her looping Cyrillic are all digitised now.", "cookbook"], ["Forty-three of them, and only two are illegible.", "cookbook"]]],
  ["", "Honey cake proof, darker", "Honey cake proof, darker", "cookbook"],
];

// ---------------------------------------------------------------- multi 01-25: two or three tags
const MULTI: Row[] = [
  ["", "Appeal invoice", "Tiago's invoice for the permit appeal came to 850, I'll pay it in two parts.", "residency money"],
  ["", "On a diet", "Mum still doesn't know I stopped drinking; she thinks I'm on some kind of diet.", "sobriety family"],
  ["", "Kilometre 8", "Inês came to watch the Corrida do Tejo and screamed my name at kilometre 8.", "dating running"],
  ["", "Dread of the letter", "Rita and I spent the whole session on my dread of the AIMA letter.", "therapy residency"],
  ["", "Printer quote", "The printer wants 420 for 30 hardcover copies of the cookbook, more than I planned.", "cookbook money"],
  ["", "Filling 180", "The dentist wants 180 for the filling and my insurance covers none of it.", "health money"],
  ["", "Generator fuel", "Sent Mum the usual 200 through Wise, plus 50 extra for the generator fuel.", "family money"],
  ["", "Front-row view", "Inês stayed over and got a front-row view of the bathroom mould; she offered to cover it with one of her glazes.", "home dating"],
  ["X", "Картка резидента", "Поки немає картки резидента, не можу поїхати до мами на Різдво.", "residency family"],
  ["P", "Bottles at my place", "My girlfriend drinks wine with dinner and I've been sober for 18 months; how do I ask her not to leave bottles at my place without making it a big deal?", "sobriety dating"],
  ["P", "Savings account", "Can I open a savings account in Portugal with just my NIF and the AIMA receipt while my residence permit is pending?", "residency money"],
  ["C", "Kraków half", "s", [["Andriy signed up for the Kraków half in April.", "family"], ["We're going to run it together, my first race outside Portugal.", "family running"]]],
  ["C", "Photos for the book", "s", [["Inês offered to shoot the photos for the book.", "dating cookbook"], ["She's weirdly good with a camera for someone who works in mud all day.", "dating"]]],
  ["N", "Couldn't face the group", "Skipped the Tuesday crew session because the anxiety was so bad I couldn't face the group.", "therapy running"],
  ["", "Christmas maths", "s", [["Christmas maths.", ""], ["If the card arrives by 10 December I can fly to Kraków and take the bus to Lviv.", "residency family"], ["Flights are already 310 return.", "money"], ["Andriy says Mum is saving a jar of cherry jam for me.", "family"], ["If the card doesn't arrive, I stay in Lisbon and we do a video call again.", "residency family"], ["Last year's video call froze during the carols.", "family"], ["Tiago says there's nothing he can do to speed it up.", "residency"]]],
  ["", "Lunch in Setúbal", "s", [["Lunch at Inês's parents' in Setúbal.", "dating"], ["Her dad kept filling glasses with his own wine and I kept my hand over mine.", "dating sobriety"], ["Nobody made it weird, which surprised me.", "sobriety"], ["Her mum asked about Lviv and actually listened to the answer.", "dating"], ["Grilled sardines, potatoes, a salad the size of a tyre.", ""], ["On the drive back Inês said they liked me.", "dating"], ["I haven't told my own mother that Inês exists.", "dating family"]]],
  ["C", "Barreiro bridge weekly", "s", [["Barreiro bridge weekly.", ""], ["Bearings on pier 3 need replacing before the spring inspection.", ""], ["Paulo wants the load test moved to November.", ""], ["Sat through the whole meeting with my heart racing because the AIMA email came in at 9:58.", "therapy residency"], ["Didn't open it until the break.", "residency"], ["It was only a receipt confirmation.", "residency"], ["Action: me to send the crack survey by Friday.", ""], ["Remember to breathe out longer than in during these meetings.", "therapy"]]],
  ["", "Kraków trip plan", "s", [["Kraków, 12 to 16 December.", "family"], ["Flights with the free bag are 280, book before Friday.", "money"], ["Maksym wants me to take him to the ice rink in the old town.", "family"], ["Pack running stuff, Andriy knows a flat loop along the Vistula.", "running family"], ["Minus 4 in the forecast, so the long tights.", "running"], ["Bring Mum's parcel from Lisbon: sardines, coffee, the blue scarf.", "family"], ["Budget 400 for the week including presents.", "money"]]],
  ["", "Pharmacy + errands", "n", [["Pharmacy + errands", ""], ["- iron tablets (4.20)", "health money"], ["- vitamin D", "health"], ["- new insoles for the long runs", "running"], ["- return the library book", ""], ["- stamps", ""]]],
  ["", "Mum's 60th", "n", [["Mum's 60th", "family"], ["- [ ] print the cookbook in time", "cookbook family"], ["- [ ] ask Andriy to bring the frame from Kraków", "family"], ["- [ ] video message from Maksym", "family"], ["- [ ] decide whether to tell her about Inês on the day", "dating family"]]],
  ["X", "Tradução certificada", "Paguei 150 euros pela tradução certificada da certidão de nascimento, para a AIMA.", "residency money"],
  ["X", "Після забігу", "Замість пива після забігу тепер beer-flavoured nothing, і мені норм.", "sobriety running"],
  ["P", "De facto union", "If my girlfriend is Portuguese and we register a de facto union, would that help my residence permit, and how long do we need to live together first?", "dating residency"],
  ["", "The drinks cabinet", "s", [["Asked Jorge if he can take his old drinks cabinet out of the living room.", "home"], ["I didn't say why, but eighteen months without a drink and I still don't want it staring at me.", "sobriety"], ["He said his son will collect it on Saturday.", "home"], ["Put the reading chair in its place, finally a corner for books.", "home"], ["Carol laughed when I told her it felt like a small exorcism.", "sobriety"], ["Groceries: oats, eggs, spinach.", ""]]],
  ["P", "Family doctor", "Can I register with a family doctor at my local health centre in Lisbon while my residence card is still being processed, or do I need the card first?", "health residency"],
];

// ---------------------------------------------------------------- multi 26-50
MULTI.push(
  ["", "Sunday call with Mum", "s", [["Sunday call with Mum.", "family"], ["She cried about the neighbour's son at the front.", "family"], ["I stayed calm on the call and fell apart afterwards.", "family therapy"], ["Did the breathing thing on the balcony for ten minutes.", "therapy"], ["Texted Rita to ask if we can talk about Mum on Wednesday.", "therapy family"], ["Made buckwheat with mushrooms because it tastes like her kitchen.", "family"], ["Early night.", ""]]],
  ["", "Comporta weekend", "s", [["Comporta with Inês, 8 to 10 Nov.", "dating"], ["The Airbnb is 190 for two nights, we split it.", "dating money"], ["She wants to do nothing, I want to run on the beach at sunrise.", "dating running"], ["Compromise: I run, she sleeps, we meet for breakfast.", "dating running"], ["Check the tide times for the beach.", ""], ["Bring the good speaker.", ""]]],
  ["", "Cookbook budget check", "s", [["Cookbook budget check.", "cookbook money"], ["Printing 420, proofreading 90, paper samples 12.", "cookbook money"], ["Andriy offered to pay half.", "cookbook family money"], ["I said no, it's my gift to Mum, but he can pay for the shipping to Lviv.", "cookbook family money"], ["The poppy seed roll photo still looks like a log.", "cookbook"], ["Reshoot on Saturday morning.", "cookbook"]]],
  ["", "Health centre registration", "s", [["Went to register at the health centre.", "health"], ["The receptionist wanted my residence card, not the AIMA receipt.", "health residency"], ["Showed her the law printout Tiago gave me.", "residency"], ["She called her supervisor, who said the receipt is fine.", "residency health"], ["Now I have a family doctor, Dr. Pinto, first appointment in January.", "health"], ["Stopped at the Padaria Portuguesa for a sandwich.", ""]]],
  ["", "Saturday, Cascais", "s", [["Saturday.", ""], ["Crew long run, 18 km to Cascais along the coast.", "running"], ["Everyone went for beers at the end and I had a lemonade and nobody cared.", "running sobriety"], ["Inês picked me up in her van and we ate at her friend's place in Parede.", "dating"], ["Slept in the van on the way home like a child.", "dating"], ["Laundry tomorrow.", ""]]],
  ["C", "Proof of address saga", "s", [["AIMA rejected my proof of address because the lease is in Jorge's mother's name.", "residency home"], ["Jorge has to sign a declaration saying I live in the flat.", "residency home"], ["He's in the Algarve until the 20th.", "home"], ["Tiago says the junta can issue a certificate instead if two neighbours vouch for me.", "residency home"], ["Asked Dona Fátima on the ground floor; she said of course, bring cake.", "home residency"], ["Bought the cake.", ""], ["Filed the request at the junta on my lunch break.", "residency"]]],
  ["", "Told the GP", "s", [["Told the GP the truth about how much I used to drink.", "health sobriety"], ["She ordered liver tests just in case.", "health sobriety"], ["Results came back normal.", "health"], ["Called Carol from the tram to tell her.", "sobriety"], ["Got off at Rossio and walked the rest in the sun.", ""], ["Paulo moved the site visit to Monday.", ""]]],
  ["", "October payments", "n", [["October payments", "money"], ["- AIMA fee 83.30", "residency money"], ["- Tiago second half 425", "residency money"], ["- Mum 200", "family money"], ["- phone 15", "money"]]],
  ["", "Saturday list", "n", [["Saturday", ""], ["* market with Inês", "dating"], ["* test the syrniki for the book", "cookbook"], ["* fix the wobbly chair", "home"], ["* laundry", ""]]],
  ["", "Why I run", "n", [["Why I run", "running"], ["1. mornings instead of hangovers", "running sobriety"], ["2. something to count that isn't days", "running sobriety"], ["3. the crew", "running"], ["4. the river", "running"]]],
  ["X", "Mudar-se em março", "A Inês quer mudar-se para cá em março, mas o meu T1 mal dá para mim e para a humidade.", "dating home"],
  ["X", "Панічні атаки", "Мама питає, чому я така втомлена, а я не можу розповісти їй про панічні атаки.", "family therapy"],
  ["N", "Almost broke up", "We almost broke up in June when I thought she was hiding wine in her bag; she wasn't.", "dating sobriety"],
  ["C", "Balance before bed", "s", [["Checked the bank balance before bed.", "money"], ["Big mistake, it kept me up until three with my heart going.", "money therapy"]]],
  ["", "Papers stuck", "Mum asked if Portugal will let her visit, and I don't know what to tell her while my own papers are stuck.", "family residency"],
  ["", "Carb-loading", "Carb-loading before the half with Baba's buckwheat pancakes from the book draft.", "running cookbook"],
  ["", "Bodyguard", "Inês drove me to the minor surgery for the mole and held my bag like a bodyguard.", "health dating"],
  ["", "Sofa bed", "Andriy and Maksym are sleeping on my sofa bed next week, so the living room becomes a dormitory.", "family home"],
  ["", "Shared spreadsheet", "Inês and I made a shared spreadsheet for trips: she pays when I'm short and I pay back on payday.", "dating money"],
  ["", "Shuts my brain up", "Working on the book is the only thing that shuts my brain up on bad evenings.", "cookbook therapy"],
  ["", "Another 400", "Paying Tiago another 400 to chase AIMA, and the dread about it has wrecked my sleep all week.", "residency money therapy"],
  ["", "Only one who knows", "Andriy is the only one in the family who knows about my drinking, and he never brings it up.", "family sobriety"],
  ["", "Weak shower", "The shower is so weak after long runs that I've started washing at the gym instead.", "home running"],
  ["", "Hands shaking", "Inês noticed my hands shaking at dinner and quietly moved us to a table away from the crowd.", "dating therapy"],
  ["", "Seville", "Can't enter the Seville marathon in February unless the new card arrives, since I can't leave the country without it.", "running residency"],
);

// ---------------------------------------------------------------- overlap 01-24: pairs 1 [sobriety+therapy], 2 [therapy+health], 3 [health+running]
// The digit in the facet string is the pair (1-based index into OVERLAP_PAIRS) the item exercises.
const OVERLAP: Row[] = [
  ["1", "Barreiro dinner craving", "Told Rita about the craving at the Barreiro dinner and she asked what I was feeling right before it.", "sobriety therapy"],
  ["1", "Before the presentation", "The panic before the presentation made me want a drink for the first time in months.", "therapy sobriety"],
  ["1CN", "Session with Rita, 22 Oct", "s", [["Session with Rita, 22 Oct.", "therapy"], ["Mostly about the dream where I'm drinking and can't stop.", "therapy sobriety"], ["She said relapse dreams are common in the second year.", "therapy sobriety"], ["I didn't tell her I'd skipped two meetings.", "therapy sobriety"], ["Next week I will.", "therapy sobriety"], ["Carol is back from England on Friday.", "sobriety"], ["The anxiety was lower this week, maybe a 5.", "therapy"]]],
  ["1X", "Келих", "Коли тривога накриває, рука сама тягнеться до келиха, навіть через півтора року.", "therapy sobriety"],
  ["1P", "SSRI and cravings", "I'm 18 months sober and my SSRI dose is changing; are there side effects that can feel like a craving?", "sobriety therapy"],
  ["1", "Relapse fear, tell Rita", "Relapse fear, tell Rita", "sobriety therapy"],
  ["1", "Weekend plan", "n", [["Weekend plan (Carol + Rita agree)", "sobriety therapy"], ["- Friday meeting at 19:30", "sobriety"], ["- sertraline with breakfast, not whenever", "therapy"], ["- journal before bed if the chest gets tight", "therapy"], ["- Sunday: long walk, call Carol", "sobriety"]]],
  ["1", "Fifty minutes", "Rita asked about my week and I talked about the Barreiro deadline for fifty minutes.", "therapy"],
  ["1", "Mostly about sleep", "A man with five years at the meeting said the first sober year is mostly about sleep.", "sobriety"],

  ["2", "Blood pressure too", "The GP renewed the sertraline and checked my blood pressure while I was there.", "therapy health"],
  ["2", "Almirante Reis pharmacy", "Picked up the sertraline at the pharmacy on Almirante Reis.", "therapy"],
  ["2", "Sleep log", "n", [["Sleep log, week 3", ""], ["Monday: awake at 4 with my brain replaying the meeting where I froze.", "therapy"], ["Tuesday: the knee throbbed every time I turned over.", "health"], ["Wednesday: up until 2 watching the election results, my own fault.", ""], ["Thursday: panic dream about the metro, woke up soaked.", "therapy"], ["Friday: fever and a sore throat, slept eleven hours.", "health"], ["Saturday: fine.", ""]]],
  ["2", "Dizziness", "Asked the GP about the dizziness and she thinks it's the iron, not the sertraline.", "health therapy"],
  ["2X", "Dose da sertralina", "A médica de família aumentou a dose da sertralina e pediu análises ao ferro.", "therapy health"],
  ["2P", "Sertraline and iron", "I take 100 mg of sertraline; is it safe to take iron supplements at the same time, or should they be spaced apart?", "therapy health"],
  ["2", "Only a cleaning", "Heart pounding in the dentist's chair, and it was only a cleaning.", "therapy health"],

  ["3", "Kilometre 12", "Knee started aching at kilometre 12 and I walked home from Cais do Sodré.", "health running"],
  ["3", "Easy 5 on Saturday", "Joana taped the knee and said I can try an easy 5 km on Saturday.", "health running"],
  ["3N", "Nothing hurts", "Easy 8 km, legs fresh, nothing hurts.", "running"],
  ["3", "Ultrasound and tape", "Physio on the knee today, mostly ultrasound and tape.", "health"],
  ["3", "Race week, knee edition", "s", [["Race week.", "running"], ["The knee is grumbling on stairs but not on flat ground.", "health"], ["Joana says run the race at easy pace or not at all.", "health running"], ["The crew captain moved me to the 2:05 group.", "running"], ["Ice after every run, ibuprofen only if needed.", "health running"], ["Collected the bib from the expo at FIL.", "running"], ["Forecast says 14 degrees and dry.", ""]]],
  ["3", "Knee rehab plan", "n", [["Knee rehab plan", "health"], ["1. step-downs 3x15 daily", "health"], ["2. no hills until the pain is gone", "health running"], ["3. first run back: 20 min with walk breaks", "health running"], ["4. ice after", "health running"]]],
  ["3X", "Коліно", "Після пробіжки болить коліно, завтра до фізіотерапевта.", "health running"],
  ["3P", "IT band", "My knee hurts on the outside after 10 km runs; is that IT band syndrome, and can I keep training for a half marathon in March?", "health running"],
];

// ---------------------------------------------------------------- overlap 25-50: pairs 4 [money+home], 5 [family+cookbook], 6 [dating+family]
OVERLAP.push(
  ["4", "Rent late", "Paid October rent late, Jorge was nice about it.", "money home"],
  ["4", "Esquentador 140", "The esquentador repair came to 140 and Jorge says half of it is mine.", "home money"],
  ["4", "Shutter replaced", "Jorge finally replaced the broken shutter in the bedroom.", "home"],
  ["4", "Electricity 74", "Electricity bill 74 this month, the heater is eating money.", "money"],
  ["4", "Water meter", "The water meter reading was wrong again, so the bill doubled.", "home money"],
  ["4", "Flat hunting, maybe", "s", [["Looked at a T2 in Penha de França with an agent who talked the whole time.", "home"], ["1,200 a month, two months' deposit, no lift.", "home money"], ["Big light, tiny kitchen, and the bathroom has a window at least.", "home"], ["The owner wants a Portuguese guarantor, which I don't have.", "home money"], ["My current contract ends in August anyway.", "home"], ["Spreadsheet time: current rent plus bills against this one.", "home money"], ["The sunset from the viewpoint on the way back was absurd.", ""]]],
  ["4", "Flat costs, monthly", "n", [["Flat costs, monthly", "home money"], ["- rent 1,050", "home money"], ["- electricity + gas ~70", "money"], ["- internet 32", "money"], ["- water ~18", "money"], ["- contents insurance 9", "money"]]],
  ["4X", "Mais cinquenta", "O senhorio quer mais cinquenta euros por mês a partir de janeiro.", "home money"],
  ["4P", "Deposit and wear", "If I leave my rented flat in Lisbon next August, can the landlord keep part of my two-month deposit for normal wear and tear?", "home money"],
  ["4", "Draught excluder", "Bought a 30-euro draught excluder for the balcony door.", "home money"],

  ["5", "Voice note from Mum", "Mum sent a voice note explaining how Baba folded the varenyky edges, for the book.", "family cookbook"],
  ["5", "Smells like Sunday", "Baba Olha's recipe for cabbage rolls says 'cook until it smells like Sunday'.", "cookbook"],
  ["5", "Licking the spoon", "Baba Olha let me lick the spoon every Easter and pretended not to see.", "family"],
  ["5", "Cards from Kraków", "Andriy found three more recipe cards in Mum's cupboard and is posting them from Kraków.", "family cookbook"],
  ["5C", "Cookbook Sunday", "s", [["Cookbook Sunday.", "cookbook"], ["Tested the poppy seed roll again, and this time it didn't crack.", "cookbook"], ["Called Andriy to ask how much poppy seed Baba really used.", "cookbook family"], ["He remembered her grinding it in the old coffee mill.", "cookbook family"], ["Added a note about the coffee mill to the recipe page.", "cookbook"], ["Maksym wants his name in the book as 'official taster'.", "cookbook family"], ["Rain all afternoon.", ""]]],
  ["5XN", "Мама не знає", "Бабусині рецепти лежать у мене на столі, а мама навіть не знає про книжку.", "cookbook family"],
  ["5P", "Dedication page", "Help me write a dedication page for a cookbook of my late grandmother's recipes that I'm giving my mother for her 60th birthday.", "family cookbook"],
  ["5", "Book credits", "n", [["Book credits", "cookbook"], ["- recipes: Baba Olha", "cookbook"], ["- extra cards: Andriy", "cookbook family"], ["- tasting: Maksym", "cookbook family"], ["- photos: me", "cookbook"]]],

  ["6", "Pronounceable name", "Told Andriy about Inês on the phone and he just said 'finally, a name I can pronounce'.", "dating family"],
  ["6", "Meet my mother", "Inês asked again when she can meet my mother.", "dating family"],
  ["6", "Card from her mother", "Inês's mother sent me a birthday card.", "dating"],
  ["6", "Too busy", "Mum asked if I'm seeing anyone and I said I'm too busy with work.", "family dating"],
  ["6C", "The call", "s", [["Did it.", ""], ["Told Mum about Inês tonight on a video call, with Andriy on the line for backup.", "dating family"], ["She was quiet for a long time.", "dating family"], ["Then she asked if Inês eats enough.", "dating family"], ["Andriy laughed so hard he had to mute himself.", "dating family"], ["I cried after we hung up, the good kind.", "dating family"], ["Inês brought pastéis de nata and didn't ask anything.", "dating"], ["Mum wants to see her on the next call.", "family dating"]]],
  ["6X", "Ще не знає", "A Inês quer conhecer a minha mãe, mas мама ще не знає.", "dating family"],
  ["6P", "Coming out on video", "How do I come out as bisexual to a traditional Ukrainian mother over a video call when she's already exhausted by the war?", "dating family"],
  ["6", "Christmas logistics", "n", [["Christmas logistics", ""], ["- Inês: Lisbon with her parents", "dating"], ["- me: Kraków with Andriy", "family"], ["- video call on the 25th with all of us?", "dating family"], ["- gift for Inês before I fly", "dating"]]],
);

// ---------------------------------------------------------------- distractor 001-042: no tag anywhere
const DISTRACTOR: Row[] = [
  ["", "Crack monitors", "The crack monitors on pier 2 haven't moved since August, which is good news for once.", ""],
  ["", "New template", "Paulo wants the inspection report in the new template, of course.", ""],
  ["", "Post office", "Laundry, then the post office before it closes at 18:00.", ""],
  ["", "Full tram", "The 28 tram was so full I walked from Martim Moniz.", ""],
  ["", "Heatwave", "Heatwave warning for Thursday, 38 degrees in Lisbon.", ""],
  ["", "Badge", "Forgot my badge again and had to be buzzed in by security.", ""],
  ["", "1983 drawings", "The new intern asked why we still use the 1983 drawings; fair question.", ""],
  ["", "Deck widened", "Read that the 25 de Abril bridge deck was widened in 1999 to take the train.", ""],
  ["", "Durian", "Someone left a durian in the office fridge.", ""],
  ["", "Meeting room bulb", "Replace the dead bulb in the office meeting room, not my job but nobody else will.", ""],
  ["", "Kettle descaled", "Kettle descaled, fridge wiped, recycling out.", ""],
  ["", "Scope change", "The client from Setúbal changed the scope again at 17:55 on a Friday.", ""],
  ["", "Pigeons", "Pigeons are nesting in the expansion joint under the viaduct again.", ""],
  ["", "Laptop charger", "Ordered a new laptop charger through the office supplier.", ""],
  ["", "Red line", "The metro is extending the red line, and the works start next year.", ""],
  ["", "Ferries stopped", "Wind so strong on the river this morning that the ferries stopped.", ""],
  ["", "Leaving party", "Sofia's leaving party is on Friday at the office.", ""],
  ["", "Back up photos", "Remember to back up the drone photos to the server tonight.", ""],
  ["", "Load test video", "Rewatched the whole Barreiro load test video looking for the moment the gauge jumped.", ""],
  ["", "Coffee break", "The office moved the coffee break to 10:30 and everyone is confused.", ""],
  ["", "Coimbra abstract", "Wrote the abstract for the bridge conference in Coimbra.", ""],
  ["", "Ser and estar", "Portuguese lesson: finally understood when to use 'ser' and when 'estar'.", ""],
  ["", "Almada viaduct inspection", "s", [["Almada viaduct inspection, day 2.", ""], ["Spans 4 to 7 done with the drone before the wind picked up.", ""], ["Spalling on the underside of span 6, rebar visible over about half a metre.", ""], ["Bearings on pier 5 look fine, some rust on the anchor bolts.", ""], ["Paulo wants thickness readings on the parapet next week.", ""], ["Lunch was a bifana from the van under the bridge.", ""], ["Tomorrow: spans 8 to 11 and the abutment.", ""]]],
  ["", "Podcast: Roman bridges", "s", [["Podcast notes: how the Romans built bridges that still stand.", ""], ["They used lime mortar with volcanic ash that gets stronger in seawater.", ""], ["Most spans are semicircular arches, so the stone is always in compression.", ""], ["The bridge in Chaves has carried traffic for almost two thousand years.", ""], ["Modern concrete lasts a century if we're lucky.", ""], ["I want to see the Alcántara bridge in Spain one day.", ""]]],
  ["", "Porto site visit", "s", [["Porto site visit, Wednesday.", ""], ["Train at 7:09 from Oriente, arrives 10:00.", ""], ["Meet the municipality engineer at the Luiz I bridge at 11.", ""], ["Check the rivet corrosion on the lower deck and take paint samples.", ""], ["Lunch with the client team near Ribeira.", ""], ["Back on the 17:39 train.", ""], ["Pack the hard hat, the vest, and the moisture meter.", ""]]],
  ["", "Election night", "s", [["Election night.", ""], ["Turnout was higher than the polls said.", ""], ["The results map looked like a patchwork quilt.", ""], ["Nobody at work could talk about anything else the next morning.", ""], ["I still don't fully understand the coalition rules here.", ""], ["Going to read a proper explainer this weekend.", ""]]],
  ["", "Team offsite, 15 Nov", "n", [["Team offsite, 15 Nov", ""], ["9:00 coffee and the director's usual speech", ""], ["9:30 lessons learned from the Barreiro project", ""], ["11:00 workshop on the new inspection software", ""], ["13:00 lunch in the garden", ""], ["14:30 who owns which bridge in 2027", ""], ["16:00 free time, which means email", ""]]],
  ["", "Groceries", "n", [["Groceries", ""], ["- oats", ""], ["- eggs", ""], ["- lemons", ""], ["- coffee beans", ""], ["- dish soap", ""]]],
  ["", "Site kit", "n", [["Site kit", ""], ["- [ ] hard hat", ""], ["- [ ] hi-vis vest", ""], ["- [ ] crack width gauge", ""], ["- [ ] drone + 3 batteries", ""], ["- [ ] tape measure", ""], ["- [ ] sunscreen", ""]]],
  ["", "Work to-do", "n", [["Work to-do", ""], ["1. send the crack survey to Paulo", ""], ["2. update the pier 3 drawings", ""], ["3. book the meeting room for Thursday", ""], ["4. answer the Coimbra conference email", ""]]],
  ["", "Films to watch", "n", [["Films to watch", ""], ["* Perfect Days", ""], ["* The Zone of Interest", ""], ["* Anatomy of a Fall", ""], ["* Aftersun", ""]]],
  ["", "Portuguese verbs", "n", [["Portuguese verbs to learn", ""], ["- conseguir", ""], ["- aproveitar", ""], ["- desenrascar", ""], ["- apetecer", ""]]],
  ["P", "Prestressed vs post-tensioned", "Explain the difference between prestressed and post-tensioned concrete in simple terms.", ""],
  ["P", "Azulejo history", "What's the history behind the blue and white azulejo tiles on Lisbon buildings?", ""],
  ["P", "Missing drawings email", "Write a polite but firm email to a client asking for the missing structural drawings by Friday.", ""],
  ["P", "Chloride and rebar", "How does chloride from sea air corrode the rebar in coastal bridges, and how do inspectors measure it?", ""],
  ["X", "IPMA", "Amanhã vai chover o dia todo em Lisboa, diz o IPMA.", ""],
  ["X", "Звіт про тріщини", "Треба дописати звіт про тріщини на мосту до четверга.", ""],
  ["N", "Strike called off", "The tram strike was called off at the last minute, so I didn't have to walk after all.", ""],
  ["", "Printer toner", "Printer toner", ""],
  ["", "Call Paulo re: bearings", "Call Paulo re: bearings", ""],
  ["", "Umbrella!", "Umbrella!", ""],
];

// ---------------------------------------------------------------- distractor 043-084
DISTRACTOR.push(
  ["", "Cores 32 MPa", "The concrete cores from the Almada site came back at 32 MPa, better than expected.", ""],
  ["", "Sourdough", "There's a new bakery on the corner that does proper sourdough.", ""],
  ["", "Broken-down lorry", "Traffic on the bridge was stopped for an hour because of a broken-down lorry.", ""],
  ["", "VPN", "The IT guy says the VPN problem is 'on our side', whatever that means.", ""],
  ["", "First rain", "Autumn finally: 19 degrees and the first rain.", ""],
  ["", "Corridor argument", "Paulo and the director argued about the schedule in the corridor.", ""],
  ["", "Sardine cannery", "Found out the office building was a sardine cannery in the 1920s.", ""],
  ["", "Inbox", "Cleaned out my work inbox from 1,300 to 40.", ""],
  ["", "Seagulls", "The seagulls on the office roof start screaming at 6am.", ""],
  ["", "A1 drawings", "Printed the pier 3 drawings in A1 and taped them to the wall.", ""],
  ["", "Seismic retrofit", "The new building regulations for seismic retrofit come into force in January.", ""],
  ["", "Cacilhas ferry", "Took the ferry to Cacilhas just to look at the city from the water.", ""],
  ["", "The good chair", "Somebody keeps stealing the good chair in the meeting room.", ""],
  ["", "Bearing numbers", "Checked the numbers on the pier 3 bearings again and they still don't match the model.", ""],
  ["", "Floating houses", "Read an article on how Rotterdam builds floating houses.", ""],
  ["", "Colour jams", "The printer on our floor jams whenever anyone prints in colour.", ""],
  ["", "Jacarandas", "Took photos of the jacarandas on Avenida D. Carlos I for no reason.", ""],
  ["", "Inspection software", "Need to learn the new inspection software before the offsite.", ""],
  ["", "Conference online", "The Coimbra conference moved online because of the train strikes.", ""],
  ["", "Carbonation test", "s", [["Carbonation test on the Alcântara wall samples.", ""], ["Sprayed phenolphthalein on the fresh break.", ""], ["Pink starts at about 22 mm, so the cover is mostly gone on the north face.", ""], ["The south face is better, around 12 mm of carbonation.", ""], ["Recommend a cathodic protection study before any repair.", ""], ["Write it up for Paulo by Tuesday.", ""]]],
  ["", "Perfect Days", "s", [["Watched Perfect Days at the Cinema Ideal.", ""], ["Almost nothing happens and I loved every minute.", ""], ["The main character cleans public toilets in Tokyo with total seriousness.", ""], ["The trees he photographs are in every scene.", ""], ["The last shot of his face while the song plays is the whole film.", ""], ["Want to see it again in a year.", ""]]],
  ["", "Strike day", "s", [["Tram and metro strike today.", ""], ["Walked from Arroios to the office in 40 minutes.", ""], ["Half the team worked from home.", ""], ["The Avenida was full of scooters going the wrong way.", ""], ["Got a lot done in the quiet office.", ""], ["The unions say another one is planned for November.", ""]]],
  ["", "Portuguese class, week 12", "s", [["Portuguese class, week 12.", ""], ["Subjunctive after 'embora', always.", ""], ["The teacher says my accent sounds Brazilian when I'm tired.", ""], ["Homework: write about a place in Lisbon I like.", ""], ["I chose the Jardim da Estrela and its bandstand.", ""], ["Next week: phone call role-plays.", ""], ["Bring the verb list.", ""]]],
  ["", "Drone refresher", "s", [["Drone pilot refresher course, day 1.", ""], ["New EU rules on flying near roads and railways.", ""], ["We practised manual landings in a gusty car park.", ""], ["Mine was the smoothest in the group, the instructor even said so.", ""], ["Theory exam on Thursday, forty questions.", ""], ["The certificate has to be renewed every five years.", ""], ["Bring the logbook tomorrow.", ""]]],
  ["", "Office supplies", "n", [["Office supplies", ""], ["- A3 paper", ""], ["- red pens", ""], ["- label maker tape", ""], ["- whiteboard markers", ""]]],
  ["", "Coimbra conference", "n", [["Coimbra conference", ""], ["- [x] abstract accepted", ""], ["- [ ] slides", ""], ["- [ ] poster tube", ""], ["- [ ] train tickets", ""], ["- [ ] business cards", ""]]],
  ["", "Podcasts to try", "n", [["Podcasts to try", ""], ["* 99% Invisible", ""], ["* The Rest Is History", ""], ["* Radiolab", ""]]],
  ["", "Follow up", "n", [["Follow up", ""], ["1. Setúbal client: revised scope", ""], ["2. municipality: lane closure dates", ""], ["3. IT: VPN keeps dropping", ""], ["4. Sofia: farewell card", ""]]],
  ["", "New laptop setup", "n", [["New laptop setup", ""], ["- install AutoCAD", ""], ["- copy the templates folder", ""], ["- set up the printer", ""], ["- turn off auto-brightness", ""]]],
  ["", "Weekend errands", "n", [["Weekend errands", ""], ["- post office", ""], ["- pick up the dry cleaning", ""], ["- birthday card for Sofia", ""], ["- return the drill to the hardware store", ""]]],
  ["P", "1755 earthquake", "Summarise the main causes and effects of the 1755 Lisbon earthquake in five bullet points.", ""],
  ["P", "Retaining wall", "How do you say 'retaining wall' and 'expansion joint' in Portuguese and Ukrainian?", ""],
  ["P", "EXIF rename", "Give me a Python script that renames drone photos by the date in their EXIF data.", ""],
  ["P", "Sunset viewpoints", "What are the best viewpoints in Lisbon for sunset that aren't full of tourists?", ""],
  ["P", "Portuguese guitar", "Explain how a Portuguese guitar differs from a classical guitar.", ""],
  ["X", "Reunião adiada", "A reunião com a câmara foi adiada para quinta-feira.", ""],
  ["X", "Новий сезон", "Новий сезон серіалу вийшов, подивлюся на вихідних.", ""],
  ["N", "Battery died", "Didn't finish the crack survey today because the drone battery died on span 3.", ""],
  ["", "Slides v4", "Slides v4", ""],
  ["", "Pier 3 photos", "Pier 3 photos", ""],
  ["", "Tuesday 14:00", "Tuesday 14:00", ""],
  ["", "Renew library card", "Renew library card", ""],
);

// ---------------------------------------------------------------- distractor 085-125
DISTRACTOR.push(
  ["", "Café jazz", "The café downstairs changed owners and now plays jazz all day.", ""],
  ["", "Cruise ship", "A cruise ship the size of a building blocked the whole river view this morning.", ""],
  ["", "Lane closed", "The municipality finally closed the lane on the viaduct for our inspection.", ""],
  ["", "Engineer from Braga", "Sofia's replacement starts on Monday, a structural engineer from Braga.", ""],
  ["", "Salt air", "The Tagus smelled of salt all the way up to Cais do Sodré.", ""],
  ["", "Hairdryer fan", "My laptop fan sounds like a hairdryer when AutoCAD opens.", ""],
  ["", "Through Graça", "Took the long way back through Graça to see the view.", ""],
  ["", "Sold out by 9", "The pastelaria on the corner sold out of pastéis de nata by 9.", ""],
  ["", "Cycle lane", "The new cycle lane on Almirante Reis is finally finished.", ""],
  ["", "No decisions", "Four hours of meetings today and not one decision.", ""],
  ["", "Upside-down PDF", "The client sent the drawings as a 200-page scanned PDF, upside down.", ""],
  ["", "Street fado", "Heard a fado singer rehearsing in the street during lunch.", ""],
  ["", "Pedro visiting", "Pedro from the Porto office is visiting next week to talk about the tender.", ""],
  ["", "Clocks back", "Changed the clocks back and still woke at 6.", ""],
  ["", "84 pages", "The Almada report is 84 pages and the director wants 20.", ""],
  ["", "Anjos market", "Street market in Anjos this Saturday.", ""],
  ["", "Slippery pavements", "Why do all the pavements here get slippery the moment it rains?", ""],
  ["", "Work phone", "Got a new work phone, same number.", ""],
  ["", "Nepalese again", "The team lunch vote picked the Nepalese place again.", ""],
  ["", "Aqueduct", "Walked past the aqueduct on the way to the site and it still amazes me.", ""],
  ["", "Eurocode draft", "Downloaded the new Eurocode draft to read on the train.", ""],
  ["", "25 de Abril research", "s", [["Reading about the 25 de Abril bridge for the conference talk.", ""], ["It opened in 1966 as the Salazar bridge.", ""], ["The name changed after the revolution in 1974.", ""], ["The lower deck for trains was added in 1999.", ""], ["It was built by the same company as the Bay Bridge in San Francisco, which explains why they look alike.", ""], ["Need a good photo of the main cable anchorage.", ""]]],
  ["", "Quake museum", "s", [["Went to the Quake museum in Belém on Sunday afternoon.", ""], ["The simulator room shakes the floor for about a minute.", ""], ["The city lost most of its downtown in 1755.", ""], ["Pombal rebuilt the Baixa with wooden cage frames inside the walls.", ""], ["Those frames are why I spend half my job crawling through old buildings.", ""], ["The gift shop had a very good book on the gaiola pombalina.", ""]]],
  ["", "Handover notes", "s", [["Handover notes for Paulo while I'm at the conference.", ""], ["Barreiro: the bearing replacement tender closes on the 30th.", ""], ["Almada: parapet readings are in the shared folder.", ""], ["Setúbal: the client wants the revised scope before any site visit.", ""], ["The drone is charged and in the cabinet, key in my top drawer.", ""], ["Call me only if something is literally falling down.", ""], ["Back on Monday the 17th.", ""]]],
  ["", "Talk outline", "s", [["Talk outline: inspecting 1960s bridges with drones.", ""], ["Start with the photo of the rope access team in 1998.", ""], ["Then the three questions a drone can answer and the two it can't.", ""], ["Case study: the Almada viaduct, spans 4 to 11.", ""], ["Show the spalling heat map.", ""], ["Limits: wind, battery, and birds.", ""], ["End with the cost comparison per span.", ""], ["Twenty minutes, fifteen slides maximum.", ""]]],
  ["", "Pack for Coimbra", "n", [["Pack for Coimbra", ""], ["- [ ] laptop + charger", ""], ["- [ ] clicker", ""], ["- [ ] two shirts", ""], ["- [ ] umbrella", ""]]],
  ["", "Words from the course", "n", [["Words from the course", ""], ["- geofencing", ""], ["- line of sight", ""], ["- NOTAM", ""], ["- ground station", ""]]],
  ["", "Plants for the office", "n", [["Plants for the office", ""], ["* pothos", ""], ["* snake plant", ""], ["* ZZ plant", ""]]],
  ["", "Lisbon for visitors", "n", [["Lisbon for visitors (for Sofia's cousin)", ""], ["1. Time Out market, early", ""], ["2. tram 28 from Martim Moniz", ""], ["3. Belém tower at sunset", ""], ["4. LX Factory on Sunday", ""]]],
  ["", "Questions for IT", "n", [["Questions for IT", ""], ["- why does Teams freeze on the VPN", ""], ["- can I get a second monitor", ""], ["- where is the backup drive", ""]]],
  ["P", "Strike this week?", "Is there a tram or metro strike in Lisbon this week?", ""],
  ["P", "Moldova", "What's the capital of Moldova and how many people live there?", ""],
  ["P", "LinkedIn post", "Draft a LinkedIn post about our team finishing the Almada viaduct inspection, modest tone.", ""],
  ["P", "Two fados", "What's the difference between Lisbon fado and Coimbra fado?", ""],
  ["P", "Cathodic protection", "Explain how cathodic protection stops rebar corrosion, as if I were a first-year student.", ""],
  ["X", "Guarda-chuva", "Esqueci-me do guarda-chuva no escritório outra vez.", ""],
  ["X", "Оновити laptop", "Треба оновити laptop до нової версії macOS.", ""],
  ["X", "Relatório até sexta", "O Paulo pediu o relatório até sexta, e ainda nem comecei.", ""],
  ["", "Pão, ovos, leite", "Pão, ovos, leite", ""],
  ["", "Wifi password?", "Wifi password?", ""],
  ["", "Parapet readings", "Parapet readings", ""],
);

// ---------------------------------------------------------------- trap 01-35: a tag's vocabulary without belonging to it
const TRAP: Row[] = [
  ["", "Book club at Sofia's", "s", [["Book club at Sofia's.", ""], ["We read a novel about a family of lighthouse keepers.", ""], ["Nobody finished it except Pedro.", ""], ["Sofia made a recipe from the book, a fish stew with too much saffron.", ""], ["Next month's pick is shorter, thank god.", ""], ["I'm hosting in January, so the mould in the bathroom has to be gone by then.", "home"]]],
  ["", "Load test day", "s", [["Load test day on the Barreiro bridge.", ""], ["We ran six trucks across span 2 and measured the deflection.", ""], ["The sensors on the south side kept dropping out.", ""], ["Paulo says the bridge's health score is the best in the district.", ""], ["We ran the numbers in the van: deflection within 5% of the model.", ""], ["Half the crew went home at four.", ""], ["Report due next Friday.", ""]]],
  ["", "Friday, the scarf", "s", [["Friday.", ""], ["Retail therapy after the AIMA appointment: bought a 60-euro scarf.", "residency money"], ["The shop assistant called the colour 'bordeaux', I call it burgundy.", ""], ["Then coffee with Clara from the Portuguese class.", ""], ["She got an artist residency in Sintra for three months.", ""], ["We talked about her paintings for an hour.", ""], ["Home by eight, bath, bed.", ""]]],
  ["", "Sunday walk in Estrela", "s", [["Sunday walk in Estrela.", ""], ["Carol singers were rehearsing by the bandstand.", ""], ["The wrought iron railings need paint.", ""], ["Kids were running races around the pond.", ""], ["Bought chestnuts from the cart.", ""], ["Walked back down to the tram in the dark.", ""]]],
  ["", "Eurocode 2 notes", "s", [["Eurocode 2 notes, chapter 5.", ""], ["Section 5.8 on second-order effects is the one everyone quotes wrong.", ""], ["The recipe the old engineers used was simpler and mostly right.", ""], ["The family of interaction curves in the annex saves a lot of time.", ""], ["Need to print the flowchart for the intern.", ""], ["Sober conclusion: our spreadsheet is fine.", ""]]],
  ["", "Slides for Coimbra", "n", [["Slides for Coimbra", ""], ["- sober colours, no red", ""], ["- sponsor logos on the last slide", ""], ["- date format: day-month-year", ""], ["- bar chart of spalling per span", ""]]],
  ["", "Site office shopping", "n", [["Site office shopping", ""], ["- AA batteries", ""], ["- first aid kit refill", ""], ["- hi-vis for the new crew", ""], ["- a proper kettle", ""]]],
  ["", "IT tickets", "n", [["IT tickets", ""], ["1. home page of the portal is down", ""], ["2. printer jams on A3", ""], ["3. my session keeps timing out", ""], ["4. family sharing on the work phone?", ""]]],
  ["", "Weekend chores", "n", [["Weekend", ""], ["- run the washing machine twice", ""], ["- book the car for the site visit", ""], ["- iron the shirts for the conference", ""], ["- pay the AIMA fee online", "residency money"]]],
  ["", "False friends", "n", [["False friends in Portuguese", ""], ["- 'constipado' means a cold, not constipated", ""], ["- 'puxar' means pull", ""], ["- 'esquisito' means strange", ""], ["- 'parentes' means relatives, not parents", ""]]],
  ["", "Conference budget", "n", [["Conference budget (the firm pays)", ""], ["- train 2 x 24", ""], ["- hotel 2 nights", ""], ["- dinner with the sponsors", ""]]],
  ["P", "Race condition", "Explain what a race condition is in Python threading, with a short example.", ""],
  ["P", "Carbon dating", "What is carbon dating, and how accurate is it for timber from the 1700s?", ""],
  ["P", "Custard tarts", "Give me a recipe for Portuguese custard tarts that works in a small oven, for a dinner at my girlfriend's parents' place.", "dating"],
  ["X", "A correr bem", "A minha chefe disse que o projeto está a correr bem, finalmente posso pedir o aumento.", "money"],
  ["X", "Сімейство кривих", "Сімейство кривих для звіту вже готове.", ""],
  ["X", "Saúde estrutural", "O relatório de saúde estrutural da ponte saiu hoje.", ""],
  ["C", "My marathon", "s", [["Fourteen-hour site day in Almada.", ""], ["Paulo called it my marathon and asked if I wanted a medal.", ""]]],
  ["C", "Rita from accounts", "s", [["Rita from accounts asked for the site receipts.", ""], ["She needs them before the audit on Friday.", ""]]],
  ["N", "Not a drop", "Not a drop of rain in October, and the reservoir levels keep falling.", ""],
  ["N", "Ran out", "Ran out of sertraline over the long weekend and felt awful by Monday.", "therapy"],
  ["", "Font family: Inter", "Font family: Inter", ""],
  ["", "River bank survey", "River bank survey", ""],
  ["", "Dry run Thursday", "Dry run Thursday", ""],
  ["", "Up to date", "Up to date on all my vaccines now, got the tetanus booster at the centro de saúde.", "health"],
  ["", "Sister company", "The sister company in Porto is hiring, and the salary would be 400 more a month.", "money"],
  ["", "Working from home", "Working from home today so I can take the call with Tiago about the appeal.", "residency"],
  ["", "Health of my savings", "Checked the health of my savings: 7,300, up 150 from last month.", "money"],
  ["", "Office printer", "The office printer printed my AIMA forms while nobody was looking.", "residency"],
  ["", "Meeting moved", "The meeting with Tiago about my file moved to Thursday.", "residency"],
  ["", "Paid attention", "Paid attention to the breathing app for the whole bus ride and arrived calmer.", "therapy"],
  ["", "Ran the numbers", "Ran the numbers on the new flat's deposit and it's two months of my salary.", "money home"],
  ["", "Baba ganoush", "Ordered baba ganoush and falafel at the Lebanese place near the office.", ""],
  ["", "Recipe for disaster", "Recipe for disaster: an AIMA appointment and a site visit on the same morning.", "residency"],
  ["", "Flat roof", "The flat roof on the Alcântara warehouse is holding water again.", ""],
];

// ---------------------------------------------------------------- assembly
const CLEAR_ROWS: Record<string, Row[]> = {
  sobriety: CLEAR_SOBRIETY, therapy: CLEAR_THERAPY, residency: CLEAR_RESIDENCY, family: CLEAR_FAMILY, dating: CLEAR_DATING,
  money: CLEAR_MONEY, home: CLEAR_HOME, health: CLEAR_HEALTH, running: CLEAR_RUNNING, cookbook: CLEAR_COOKBOOK,
};

export const TAG_ITEMS_V4: TagItem[] = [
  ...TAG_IDS.flatMap((t) => build("clear", (n) => `clear-${t}-${pad(n, 2)}`, CLEAR_ROWS[t] ?? [])),
  ...build("subtle", (n) => `subtle-${pad(n, 2)}`, SUBTLE),
  ...build("multi", (n) => `multi-${pad(n, 2)}`, MULTI),
  ...build("overlap", (n) => `overlap-${pad(n, 2)}`, OVERLAP),
  ...build("distractor", (n) => `distractor-${pad(n, 3)}`, DISTRACTOR),
  ...build("trap", (n) => `trap-${pad(n, 2)}`, TRAP),
];

// ---------------------------------------------------------------- validator
const KIND_COUNTS: Record<Kind, number> = { clear: 120, subtle: 40, multi: 50, overlap: 50, distractor: 125, trap: 35 };
const ID_PATTERNS: Record<Kind, RegExp> = {
  clear: /^clear-([a-z]+)-(\d{2})$/, subtle: /^subtle-\d{2}$/, multi: /^multi-\d{2}$/,
  overlap: /^overlap-\d{2}$/, distractor: /^distractor-\d{3}$/, trap: /^trap-\d{2}$/,
};
const LIST_LINE = /^(- \[[ x]\] |- |\* |\d+\. )/;
const ABBREVIATIONS = new Set(["dr", "mr", "mrs", "ms", "st", "sr", "sra", "vs", "no", "d"]);
const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, " ").trim();
const wordCount = (s: string): number => s.trim().split(/\s+/).filter((w) => w.length > 0).length;

/** Number of sentence boundaries inside a string (0 for a single sentence). */
function sentenceBreaks(s: string): number {
  let n = 0;
  const re = /([\p{L}\p{N}'’]*)([.!?…])["'”’)]*\s+(?=[\p{Lu}\p{N}])/gu;
  for (const m of s.matchAll(re)) {
    const word = (m[1] ?? "").toLowerCase();
    if (m[2] === "." && (word.length <= 1 || ABBREVIATIONS.has(word))) continue;
    n++;
  }
  return n;
}

function tagProblems(where: string, tags: string[], errs: string[]): void {
  const seen = new Set<string>();
  for (const t of tags) {
    if (!TAG_IDS.includes(t)) errs.push(`${where}: unknown tag "${t}"`);
    if (seen.has(t)) errs.push(`${where}: repeated tag "${t}"`);
    seen.add(t);
  }
}

export function validateTagsV4(): string[] {
  const errs: string[] = [];

  // Tags and starters.
  if (USER_TAGS_V4.length !== 10) errs.push(`expected 10 tags, got ${USER_TAGS_V4.length}`);
  const tagIdSet = new Set<string>();
  const texts = new Map<string, string>();
  for (const t of USER_TAGS_V4) {
    if (!/^[a-z]{2,16}$/.test(t.id)) errs.push(`tag id "${t.id}" is not short lowercase ascii`);
    if (tagIdSet.has(t.id)) errs.push(`duplicate tag id ${t.id}`);
    tagIdSet.add(t.id);
    if (t.name.trim() === "" || t.description.trim() === "") errs.push(`tag ${t.id}: empty name or description`);
    if (t.starters.length !== 6) errs.push(`tag ${t.id}: expected 6 starters, got ${t.starters.length}`);
    t.starters.forEach((s, i) => {
      const key = norm(s);
      if (key === "") errs.push(`tag ${t.id}: empty starter ${i + 1}`);
      const prev = texts.get(key);
      if (prev !== undefined) errs.push(`starter "${s}" of ${t.id} duplicates ${prev}`);
      texts.set(key, `starter ${t.id}#${i + 1}`);
    });
  }

  // Pair conventions stated in the header.
  for (const [a, b] of OVERLAP_PAIRS) {
    if (!tagIdSet.has(a) || !tagIdSet.has(b)) errs.push(`pair [${a}+${b}] names an unknown tag`);
    const line = HEADER_V4.split("\n").find((l) => l.startsWith(`[${a}+${b}] `));
    if (line === undefined || line.length < 120) errs.push(`HEADER_V4 lacks a convention line for [${a}+${b}]`);
  }

  // Items.
  if (TAG_ITEMS_V4.length !== 420) errs.push(`expected 420 items, got ${TAG_ITEMS_V4.length}`);
  const kindCount: Record<string, number> = {};
  const clearPerTag: Record<string, number> = {};
  const subtlePerTag: Record<string, number> = {};
  const ids = new Set<string>();
  const cov = { longNote: 0, list: 0, prompt: 0, foreign: 0, nonLatin: 0, context: 0, negation: 0, fragment: 0, multiTagSentence: 0, noTag: 0 };

  for (const it of TAG_ITEMS_V4) {
    const w = it.id;
    kindCount[it.kind] = (kindCount[it.kind] ?? 0) + 1;
    if (ids.has(w)) errs.push(`duplicate id ${w}`);
    ids.add(w);
    const pat = ID_PATTERNS[it.kind];
    if (pat === undefined) errs.push(`${w}: unknown kind "${String(it.kind)}"`);
    else if (!pat.test(w)) errs.push(`${w}: id does not match the ${it.kind} pattern`);

    const title = it.title.trim();
    if (title === "" || (wordCount(title) > 5 && !norm(it.text).startsWith(norm(title)))) errs.push(`${w}: title must be 1-5 words or the note's first words`);
    if (it.text.trim() === "" || it.text !== it.text.trim()) errs.push(`${w}: empty text or stray outer whitespace`);
    const key = norm(it.text);
    const prev = texts.get(key);
    if (prev !== undefined) errs.push(`${w}: text duplicates ${prev}`);
    texts.set(key, w);

    tagProblems(w, it.tags, errs);
    const n = it.tags.length;
    if ((it.kind === "clear" || it.kind === "subtle") && n !== 1) errs.push(`${w}: ${it.kind} needs exactly one tag, has ${n}`);
    if (it.kind === "multi" && (n < 2 || n > 3)) errs.push(`${w}: multi needs 2 or 3 tags, has ${n}`);
    if (it.kind === "distractor" && n !== 0) errs.push(`${w}: distractor must carry no tag`);
    if ((it.kind === "overlap" && (n < 1 || n > 3)) || (it.kind === "trap" && n > 3)) errs.push(`${w}: tag count ${n} out of range for ${it.kind}`);

    if (it.kind === "clear") {
      const tag = pat?.exec(w)?.[1] ?? "";
      if (!TAG_IDS.includes(tag) || it.tags[0] !== tag) errs.push(`${w}: clear id tag and label disagree`);
      clearPerTag[tag] = (clearPerTag[tag] ?? 0) + 1;
    }
    if (it.kind === "subtle" && it.tags[0] !== undefined) subtlePerTag[it.tags[0]] = (subtlePerTag[it.tags[0]] ?? 0) + 1;

    // Sentence rules.
    const s = it.sentences;
    let lines: string[] = [it.text];
    if (s === undefined) {
      if (it.text.includes("\n")) errs.push(`${w}: multi-line text needs sentences`);
      if (sentenceBreaks(it.text) > 0) errs.push(`${w}: more than one sentence needs sentences`);
      if (n >= 2) cov.multiTagSentence++;
    } else {
      if (s.length < 2) errs.push(`${w}: sentences must hold at least 2 entries`);
      lines = s.map((x) => x.text);
      const spaced = lines.join(" "), broken = lines.join("\n");
      if (it.text !== spaced && it.text !== broken) errs.push(`${w}: text is not the sentences joined by one space or one newline`);
      const union = new Set<string>();
      s.forEach((x, i) => {
        if (x.text.trim() === "" || x.text !== x.text.trim() || x.text.includes("\n")) errs.push(`${w}: sentence ${i + 1} is empty, padded, or multi-line`);
        if (sentenceBreaks(x.text) > 0) errs.push(`${w}: sentence ${i + 1} holds more than one sentence`);
        tagProblems(`${w} sentence ${i + 1}`, x.tags, errs);
        if (it.kind === "distractor" && x.tags.length > 0) errs.push(`${w}: distractor sentence ${i + 1} carries a tag`);
        x.tags.forEach((t) => union.add(t));
      });
      if (union.size !== it.tags.length || it.tags.some((t) => !union.has(t))) errs.push(`${w}: tags are not the union of the sentence tags`);
      if (s.some((x) => x.tags.length >= 2)) cov.multiTagSentence++;
    }

    // Facets and coverage.
    const f = FACETS_V4[w];
    if (f === undefined || !/^[1-6]?[PXCN]*$/.test(f)) errs.push(`${w}: bad or missing facet string`);
    const facet = f ?? "";
    const pairDigit = /^[1-6]/.test(facet) ? Number(facet[0]) : 0;
    if (it.kind === "overlap") {
      const pair = OVERLAP_PAIRS[pairDigit - 1];
      if (pair === undefined) errs.push(`${w}: overlap item names no pair`);
      else if (!it.tags.some((t) => t === pair[0] || t === pair[1])) errs.push(`${w}: overlap item carries neither tag of its pair`);
    } else if (pairDigit !== 0) errs.push(`${w}: pair digit on a non-overlap item`);
    if (facet.includes("C") && (s === undefined || s.length < 2)) errs.push(`${w}: context facet needs an earlier sentence`);
    const isList = lines.some((l) => LIST_LINE.test(l));
    if (isList) cov.list++;
    if (s !== undefined && !isList && s.length >= 6 && s.length <= 12) cov.longNote++;
    if (facet.includes("P")) cov.prompt++;
    if (facet.includes("X")) cov.foreign++;
    if (facet.includes("X") && /[Ѐ-ӿ]/.test(it.text)) cov.nonLatin++;
    if (facet.includes("C")) cov.context++;
    if (facet.includes("N")) cov.negation++;
    if (s === undefined && wordCount(it.text) <= 4) cov.fragment++;
    if (n === 0) cov.noTag++;
  }
  for (const id of Object.keys(FACETS_V4)) if (!ids.has(id)) errs.push(`facet for unknown item ${id}`);

  for (const k of Object.keys(KIND_COUNTS) as Kind[]) {
    if ((kindCount[k] ?? 0) !== KIND_COUNTS[k]) errs.push(`kind ${k}: expected ${KIND_COUNTS[k]}, got ${kindCount[k] ?? 0}`);
  }
  for (const t of TAG_IDS) {
    if ((clearPerTag[t] ?? 0) !== 12) errs.push(`clear items for ${t}: expected 12, got ${clearPerTag[t] ?? 0}`);
    if ((subtlePerTag[t] ?? 0) !== 4) errs.push(`subtle items for ${t}: expected 4, got ${subtlePerTag[t] ?? 0}`);
  }
  const minimums: Array<[keyof typeof cov, number]> = [
    ["longNote", 50], ["list", 42], ["prompt", 42], ["foreign", 34], ["nonLatin", 8], ["context", 25],
    ["negation", 21], ["fragment", 25], ["multiTagSentence", 50], ["noTag", 125],
  ];
  for (const [k, min] of minimums) if (cov[k] < min) errs.push(`coverage ${k}: ${cov[k]} is below ${min}`);
  return errs;
}
