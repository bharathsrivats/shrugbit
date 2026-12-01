// Blind evaluation set for user-defined note tags.
//
// A person defines their own categories ("tags") in a settings screen: a short
// name, a one-line description in plain words, and six starter sentences they
// ticked as "yes, this belongs here". A local model then tags each note
// sentence with zero or more of those tags. This file is the ground truth.
//
// Written blind: no source, tests or docs of the tagger were read.
//
// Item kinds:
//   clear      25 per tag (200). Obviously that one tag.
//   subtle     40. One tag by meaning only; the obvious keyword is absent.
//   multi      30. Exactly two or three tags.
//   distractor 30. None of the eight (work, chores, errands, tech, stray thoughts).
//   trap       20. Carries a tag's vocabulary without belonging to it; labeled
//              with whatever truly applies, often nothing.
//
// Labeling conventions (what a careful human labeler would decide):
//   - A tag applies when the note is about that part of the person's own life.
//     Work notes that merely mention hospitals, recipes, flights, budgets or
//     apps get no tag.
//   - Money is the person's own pay, bills, debts, savings and spending. A work
//     budget or a client's invoice is not Money; the person's own bonus is.
//   - Medical covers health matters the person is handling, including a
//     relative's appointment or medicine they manage (that note is also Family).
//   - Education is the person's own learning. A child's school logistics are
//     Family, not Education.
//   - Travel is a trip the person is taking or planning. Collecting a relative
//     at the airport is Family, not Travel.
//   - Cooking, recipes, restaurants and groceries are Food. Hobbies is added
//     only when the note frames something as a pastime (a club, a hobby).

export interface UserTag { id: string; name: string; description: string; starters: string[] }
export interface TagItem { id: string; title: string; text: string; tags: string[]; kind: 'clear' | 'subtle' | 'multi' | 'distractor' | 'trap' }

const TAG_IDS = ['hobbies', 'family', 'medical', 'education', 'social', 'travel', 'money', 'food'] as const;
type TagId = (typeof TAG_IDS)[number];
type Pair = readonly [title: string, text: string];
type Tagged = readonly [title: string, text: string, tags: readonly TagId[]];

export const USER_TAGS: UserTag[] = [
  {
    id: 'hobbies',
    name: 'Hobbies',
    description: 'Things I do for fun',
    starters: [
      "Pottery class tonight, trying to center the clay without it wobbling",
      "got to level 40 in Elden Ring finally",
      "Saturday at the bouldering gym, sent my first V4",
      "Need new strings for the ukulele",
      "Chess.com rating hit 1200!",
      "Knitting the blue scarf, 20 more rows to go",
    ],
  },
  {
    id: 'family',
    name: 'Family',
    description: 'My partner, kids, parents, relatives',
    starters: [
      "Call Amma on Sunday, she keeps asking about us",
      "Riya's dance recital is Friday at 5, don't be late",
      "Anniversary with Sam on the 9th, 10 years!",
      "Dad wants help setting up his new phone this weekend",
      "Cousins coming over for Diwali",
      "Put the kids to bed early tonight, both were cranky",
    ],
  },
  {
    id: 'medical',
    name: 'Medical',
    description: 'My health, doctors, medicines, symptoms',
    starters: [
      "Dentist appointment Tuesday 9:30",
      "Take the antibiotics twice a day for 7 days",
      "Blood test results: vitamin D low again",
      "Migraine since morning, took ibuprofen",
      "Refill the thyroid meds before the 20th",
      "Physio said to do the shoulder stretches daily",
    ],
  },
  {
    id: 'education',
    name: 'Education',
    description: "Courses, degrees, studying, things I'm learning",
    starters: [
      "Finish module 3 of the Python course",
      "Midterm on Thursday, review chapters 5 to 7",
      "Thesis meeting with my advisor moved to Monday",
      "Duolingo Spanish streak: 60 days",
      "Signed up for the weekend UX design course at the community college",
      "Flashcards for the GRE vocab list",
    ],
  },
  {
    id: 'social',
    name: 'Social media preferences',
    description: 'Which apps I use, what I like to see, who or what I mute',
    starters: [
      "Muted all the election posts on Twitter",
      "Deleted Facebook, only keeping Instagram",
      "I want more friends' posts and fewer ads in my feed",
      "Unfollowed the influencer accounts, too much noise",
      "Turned off TikTok notifications",
      "Mute anyone posting spoilers",
    ],
  },
  {
    id: 'travel',
    name: 'Travel plans',
    description: 'Trips, flights, hotels, itineraries',
    starters: [
      "Flight to Chicago on the 12th, 7am departure",
      "Book the hotel in Goa near Baga beach",
      "Itinerary for Tokyo: Shibuya day 1, Asakusa day 2",
      "Check if the passport expires before the trip",
      "Train tickets to Edinburgh for the long weekend",
      "Rental car pickup at the airport at 3pm",
    ],
  },
  {
    id: 'money',
    name: 'Money',
    description: 'My pay, bills, debts, savings, spending',
    starters: [
      "Salary credited, move 20% to savings",
      "Electricity bill due on the 5th",
      "Credit card balance is 2,300, pay it off this month",
      "Spent way too much on random online shopping this week",
      "Car loan: 14 payments left",
      "Ask for a raise at the review",
    ],
  },
  {
    id: 'food',
    name: 'Food and cooking',
    description: 'Recipes, diets I choose, restaurants, groceries',
    starters: [
      "Recipe for dal tadka: toor dal, ghee, cumin, garlic",
      "Going vegetarian on weekdays",
      "New Thai place on Elm, try the khao soi",
      "Grocery list: eggs, spinach, bread, yogurt",
      "Meal prep Sunday: chicken and rice for 4 days",
      "Sourdough starter needs feeding tonight",
    ],
  },
];

