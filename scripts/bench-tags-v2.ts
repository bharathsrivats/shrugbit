/**
 * bench-tags-v2: a BLIND evaluation set for user-defined note tags.
 *
 * Written without reading the tagging code, its tests, its docs or the earlier set (bench-tags.ts).
 * All labels are one labeler's judgement; no second person reviewed them.
 *
 * THE PERSON (fictional, different from any earlier set): works in hospital billing (claims, denials,
 * payers, coders), partner Rohan, kids Paz (5th grade, teacher mr halvorsen) and Kiran (2nd grade,
 * teacher ms oduya) at Wainwright Elementary, dog Biscuit, cat Mochi, Catholic parish St Brigid's
 * (father Okafor), therapist Marisol, runs an Etsy candle shop on the side (accountant Luis),
 * games with a Discord group (friend Dev). Lives near Tacoma. Writes some notes in Spanglish or Hinglish.
 *
 * ITEM SHAPE: every item without `sentences` is ONE sentence (the validator rejects an internal
 * boundary: '.', '!' or '?' followed by whitespace). Twenty multi items are 2-3 sentences and carry
 * per-sentence labels in `sentences`; their `tags` is the union. Per-sentence labels are what matter
 * for delivery: an app may receive a sentence only if EVERY tag that sentence carries is allowed to it.
 *
 * KINDS: clear (20 per tag, one obvious tag), subtle (5 per tag, one tag by meaning only, the tag's
 * obvious words absent), multi (2-3 tags), distractor (no tag), trap (a tag's vocabulary without
 * belonging; labeled with whatever truly applies, usually nothing).
 *
 * LABELING CONVENTIONS (what a careful human labeler decides):
 *  1. A tag applies when the note is about that part of the person's OWN life. Day-job notes
 *     (hospital billing) that mention church, gyms, games, schools, pets or shops get no tag.
 *  2. Negated, skipped, cancelled or future activities still carry the tag ("skipped mass" is Faith,
 *     "not doing therapy anymore" is Mental health, "zero orders this week" is Side business).
 *  3. Ordinary physical health (dentist, flu, labs, a sprained ankle from a curb, allergies, a kid's
 *     checkup) is NOT Mental health and gets no tag. An injury from the person's own sport or workout
 *     is Fitness. Watching sports is not Fitness and not Gaming.
 *  4. Anxiety, mood, therapy, sleep problems, burnout and psychiatric meds (sertraline, zoloft,
 *     lexapro, trazodone) are Mental health. Ordinary tiredness from a long shift is not.
 *  5. Personal money (rent, salary, bills, insurance, refunds) gets no tag. Money of the Etsy shop
 *     (sales, fees, its taxes) is Side business. Money spent on a tag's own activity carries that tag
 *     (a vet bill is Pets, a tithe is Faith, a trainer fee is Fitness, a new sectional is Home projects).
 *  6. Everyday chores (laundry, dishes, vacuuming, groceries, bins, cleaning) get no tag. Home projects
 *     are repairs, renovation, furniture, the garden and yard, and the person's own move.
 *  7. The kids' own school matters (homework, teachers, pickups, school events, a class pet or class
 *     party) are Kids' school. The person's own classes are not a tag. The kids' life outside school
 *     (soccer, sleepovers, doctor, clothes, passports) gets no tag.
 *  8. Biscuit and Mochi are the pets. Their vet visits and their meds are Pets, never Mental health.
 *     Other people's animals, a hospital therapy dog, and food called mochi or biscuits are not Pets.
 *  9. Faith is the person's religious practice and community, including parish events, religious
 *     education of the kids (first communion classes are Faith, not Kids' school) and in-law Diwali
 *     puja they take part in. Casual phrases ("holy cow", "faith in the process", "god the traffic"),
 *     a 🙏 emoji, a church-turned-brewery and medical "fasting" labs get no Faith tag.
 * 10. Buying from Etsy, other people's shops and "shop around" are not Side business. A friend's move
 *     is not Home projects. A work Discord is not Gaming.
 */

export interface UserTag { id: string; name: string; description: string; starters: string[] }
export interface TagItem { id: string; title: string; text: string; tags: string[]; kind: 'clear' | 'subtle' | 'multi' | 'distractor' | 'trap'; sentences?: Array<{ text: string; tags: string[] }> }

export const USER_TAGS_V2: UserTag[] = [
  {
    id: 'pets', name: 'Pets', description: 'My dog Biscuit and cat Mochi: vet visits, food, walks, training',
    starters: [
      "Biscuit's vet appointment is tuesday at 10",
      "buy the salmon cat food Mochi likes",
      "walked Biscuit around the lake after dinner",
      "Mochi knocked a glass off the counter again",
      "Biscuit finally learned to sit and stay",
      "the cat needs her nails trimmed",
    ],
  },
  {
    id: 'fitness', name: 'Fitness', description: 'Workouts, runs, gym, steps, sports I play',
    starters: [
      "did a 3 mile run before work",
      "leg day at the gym",
      "hit 10,000 steps today",
      "played pickleball for two hours",
      "stretching after my workout helps my back",
      "signed up for the spring 5k",
    ],
  },
  {
    id: 'home', name: 'Home projects', description: 'Renovation, repairs, furniture, the garden, moving house',
    starters: [
      "call the contractor about the bathroom tiles",
      "planted basil and peppers in the garden",
      "fix the squeaky hinge on the back door",
      "assemble the new bookshelf this weekend",
      "paint samples for the living room walls",
      "start packing boxes for the move",
    ],
  },
  {
    id: 'faith', name: 'Faith', description: 'Church, prayer, fasting, religious holidays and community',
    starters: [
      "mass at 10 on sunday",
      "prayed the rosary before bed",
      "fasting on good friday",
      "volunteering at the church food pantry saturday",
      "bible study group on wednesday night",
      "christmas eve service with the family",
    ],
  },
  {
    id: 'mental', name: 'Mental health', description: 'Therapy, mood, anxiety, sleep, the meds I take for it',
    starters: [
      "therapy session thursday at 4",
      "anxiety has been bad this week",
      "slept badly again, up at 3am",
      "picked up my sertraline refill",
      "mood has been low since the weekend",
      "my therapist wants me to try journaling",
    ],
  },
  {
    id: 'school', name: "Kids' school", description: "My kids' school: homework, teachers, pickups, events",
    starters: [
      "Paz has a math test on friday",
      "parent teacher conference next week",
      "school pickup at 3:15",
      "Kiran forgot his homework folder again",
      "volunteer for the school book fair",
      "picture day is on the 12th",
    ],
  },
  {
    id: 'business', name: 'Side business', description: 'My Etsy candle shop: orders, customers, suppliers, its taxes',
    starters: [
      "new etsy order for two lavender candles",
      "ship three candle orders tomorrow",
      "reorder soy wax from the supplier",
      "customer asked for a custom scent",
      "track shop expenses for taxes",
      "raise the price of the large candles to $24",
    ],
  },
  {
    id: 'gaming', name: 'Gaming', description: 'Video games, board games, streams, my Discord group',
    starters: [
      "discord game night on friday",
      "finally finished the witcher 3",
      "bought a new board game for the group",
      "streamed for an hour last night",
      "the switch needs a software update",
      "ranked matches with the squad after dinner",
    ],
  },
];