// ---------------------------------------------------------------- clear (25 per tag)

const CLEAR: Record<TagId, Pair[]> = {
  hobbies: [
    ["Weekend", "finished the 1000 piece lighthouse puzzle, only took three weekends lol"],
    ["D&D", "Session 14 tonight: my tiefling bard finally confronts the lich, bring the lucky d20"],
    ["Plants", "repotted the monstera and both pothos, the fiddle leaf fig is still sulking"],
    ["Guitar", "practiced the F barre chord for 20 min, still buzzing on the B string"],
    ["Birding log", "saw a kingfisher at the lake this morning!! first one this year"],
    ["Film photos", "Shot the whole roll of Portra 400 at golden hour, dropping it at the lab tomorrow"],
    ["Sunday", "gully cricket with the lads, I opened the batting and got out second ball, classic"],
    ["Reading", "Halfway through Piranesi, no idea what's going on but I love it"],
    ["Workshop", "glue-up for the walnut side table tonight, clamps are in the garage"],
    ["Zelda", "118 shrines done, the last few are brutal"],
    ["Knitting", "cast on the fair isle hat, colourwork is harder than it looks"],
    ["Thursday", "Salsa night at La Cumbia, practice the cross-body lead before then"],
    ["Lego", "Started the Millennium Falcon set, on bag 7 of sixty-something"],
    ["Stargazing", "clear skies tonight, set up the dobsonian in the backyard and try for Andromeda"],
    ["Watercolour", "wet-on-wet sky went muddy again, less water on the brush next time"],
    ["Lake", "Out on the lake at 5am with Tomasz, caught nothing but it was perfect"],
    ["Calligraphy", "practising the italic hand, my ascenders all lean different ways"],
    ["Pickleball", "rec center ladder: won 3, lost 2, my dink game is finally improving"],
    ["Friday", "noraebang friday night with Ji-woo and the gang, I'm claiming Bohemian Rhapsody"],
    ["Crochet", "crochet amigurumi octopus, 3 of 8 legs done, the eyes keep going crooked"],
    ["Chess", "lost to the london system AGAIN, blundered my queen on move 14"],
    ["Surf", "swell looks good for tomorrow morning at Bondi, wax the board tonight"],
    ["Beats", "Made a lo-fi beat in Ableton tonight, sampled the rain on the window"],
    ["Layout", "N gauge layout: the turnout by the tunnel keeps derailing the tender"],
    ["Uttarayan", "kite flying on the terrace for Uttarayan, need more manja and a spare firki"],
  ],
  family: [
    ["Mom", "Mom's birthday on the 14th, call her before she leaves for temple"],
    ["Leo", "Leo lost his first tooth!!! he wants the tooth fairy to bring a dinosaur"],
    ["Marcus", "7 years with Marcus next Friday, find a card that isn't cheesy"],
    ["Grandpa", "grandpa turns 90 in may, all the cousins are coming, need a group photo"],
    ["Kids", "Zara and Ben fought over the ipad again. new rule: timer, 30 min each"],
    ["Kofi", "my brother Kofi asked me to be his best man!! speech ideas: the goat story"],
    ["Baba", "Baba asked AGAIN when I'm getting married, next call I'm changing the subject to his roses"],
    ["Mei", "Mei is moving into her first apartment on Saturday, I promised to help carry boxes"],
    ["Wednesday", "Nani will watch Aarav on Wednesday night so Priya and I can have an evening to ourselves"],
    ["Tía Lucía", "Tía Lucía called, Valeria's quinceañera is in June and they want me as madrina"],
    ["Jonas", "Jonas has been quiet all week, ask him properly how he's doing, not in passing"],
    ["Arjun", "teach Arjun to ride his bike without training wheels this weekend"],
    ["Dad", "dad called just to say he's proud of me. didn't expect that, had to sit in the car for a bit"],
    ["In-laws", "In-laws arrive Friday for the week, clear out the spare room and move my desk"],
    ["Twins", "the twins said mama at the same time today and I cried in the hallway"],
    ["Kwame", "Kwame wants a sleepover for his birthday, 6 boys max, I am not doing 12 again"],
    ["25 years", "our 25th. Ha-eun wants to renew our vows at the church we married in"],
    ["Rahul", "cousin Rahul's baby naming ceremony is on the 3rd, Amma wants us there by 10"],
    ["Ana", "Ana wants us to split the mornings with the kids so it isn't all on her"],
    ["Oma", "Visit Oma Sunday afternoon, she wants to show me the old photo albums"],
    ["Bedtime", "bedtime chart for Sofia: bath, 2 books, lights out 8:15"],
    ["Daniyal", "Haven't talked to Daniyal since the fight at Eid. text him first, be the bigger person"],
    ["Maya", "Maya got her ears pierced today and showed everyone at the playground"],
    ["Gary", "Gary offered to walk me down the aisle. Need to talk to Mum first so nobody gets hurt"],
    ["Parents", "Mom and Dad's 40th anniversary coming up, siblings call on Sunday to plan the surprise"],
  ],
  medical: [
    ["Dermatologist", "derm appt thurs 2:15, ask about the mole on my left shoulder"],
    ["Meds", "metformin 500mg twice daily, set phone reminders for 8am and 8pm"],
    ["Allergy", "allergy shot #6 Monday, have to wait 30 min after in the clinic"],
    ["Knee", "knee still swollen after the fall, MRI booked for the 22nd"],
    ["Eyes", "Optometrist says my prescription went up to -3.25 in the left eye"],
    ["BP", "BP this morning 142/91, log it and recheck tonight"],
    ["Covid", "tested positive, day 2: fever 38.4, sore throat, isolating till Friday"],
    ["Therapy", "therapist wants me to track the panic attacks: time, place, what I was thinking"],
    ["Back", "physio exercises for the lower back: bird dog, dead bug, cat cow, 3x10 each"],
    ["Pickup", "pick up the amoxicillin from Walgreens after 4"],
    ["Tooth", "cracked molar, dentist thinks it needs a crown. get a second opinion first?"],
    ["Sleep study", "sleep study on the 30th, no caffeine after noon that day"],
    ["Cholesterol", "LDL 162, doc wants to start a statin if it's not down in 3 months"],
    ["Asthma", "used the rescue inhaler 3 times this week, mention it at the pulmonology visit"],
    ["Vaccines", "tetanus booster due, last one was 2014"],
    ["Migraine log", "migraine day 3 this week, aura first then left side, sumatriptan helped"],
    ["ER", "ER last night for the kidney stone, follow up with urology in 2 weeks"],
    ["Sertraline", "sertraline week 3, less foggy, still waking up at 4am"],
    ["Wrist", "wrist brace at night for the carpal tunnel, see if the tingling eases"],
    ["GP", "GP rang back, thyroid levels are normal, repeat the test in a year"],
    ["Eczema", "eczema flare on both hands, hydrocortisone twice a day and gloves for the dishes"],
    ["Iron", "hemoglobin was 12.1, too low to donate blood, get my iron checked"],
    ["Ear", "ringing in my right ear for 3 days now, see ENT if it's not gone by Wednesday"],
    ["Surgery", "gallbladder op on the 8th, nil by mouth from midnight, check in at 6am"],
    ["Physical", "annual physical: weight, bloodwork, and ask about the heart flutter thing"],
  ],
  education: [
    ["Stats", "stats midterm Tues, practice problems 4.1 to 4.9 plus the hypothesis testing ones"],
    ["Coursera", "ML specialization: week 3 quiz on regularization, 2 attempts left"],
    ["Thesis", "chapter 2 lit review draft to Prof. Okafor by the 15th"],
    ["French", "passé composé vs imparfait, still mixing them up, redo exercise 12"],
    ["GMAT", "GMAT on Nov 4th, two more full-length practice tests before then"],
    ["CPA", "CPA FAR section: 200 MCQs this week, weak on governmental accounting"],
    ["Orgo", "orgo lab report due friday, redo the melting point section"],
    ["Welding", "Enrolled in the evening welding certificate at the community college, starts Jan 9"],
    ["Japanese", "JLPT N4 kanji: 20 new ones a day, reviewing on Anki"],
    ["Quals", "quals in 6 weeks, finish the reading list for the complexity theory section"],
    ["CS50", "CS50 problem set 5 (speller), hash table keeps segfaulting"],
    ["Econ", "econ essay: 2000 words on tariffs and the 1930s, need 8 sources"],
    ["Study group", "study group in the library 3rd floor, bring the constitutional law outlines"],
    ["Bootcamp", "data bootcamp: SQL joins assignment, the left join one is wrong"],
    ["AWS", "AWS Solutions Architect exam booked for Dec 2, 65 questions, 130 min"],
    ["Registration", "registration opens at 7am, get into Ferreira's section of Linear Algebra before it fills"],
    ["Arabic", "Arabic lesson with Ustadha Mariam on Tuesdays, homework: 10 sentences using the dual"],
    ["OU", "Two more modules and I'm done with the Open University degree!!"],
    ["History paper", "got a B+ on the history paper, prof said the argument was strong but my citations are sloppy"],
    ["Seminar", "for the philosophy seminar read Kant's Groundwork sections 1-2 and write a response"],
    ["Masters", "dissertation proposal accepted! ethics form next, then data collection in spring"],
    ["Italian", "Italian B1 exam in April, practice the speaking section with my tutor on Zoom"],
    ["Excel", "finish the pivot tables module from the Excel course tonight"],
    ["Thermo", "missed Monday's lecture on thermodynamics, get the notes from Wen"],
    ["Self-study", "working through 'Linear Algebra Done Right', stuck on the chapter 3 exercises"],
  ],
  social: [
    ["Phone detox", "deleted tiktok off my phone again. 3rd time. mean it this time"],
    ["Insta", "switch the insta feed to Following only, the suggested posts are 90% ragebait"],
    ["X", "muted the words crypto, airdrop and giveaway on X"],
    ["LinkedIn", "turn off all LinkedIn notifications except direct messages"],
    ["Bluesky", "Threads feels empty, sticking with Bluesky for now"],
    ["YouTube", "YouTube: hide Shorts from the home page, find the setting or an extension"],
    ["Facebook", "muted Derek from the old office on facebook, he only posts rants"],
    ["Reddit", "unsubscribed from the r/popular stuff, keeping only the small subreddits where people actually talk"],
    ["Mastodon", "moved my Mastodon account to a smaller server, the big one's local feed is chaos"],
    ["Snapchat", "snap streaks are stressing me out, turning off the streak reminders"],
    ["For You", "want less celebrity gossip and more science explainers on my For You page"],
    ["Close friends", "made a Close Friends list on insta, stories only go there from now on"],
    ["Discord", "Discord: mute every server except the two I actually talk in"],
    ["Screen time", "set a 30 min daily limit on Instagram and Reels"],
    ["Lists", "made a list of the 40 accounts I actually care about, reading that instead of the main timeline"],
    ["Pinterest", "Pinterest keeps pushing tiny-house boards at me, clicked see fewer pins like this ten times"],
    ["WhatsApp", "turn off last seen and read receipts on WhatsApp"],
    ["Trending", "muted the trending tab entirely, it's never anything good"],
    ["Ads", "reset my ad preferences on Meta, it thinks I'm into monster trucks"],
    ["Unfollow", "unfollowing everyone who only posts motivational quotes"],
    ["BeReal", "BeReal is dead in my friend group, uninstall"],
    ["TikTok", "tiktok keeps showing me the same 3 comedians, hit not interested on all of them"],
    ["Nextdoor", "muted Nextdoor notifications, too many lost-cat posts and arguments"],
    ["Telegram", "leave all the telegram channels I joined in 2021, it's just spam now"],
    ["Stories", "I prefer stories from real friends over brand accounts, unfollow the brands"],
  ],
  travel: [
    ["Lisbon", "Lisbon itinerary: day 1 Alfama + tram 28, day 2 Sintra, day 3 Cascais"],
    ["Denver", "flight lands DEN 6:40pm, rental counter is in the main terminal, level 5"],
    ["Hotel", "check-in at the Hilton Garden Inn after 3, ask for a high floor away from the elevator"],
    ["Passport", "passport renewal: forms + photos, need it back before the Kenya trip in March"],
    ["Ha Long", "Hanoi to Ha Long Bay, overnight cruise, pickup from the hotel at 8am"],
    ["Shinkansen", "Kyoto to Osaka is 15 min on the shinkansen, no need to reserve seats"],
    ["Iceland", "packing list for Iceland: crampons, thermal layers, plug adapter, eye mask for the midnight sun"],
    ["Doha", "7 hour layover in Doha, check if I can leave the airport on a transit visa"],
    ["Road trip", "Route 1 road trip: SF to Big Sur day 1, Big Sur to Santa Barbara day 2"],
    ["Seats", "choose seats on the Emirates flight when check-in opens, window, not near the toilets"],
    ["CDMX", "Airbnb in Mexico City is in Roma Norte, host says the key is in the lockbox"],
    ["Vietnam", "e-visa for Vietnam approved, print a copy just in case"],
    ["Boarding", "BA 287 to SFO boards at 10:55 from gate B38"],
    ["Lake District", "long weekend in the Lake District, booked a cottage near Ambleside"],
    ["Night train", "night train Vienna to Venice, sleeper cabin, departs 21:27"],
    ["Morocco", "Marrakech 3 nights then Sahara camp 2 nights, the desert tour picks up from the riad"],
    ["Bali", "Ubud for 4 nights, then Gili Air, book the fast boat from Padang Bai"],
    ["Krakow", "hostel in Krakow, 6-bed dorm, check out by 11"],
    ["Patagonia", "want to do Patagonia next year, the W trek, go in Feb for the weather"],
    ["United", "United moved my flight to 6am, see if I can switch back to the noon one"],
    ["Alaska", "Alaska cruise: Juneau excursion is the glacier helicopter, meet at the pier 7:45"],
    ["Seoul", "carry-on only for the Seoul trip, 7kg limit on the low-cost airline"],
    ["Lagos", "land in Lagos at 5:20, driver will be at arrivals with a sign"],
    ["Istanbul", "Istanbul: Hagia Sophia early before the crowds, Bosphorus ferry in the afternoon, Asian side on day 3"],
    ["Kerala", "Kochi to Alleppey houseboat on day 2, then Munnar for 2 nights"],
  ],
  money: [
    ["Payday", "paycheck hit, moved 500 to the emergency fund before I could touch it"],
    ["Amex", "Amex statement 1,240 due on the 12th, set up autopay"],
    ["Rent", "landlord says rent goes up 150 in January, that's 1,950 a month now"],
    ["Bills", "electric 89.40, water 32, internet 60, all paid for this month"],
    ["Roth", "max out the Roth IRA before April, 2,800 left to put in"],
    ["Raise", "asked for 8%, got 5% plus a title change. take it or look around?"],
    ["Car loan", "paid an extra 300 on the car loan this month, payoff moves up to next August"],
    ["Budget", "October budget: overspent on misc by 220 again, what even is misc"],
    ["Invoice", "invoice #0047 to Delacroix Studio still unpaid after 45 days, send a reminder"],
    ["Taxes", "owe 1,100 in state taxes this year, set it aside from the next two checks"],
    ["House fund", "house deposit fund at 18k of 40k"],
    ["Subscriptions", "cancel the unused subscriptions: VPN, the cloud storage upgrade, that PDF editor"],
    ["Debt", "snowball plan: kill the store card (430) first, then the Visa"],
    ["Karthik", "Karthik still owes me 2,000 from March, remind him politely"],
    ["Overdraft", "bank charged a 35 overdraft fee, call and ask them to waive it"],
    ["Mortgage", "fixed rate ends in May, compare remortgage offers, currently paying 4.2%"],
    ["Marketplace", "sold the old monitor and a bike rack on marketplace, 140 total straight into savings"],
    ["401k", "pay stub shows they're taking the 401k at 3% not 6%, email HR"],
    ["Amazon", "spent 312 on Amazon this month, mostly stuff I didn't need"],
    ["Pension", "found an old pension pot from the 2015 job, consolidate it"],
    ["Splitwise", "split the utilities with the roommates on Splitwise, I'm owed 64"],
    ["Index fund", "index fund auto-invest of 200 goes out on the 1st, don't touch it"],
    ["Bonus", "year-end bonus is 4,500 after tax, half to the credit card, half to savings"],
    ["Phone bill", "phone bill jumped to 78 because the promo ended, call and threaten to leave"],
    ["Envelope", "cash envelope for the month was 400, 130 left and it's only the 19th"],
  ],
  food: [
    ["Chana masala", "chana masala: 2 cans chickpeas, 1 onion, 2 tomatoes, ginger, garlic, garam masala, amchur at the end"],
    ["Groceries", "need: oat milk, feta, lemons, the good sourdough, frozen peas"],
    ["Ramen", "the new ramen place on 5th, get the spicy miso and add the egg"],
    ["Meal prep", "meal prep: 4 portions of turkey chili + brown rice, freeze two"],
    ["Pescatarian", "going pescatarian for the next month, see how it goes"],
    ["Banana bread", "banana bread: 3 very ripe bananas, 1/3 cup melted butter, bake 60 min at 350"],
    ["Pho", "pho broth: char the onion and ginger first, simmer the bones 6 hrs, skim often"],
    ["To try", "restaurants to try: Dishoom, Bao, that Ethiopian spot on Holloway Road"],
    ["Costco", "costco: rotisserie chicken, 20lb basmati, paper towels"],
    ["Pizza dough", "pizza dough: 500g 00 flour, 325ml water, 10g salt, 2g yeast, 48h cold ferment"],
    ["Fridge", "the leftover biryani is still in the fridge, eat it before Thursday"],
    ["Jollof", "jollof: blend the peppers and scotch bonnet, fry the paste until it stops tasting raw"],
    ["Brunch", "Café Lola does a great shakshuka, go early, they don't take reservations"],
    ["Dinners", "dinners this week: tacos Mon, lentil soup Tue, stir fry Wed, leftovers Thu"],
    ["No sugar", "day 9 of no added sugar, craving chocolate like crazy"],
    ["Farmers market", "farmers market Saturday: peaches are back, get the goat cheese from the lavender stand"],
    ["Kimchi", "kimchi batch #2: less gochugaru this time, ferment 3 days on the counter"],
    ["Birria", "birria tacos from the truck by the car wash, best thing I've eaten this month"],
    ["Vegan week", "vegan week: tofu scramble, black bean burgers, and try the cashew mac"],
    ["Pantry", "out of cumin, turmeric and bay leaves, restock the spice drawer"],
    ["Omakase", "omakase at Kaito on the 20th, 7pm, table for 2"],
    ["Żurek", "żurek: sour rye starter, white sausage, boiled egg, lots of marjoram"],
    ["Keto", "trying keto again, no bread, no rice, no beer, lots of eggs"],
    ["Dumplings", "the dumpling place on Grand does delivery now, order the pork and chive ones"],
    ["Sunday roast", "lamb in at 11 for a 1pm lunch, potatoes go in the fat for the last hour"],
  ],
};

// ---------------------------------------------------------------- subtle (40, one tag, no obvious keyword)

const SUBTLE: Tagged[] = [
  // hobbies
  ["Saturday", "my fingertips are finally calloused enough that the high notes don't hurt anymore", ["hobbies"]],
  ["Note to self", "three more pieces of sky and the whole thing is done, it's been on the dining table since August", ["hobbies"]],
  ["Tonight", "if the party survives the next room we hit level 5, my rogue is on 3 hp", ["hobbies"]],
  ["Early", "up at 4:30 for the blind by the marsh, the herons came in right at sunrise", ["hobbies"]],
  ["Oops", "dropped a stitch somewhere around row 40 and only noticed now, frogging it back", ["hobbies"]],
  // family
  ["Tuesday", "she said her first full sentence today, where did the moon go, and hasn't stopped talking since", ["family"]],
  ["12", "twelve years since the night we met at the bus stop in the rain, he still remembers what I was wearing", ["family"]],
  ["Call", "the old man picked up on the first ring for once and talked my ear off about his neighbour's fence", ["family"]],
  ["Weekend", "his first sleepover away from home, packed the stuffed rabbit in the side pocket just in case", ["family"]],
  ["Sunday", "the whole clan under one roof on Sunday, 23 people, three generations arguing about football", ["family"]],
  // medical
  ["Stairs", "that tight feeling in my chest came back on the stairs at work, had to stop halfway", ["medical"]],
  ["Morning", "third morning in a row the room spins when I sit up too fast", ["medical"]],
  ["Hands", "can't make a fist in the mornings until I run my hands under hot water for a while", ["medical"]],
  ["Weird", "lump under my jaw on the right side, doesn't hurt, been there about two weeks", ["medical"]],
  ["Nights", "woke up drenched again, changed the sheets at 3am, fourth time this week", ["medical"]],
  // education
  ["Deadline", "footnotes and bibliography still need Chicago formatting, the submission portal closes Friday midnight", ["education"]],
  ["Hangul", "can finally read street signs in Hangul without sounding out every letter", ["education"]],
  ["Tomorrow", "defending at 10 tomorrow, committee has the final draft, rehearse the 10 minute overview", ["education"]],
  ["Office hours", "office hours with the TA again, still don't get why the eigenvectors have to be orthogonal", ["education"]],
  ["Mirror", "Krebs cycle keeps slipping out of my head, drew it on the bathroom mirror in marker so I see it every morning", ["education"]],
  // social
  ["Feed", "every time I open it I lose 40 minutes to strangers' home renovations, time to curate harder", ["social"]],
  ["Cleanup", "hid everyone I haven't actually spoken to in five years, the timeline feels human again", ["social"]],
  ["Settings", "switched the app back to chronological order, the algorithm was feeding me outrage", ["social"]],
  ["Night", "the little red dots are the problem, killed all of them except messages from real people", ["social"]],
  ["Posting", "keeping my account private from now on, just lurking the three artists I like", ["social"]],
  // travel
  ["Countdown", "11 days until Reykjavik, still need thermal socks and to download the offline maps", ["travel"]],
  ["Wednesday", "window seat, row 14, the red-eye out of JFK", ["travel"]],
  ["To do", "print the confirmation for the ryokan and check when the last bus up the mountain leaves", ["travel"]],
  ["Checklist", "adapter for type G sockets, some sterling cash, the oyster card from last time", ["travel"]],
  ["Plan", "Tuesday: 8am ferry to Hydra, back by sunset, don't forget the reef-safe sunscreen", ["travel"]],
  // money
  ["End of month", "43 left in checking until the 1st, the card stays in the drawer until then", ["money"]],
  ["HR", "HR finally fixed my grade, backdated to April, so the next slip should have the difference", ["money"]],
  ["APR", "that minimum is barely touching the principal, 22% APR is eating me alive", ["money"]],
  ["Cushion", "moved another chunk into the high-yield account, 60% of the way to six months of cushion", ["money"]],
  ["Ouch", "direct debits went out today and there's basically nothing left over till Friday", ["money"]],
  // food
  ["Flat", "the dough didn't rise at all, I think the yeast was dead, starting over with a fresh packet", ["food"]],
  ["Coriander", "way too much coriander again, freeze it in ice cube trays with oil", ["food"]],
  ["Arches", "that little place under the railway arches does a lamb shawarma that ruins all other shawarma", ["food"]],
  ["This month", "no meat Monday to Friday this month, fish is fine, eggs are fine", ["food"]],
  ["Low", "we're down to one onion, no garlic and half a lemon, emergency", ["food"]],
];