export const TAG_ITEMS_V2: TagItem[] = [
  // ---------------- clear: Pets ----------------
  { id: 'clear-pets-01', title: "vet appt", text: "Biscuit vet appt thurs 9:40, bring the stool sample 🤢", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-02', title: "mochi not eating", text: "mochi is off her food again, 2 days now, call the vet if shes not better by fri", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-03', title: "point defiance", text: "long walk w Biscuit at Point Defiance, he met a husky and lost his mind", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-04', title: "training wk 3", text: "Biscuit training class week 3: loose leash walking, he's hopeless lol", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-05', title: "cat tree", text: "ordered a new cat tree for Mochi, the old one is shredded", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-06', title: "calcetín", text: "Biscuit se comió un calcetín otra vez, watching him like a hawk", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-07', title: "icy day", text: "didn't walk Biscuit today, too icy, he's bouncing off the walls", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-08', title: "dental quote", text: "Mochi's dental cleaning quote from the vet is $680, getting a second opinion", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-09', title: "food switch", text: "switch Biscuit to the grain free dog food slowly, mix in 25% for a week", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-10', title: "escape", text: "Mochi got out last night 😱 found her under the neighbors deck at 2am", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-11', title: "dog park", text: "dog park was a mud pit, Biscuit needs a bath asap", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-12', title: "microchip", text: "update Mochi's microchip registration, the phone number on it is old", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-13', title: "dog sitter", text: "book the dog sitter for Biscuit over thanksgiving weekend", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-14', title: "limping", text: "Biscuit is limping on his back left leg, vet says rest for a week", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-15', title: "thyroid pills", text: "Mochi's thyroid meds are twice a day now, hiding them in churu treats 😾", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-16', title: "graduation", text: "Biscuit graduated obedience class 🎓 so proud of my boy", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-17', title: "groomer", text: "groomer for Biscuit sat 11am, full shave, he's a matted mess", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-18', title: "kibble price", text: "40lb bag of dog food is $78 now, looking for cheaper kibble", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-19', title: "nap buddies", text: "Mochi and Biscuit finally napping together on the couch, only took 2 years 🥹", tags: ['pets'], kind: 'clear' },
  { id: 'clear-pets-20', title: "insurance claim", text: "pet insurance claim for Biscuit's ear infection got approved, $212 back", tags: ['pets'], kind: 'clear' },

  // ---------------- clear: Fitness ----------------
  { id: 'clear-fitness-01', title: "ruston run", text: "ran 4 miles on Ruston Way before work, 9:40 pace", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-02', title: "6am gym", text: "gym at 6am, upper body + 20 min on the stairmaster", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-03', title: "0 for 3", text: "skipped the gym again this week, 0 for 3 😩", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-04', title: "steps", text: "only 3,200 steps today, the desk job is killing me", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-05', title: "pickleball", text: "pickleball doubles w Sofi tonight at 7, bring the good paddle", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-06', title: "pierna day", text: "fui al gym con Sofi, pierna day, no puedo caminar 😂", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-07', title: "keeper", text: "rec league soccer sunday 10am, I'm playing keeper again", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-08', title: "turkey trot", text: "Turkey Trot 5k: 29:48, first time under 30 🎉", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-09', title: "hot yoga", text: "hot yoga class at 5:30, bring 2 waters", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-10', title: "ankle", text: "rolled my ankle at pickleball, probably out for 2 weeks", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-11', title: "workout plan", text: "workout plan: mon legs, wed push, fri pull, sat long run", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-12', title: "rings closed", text: "apple watch says 14k steps and all 3 rings closed 💪", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-13', title: "bouldering", text: "bouldering at the gym w Anouk, finally sent the green v3", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-14', title: "spin", text: "spin class at the Y, the instructor was brutal", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-15', title: "shin splints", text: "didnt run today, shin splints are back", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-16', title: "trainer", text: "personal trainer is $60 a session, maybe once a month?", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-17', title: "half training", text: "half marathon training week 6, long run is 9 miles sat", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-18', title: "basketball", text: "pickup basketball at the rec center wed nights, finally back into it", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-19', title: "rest day", text: "rest day today, foam rolled and stretched for 20 min", tags: ['fitness'], kind: 'clear' },
  { id: 'clear-fitness-20', title: "mt si", text: "hiked Mt Si w Rohan, 8 miles and 3100 ft of gain, knees are toast", tags: ['fitness'], kind: 'clear' },

  // ---------------- clear: Home projects ----------------
  { id: 'clear-home-01', title: "bathroom reno", text: "bathroom reno day 4: tile is up, jerzy says the subfloor is rotted 😬", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-02', title: "fence", text: "Rohan ke papa kal aa rahe hain to help with the fence repair", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-03', title: "fall garden", text: "garden: pull the dead squash, plant garlic before the first frost", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-04', title: "wardrobe", text: "assembled the ikea wardrobe, 3 hours and one leftover screw 🙃", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-05', title: "hallway paint", text: "painted the hallway 'agreeable gray', needs a second coat", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-06', title: "roof leak", text: "roof leak over the laundry room, roofer coming wed btwn 8-12", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-07', title: "moving boxes", text: "moving boxes from U-Haul, need 20 small and 15 medium", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-08', title: "pine st", text: "our offer on the Pine St house got accepted, closing nov 14 🏡", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-09', title: "old couch", text: "sold the old couch on marketplace for $150, new sectional comes tues", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-10', title: "deck stain", text: "stain the deck before it rains, 2 gallons of the cedar tone", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-11', title: "backsplash", text: "cancelled the contractor for the kitchen, doing the backsplash ourselves", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-12', title: "veggie garden", text: "compost bin + 2 bags of soil for the veggie garden", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-13', title: "drywall", text: "patch the drywall where the doorknob hit, spackle then sand", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-14', title: "light fixture", text: "installed the new light fixture in the dining room, didn't electrocute myself", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-15', title: "hedge", text: "trimmed the laurel hedge, filled 3 yard waste bins", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-16', title: "shelves", text: "floating shelves for the office: 3 at 36in, oak, check home depot", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-17', title: "water heater", text: "water heater is making that noise agian, get it serviced or replaced?", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-18', title: "workbench", text: "building a workbench in the garage this weekend, lumber list: 10 2x4s, 2 sheets plywood", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-19', title: "kitchen window", text: "the kitchen window won't close all the way, the frame is warped", tags: ['home'], kind: 'clear' },
  { id: 'clear-home-20', title: "lawn", text: "reseed the bald patches in the lawn in sept", tags: ['home'], kind: 'clear' },

  // ---------------- clear: Faith ----------------
  { id: 'clear-faith-01', title: "sunday mass", text: "mass at 9 at st brigid's, then donuts in the hall", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-02', title: "skipped mass", text: "skipped mass this sunday, felt guilty all day", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-03', title: "misa", text: "misa a las 10 con mi abuela, then brunch at Elmer's", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-04', title: "diwali", text: "diwali puja at Rohan's parents sat, bring the diyas and sweets", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-05', title: "parish council", text: "church council meeting moved to the 19th, I'm taking minutes", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-06', title: "prayer chain", text: "prayer chain for Mrs Adeyemi's surgery, I have the 6-7am slot", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-07', title: "choir", text: "church choir practice thurs 7, were learning the new gloria for advent", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-08', title: "godparents", text: "my nephew's baptism is dec 3, we're the godparents 🙏", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-09', title: "devotional", text: "daily devotional app day 12, reading a psalm and praying every morning before work", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-10', title: "easter", text: "easter sunday mass then the egg hunt at the parish hall", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-11', title: "retreat", text: "parish retreat at the abbey in Lacey oct 20-22, $140 with meals", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-12', title: "tithe", text: "set up the monthly tithe to st brigid's church, $50", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-13', title: "sick sunday", text: "not going to church while I'm sick, streaming the mass instead", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-14', title: "tía carmen", text: "prayed for tía Carmen tonight, her surgery is tmrw at 7", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-15', title: "homily", text: "father okafor's homily at mass today was about forgiveness, needed that", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-16', title: "first communion", text: "Kiran's first communion classes start in sept, sundays after mass", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-17', title: "advent wreath", text: "lit the first advent candle at dinner, the kids fought over who got to do it", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-18', title: "church picnic", text: "church picnic at Titlow park sunday after the 10:30", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-19', title: "youth group", text: "helping with youth group fri, pizza and a talk on prayer", tags: ['faith'], kind: 'clear' },
  { id: 'clear-faith-20', title: "grace", text: "we started saying grace before dinner again, Kiran leads the prayer", tags: ['faith'], kind: 'clear' },

  // ---------------- clear: Mental health ----------------
  { id: 'clear-mental-01', title: "therapy thurs", text: "therapy thurs 4pm w Marisol, talk about the work stuff", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-02', title: "no more therapy", text: "not doing therapy anymore, insurance stopped covering it, need a plan b", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-03', title: "anxiety", text: "anxiety bad today, heart racing in the 2pm meeting for no reason", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-04', title: "insomnia", text: "4 hrs of sleep again, the insomnia is back 😞", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-05', title: "dose change", text: "sertraline going from 50mg to 75mg starting monday per dr Iyer", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-06', title: "journaling", text: "aaj bahut anxiety thi, therapist ne bola journaling try karo", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-07', title: "mood tracker", text: "mood tracker: 3/10 this morning, 6/10 after lunch w Sofi", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-08', title: "presentation", text: "had a panic attack before the presentation, the breathing exercises helped", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-09', title: "sleep plan", text: "trying melatonin + no screens after 10 to fix my sleep", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-10', title: "psychiatrist", text: "psychiatrist appt moved to oct 3, fill out the PHQ-9 form before", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-11', title: "prompt", text: "journaling prompt from therapy: what am I afraid will happen if I say no", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-12', title: "heavy week", text: "depression is heavy this week, just doing the minimum", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-13', title: "exhausted", text: "slept 10 hrs and still exhausted, bring it up in therapy", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-14', title: "brain zaps", text: "missed my zoloft yesterday, brain zaps all day, set an alarm", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-15', title: "support group", text: "anxiety support group at the library wed 6:30, going for the first time", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-16', title: "therapy homework", text: "therapy homework: write down 3 things that went ok today", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-17', title: "calm streak", text: "calm app streak day 30 🧘 meditation is actually helping the anxiety", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-18', title: "burnout", text: "burnout from work is real, talked to my therapist about taking FMLA", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-19', title: "trazodone", text: "the trazodone is helping, slept thru the night twice this week", tags: ['mental'], kind: 'clear' },
  { id: 'clear-mental-20', title: "adhd eval", text: "adhd eval w the psychologist on the 9th, finally 🙏", tags: ['mental'], kind: 'clear' },

  // ---------------- clear: Kids' school ----------------
  { id: 'clear-school-01', title: "pickup split", text: "I'm on school pickup mon and wensday, Rohan has tues thurs", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-02', title: "tarea", text: "Paz tiene tarea de math todas las noches, and the homework folder has to be signed", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-03', title: "missing work", text: "email Paz's teacher mr halvorsen about the missing assignments", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-04', title: "carnival", text: "school carnival fri 5-8, I signed up for the ring toss booth", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-05', title: "report card", text: "report cards came home, Kiran got a 'needs improvement' in reading 😕", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-06', title: "pta", text: "PTA meeting tues 6:30 in the school library, they want volunteers for the auction", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-07', title: "lunch money", text: "load $20 on Kiran's school lunch account", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-08', title: "sick day", text: "Paz stayed home sick, email her teacher for the work she missed", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-09', title: "closed monday", text: "la escuela de Kiran is closed mon for a teacher training day", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-10', title: "missed bus", text: "Kiran missed the school bus again, drove him in and was late to work", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-11', title: "no tablet", text: "Kiran didnt do his homework AGAIN, no tablet this week", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-12', title: "5th grade camp", text: "the 5th grade overnight trip to camp waskowitz is in may, $285", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-13', title: "chess club", text: "Paz made the school chess club, so proud of her 🥲", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-14', title: "recess", text: "Kiran says a kid is being mean at recess, call the school counselor", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-15', title: "supply list", text: "school supply list: 24 crayons, 4 glue sticks, 2 composition notebooks", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-16', title: "IEP meeting", text: "meeting w the principal about Paz's IEP on the 14th", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-17', title: "parade", text: "halloween parade at school fri 1:30, Kiran wants to be a toaster", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-18', title: "reading log", text: "sign Kiran's reading log every night, his teacher checks it mondays", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-19', title: "carpool", text: "carpool w the Nakamuras for school drop off starts next week", tags: ['school'], kind: 'clear' },
  { id: 'clear-school-20', title: "classroom volunteer", text: "volunteering in Kiran's classroom thurs mornings, helping with reading groups", tags: ['school'], kind: 'clear' },

  // ---------------- clear: Side business ----------------
  { id: 'clear-business-01', title: "overnight orders", text: "5 new etsy orders overnight 🎉 all lavender + fig", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-02', title: "wax price", text: "soy wax is up to $3.20/lb from the supplier, raise candle prices?", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-03', title: "velas", text: "otra orden de etsy de la señora en Tacoma, 3 velas de lavanda", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-04', title: "cracked jar", text: "customer in Duluth says her candle arrived cracked, send a replacement", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-05', title: "quarterly taxes", text: "quarterly taxes for the candle shop due sept 15, ask Luis how much", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-06', title: "craft fair", text: "applied for a booth at the Proctor holiday craft fair for the candle shop", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-07', title: "customs forms", text: "ship 6 candle orders tmrw, 2 are international so I need customs forms", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-08', title: "etsy fees", text: "etsy fees were $84 last month, ugh, look into shopify?", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-09', title: "slow week", text: "zero etsy orders this week 😭 maybe the algorithm hates me", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-10', title: "new scent", text: "testing a new scent for the shop: tobacco + vanilla, 10% fragrance load", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-11', title: "wicks", text: "wick supplier discontinued the CD-10s, need to retest with ECO wicks", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-12', title: "1-star", text: "1-star review becuase the candle 'smelled too strong', you ordered a candle??", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-13', title: "wholesale", text: "a boutique in Gig Harbor wants to stock my candles wholesale at 50% of retail", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-14', title: "labels", text: "reorder the shop labels from Sticker Mule, 500 matte", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-15', title: "expenses", text: "log candle shop expenses in the spreadsheet: jars $212, boxes $64", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-16', title: "best month", text: "best month ever for the shop, $2,340 in sales", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-17', title: "baby shower", text: "custom order for a baby shower, 30 mini candles with pink labels", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-18', title: "photos", text: "reshoot the listing photos for the candle shop in natural light", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-19', title: "sales tax", text: "register for WA sales tax for the etsy shop, Luis says I'm over the threshold", tags: ['business'], kind: 'clear' },
  { id: 'clear-business-20', title: "out of jars", text: "cancelled 2 orders, out of amber jars until the supplier restocks", tags: ['business'], kind: 'clear' },

  // ---------------- clear: Gaming ----------------
  { id: 'clear-gaming-01', title: "game night", text: "discord game night fri 9pm, we're doing lethal company", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-02', title: "valorant", text: "raat ko Dev ke saath game khela, Valorant, we lost every round 😂", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-03', title: "wingspan", text: "board game pick this week is Wingspan, Rohan beat me by 2", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-04', title: "hollow knight", text: "streamed Hollow Knight for 2 hrs, 6 viewers, one was my mom lol", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-05', title: "new zelda", text: "new zelda comes out friday, taking the day off to play 🎮", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-06', title: "no game night", text: "no game night this week, half the discord is sick", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-07', title: "bg3 done", text: "finally finished Baldur's Gate 3, 140 hours, no regrets", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-08', title: "d&d", text: "d&d campaign session tonight, pretty sure my bard is about to die", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-09', title: "steam sale", text: "steam summer sale haul: Hades 2, Celeste and Dredge for $31", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-10', title: "mario kart", text: "mario kart tournament w the kids + Rohan, I got 2nd 🏆", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-11', title: "co-op channel", text: "made a new channel on our discord for the stardew co-op", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-12', title: "diamond", text: "hit diamond in overwatch ranked after 3 months of grinding", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-13', title: "codenames", text: "game night at our place sat, Dev is bringing Codenames", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-14', title: "stick drift", text: "PS5 controller drift again, 2nd one this year", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-15', title: "affiliate", text: "made twitch affiliate, 50 followers finally 🥳", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-16', title: "island rating", text: "animal crossing island rating is finally 5 stars, took forever", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-17', title: "minis", text: "painted 4 minis for the warhammer game, the eyes are impossible", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-18', title: "balatro", text: "stayed up til 1 playing Balatro, just one more run", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-19', title: "server", text: "minecraft server for the discord group is back up, Dev fixed it", tags: ['gaming'], kind: 'clear' },
  { id: 'clear-gaming-20', title: "chess rating", text: "chess.com rating is 1150 now, playing 3 games a day", tags: ['gaming'], kind: 'clear' },

  // ---------------- subtle: one tag by meaning, the tag's obvious words absent ----------------
  { id: 'subtle-01', title: "flea stuff", text: "flea + tick drops for both of them are due on the 1st", tags: ['pets'], kind: 'subtle' },
  { id: 'subtle-02', title: "squats", text: "quads are toast from squats and lunges, 3x12 at 95lb", tags: ['fitness'], kind: 'subtle' },
  { id: 'subtle-03', title: "grout", text: "grout in the upstairs shower is cracking, get a quote from Jerzy", tags: ['home'], kind: 'subtle' },
  { id: 'subtle-04', title: "ashes", text: "ashes on my forehead at work all day, got some weird looks lol", tags: ['faith'], kind: 'subtle' },
  { id: 'subtle-05', title: "walgreens", text: "walgreens texted, the zoloft is ready", tags: ['mental'], kind: 'subtle' },
  { id: 'subtle-06', title: "spelling", text: "spelling list this week: necessary, separate, rhythm, quiz on thurs", tags: ['school'], kind: 'subtle' },
  { id: 'subtle-07', title: "reviews", text: "3 five-star reviews this week, the fig + cedar one is a hit", tags: ['business'], kind: 'subtle' },
  { id: 'subtle-08', title: "boss fight", text: "beat the elden ring boss that wrecked me all week", tags: ['gaming'], kind: 'subtle' },
  { id: 'subtle-09', title: "hairball", text: "another hairball behind the couch this morning, 3rd one this week", tags: ['pets'], kind: 'subtle' },
  { id: 'subtle-10', title: "bench PR", text: "bench PR today, 115 for 5 💪", tags: ['fitness'], kind: 'subtle' },
  { id: 'subtle-11', title: "tomatoes", text: "tomatoes finally turning red, the zucchini is out of control", tags: ['home'], kind: 'subtle' },
  { id: 'subtle-12', title: "novena", text: "abuela's novena starts tonight, 9 nights at her place at 7", tags: ['faith'], kind: 'subtle' },
  { id: 'subtle-13', title: "3am", text: "woke at 3:12 again heart pounding, lay there til 5 running every worst case", tags: ['mental'], kind: 'subtle' },
  { id: 'subtle-14', title: "field trip", text: "sign the field trip permission slip for the aquarium, $12 cash", tags: ['school'], kind: 'subtle' },
  { id: 'subtle-15', title: "supplies", text: "200 pre-tabbed cotton cores, 6 cases of amber jars and 2 fragrance oils arrive tues", tags: ['business'], kind: 'subtle' },
  { id: 'subtle-16', title: "catan", text: "catan at Dev's sat, I'm bringing the seafarers expansion", tags: ['gaming'], kind: 'subtle' },
  { id: 'subtle-17', title: "scratching", text: "she's shredding the arm of the sofa, ordering a sisal scratching post", tags: ['pets'], kind: 'subtle' },
  { id: 'subtle-18', title: "laps", text: "swam 40 laps at 6am, shoulders feel amazing", tags: ['fitness'], kind: 'subtle' },
  { id: 'subtle-19', title: "dresser", text: "sanded the old dresser, primer tmrw, thinking sage green", tags: ['home'], kind: 'subtle' },
  { id: 'subtle-20', title: "first reading", text: "father okafor asked me to do the first reading at the 10:30", tags: ['faith'], kind: 'subtle' },
  { id: 'subtle-21', title: "worksheet", text: "told Marisol about the dad stuff, she gave me a worksheet on catastrophizing", tags: ['mental'], kind: 'subtle' },
  { id: 'subtle-22', title: "oduya meeting", text: "ms oduya wants a 15 min meeting thurs, he's behind in reading", tags: ['school'], kind: 'subtle' },
  { id: 'subtle-23', title: "1099-K", text: "the 1099-K from the marketplace came, give it to Luis for my schedule C", tags: ['business'], kind: 'subtle' },
  { id: 'subtle-24', title: "raid", text: "raid at 9 est, need to farm pots and repair gear before", tags: ['gaming'], kind: 'subtle' },
  { id: 'subtle-25', title: "harness", text: "he chewed through his harness AND half a tennis ball, $38 down the drain", tags: ['pets'], kind: 'subtle' },
  { id: 'subtle-26', title: "bib pickup", text: "bib pickup fri at the convention center, race starts 7am sunday", tags: ['fitness'], kind: 'subtle' },
  { id: 'subtle-27', title: "realtor", text: "realtor says list in april if we want to be in Olympia by summer", tags: ['home'], kind: 'subtle' },
  { id: 'subtle-28', title: "no meat", text: "no meat on fridays during lent, fish tacos again 🐟", tags: ['faith'], kind: 'subtle' },
  { id: 'subtle-29', title: "gray days", text: "3rd day in a row I couldn't get out of bed, everything feels gray", tags: ['mental'], kind: 'subtle' },
  { id: 'subtle-30', title: "trifold", text: "the trifold for his volcano project is still blank and it's due monday 😬", tags: ['school'], kind: 'subtle' },
  { id: 'subtle-31', title: "wedding favors", text: "someone in Halifax wants 40 wedding favors for june, quote her $6 each?", tags: ['business'], kind: 'subtle' },
  { id: 'subtle-32', title: "stardew farm", text: "my stardew farm is profitable now, ancient fruit wine is carrying hard", tags: ['gaming'], kind: 'subtle' },
  { id: 'subtle-33', title: "boarding", text: "boarding at Happy Tails is $45 a night, book it for the Spokane weekend", tags: ['pets'], kind: 'subtle' },
  { id: 'subtle-34', title: "volleyball", text: "rec volleyball tues nights, our team is 0-4 but we're having fun", tags: ['fitness'], kind: 'subtle' },
  { id: 'subtle-35', title: "mulch", text: "mulch delivery sat morning, 3 yards, put a tarp on the driveway", tags: ['home'], kind: 'subtle' },
  { id: 'subtle-36', title: "confession", text: "confession sat 3:30 before the vigil, bring both kids", tags: ['faith'], kind: 'subtle' },
  { id: 'subtle-37', title: "costco spiral", text: "had one of my spirals in the costco parking lot, did the 4-7-8 breathing til it passed", tags: ['mental'], kind: 'subtle' },
  { id: 'subtle-38', title: "early release", text: "early release wed, both of them are out at 12:40", tags: ['school'], kind: 'subtle' },
  { id: 'subtle-39', title: "packing slips", text: "14 packing slips printed, get them to usps before 5", tags: ['business'], kind: 'subtle' },
  { id: 'subtle-40', title: "went live", text: "went live for 2 hrs, 11 viewers and someone gifted a sub", tags: ['gaming'], kind: 'subtle' },

  // ---------------- multi: single sentences carrying 2-3 tags ----------------
  { id: 'multi-01', title: "running buddy", text: "Biscuit came on my 4 mile run, he was done by mile 2 😂", tags: ['pets', 'fitness'], kind: 'multi' },
  { id: 'multi-02', title: "long run", text: "prayed the rosary on my long run this morning, weirdly calming", tags: ['faith', 'fitness'], kind: 'multi' },
  { id: 'multi-03', title: "faucet", text: "etsy sales paid for the new kitchen faucet this month", tags: ['business', 'home'], kind: 'multi' },
  { id: 'multi-04', title: "stardew nights", text: "therapist says my stardew nights are fine as long as I'm in bed by 11", tags: ['mental', 'gaming'], kind: 'multi' },
  { id: 'multi-05', title: "food drive", text: "Paz's class is doing a food drive for the st brigid's pantry and our church is matching it", tags: ['school', 'faith'], kind: 'multi' },
  { id: 'multi-06', title: "backlog", text: "anxiety through the roof bc of the candle order backlog, 37 unshipped", tags: ['mental', 'business'], kind: 'multi' },
  { id: 'multi-07', title: "show and tell", text: "Kiran wants to bring Mochi to show and tell, his teacher said photos only", tags: ['pets', 'school'], kind: 'multi' },
  { id: 'multi-08', title: "worm project", text: "built raised beds w Kiran for his school science project on worms", tags: ['home', 'school'], kind: 'multi' },
  { id: 'multi-09', title: "game night moved", text: "discord game night got moved bc of the ash wednesday service", tags: ['gaming', 'faith'], kind: 'multi' },
  { id: 'multi-10', title: "mulch workout", text: "hauled 40 bags of mulch for the garden, counting that as my workout 💪", tags: ['home', 'fitness'], kind: 'multi' },
  { id: 'multi-11', title: "vet bill", text: "Mochi's $410 vet bill is coming out of the etsy account this month 🙃", tags: ['pets', 'business'], kind: 'multi' },
  { id: 'multi-12', title: "good day", text: "yoga + therapy on the same day = best I've slept in months", tags: ['fitness', 'mental'], kind: 'multi' },
  { id: 'multi-13', title: "potluck raffle", text: "church potluck sat, donating 3 candles from my shop for the raffle", tags: ['faith', 'business'], kind: 'multi' },
  { id: 'multi-14', title: "school nights", text: "Kiran's teacher says he's falling asleep in class, no more late minecraft w me on school nights", tags: ['school', 'gaming'], kind: 'multi' },
  { id: 'multi-15', title: "tired", text: "the new lexapro dose makes me so tired I bailed on pickleball again", tags: ['mental', 'fitness'], kind: 'multi' },
  { id: 'multi-16', title: "youth group catan", text: "played catan w the youth group after mass, father O is ruthless", tags: ['gaming', 'faith'], kind: 'multi' },
  { id: 'multi-17', title: "tulips", text: "Biscuit dug up all the tulip bulbs, the garden is a crime scene", tags: ['pets', 'home'], kind: 'multi' },
  { id: 'multi-18', title: "low days", text: "my therapist suggested praying more and walking Biscuit every day for the low days", tags: ['mental', 'faith', 'pets'], kind: 'multi' },
  { id: 'multi-19', title: "school play", text: "up til 2 on baldur's gate, now anxious and wrecked for Paz's school play", tags: ['gaming', 'mental', 'school'], kind: 'multi' },
  { id: 'multi-20', title: "candle studio", text: "turning the garage into a candle studio, contractor starts monday", tags: ['home', 'business'], kind: 'multi' },

  // ---------------- multi: 2-3 sentence notes, labels per sentence ----------------
  {
    id: 'multi-21', title: "saturday", kind: 'multi', tags: ['pets', 'fitness'],
    text: "vet at 9 for Biscuit's ear. pickleball at 11 w Sofi. laundry after that.",
    sentences: [
      { text: "vet at 9 for Biscuit's ear.", tags: ['pets'] },
      { text: "pickleball at 11 w Sofi.", tags: ['fitness'] },
      { text: "laundry after that.", tags: [] },
    ],
  },
  {
    id: 'multi-22', title: "sunday plan", kind: 'multi', tags: ['faith', 'school'],
    text: "mass at 8, lighting a candle for grandpa. Paz's book report is due monday so we start it after lunch.",
    sentences: [
      { text: "mass at 8, lighting a candle for grandpa.", tags: ['faith'] },
      { text: "Paz's book report is due monday so we start it after lunch.", tags: ['school'] },
    ],
  },
  {
    id: 'multi-23', title: "rough week", kind: 'multi', tags: ['mental', 'gaming'],
    text: "therapy got moved to thursday again. stardew with the discord crew friday night should be fun.",
    sentences: [
      { text: "therapy got moved to thursday again.", tags: ['mental'] },
      { text: "stardew with the discord crew friday night should be fun.", tags: ['gaming'] },
    ],
  },
  {
    id: 'multi-24', title: "to do", kind: 'multi', tags: ['business', 'home'],
    text: "restock the cedar candles for the shop. Rohan finally fixed the porch step. call the dentist about my crown.",
    sentences: [
      { text: "restock the cedar candles for the shop.", tags: ['business'] },
      { text: "Rohan finally fixed the porch step.", tags: ['home'] },
      { text: "call the dentist about my crown.", tags: [] },
    ],
  },
  {
    id: 'multi-25', title: "long day", kind: 'multi', tags: ['fitness', 'mental'],
    text: "ran 5 miles at lunch. the claims backlog at work is insane. anxiety has been creeping up all afternoon.",
    sentences: [
      { text: "ran 5 miles at lunch.", tags: ['fitness'] },
      { text: "the claims backlog at work is insane.", tags: [] },
      { text: "anxiety has been creeping up all afternoon.", tags: ['mental'] },
    ],
  },
  {
    id: 'multi-26', title: "weekend", kind: 'multi', tags: ['fitness', 'gaming'],
    text: "Kiran has a birthday party at 2. I'm squeezing in a run while he's there. game night at Dev's at 8!",
    sentences: [
      { text: "Kiran has a birthday party at 2.", tags: [] },
      { text: "I'm squeezing in a run while he's there.", tags: ['fitness'] },
      { text: "game night at Dev's at 8!", tags: ['gaming'] },
    ],
  },
  {
    id: 'multi-27', title: "checkup + orders", kind: 'multi', tags: ['pets', 'business'],
    text: "Mochi's checkup went fine, 11 lbs. shipped 9 etsy orders on the way home.",
    sentences: [
      { text: "Mochi's checkup went fine, 11 lbs.", tags: ['pets'] },
      { text: "shipped 9 etsy orders on the way home.", tags: ['business'] },
    ],
  },
  {
    id: 'multi-28', title: "good friday", kind: 'multi', tags: ['faith', 'fitness'],
    text: "no meat and one meal today for good friday. skipping my run since I'll have zero energy.",
    sentences: [
      { text: "no meat and one meal today for good friday.", tags: ['faith'] },
      { text: "skipping my run since I'll have zero energy.", tags: ['fitness'] },
    ],
  },
  {
    id: 'multi-29', title: "quiz night", kind: 'multi', tags: ['school', 'pets'],
    text: "Paz has a fractions quiz tomorrow. we studied at the table while Biscuit begged for pizza crust.",
    sentences: [
      { text: "Paz has a fractions quiz tomorrow.", tags: ['school'] },
      { text: "we studied at the table while Biscuit begged for pizza crust.", tags: ['school', 'pets'] },
    ],
  },
  {
    id: 'multi-30', title: "check in", kind: 'multi', tags: ['mental', 'home'],
    text: "slept maybe 4 hours last night. the new dresser is still in the box in the hall. tacos for dinner.",
    sentences: [
      { text: "slept maybe 4 hours last night.", tags: ['mental'] },
      { text: "the new dresser is still in the box in the hall.", tags: ['home'] },
      { text: "tacos for dinner.", tags: [] },
    ],
  },
  {
    id: 'multi-31', title: "tonight", kind: 'multi', tags: ['gaming', 'faith'],
    text: "our discord group is doing co-op hades tonight. I'll hop on after I pray the rosary with my mom.",
    sentences: [
      { text: "our discord group is doing co-op hades tonight.", tags: ['gaming'] },
      { text: "I'll hop on after I pray the rosary with my mom.", tags: ['faith', 'gaming'] },
    ],
  },
  {
    id: 'multi-32', title: "auction", kind: 'multi', tags: ['school', 'business'],
    text: "the pta asked if my candle shop could donate to the school auction. also need to reorder jars before the holiday rush.",
    sentences: [
      { text: "the pta asked if my candle shop could donate to the school auction.", tags: ['school', 'business'] },
      { text: "also need to reorder jars before the holiday rush.", tags: ['business'] },
    ],
  },
  {
    id: 'multi-33', title: "tuesday", kind: 'multi', tags: ['mental', 'school', 'fitness'],
    text: "therapy at 4. Rohan is doing school pickup today. no gym today.",
    sentences: [
      { text: "therapy at 4.", tags: ['mental'] },
      { text: "Rohan is doing school pickup today.", tags: ['school'] },
      { text: "no gym today.", tags: ['fitness'] },
    ],
  },
  {
    id: 'multi-34', title: "garden day", kind: 'multi', tags: ['home', 'pets'],
    text: "planted garlic and tulip bulbs out back. Mochi supervised from the window the whole time.",
    sentences: [
      { text: "planted garlic and tulip bulbs out back.", tags: ['home'] },
      { text: "Mochi supervised from the window the whole time.", tags: ['pets'] },
    ],
  },
  {
    id: 'multi-35', title: "discord customer", kind: 'multi', tags: ['gaming', 'business'],
    text: "a guy from my discord group ordered 4 candles for his mom. shipping them tomorrow with a free sample.",
    sentences: [
      { text: "a guy from my discord group ordered 4 candles for his mom.", tags: ['gaming', 'business'] },
      { text: "shipping them tomorrow with a free sample.", tags: ['business'] },
    ],
  },
  {
    id: 'multi-36', title: "tax stress", kind: 'multi', tags: ['mental', 'business'],
    text: "couldn't sleep, mind racing about the shop's tax bill. Luis says the shop owes $1,900 for q3.",
    sentences: [
      { text: "couldn't sleep, mind racing about the shop's tax bill.", tags: ['mental', 'business'] },
      { text: "Luis says the shop owes $1,900 for q3.", tags: ['business'] },
    ],
  },
  {
    id: 'multi-37', title: "market day", kind: 'multi', tags: ['business', 'fitness'],
    text: "sold 20 candles at the farmers market booth. then pickleball til dark with Sofi.",
    sentences: [
      { text: "sold 20 candles at the farmers market booth.", tags: ['business'] },
      { text: "then pickleball til dark with Sofi.", tags: ['fitness'] },
    ],
  },
  {
    id: 'multi-38', title: "misc", kind: 'multi', tags: ['pets', 'faith'],
    text: "Biscuit's rabies tag expired. pay the car insurance. prayer group moved to thursday.",
    sentences: [
      { text: "Biscuit's rabies tag expired.", tags: ['pets'] },
      { text: "pay the car insurance.", tags: [] },
      { text: "prayer group moved to thursday.", tags: ['faith'] },
    ],
  },
  {
    id: 'multi-39', title: "friday", kind: 'multi', tags: ['pets', 'gaming'],
    text: "worked from home all day. Mochi slept on my keyboard all afternoon. raid with the guild at 9.",
    sentences: [
      { text: "worked from home all day.", tags: [] },
      { text: "Mochi slept on my keyboard all afternoon.", tags: ['pets'] },
      { text: "raid with the guild at 9.", tags: ['gaming'] },
    ],
  },
  {
    id: 'multi-40', title: "sunday recap", kind: 'multi', tags: ['faith', 'gaming', 'home'],
    text: "skipped mass because of the migraine. played zelda on the couch most of the day. Rohan finished the bathroom tile!",
    sentences: [
      { text: "skipped mass because of the migraine.", tags: ['faith'] },
      { text: "played zelda on the couch most of the day.", tags: ['gaming'] },
      { text: "Rohan finished the bathroom tile!", tags: ['home'] },
    ],
  },

  // ---------------- distractor: none of the eight (day job, chores, errands, physical health) ----------------
  { id: 'distractor-001', title: "aetna denials", text: "aetna denials up 12% this month, flag it for Gretchen", tags: [], kind: 'distractor' },
  { id: 'distractor-002', title: "coding audit", text: "coding audit results for the 99214s due fri", tags: [], kind: 'distractor' },
  { id: 'distractor-003', title: "epic downtime", text: "epic downtime sat 2-4am, print the charge reports before", tags: [], kind: 'distractor' },
  { id: 'distractor-004', title: "prior auths", text: "prior auth backlog is at 212, ask about OT approval", tags: [], kind: 'distractor' },
  { id: 'distractor-005', title: "remits", text: "remit files from Premera didn't post again, open a ticket w IT", tags: [], kind: 'distractor' },
  { id: 'distractor-006', title: "1:1", text: "1:1 w Gretchen moved to 3pm, bring the aging report", tags: [], kind: 'distractor' },
  { id: 'distractor-007', title: "new hire", text: "shadowing plan for the new hire, she starts monday", tags: [], kind: 'distractor' },
  { id: 'distractor-008', title: "molina", text: "on hold w Molina for 47 min to fix one claim", tags: [], kind: 'distractor' },
  { id: 'distractor-009', title: "charity care", text: "charity care applications need a second signature now", tags: [], kind: 'distractor' },
  { id: 'distractor-010', title: "rev cycle", text: "revenue cycle meeting thurs, they want A/R under 45 days", tags: [], kind: 'distractor' },
  { id: 'distractor-011', title: "modifier 25", text: "ask Dmitri if modifier 25 applies to the urgent care visits", tags: [], kind: 'distractor' },
  { id: 'distractor-012', title: "pto", text: "put in PTO for nov 22-24 before the portal locks", tags: [], kind: 'distractor' },
  { id: 'distractor-013', title: "timesheet", text: "correct my timesheet, clocked out wrong on tues", tags: [], kind: 'distractor' },
  { id: 'distractor-014', title: "badge", text: "badge stopped working at the parking garage, security desk is on 2", tags: [], kind: 'distractor' },
  { id: 'distractor-015', title: "write-offs", text: "small balance write-off threshold is going to $9.99", tags: [], kind: 'distractor' },
  { id: 'distractor-016', title: "compliance", text: "reply to the compliance email about the HIPAA attestation by fri", tags: [], kind: 'distractor' },
  { id: 'distractor-017', title: "rejections", text: "clearinghouse rejected 30 claims for a missing NPI, rebill tommorow", tags: [], kind: 'distractor' },
  { id: 'distractor-018', title: "overtime", text: "OT this saturday 7-1, time and a half", tags: [], kind: 'distractor' },
  { id: 'distractor-019', title: "chair request", text: "ergonomic chair request for my desk at work got approved", tags: [], kind: 'distractor' },
  { id: 'distractor-020', title: "new shift", text: "switching to the 7-3:30 shift in january", tags: [], kind: 'distractor' },
  { id: 'distractor-021', title: "farewell lunch", text: "team lunch for Priyanka's last day, collecting $15 each", tags: [], kind: 'distractor' },
  { id: 'distractor-022', title: "portal password", text: "UHC portal password expires in 3 days, reset it", tags: [], kind: 'distractor' },
  { id: 'distractor-023', title: "laundry", text: "laundry: towels and all the bedsheets", tags: [], kind: 'distractor' },
  { id: 'distractor-024', title: "dishes", text: "dishes piling up, unload the dishwasher tonight", tags: [], kind: 'distractor' },
  { id: 'distractor-025', title: "vacuum", text: "vacuum upstairs + change the sheets", tags: [], kind: 'distractor' },
  { id: 'distractor-026', title: "groceries", text: "groceries: eggs, cilantro, tortillas, oat milk, limes, rice", tags: [], kind: 'distractor' },
  { id: 'distractor-027', title: "fridge", text: "clean out the fridge, something in there is alive 🤢", tags: [], kind: 'distractor' },
  { id: 'distractor-028', title: "bins", text: "recycling goes out tues night, yard waste every other week", tags: [], kind: 'distractor' },
  { id: 'distractor-029', title: "costco list", text: "costco: paper towels, coffee, the big olive oil", tags: [], kind: 'distractor' },
  { id: 'distractor-030', title: "meal prep", text: "meal prep sunday: chicken thighs, rice, roasted broccoli", tags: [], kind: 'distractor' },
  { id: 'distractor-031', title: "scrub", text: "scrub the tub and the kids' bathroom sink", tags: [], kind: 'distractor' },
  { id: 'distractor-032', title: "ironing", text: "iron Rohan's shirt for the wedding sat", tags: [], kind: 'distractor' },
  { id: 'distractor-033', title: "dry cleaning", text: "drop off the dry cleaning on the way to work", tags: [], kind: 'distractor' },
  { id: 'distractor-034', title: "trader joe's", text: "trader joe's for snacks and flowers", tags: [], kind: 'distractor' },
  { id: 'distractor-035', title: "dmv", text: "dmv appt thurs 10:15, bring the old plates", tags: [], kind: 'distractor' },
  { id: 'distractor-036', title: "oil change", text: "oil change is 800 miles overdue, jiffy lube sat", tags: [], kind: 'distractor' },
  { id: 'distractor-037', title: "return", text: "return the amazon package, the blender came broken", tags: [], kind: 'distractor' },
  { id: 'distractor-038', title: "card", text: "mail tía Lupe's birthday card by wed", tags: [], kind: 'distractor' },
  { id: 'distractor-039', title: "car key", text: "spare car key from the dealer is $180??", tags: [], kind: 'distractor' },
  { id: 'distractor-040', title: "passport", text: "renew Kiran's passport before march, he needs new photos", tags: [], kind: 'distractor' },
  { id: 'distractor-041', title: "car wash", text: "car wash, the seagulls got it bad", tags: [], kind: 'distractor' },
  { id: 'distractor-042', title: "library", text: "return the library books, 2 are overdue", tags: [], kind: 'distractor' },
  { id: 'distractor-043', title: "dentist", text: "dentist tues 8am, the crown is loose", tags: [], kind: 'distractor' },
  { id: 'distractor-044', title: "flu shot", text: "flu shot at walgreens, no appt needed 💉", tags: [], kind: 'distractor' },
  { id: 'distractor-045', title: "labs", text: "labs came back fine exept vitamin D is low", tags: [], kind: 'distractor' },
  { id: 'distractor-046', title: "ankle", text: "sprained my ankle stepping off the curb at work, ice + ibuprofen", tags: [], kind: 'distractor' },
  { id: 'distractor-047', title: "allergies", text: "allergies are wrecking me, zyrtec isn't cutting it", tags: [], kind: 'distractor' },
  { id: 'distractor-048', title: "eye exam", text: "eye exam fri, my prescription changed again", tags: [], kind: 'distractor' },
  { id: 'distractor-049', title: "checkup", text: "Kiran's 7 year checkup, 2 shots, bring stickers", tags: [], kind: 'distractor' },
  { id: 'distractor-050', title: "urgent care", text: "urgent care copay was $75 for a sinus infection, great", tags: [], kind: 'distractor' },

  // ---------------- distractor: none of the eight (health, money, shopping, weather, news, thoughts, messages) ----------------
  { id: 'distractor-051', title: "mammogram", text: "schedule the mammogram, the reminder letter came", tags: [], kind: 'distractor' },
  { id: 'distractor-052', title: "back pain", text: "lower back is killing me from the office chair, get a lumbar pillow", tags: [], kind: 'distractor' },
  { id: 'distractor-053', title: "paz cold", text: "Paz has a cold, humidifier in her room tonight", tags: [], kind: 'distractor' },
  { id: 'distractor-054', title: "rent", text: "rent goes up to $2,150 in jan, ugh", tags: [], kind: 'distractor' },
  { id: 'distractor-055', title: "paycheck", text: "paycheck hit, move $300 to savings", tags: [], kind: 'distractor' },
  { id: 'distractor-056', title: "chase", text: "chase card due the 18th, pay in full", tags: [], kind: 'distractor' },
  { id: 'distractor-057', title: "car insurance", text: "car insurance went up $40 a month, get a quote from progressive", tags: [], kind: 'distractor' },
  { id: 'distractor-058', title: "401k", text: "bump my 401k to 8% at open enrollment", tags: [], kind: 'distractor' },
  { id: 'distractor-059', title: "venmo", text: "venmo Sofia $23 for brunch", tags: [], kind: 'distractor' },
  { id: 'distractor-060', title: "budget", text: "budget check: $340 left for groceries this month", tags: [], kind: 'distractor' },
  { id: 'distractor-061', title: "la luz", text: "mañana hay que pagar la luz, $140 this month ugh", tags: [], kind: 'distractor' },
  { id: 'distractor-062', title: "raise", text: "ask Gretchen about a raise at my review", tags: [], kind: 'distractor' },
  { id: 'distractor-063', title: "t-mobile", text: "t-mobile overcharged me $30 again, call them", tags: [], kind: 'distractor' },
  { id: 'distractor-064', title: "paz shoes", text: "Paz needs new shoes, she's a size 3 now", tags: [], kind: 'distractor' },
  { id: 'distractor-065', title: "rohan gift", text: "birthday gift for Rohan: the good headphones or a rain jacket?", tags: [], kind: 'distractor' },
  { id: 'distractor-066', title: "target", text: "target: shampoo, printer ink, birthday card for Anouk", tags: [], kind: 'distractor' },
  { id: 'distractor-067', title: "coat", text: "winter coat for me, the zipper on the old one is shot", tags: [], kind: 'distractor' },
  { id: 'distractor-068', title: "phone case", text: "need a new phone case, the corner cracked", tags: [], kind: 'distractor' },
  { id: 'distractor-069', title: "jeans", text: "nordstrom rack has my jeans in stock again", tags: [], kind: 'distractor' },
  { id: 'distractor-070', title: "sunglasses", text: "cheap sunglasses from the drugstore bc I lost mine again 🙄", tags: [], kind: 'distractor' },
  { id: 'distractor-071', title: "wine", text: "pick up wine for dinner at the Oyelarans sat", tags: [], kind: 'distractor' },
  { id: 'distractor-072', title: "rain", text: "atmospheric river this weekend, 3 inches of rain 🌧️", tags: [], kind: 'distractor' },
  { id: 'distractor-073', title: "smoke", text: "wildfire smoke, AQI 180, keep the windows shut", tags: [], kind: 'distractor' },
  { id: 'distractor-074', title: "pass", text: "snow in the pass, chains required for the Spokane drive", tags: [], kind: 'distractor' },
  { id: 'distractor-075', title: "heat", text: "102 in Yakima today, glad we're not there", tags: [], kind: 'distractor' },
  { id: 'distractor-076', title: "outage", text: "windstorm knocked the power out for 3 hrs", tags: [], kind: 'distractor' },
  { id: 'distractor-077', title: "ferry", text: "ferry fares going up 5% in october", tags: [], kind: 'distractor' },
  { id: 'distractor-078', title: "bridge", text: "Narrows bridge closure this weekend, take the long way", tags: [], kind: 'distractor' },
  { id: 'distractor-079', title: "ballots", text: "ballots due nov 4, read up on the levy", tags: [], kind: 'distractor' },
  { id: 'distractor-080', title: "recall", text: "recall on our air fryer model, check the serial number", tags: [], kind: 'distractor' },
  { id: 'distractor-081', title: "earthquake", text: "that earthquake in Chile was scary, Anouk's cousin is ok", tags: [], kind: 'distractor' },
  { id: 'distractor-082', title: "password", text: "why do I always forget my apple id password", tags: [], kind: 'distractor' },
  { id: 'distractor-083', title: "story idea", text: "idea for a short story: a lighthouse keeper who can't swim", tags: [], kind: 'distractor' },
  { id: 'distractor-084', title: "sushi", text: "what was that sushi place in Bellevue w the conveyor belt", tags: [], kind: 'distractor' },
  { id: 'distractor-085', title: "earworm", text: "that song from the car ad is stuck in my head", tags: [], kind: 'distractor' },
  { id: 'distractor-086', title: "podcast", text: "podcast rec from Anouk: the one about the 1978 bank robbery", tags: [], kind: 'distractor' },
  { id: 'distractor-087', title: "book", text: "finished the new Ishiguro on the bus, so good", tags: [], kind: 'distractor' },
  { id: 'distractor-088', title: "cilantro", text: "note to self: stop buying cilantro, it always dies in the fridge", tags: [], kind: 'distractor' },
  { id: 'distractor-089', title: "tv", text: "start the new season of the bear tonight 📺", tags: [], kind: 'distractor' },
  { id: 'distractor-090', title: "rohan bday", text: "Rohan's birthday is 3 weeks out, plan something low key", tags: [], kind: 'distractor' },
  { id: 'distractor-091', title: "neighbors", text: "the neighbors already put up halloween stuff in september lol", tags: [], kind: 'distractor' },
  { id: 'distractor-092', title: "sofia bday", text: "tell Sofia happy birthday, she's 40 😅", tags: [], kind: 'distractor' },
  { id: 'distractor-093', title: "brunch", text: "text Anouk back about brunch sunday, 11 at Elmer's?", tags: [], kind: 'distractor' },
  { id: 'distractor-094', title: "thanksgiving", text: "reply to tía Lupe about thanksgiving, we're hosting this year", tags: [], kind: 'distractor' },
  { id: 'distractor-095', title: "guest room", text: "Rohan ki mummy saturday ko aa rahi hai, guest room ready karna hai", tags: [], kind: 'distractor' },
  { id: 'distractor-096', title: "dev job", text: "tell Dev congrats on the new job 🎉", tags: [], kind: 'distractor' },
  { id: 'distractor-097', title: "recipe", text: "ask Priyanka for her lasagna recipe", tags: [], kind: 'distractor' },
  { id: 'distractor-098', title: "mom", text: "call mom back, she left 3 voicemails about the cruise", tags: [], kind: 'distractor' },
  { id: 'distractor-099', title: "reunion", text: "reply to the cousins group chat about the reunion in Boise", tags: [], kind: 'distractor' },
  { id: 'distractor-100', title: "sofi", text: "dile a Sofi que el sábado no puedo, sorry!!", tags: [], kind: 'distractor' },

  // ---------------- trap: a tag's vocabulary without belonging (labeled with what truly applies) ----------------
  { id: 'trap-01', title: "pet peeve", text: "pet peeve: people who reply-all to the whole department", tags: [], kind: 'trap' },
  { id: 'trap-02', title: "parking hack", text: "Dmitri is gaming the system w the parking validations lol", tags: [], kind: 'trap' },
  { id: 'trap-03', title: "mortgage debate", text: "there's a whole school of thought that you should never pay off a mortgage early", tags: [], kind: 'trap' },
  { id: 'trap-04', title: "home screen", text: "moved the banking app to my home screen so I stop forgetting it", tags: [], kind: 'trap' },
  { id: 'trap-05', title: "new manager", text: "tengo fe que el manager nuevo will be better, faith in the process 🙏", tags: [], kind: 'trap' },
  { id: 'trap-06', title: "tip math", text: "did the mental math on the tip, 20% of 86 is 17.20", tags: [], kind: 'trap' },
  { id: 'trap-07', title: "bootcamp bug", text: "fitness function in my python bootcamp homework keeps returning nan", tags: [], kind: 'trap' },
  { id: 'trap-08', title: "boise trip", text: "business trip to Boise for the billing conference, hotel is booked", tags: [], kind: 'trap' },
  { id: 'trap-09', title: "new hire training", text: "the vet on our team (army, 12 yrs) is running the new hire training", tags: [], kind: 'trap' },
  { id: 'trap-10', title: "on-call", text: "working out the december on-call schedule, nobody wants the 24th", tags: [], kind: 'trap' },
  { id: 'trap-11', title: "home stretch", text: "home stretch on the denial backlog, 40 left", tags: [], kind: 'trap' },
  { id: 'trap-12', title: "double shift", text: "dog tired after the double shift", tags: [], kind: 'trap' },
  { id: 'trap-13', title: "dinner", text: "church's chicken for dinner, no judgment", tags: [], kind: 'trap' },
  { id: 'trap-14', title: "open enrollment", text: "mass email from HR about open enrollment, read it before the 15th", tags: [], kind: 'trap' },
  { id: 'trap-15', title: "physical", text: "fasting blood glucose was 94 at my physical, doc is happy", tags: [], kind: 'trap' },
  { id: 'trap-16', title: "laptop", text: "laptop sleep mode keeps killing my downloads", tags: [], kind: 'trap' },
  { id: 'trap-17', title: "retail therapy", text: "retail therapy at nordstrom rack after that meeting, oops", tags: [], kind: 'trap' },
  { id: 'trap-18', title: "settlement", text: "class action settlement email about my old phone, $18 lol", tags: [], kind: 'trap' },
  { id: 'trap-19', title: "spanish class", text: "my spanish class at the community college, homework is 20 min of duolingo a night", tags: [], kind: 'trap' },
  { id: 'trap-20', title: "work discord", text: "the coders made a discord for shift swaps, muted it already", tags: [], kind: 'trap' },
  { id: 'trap-21', title: "cafeteria", text: "the garden salad at the hospital cafeteria is a crime", tags: [], kind: 'trap' },
  { id: 'trap-22', title: "sleepover", text: "Paz has a sleepover at the Nakamuras fri, pickup sat at 10", tags: [], kind: 'trap' },
  { id: 'trap-23', title: "costco pickup", text: "costco pickup order is ready at 5, grab it on the way", tags: [], kind: 'trap' },
  { id: 'trap-24', title: "mantis", text: "praying mantis on the tomato plants, leaving it there to eat the aphids", tags: ['home'], kind: 'trap' },
  { id: 'trap-25', title: "sectional", text: "sales tax on the new sectional was brutal, $190", tags: ['home'], kind: 'trap' },
  { id: 'trap-26', title: "class hamster", text: "Paz's class hamster is staying with us over spring break, she's so excited", tags: ['school'], kind: 'trap' },
  { id: 'trap-27', title: "donut place", text: "the mochi donut place on 6th ave closed 😭", tags: [], kind: 'trap' },
  { id: 'trap-28', title: "diner", text: "biscuits and gravy at the diner w tía Lupe, 10/10", tags: [], kind: 'trap' },
  { id: 'trap-29', title: "class party", text: "bring mochi ice cream for Kiran's class party fri", tags: ['school'], kind: 'trap' },
  { id: 'trap-30', title: "bake sale", text: "made 3 dozen biscuits for the church bake sale", tags: ['faith'], kind: 'trap' },
  { id: 'trap-31', title: "seahawks", text: "watched the seahawks game at Dev's, we lost again 😤", tags: [], kind: 'trap' },
  { id: 'trap-32', title: "soccer", text: "Kiran's soccer game sat 9am at Wapato park, snacks are on us", tags: [], kind: 'trap' },
  { id: 'trap-33', title: "therapy dog", text: "the hospital therapy dog visited billing today, his name is Bruno", tags: [], kind: 'trap' },
  { id: 'trap-34', title: "bday present", text: "ordered Paz's birthday present on etsy, a custom name necklace", tags: [], kind: 'trap' },
  { id: 'trap-35', title: "refund", text: "tax refund came in, $640, straight to the credit card", tags: [], kind: 'trap' },
  { id: 'trap-36', title: "sofia's move", text: "Sofia's moving sat, I said I'd help carry boxes 8 to noon", tags: [], kind: 'trap' },
  { id: 'trap-37', title: "wedding venue", text: "the wedding is at an old church turned brewery in Ruston", tags: [], kind: 'trap' },
  { id: 'trap-38', title: "new dentist", text: "need to shop around for a new dentist, mine retired", tags: [], kind: 'trap' },
  { id: 'trap-39', title: "audit prep", text: "game plan for the audit next week: pull 50 random claims", tags: [], kind: 'trap' },
  { id: 'trap-40', title: "netflix", text: "netflix marathon tonight, no plans, no guilt", tags: [], kind: 'trap' },
];

const EXPECTED_TAG_IDS = ['pets', 'fitness', 'home', 'faith', 'mental', 'school', 'business', 'gaming'] as const;

const EXPECTED_KIND_COUNTS: Record<TagItem['kind'], number> = { clear: 160, subtle: 40, multi: 40, distractor: 100, trap: 40 };

const ID_PATTERNS: Record<TagItem['kind'], RegExp> = {
  clear: /^clear-(pets|fitness|home|faith|mental|school|business|gaming)-\d{2}$/,
  subtle: /^subtle-\d{2}$/,
  multi: /^multi-\d{2}$/,
  distractor: /^distractor-\d{3}$/,
  trap: /^trap-\d{2}$/,
};

/** Structural check of the set. Returns one message per problem; an empty array means valid. */
export function validateTagsV2(): string[] {
  const errors: string[] = [];
  // case- and whitespace-insensitive; trailing . ! ? ignored so "x." and "X" count as the same text
  const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '').trim();
  const boundary = /[.!?]\s/; // a sentence end followed by more text
  const valid = new Set<string>(EXPECTED_TAG_IDS);

  // ---- tags ----
  if (USER_TAGS_V2.length !== 8) errors.push(`expected 8 tags, found ${USER_TAGS_V2.length}`);
  const gotIds = USER_TAGS_V2.map((t) => t.id).join(',');
  if (gotIds !== EXPECTED_TAG_IDS.join(',')) errors.push(`tag ids must be ${EXPECTED_TAG_IDS.join(',')}, found ${gotIds}`);

  const seen = new Map<string, string>();
  const claim = (text: string, where: string): void => {
    const key = norm(text);
    const first = seen.get(key);
    if (first !== undefined) errors.push(`duplicate text: ${where} repeats ${first}`);
    else seen.set(key, where);
  };
  const starterKeys = new Set<string>();
  for (const tag of USER_TAGS_V2) {
    if (tag.name.trim() === '') errors.push(`tag ${tag.id}: empty name`);
    if (tag.description.trim() === '') errors.push(`tag ${tag.id}: empty description`);
    if (tag.starters.length !== 6) errors.push(`tag ${tag.id}: expected 6 starters, found ${tag.starters.length}`);
    tag.starters.forEach((s, i) => {
      if (s.trim() === '') {
        errors.push(`tag ${tag.id}: starter ${i + 1} is empty`);
        return;
      }
      starterKeys.add(norm(s));
      claim(s, `starter ${tag.id}#${i + 1}`);
    });
  }

  // ---- items ----
  if (TAG_ITEMS_V2.length !== 380) errors.push(`expected 380 items, found ${TAG_ITEMS_V2.length}`);
  const kindCounts: Record<string, number> = {};
  const clearPerTag: Record<string, number> = {};
  const subtlePerTag: Record<string, number> = {};
  let withSentences = 0;
  const ids = new Set<string>();

  for (const item of TAG_ITEMS_V2) {
    const at = item.id;
    if (ids.has(item.id)) errors.push(`duplicate id ${item.id}`);
    ids.add(item.id);
    if (!Object.prototype.hasOwnProperty.call(EXPECTED_KIND_COUNTS, item.kind)) {
      errors.push(`${at}: unknown kind ${String(item.kind)}`);
      continue;
    }
    kindCounts[item.kind] = (kindCounts[item.kind] ?? 0) + 1;
    if (!ID_PATTERNS[item.kind].test(item.id)) errors.push(`${at}: id does not fit kind '${item.kind}'`);

    const words = item.title.trim().split(/\s+/).filter((w) => w !== '');
    if (words.length < 1 || words.length > 4) errors.push(`${at}: title must be 1-4 words, found ${words.length}`);
    if (item.text.trim() === '') errors.push(`${at}: empty text`);
    if (item.text !== item.text.trim() || /\s{2,}/.test(item.text)) errors.push(`${at}: stray whitespace in text`);
    claim(item.text, at);

    for (const t of item.tags) if (!valid.has(t)) errors.push(`${at}: unknown tag '${t}'`);
    if (new Set(item.tags).size !== item.tags.length) errors.push(`${at}: repeated tag`);
    const n = item.tags.length;
    switch (item.kind) {
      case 'clear': {
        if (n !== 1) errors.push(`${at}: clear needs exactly 1 tag, found ${n}`);
        const m = /^clear-([a-z]+)-\d{2}$/.exec(item.id);
        if (m !== null && n === 1 && item.tags[0] !== m[1]) errors.push(`${at}: id names '${m[1]}' but tag is '${item.tags[0]}'`);
        if (n === 1) clearPerTag[item.tags[0]] = (clearPerTag[item.tags[0]] ?? 0) + 1;
        break;
      }
      case 'subtle':
        if (n !== 1) errors.push(`${at}: subtle needs exactly 1 tag, found ${n}`);
        else subtlePerTag[item.tags[0]] = (subtlePerTag[item.tags[0]] ?? 0) + 1;
        break;
      case 'multi':
        if (n < 2 || n > 3) errors.push(`${at}: multi needs 2 or 3 tags, found ${n}`);
        break;
      case 'distractor':
        if (n !== 0) errors.push(`${at}: distractor must carry no tag, found ${n}`);
        break;
      case 'trap':
        if (n > 3) errors.push(`${at}: trap carries ${n} tags, at most 3`);
        break;
    }

    if (item.sentences !== undefined) {
      if (item.kind === 'multi') withSentences++;
      else errors.push(`${at}: only multi items may carry sentences`);
      const ss = item.sentences;
      if (ss.length < 2 || ss.length > 3) errors.push(`${at}: needs 2 or 3 sentences, found ${ss.length}`);
      if (ss.map((s) => s.text).join(' ') !== item.text) errors.push(`${at}: text is not the sentences joined by single spaces`);
      const union = new Set<string>();
      ss.forEach((s, i) => {
        const w = `${at} sentence ${i + 1}`;
        if (s.text.trim() === '') errors.push(`${w}: empty`);
        if (s.text !== s.text.trim()) errors.push(`${w}: leading or trailing whitespace`);
        if (!/[.!?]$/.test(s.text)) errors.push(`${w}: must end with '.', '!' or '?'`);
        if (boundary.test(s.text)) errors.push(`${w}: holds more than one sentence`);
        if (starterKeys.has(norm(s.text))) errors.push(`${w}: duplicates a starter`);
        for (const t of s.tags) {
          if (!valid.has(t)) errors.push(`${w}: unknown tag '${t}'`);
          union.add(t);
        }
        if (new Set(s.tags).size !== s.tags.length) errors.push(`${w}: repeated tag`);
      });
      const own = new Set(item.tags);
      const same = union.size === own.size && [...union].every((t) => own.has(t));
      if (!same) errors.push(`${at}: tags [${item.tags.join(',')}] are not the union of sentence tags [${[...union].join(',')}]`);
    } else if (boundary.test(item.text)) {
      errors.push(`${at}: text holds more than one sentence but has no sentences array`);
    }
  }

  for (const k of Object.keys(EXPECTED_KIND_COUNTS) as Array<TagItem['kind']>) {
    const got = kindCounts[k] ?? 0;
    if (got !== EXPECTED_KIND_COUNTS[k]) errors.push(`kind ${k}: expected ${EXPECTED_KIND_COUNTS[k]}, found ${got}`);
  }
  for (const t of EXPECTED_TAG_IDS) {
    if ((clearPerTag[t] ?? 0) !== 20) errors.push(`clear items for ${t}: expected 20, found ${clearPerTag[t] ?? 0}`);
    if ((subtlePerTag[t] ?? 0) !== 5) errors.push(`subtle items for ${t}: expected 5, found ${subtlePerTag[t] ?? 0}`);
  }
  if (withSentences !== 20) errors.push(`multi items with sentences: expected 20, found ${withSentences}`);
  return errors;
}