// ---------------------------------------------------------------- multi (30, two or three tags)

const MULTI: Tagged[] = [
  ["Chennai", "flying to Chennai for Paati's 80th on the 2nd, insulin pens go in the carry-on with the cold pack", ["travel", "family", "medical"]],
  ["Tbilisi", "fares to Tbilisi jumped 90 since tuesday, book tonight or drop it, already over what I put aside for it", ["travel", "money"]],
  ["Salt", "dietitian says cut the salt because of my blood pressure, so no more pickle with every meal, switching to lemon", ["medical", "food"]],
  ["Fractions", "helping Tunde with his fractions homework made me realise I should finish my own evening maths course", ["family", "education"]],
  ["First post", "posted my first watercolour on insta and turned the comments off before anyone could be mean about it", ["hobbies", "social"]],
  ["Tuition", "tuition installment 2 is due on the 15th, 3,400, and the loan disbursement still hasn't come through", ["education", "money"]],
  ["Amma's sambar", "finally wrote down Amma's sambar while she made it: toor dal, drumsticks, her own sambar powder, tamarind the size of a lime", ["food", "family"]],
  ["Ericeira", "booked the surf camp in Ericeira for October, 5 days in the water and a hostel right by the beach", ["travel", "hobbies"]],
  ["MRI bill", "the MRI bill came, 1,850 after insurance, call billing about a payment plan", ["medical", "money"]],
  ["Muted", "muted the family whatsapp group for a year, my uncles' political forwards are too much", ["social", "family"]],
  ["Osaka", "Osaka eating plan: takoyaki in Dotonbori the first night, Kuromon market for breakfast on day 2", ["travel", "food"]],
  ["529", "set up the 529 for Isla, 150 a month, and her grandparents want to chip in too", ["family", "money"]],
  ["Cameras", "sold two of the old film cameras to put toward the new lens, 380 in, 420 out", ["hobbies", "money"]],
  ["Nepal", "typhoid and hep A shots before the Nepal trip, travel clinic on Thursday", ["medical", "travel"]],
  ["Notifications", "turned on notifications for just the two cooking accounts I trust, making their masoor dal tonight", ["social", "food"]],
  ["Leiden", "semester abroad in Leiden: apply for student housing by March 1, book flights once the visa is sorted", ["education", "travel"]],
  ["Carrom", "taught my nephews carrom over the weekend and by the end of the evening they were beating me", ["hobbies", "family"]],
  ["Accommodations", "asked the uni for exam accommodations after the ADHD diagnosis, need the letter from my psychiatrist", ["education", "medical"]],
  ["Groceries", "groceries were 212 this week?? switch to Aldi and plan meals before going", ["money", "food"]],
  ["Barcelona", "don't post anything from Barcelona until we're back home, and turn location tagging off before we fly", ["travel", "social"]],
  ["Manila", "booked flights for all four of us to Manila for Lola's 85th, 2,600 total, ouch", ["travel", "family", "money"]],
  ["Bread club", "the bread club meets on the 3rd, this month's challenge is a six-strand braided challah", ["hobbies", "food"]],
  ["Cardiology", "drive Dad to his cardiology appointment Thursday 10am, bring his list of pills", ["family", "medical"]],
  ["Revision", "installed a blocker so Instagram and YouTube lock from 7 to 10pm, that's my revision window for finals", ["social", "education"]],
  ["Climbing", "physio cleared me to climb again but top-rope only, no bouldering for 6 weeks while the finger pulley heals", ["medical", "hobbies"]],
  ["X Premium", "cancelled X premium, not paying 8 a month for a feed I mostly mute anyway", ["social", "money"]],
  ["Naples", "Naples weekend: pizza crawl Saturday, then the Maradona mural and the Napoli match on Sunday", ["travel", "food", "hobbies"]],
  ["Thanksgiving", "hosting the in-laws for Thanksgiving, 14 people, turkey order in by the 15th, 300 budget for everything", ["family", "food", "money"]],
  ["Vienna", "conference in Vienna for the PhD, department covers flights but the hotel is on me", ["education", "travel", "money"]],
  ["Wheel", "signed up for the 8-week pottery wheel course at the community studio on Saturdays, bring an apron", ["hobbies", "education"]],
];

// ---------------------------------------------------------------- distractor (30, no tag)

const DISTRACTOR: Pair[] = [
  ["Q3 deck", "finish the Q3 deck for Monday's review, slides 8-12 still need the new numbers"],
  ["CI", "the flaky integration test is failing on main again, quarantine it and open a ticket"],
  ["Chores", "descale the kettle and wipe down the inside of the microwave"],
  ["Bins", "recycling goes out tuesday night not wednesday, they changed the schedule"],
  ["Mike", "drop the extension cord back at Mike's, it's been rolling around my trunk for a month"],
  ["SSH", "add the new laptop's ssh key to github and remove the old one"],
  ["Thought", "why do all the pens in this house die at the same time"],
  ["Standup", "blocked on the API contract from the platform team, ping Ahmed at 2"],
  ["Car", "car squeals when I brake in the morning, probably the pads, get it looked at"],
  ["Plumber", "plumber comming thurs btwn 8-12 for the leaky shower valve"],
  ["Meeting room", "ok so the meeting ran over again and then the projector wouldnt connect and by the time IT showed up everyone had left, book the bigger room next time and test the hdmi first"],
  ["Frost", "first frost tonight apparently, bring the patio chairs in"],
  ["1:1", "1:1 with Sandra moved to Thursday, bring the hiring plan for the two backend roles"],
  ["Laundry", "the dark load has been sitting in the washer since yesterday, rewash it before it smells"],
  ["Upstairs", "the guy upstairs is vacuuming at 11pm again, is that a normal thing people do"],
  ["Onboarding doc", "update the onboarding doc, the VPN step is out of date since we switched to Tailscale"],
  ["Shower thought", "if you fold a fitted sheet perfectly does anyone actually notice"],
  ["Post office", "collect the parcel they tried to deliver on Tuesday, need photo ID"],
  ["Docker", "docker compose up fails on the M3, need the arm64 image for postgres"],
  ["Reviews", "performance reviews for my three reports due by the 30th, write Kenji's first"],
  ["Hallway", "the smoke alarm in the hallway is chirping, replace the 9V battery"],
  ["Garage", "what if the shelving went on the left wall so the lawnmower fits on the right"],
  ["Keys", "cut a spare house key and hide it somewhere better than under the mat"],
  ["Inventory sheet", "the vlookup in the inventory sheet breaks when the SKU has a leading zero"],
  ["Desk move", "facilities says our team moves to the 4th floor on the 12th, pack up the desk by Friday"],
  ["Rant", "why does every website now pop up a chat bubble in the corner, nobody wants that"],
  ["Lawn", "mow the front before the HOA sends another letter"],
  ["Printer", "printer is out of cyan so it refuses to print black, absolute scam"],
  ["Backlog", "close out the stale backlog tickets older than 90 days, check with Priyanka first"],
  ["Wifi", "wifi drops every evening around 9, move the router off the floor and check the channel"],
];

// ---------------------------------------------------------------- trap (20, vocabulary without membership)

const TRAP: Tagged[] = [
  ["St. Mary's", "call with St. Mary's Hospital procurement at 3, they want the renewal quote for the imaging software before their board meets", []],
  ["SEO", "SEO ticket for the client's recipe site: add schema markup for cook time and ingredients on every recipe page", []],
  ["Bug", "bug report: travel booking app crashes when the return flight date is before departure, repro on Android 14", []],
  ["Health check", "the /health endpoint returns 503 whenever redis is down, fix the readiness probe", []],
  ["Pricing page", "family plan pricing page goes live Thursday, legal still has to sign off on the copy", []],
  ["Marketing budget", "the team's Q3 marketing budget is overspent by 12k, need to explain it to finance on Monday", []],
  ["Launch", "marketing wants the Instagram carousel and three TikToks for launch day by Wednesday", []],
  ["Doctor Who", "Doctor Who marathon this weekend, all of series 4, the Donna episodes", ["hobbies"]],
  ["Airport", "pick up Nani from the airport Thursday, 6:40pm, terminal 2 arrivals", ["family"]],
  ["Grandma's Kitchen", "Grandma's Kitchen, the diner on route 9, still does the best hash browns in the county", ["food"]],
  ["Commute", "flying through this sudoku book on the train, did 12 puzzles on the way in today", ["hobbies"]],
  ["Pharmacy account", "the pharmacy chain account is my biggest this quarter, hit 80% of target and the bonus kicks in", ["money"]],
  ["Case study", "Aunt Jemima rebrand is the case study for Thursday's marketing class, read the HBR piece first", ["education"]],
  ["Reel", "gochujang pasta from that reel: 2 tbsp gochujang, butter, garlic, parmesan, a splash of pasta water", ["food"]],
  ["Training run", "learning rate schedule: drop to 1e-4 after epoch 10 or the model overfits", []],
  ["Payments", "unit tests for the payment service, the refund path still double charges in staging", []],
  ["Ceiling", "water stain on the family room ceiling, get someone to look at the roof before it rains again", []],
  ["Reorg", "the new VP is moving people around like chess pieces, third reorg this year", []],
  ["Old desktop", "the motherboard on the old desktop is fried, salvage the SSD before recycling it", []],
  ["Wafers", "supplier pushed the wafer delivery to November, chip shortage again, update the build plan", []],
];

// ---------------------------------------------------------------- assembly

const pad = (n: number): string => String(n).padStart(2, '0');

function build(): TagItem[] {
  const out: TagItem[] = [];
  for (const tag of TAG_IDS) {
    CLEAR[tag].forEach(([title, text], i) =>
      out.push({ id: `clear-${tag}-${pad(i + 1)}`, title, text, tags: [tag], kind: 'clear' }));
  }
  SUBTLE.forEach(([title, text, tags], i) =>
    out.push({ id: `subtle-${pad(i + 1)}`, title, text, tags: [...tags], kind: 'subtle' }));
  MULTI.forEach(([title, text, tags], i) =>
    out.push({ id: `multi-${pad(i + 1)}`, title, text, tags: [...tags], kind: 'multi' }));
  DISTRACTOR.forEach(([title, text], i) =>
    out.push({ id: `distractor-${pad(i + 1)}`, title, text, tags: [], kind: 'distractor' }));
  TRAP.forEach(([title, text, tags], i) =>
    out.push({ id: `trap-${pad(i + 1)}`, title, text, tags: [...tags], kind: 'trap' }));
  return out;
}

export const TAG_ITEMS: TagItem[] = build();

// ---------------------------------------------------------------- validation

const EXPECTED_KINDS: Record<TagItem['kind'], number> = { clear: 200, subtle: 40, multi: 30, distractor: 30, trap: 20 };

export function validateTags(): string[] {
  const errors: string[] = [];
  const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, '');
  const validTag = (t: string): boolean => (TAG_IDS as readonly string[]).includes(t);

  if (USER_TAGS.length !== 8) errors.push(`expected 8 tags, got ${USER_TAGS.length}`);
  const tagIds = new Set<string>();
  for (const t of USER_TAGS) {
    if (!validTag(t.id)) errors.push(`unknown tag id: ${t.id}`);
    if (tagIds.has(t.id)) errors.push(`duplicate tag id: ${t.id}`);
    tagIds.add(t.id);
    if (!t.name.trim()) errors.push(`tag ${t.id}: empty name`);
    if (!t.description.trim()) errors.push(`tag ${t.id}: empty description`);
    if (t.starters.length !== 6) errors.push(`tag ${t.id}: expected 6 starters, got ${t.starters.length}`);
  }
  for (const id of TAG_IDS) if (!tagIds.has(id)) errors.push(`missing tag id: ${id}`);

  if (TAG_ITEMS.length !== 320) errors.push(`expected 320 items, got ${TAG_ITEMS.length}`);
  const itemIds = new Set<string>();
  const texts = new Map<string, string>();
  const kinds: Record<string, number> = { clear: 0, subtle: 0, multi: 0, distractor: 0, trap: 0 };
  const clearPerTag: Record<string, number> = Object.fromEntries(TAG_IDS.map((t) => [t, 0]));

  for (const it of TAG_ITEMS) {
    if (itemIds.has(it.id)) errors.push(`duplicate item id: ${it.id}`);
    itemIds.add(it.id);
    if (!it.title.trim()) errors.push(`${it.id}: empty title`);
    if (!it.text.trim()) errors.push(`${it.id}: empty text`);
    const key = norm(it.text);
    if (texts.has(key)) errors.push(`${it.id}: duplicate text of ${texts.get(key)}`);
    else texts.set(key, it.id);
    if (!(it.kind in kinds)) errors.push(`${it.id}: unknown kind ${String(it.kind)}`);
    else kinds[it.kind]++;
    for (const tg of it.tags) if (!validTag(tg)) errors.push(`${it.id}: invalid tag ${tg}`);
    if (new Set(it.tags).size !== it.tags.length) errors.push(`${it.id}: repeated tag`);
    const n = it.tags.length;
    if ((it.kind === 'clear' || it.kind === 'subtle') && n !== 1) errors.push(`${it.id}: ${it.kind} needs exactly 1 tag, has ${n}`);
    if (it.kind === 'multi' && (n < 2 || n > 3)) errors.push(`${it.id}: multi needs 2 or 3 tags, has ${n}`);
    if (it.kind === 'distractor' && n !== 0) errors.push(`${it.id}: distractor needs 0 tags, has ${n}`);
    if (it.kind === 'clear' && n === 1 && it.tags[0] in clearPerTag) clearPerTag[it.tags[0]]++;
  }

  for (const [k, want] of Object.entries(EXPECTED_KINDS)) {
    if (kinds[k] !== want) errors.push(`kind ${k}: expected ${want}, got ${kinds[k]}`);
  }
  for (const t of TAG_IDS) {
    if (clearPerTag[t] !== 25) errors.push(`clear ${t}: expected 25, got ${clearPerTag[t]}`);
  }

  const starterSeen = new Map<string, string>();
  for (const t of USER_TAGS) {
    for (const s of t.starters) {
      if (!s.trim()) errors.push(`tag ${t.id}: empty starter`);
      const key = norm(s);
      if (texts.has(key)) errors.push(`tag ${t.id}: starter duplicates item ${texts.get(key)}: "${s}"`);
      if (starterSeen.has(key)) errors.push(`tag ${t.id}: starter duplicates a starter of ${starterSeen.get(key)}: "${s}"`);
      starterSeen.set(key, t.id);
    }
  }

  return errors;
}
