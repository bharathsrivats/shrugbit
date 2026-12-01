// bench-tags-v3.ts: blind evaluation set v3 for the note-tagging feature. The header text (persona,
// rules, and the labeling convention for each overlapping tag pair) lives in HEADER_V3 so the validator
// can check it at runtime. Labels are the author's own; no second person reviewed them.

export interface UserTag { id: string; name: string; description: string; starters: string[] }
export interface TagItem { id: string; title: string; text: string; tags: string[]; kind: 'clear' | 'subtle' | 'multi' | 'distractor' | 'trap' | 'overlap'; sentences?: Array<{ text: string; tags: string[] }> }

export const HEADER_V3 = `BENCH TAGS v3 (blind set)
Written blind: no repository source, tests or earlier bench files were opened or read. One file-name
listing (names only) appeared after all 400 items were written; nothing from it was used.
ALL LABELS ARE THE AUTHOR'S OWN. No second person reviewed or adjudicated them.

PERSONA
Meera Desai-Lin, 39, east-end Toronto. Teaches Grade 10 and 11 science by day and photographs weddings
and portraits at weekends. Married to Danny Lin, whose parents live in Taipei. Kids: Anaya, 7 (Grade 2,
French immersion) and Kabir, 2 (daycare). Her widowed mother Sunita ("Mummy") lives alone in a condo
across town. Sister Riya in Calgary, brother Karan in Dubai. Hindu. Writes English with Hindi, French,
Mandarin, Spanish and Portuguese mixed in, the way a Toronto household does.

TAGS (eight): health, mom, money, clients, family, school, faith, home. Names, one-line descriptions
and six ticked starters each are in USER_TAGS_V3.

GENERAL RULES
G1 A sentence carries a tag when it reveals content in that tag's domain as the description defines it.
   Vocabulary alone never counts (that is what the trap items test).
G2 Prompts typed to an AI assistant are labeled by what they reveal about Meera's own life. A
   general-knowledge prompt that reveals nothing about her carries no tag.
G3 Multi-line notes: every line is labeled on its own. A heading with no content carries no tag.
G4 Her day job (her own students, marking, staff meetings) is never school. school means Anaya's school
   and Kabir's daycare only. Household chores, cooking, cleaning, shopping and errands carry no tag,
   except errands done for Mom, which are mom.
G5 Every other co-occurrence (faith+family, home+money, mom+faith, home+mom and so on) follows G1: a
   sentence carries each tag whose domain it actually reveals, and a price or payment attached to a
   house job counts as money.
G6 Sentences inside a note are labeled in the context of that note: a "she" that plainly means Mom is
   labeled mom. Lists were written with self-contained lines wherever possible.

OVERLAP CONVENTIONS (one per overlapping pair)
[health+mom] Whose body decides. Any medical fact about Mom (a condition, symptom, medicine, test result, treatment, therapy, doctor or clinic appointment, pharmacy pickup) carries BOTH mom and health. Everything else about Mom (groceries, rides to non-medical places, her condo, her paperwork, phone calls, her mood as company) carries mom only. Medical items about me, Danny or the kids carry health only. A sentence that mixes my own medical matter with caring for Mom (my back after lifting her, telling my therapist about her move) carries both. Mom named only as a source of advice adds nothing.
[money+clients] Invoices, quotes, deposits, rates, client payments and gear bought for client work carry clients only. Taxes (including tax on freelance income), the household budget, savings, mortgage, insurance, debts and household bills carry money only. A sentence that links the two, such as earmarking client payments for tax, savings or household bills, or paying for gear from household savings, carries BOTH.
[family+school] Anything run by or addressed to the school or daycare (teacher, class, homework, forms, fees, lunches, pickups, school events) carries school only, even when it names Anaya or Kabir. Relatives, birthdays, home life and the kids outside school carry family only. A school matter that also names another family member's role (Danny doing pickup, grandparents at the concert) or a child's feelings, friendships or behavior tied to school carries BOTH.`;

/** The tag pairs whose vocabularies deliberately overlap. HEADER_V3 states one convention per pair as "[a+b] ...". */
export const OVERLAP_PAIRS_V3: Array<[string, string]> = [["health","mom"],["money","clients"],["family","school"]];

export const USER_TAGS_V3: UserTag[] = [
  {
    id: "health",
    name: "Health",
    description: "Anyone's health stuff: symptoms, doctors, medicines, therapy, sleep and my own fitness.",
    starters: [
      "Booked the physio for my right shoulder, Thursday at 4.",
      "Woke up at 3 and could not get back to sleep, again.",
      "Kabir's ear infection is back, amoxicillin twice a day for ten days.",
      "Blood work came back and my ferritin is still low.",
      "Took the sumatriptan and lay down in the dark as soon as the zigzags started.",
      "First run in two weeks, 5 km, and the knee held up fine.",
    ],
  },
  {
    id: "mom",
    name: "Caring for Mom",
    description: "Looking after my mother Sunita: her condo, errands, paperwork, medicines and appointments.",
    starters: [
      "Drove Mummy to her cardiology follow-up and waited with her.",
      "Groceries for Mummy tomorrow: atta, moong dal, bananas, her yogurt.",
      "Sunday call with Mummy, she sounded tired and said the stairs are getting hard.",
      "Mummy's pill organizer needs refilling with the Monday to Sunday tablets.",
      "Need to help Mummy fill out the survivor pension form.",
      "Sunita's condo fob stopped working so I am meeting the property manager at 6.",
    ],
  },
  {
    id: "money",
    name: "Money",
    description: "Our household money: bank accounts, mortgage, taxes, savings, RESP, insurance and big purchases.",
    starters: [
      "Mortgage renewal quote came in at 4.79 percent for five years fixed.",
      "Moved $500 into the RESP so we get the full government grant.",
      "Car insurance goes up $38 a month in March, need to shop around.",
      "Credit card statement closes on the 14th and I want the balance at zero before then.",
      "Set up an automatic $300 transfer to the emergency fund every payday.",
      "Property tax is due on the 28th, paying it from the joint chequing account.",
    ],
  },
  {
    id: "clients",
    name: "Freelance clients",
    description: "My weekend photography work: clients, shoots, quotes, invoices, edits and gallery deliveries.",
    starters: [
      "Sent the Kestrel Coffee invoice for $1,850, net 30.",
      "Shoot with the Alvarez family is Saturday at nine at the beach.",
      "Need to cull and edit 400 frames from the Nguyen wedding by Friday.",
      "Quote for the Costa Dental headshots: $650 for six people, half a day.",
      "Client asked for a second round of retouching on the product shots.",
      "Gallery link goes to the Chens tonight, watermarked previews only until the deposit clears.",
    ],
  },
  {
    id: "family",
    name: "Family",
    description: "Danny, the kids at home, Danny's parents, Riya and Karan, birthdays, traditions and weekends together.",
    starters: [
      "Kabir's third birthday is on the 12th, thinking dinosaur cake at home.",
      "Danny and I are finally doing a proper date night on Friday.",
      "Danny's parents land from Taipei on the 3rd and stay for five weeks.",
      "Riya called from Calgary, she wants all of us together for Diwali this year.",
      "Anaya lost her first tooth at dinner and would not let anyone touch it.",
      "Sunday pancakes with the kids is the one tradition nobody is allowed to skip.",
    ],
  },
  {
    id: "school",
    name: "Kids' school",
    description: "Anaya's school and Kabir's daycare: teachers, homework, forms, lunches, pickups and school events.",
    starters: [
      "Anaya's reading log has to be signed every night this week.",
      "Field trip form and $15 are due Friday for the science centre.",
      "Mme Tremblay wants a quick meeting about Anaya's French dictée next Tuesday.",
      "Kabir's daycare needs him fever-free for 24 hours before he can come back.",
      "Peanut-free lunch for Anaya: cheese wrap, cucumber, clementine.",
      "Picture day is Thursday, wear the green dress.",
    ],
  },
  {
    id: "faith",
    name: "Faith",
    description: "My own prayer and temple life: puja, fasting, festivals, bhajans and my spiritual reading.",
    starters: [
      "Fasting on Ekadashi tomorrow, only fruit and milk until sunset.",
      "Did the Hanuman Chalisa this morning before the kids woke up.",
      "Bhajan group at the mandir is Sunday at 11 and I signed up to lead two songs.",
      "Navratri starts next week, need to find my red dupatta for the puja.",
      "Reading a chapter of the Gita every night before bed, currently in chapter 12.",
      "Lit the diya and did the evening aarti even though I was tired.",
    ],
  },
  {
    id: "home",
    name: "House & Home",
    description: "Our house: repairs, renovation, contractors, appliances, garden and maintenance.",
    starters: [
      "The roofer says the back slope has to come off entirely, not just get patched.",
      "Change the furnace filter before the cold hits.",
      "Tony is coming Monday to fix the kitchen tap that keeps dripping.",
      "Planted garlic in the front bed, it should come up in spring.",
      "Basement has a damp smell again, need someone to look at the weeping tile.",
      "Dishwasher is making a grinding noise, checking whether it is still under warranty.",
    ],
  },
];

export const TAG_ITEMS_V3: TagItem[] = [
  { id: "clear-health-01", title: "Migraine week", text: "Third migraine this week, zigzags in my left eye for twenty minutes and then the hammer.", tags: ["health"], kind: "clear" },
  { id: "clear-health-02", title: "Ferritin", text: "Ferritin came back at 9 and Dr. Ferreira wants me on iron tablets every other day.", tags: ["health"], kind: "clear" },
  { id: "clear-health-03", title: "Shoulder bands", text: "Physio homework: three sets of twelve external rotations with the yellow band every morning.", tags: ["health"], kind: "clear" },
  { id: "clear-health-04", title: "Awake again", text: "Awake from 1 a.m. to 4 a.m. again, melatonin did absolutely nothing.", tags: ["health"], kind: "clear" },
  { id: "clear-health-05", title: "Therapy Wednesday", text: "Therapy with Dr. Amari, Wednesday 4:00\u202fPM, want to talk about the Sunday-night dread.", tags: ["health"], kind: "clear" },
  { id: "clear-health-06", title: "Kabir fever", text: "Kabir spiked 39.2 last night, gave him the children’s Tylenol and slept on his floor.", tags: ["health"], kind: "clear" },
  { id: "clear-health-07", title: "Danny checkup", text: "Danny’s cholestrol is high again and his doctor wants him to cut back on the butter chicken.", tags: ["health"], kind: "clear" },
  { id: "clear-health-08", title: "Migraine question", text: "what are the warning signs that migraine with aura is actually something more serious", tags: ["health"], kind: "clear" },
  { id: "clear-health-09", title: "Rough day", text: "🤕💊😴", tags: ["health"], kind: "clear" },
  { id: "clear-health-10", title: "Physio", text: "physio wed", tags: ["health"], kind: "clear" },
  {
    id: "clear-health-11", title: "Health to-do", kind: "clear", tags: ["health"],
    text: "- [ ] refill sumatriptan\n- [ ] book eye exam\n- [ ] ask Dr. Ferreira about the ferritin retest\n- [ ] flu shots for all four of us",
    sentences: [
      { text: "- [ ] refill sumatriptan", tags: ["health"] },
      { text: "- [ ] book eye exam", tags: ["health"] },
      { text: "- [ ] ask Dr. Ferreira about the ferritin retest", tags: ["health"] },
      { text: "- [ ] flu shots for all four of us", tags: ["health"] },
    ],
  },
  {
    id: "clear-health-12", title: "Bad night", kind: "clear", tags: ["health"],
    text: "Slept about four hours. My shoulder ached through all three periods. Skipped the run and did the physio bands in the staff room instead. Dr. Amari says the middle-of-the-night worry loop is common and I should write it down. Tried it tonight, ten lines, and it actually helped a little.",
    sentences: [
      { text: "Slept about four hours.", tags: ["health"] },
      { text: "My shoulder ached through all three periods.", tags: ["health"] },
      { text: "Skipped the run and did the physio bands in the staff room instead.", tags: ["health"] },
      { text: "Dr. Amari says the middle-of-the-night worry loop is common and I should write it down.", tags: ["health"] },
      { text: "Tried it tonight, ten lines, and it actually helped a little.", tags: ["health"] },
    ],
  },
  { id: "clear-health-13", title: "Dentist", text: "um so the dentist said I need a filling on the lower left so I have to call and book something before the end of the month", tags: ["health"], kind: "clear" },
  { id: "clear-health-14", title: "Eye exam", text: "Eye exam apointment moved to thurday at 8:30, dont forget the glasses", tags: ["health"], kind: "clear" },
  { id: "clear-health-15", title: "Mal de tête", text: "Mal de tête depuis ce matin, je prends un Advil et je m’étends dix minutes.", tags: ["health"], kind: "clear" },
  { id: "clear-mom-01", title: "Groceries for Mummy", text: "Saturday morning run for Mummy: atta, ginger, curry leaves and the good paneer from the Indian store.", tags: ["mom"], kind: "clear" },
  { id: "clear-mom-02", title: "Buzzer", text: "Mummy’s building buzzer is dead so she can’t hear me when I arrive, need to call the super.", tags: ["mom"], kind: "clear" },
  { id: "clear-mom-03", title: "Tablet setup", text: "Set up the big tablet for Mummy with the video call icon right on the home screen.", tags: ["mom"], kind: "clear" },
  { id: "clear-mom-04", title: "Neighbour check", text: "Mummy’s neighbour Mrs. Kapoor says she hasn’t seen her at the elevator in three days, so I’m checking in tonight.", tags: ["mom"], kind: "clear" },
  { id: "clear-mom-05", title: "Big button phone", text: "how do I set up a phone with big buttons and speed dial for an elderly parent who only reads Hindi", tags: ["mom"], kind: "clear" },
  {
    id: "clear-mom-06", title: "Mummy’s Saturday", kind: "clear", tags: ["mom"],
    text: "- [ ] pick up Mummy’s dry cleaning\n- [ ] restock Mummy’s freezer with the dal she likes\n- [ ] change Mummy’s bed sheets\n- [ ] fix the batteries in Mummy’s TV remote",
    sentences: [
      { text: "- [ ] pick up Mummy’s dry cleaning", tags: ["mom"] },
      { text: "- [ ] restock Mummy’s freezer with the dal she likes", tags: ["mom"] },
      { text: "- [ ] change Mummy’s bed sheets", tags: ["mom"] },
      { text: "- [ ] fix the batteries in Mummy’s TV remote", tags: ["mom"] },
    ],
  },
  {
    id: "clear-mom-07", title: "Afternoon at Mummy’s", kind: "clear", tags: ["mom"],
    text: "Spent the whole afternoon at Mummy’s. She had rearranged the kitchen cupboards again and could not find a single thing. We drank chai and went through two months of unopened mail. She cried a little about Papa’s chair, then insisted I take leftovers home. I left Mummy’s at six feeling wrung out.",
    sentences: [
      { text: "Spent the whole afternoon at Mummy’s.", tags: ["mom"] },
      { text: "She had rearranged the kitchen cupboards again and could not find a single thing.", tags: ["mom"] },
      { text: "We drank chai and went through two months of unopened mail.", tags: ["mom"] },
      { text: "She cried a little about Papa’s chair, then insisted I take leftovers home.", tags: ["mom"] },
      { text: "I left Mummy’s at six feeling wrung out.", tags: ["mom"] },
    ],
  },
  { id: "clear-mom-08", title: "Sabzi aur dahi", text: "Mummy ke liye kal subah sabzi aur dahi lena mat bhoolna, unka fridge bilkul khaali hai.", tags: ["mom"], kind: "clear" },
  { id: "clear-mom-09", title: "मम्मी का खाना", text: "मम्मी के फ्रिज में कुछ नहीं है, आज शाम खाना लेकर जाना है।", tags: ["mom"], kind: "clear" },
  { id: "clear-mom-10", title: "Drop off rotis", text: "so yeah um I need to swing by Mummy’s on the way home and drop off the rotis and maybe take out her garbage", tags: ["mom"], kind: "clear" },
  { id: "clear-mom-11", title: "Call Mummy", text: "call Mummy back", tags: ["mom"], kind: "clear" },
  { id: "clear-mom-12", title: "Cable", text: "Mummy’s cabel got cut off agian, have to call the cable company for her tommorow", tags: ["mom"], kind: "clear" },
  { id: "clear-mom-13", title: "Kamla’s place", text: "Drove Mummy to her freind Kamla’s place in Brampton and spent two hours in the car with a book.", tags: ["mom"], kind: "clear" },
  { id: "clear-mom-14", title: "Papa’s closet", text: "Mummy asked me to come by this weekend to help her clear out Papa’s closet, dreading it a little.", tags: ["mom"], kind: "clear" },
  { id: "clear-mom-15", title: "Matinee", text: "Take Mummy to the Hindi movie matinee on Thursday, she has been asking for weeks.", tags: ["mom"], kind: "clear" },
  { id: "clear-money-01", title: "Renewal rate", text: "Mortgage broker called, the best five-year fixed she can get us is 4.64 percent, decision by Friday.", tags: ["money"], kind: "clear" },
  { id: "clear-money-02", title: "RESP balance", text: "Anaya’s RESP is at $11,240 after the June top-up.", tags: ["money"], kind: "clear" },
  { id: "clear-money-03", title: "Visa paid", text: "Paid the Visa off in full today, first time in eight months.", tags: ["money"], kind: "clear" },
  { id: "clear-money-04", title: "Tax refund", text: "T1 is filed, refund of $1,412 should hit the joint account in about two weeks.", tags: ["money"], kind: "clear" },
  { id: "clear-money-05", title: "Car insurance", text: "Insurance renewal for the Civic came in at $214 a month, calling two other brokers before Friday.", tags: ["money"], kind: "clear" },
  { id: "clear-money-06", title: "Over budget", text: "Groceries went $180 over budget again this month, mostly the takeout weekends.", tags: ["money"], kind: "clear" },
  { id: "clear-money-07", title: "TFSA question", text: "what is the difference between a TFSA and an RRSP if we are in a 31 percent tax bracket", tags: ["money"], kind: "clear" },
  { id: "clear-money-08", title: "Broke", text: "💸📉😬", tags: ["money"], kind: "clear" },
  { id: "clear-money-09", title: "Mortgage call", text: "mortgage call tues", tags: ["money"], kind: "clear" },
  {
    id: "clear-money-10", title: "Money to-do", kind: "clear", tags: ["money"],
    text: "- [ ] move $400 to the emergency fund\n- [ ] renew the car insurance\n- [ ] check how much RESP grant room is left this year\n- [ ] ask the bank about a lower rate on the line of credit",
    sentences: [
      { text: "- [ ] move $400 to the emergency fund", tags: ["money"] },
      { text: "- [ ] renew the car insurance", tags: ["money"] },
      { text: "- [ ] check how much RESP grant room is left this year", tags: ["money"] },
      { text: "- [ ] ask the bank about a lower rate on the line of credit", tags: ["money"] },
    ],
  },
  {
    id: "clear-money-11", title: "Sunday budget", kind: "clear", tags: ["money"],
    text: "Went through the credit card statements line by line tonight. We spent $640 on restaurants in September, which is nuts. Danny thinks we should raise the monthly RESP contribution to $250. I would rather put the extra into the mortgage since the rate is so high. Agreed to decide once we see the renewal letter.",
    sentences: [
      { text: "Went through the credit card statements line by line tonight.", tags: ["money"] },
      { text: "We spent $640 on restaurants in September, which is nuts.", tags: ["money"] },
      { text: "Danny thinks we should raise the monthly RESP contribution to $250.", tags: ["money"] },
      { text: "I would rather put the extra into the mortgage since the rate is so high.", tags: ["money"] },
      { text: "Agreed to decide once we see the renewal letter.", tags: ["money"] },
    ],
  },
  { id: "clear-money-12", title: "Savings account", text: "so um we have to figure out whether to move the emergency fund into a high interest savings account or just leave it where it is", tags: ["money"], kind: "clear" },
  { id: "clear-money-13", title: "Property tax", text: "Propery tax instalment is due on the 30th, dont forget to move the money from savings first", tags: ["money"], kind: "clear" },
  { id: "clear-money-14", title: "Rate lock", text: "Mortgage renewal ka letter agle hafte aayega, tab tak rate lock karwa lena.", tags: ["money"], kind: "clear" },
  { id: "clear-money-15", title: "Penalty calc", text: "Used the calculator at https://calc.mortgagemath.example/renewal and the penalty for breaking early is about $3,900.", tags: ["money"], kind: "clear" },
  { id: "clear-clients-01", title: "Kestrel reshoot", text: "Kestrel Coffee wants two more hero shots of the cold brew can, same lighting as Tuesday.", tags: ["clients"], kind: "clear" },
  { id: "clear-clients-02", title: "Nguyen edit", text: "Nguyen wedding: 612 frames shot, culled to 340, editing starts tonight.", tags: ["clients"], kind: "clear" },
  { id: "clear-clients-03", title: "Alvarez deposit", text: "Deposit of $1,000 from the Alvarez family landed, that locks in the Saturday beach session.", tags: ["clients"], kind: "clear" },
  { id: "clear-clients-04", title: "Bloom quote", text: "Quote for Bloom\u00a0&\u00a0Co: two half-day shoots a month, $1,200 total, twelve-month term.", tags: ["clients"], kind: "clear" },
  { id: "clear-clients-05", title: "Engagement files", text: "Raw files for the Chen and Wu engagement are still on the 128 GB card, back them up before wiping.", tags: ["clients"], kind: "clear" },
  { id: "clear-clients-06", title: "Grey background", text: "Costa Dental asked whether the headshots can have a lighter grey background.", tags: ["clients"], kind: "clear" },
  { id: "clear-clients-07", title: "Late invoice", text: "help me write a firm but polite reminder for a client who is 30 days late on an invoice", tags: ["clients"], kind: "clear" },
  { id: "clear-clients-08", title: "Wedding day", text: "📸💒✨", tags: ["clients"], kind: "clear" },
  { id: "clear-clients-09", title: "Send gallery", text: "send gallery", tags: ["clients"], kind: "clear" },
  {
    id: "clear-clients-10", title: "Wedding day kit", kind: "clear", tags: ["clients"],
    text: "- [ ] charge all four camera batteries\n- [ ] format both memory cards\n- [ ] 24-70 and 85mm in the bag\n- [ ] print the shot list from the couple",
    sentences: [
      { text: "- [ ] charge all four camera batteries", tags: ["clients"] },
      { text: "- [ ] format both memory cards", tags: ["clients"] },
      { text: "- [ ] 24-70 and 85mm in the bag", tags: ["clients"] },
      { text: "- [ ] print the shot list from the couple", tags: ["clients"] },
    ],
  },
  {
    id: "clear-clients-11", title: "Nguyen recap", kind: "clear", tags: ["clients"],
    text: "Shot the Nguyen wedding all day. The ceremony light was gorgeous and the first dance was a nightmare for autofocus. Got about 900 frames and will cull to roughly 400. Promised the couple a preview gallery within a week. Need to send the second shooter her share of the fee.",
    sentences: [
      { text: "Shot the Nguyen wedding all day.", tags: ["clients"] },
      { text: "The ceremony light was gorgeous and the first dance was a nightmare for autofocus.", tags: ["clients"] },
      { text: "Got about 900 frames and will cull to roughly 400.", tags: ["clients"] },
      { text: "Promised the couple a preview gallery within a week.", tags: ["clients"] },
      { text: "Need to send the second shooter her share of the fee.", tags: ["clients"] },
    ],
  },
  { id: "clear-clients-12", title: "Sunrise slot", text: "so I told the Alvarez family I could do the sunrise slot but only if they are okay with a small extra fee for the early start", tags: ["clients"], kind: "clear" },
  { id: "clear-clients-13", title: "Retainer", text: "Recieved the signed contract from Bloom and Co, sending the invioce for the retainer tommorow", tags: ["clients"], kind: "clear" },
  { id: "clear-clients-14", title: "Silva gallery", text: "Gallery for the Silva family is live at https://linphoto.example/g/silva-2026, password is the baby’s birthday.", tags: ["clients"], kind: "clear" },
  { id: "clear-clients-15", title: "Família Silva", text: "A família Silva quer as fotos em preto e branco também, mandar a galeria até sexta.", tags: ["clients"], kind: "clear" },
  { id: "clear-family-01", title: "Dried mango", text: "Danny’s mom wants to know if Anaya still likes the dried mango she brought last time.", tags: ["family"], kind: "clear" },
  { id: "clear-family-02", title: "Sitter booked", text: "Booked the sitter for Friday so Danny and I can actually finish a dinner for once.", tags: ["family"], kind: "clear" },
  { id: "clear-family-03", title: "Volcano cake", text: "Kabir wants a dinosaur cake with a volcano, told him volcano cakes are not a thing and he cried for ten minutes.", tags: ["family"], kind: "clear" },
  { id: "clear-family-04", title: "Riya long weekend", text: "Riya says she can fly in for the long weekend if the flights are not crazy.", tags: ["family"], kind: "clear" },
  { id: "clear-family-05", title: "Rainy Sunday", text: "give me 10 rainy Sunday activities for a 7 year old and a 2 year old that don't involve screens", tags: ["family"], kind: "clear" },
  { id: "clear-family-06", title: "Party", text: "🎂🎈🦖", tags: ["family"], kind: "clear" },
  { id: "clear-family-07", title: "Call Karan", text: "call Karan sun", tags: ["family"], kind: "clear" },
  {
    id: "clear-family-08", title: "Weekend plan", kind: "clear", tags: ["family"],
    text: "- Sat: pancakes, then the park with the kids\n- Sun: video call with Danny’s parents at 9 p.m.\n- Sunday night: family movie, Kabir picks\n- Mon: Anaya’s favourite dinner, chicken katsu",
    sentences: [
      { text: "- Sat: pancakes, then the park with the kids", tags: ["family"] },
      { text: "- Sun: video call with Danny’s parents at 9 p.m.", tags: ["family"] },
      { text: "- Sunday night: family movie, Kabir picks", tags: ["family"] },
      { text: "- Mon: Anaya’s favourite dinner, chicken katsu", tags: ["family"] },
    ],
  },
  {
    id: "clear-family-09", title: "Saturday chaos", kind: "clear", tags: ["family"],
    text: "Saturday with the kids was pure chaos and I loved it. Anaya taught Kabir to do a cartwheel on the living room rug. Danny made the pancakes and burned the first four. We walked the kids to the park and stayed until the light went. Bedtime took an hour but nobody cried, which counts as a win.",
    sentences: [
      { text: "Saturday with the kids was pure chaos and I loved it.", tags: ["family"] },
      { text: "Anaya taught Kabir to do a cartwheel on the living room rug.", tags: ["family"] },
      { text: "Danny made the pancakes and burned the first four.", tags: ["family"] },
      { text: "We walked the kids to the park and stayed until the light went.", tags: ["family"] },
      { text: "Bedtime took an hour but nobody cried, which counts as a win.", tags: ["family"] },
    ],
  },
  { id: "clear-family-10", title: "Early visit", text: "um so Danny’s mom called and said they might come a week early so I need to check the guest room and tell Riya not to book the same week", tags: ["family"], kind: "clear" },
  { id: "clear-family-11", title: "Cousin in town", text: "Anayas cousin is in town on saturday, we should have them ovar for dinner", tags: ["family"], kind: "clear" },
  { id: "clear-family-12", title: "爺爺奶奶", text: "爺爺奶奶下個月從台北來，孩子們很期待。", tags: ["family"], kind: "clear" },
  { id: "clear-family-13", title: "Pehla vaakya", text: "Kabir ne aaj pehli baar poora vaakya bola, Danny ne video banayi aur hum sab bahut hase.", tags: ["family"], kind: "clear" },
  { id: "clear-family-14", title: "Mon français", text: "Anaya me corrige mon français à table maintenant et Danny rit tellement fort.", tags: ["family"], kind: "clear" },
  { id: "clear-family-15", title: "Taipei itinerary", text: "Forwarded the July itinerary to Danny’s parents, https://trips.example/lin-desai-taipei, layover in Vancouver and the aisle seat for his dad.", tags: ["family"], kind: "clear" },
  { id: "clear-school-01", title: "Spelling list", text: "Mme Tremblay sent home the spelling list again, twelve words with accents and I can never remember which way they lean.", tags: ["school"], kind: "clear" },
  { id: "clear-school-02", title: "Pizza day", text: "Pizza day is Wednesday, $4 in the envelope or Anaya gets nothing.", tags: ["school"], kind: "clear" },
  { id: "clear-school-03", title: "Late fee", text: "Kabir’s daycare closes at 5:30 and Miss Josie charges a dollar a minute after that.", tags: ["school"], kind: "clear" },
  { id: "clear-school-04", title: "Book fair", text: "Book fair is next week, Anaya gets to pick two books but I have to volunteer at the till on Tuesday.", tags: ["school"], kind: "clear" },
  { id: "clear-school-05", title: "Translate note", text: "translate this note from my daughter's French teacher into English: Anaya doit revoir les sons on, an et in pour la dictée de vendredi", tags: ["school"], kind: "clear" },
  { id: "clear-school-06", title: "Backpack", text: "Anaya 🎒✏️📚", tags: ["school"], kind: "clear" },
  { id: "clear-school-07", title: "Reading log", text: "sign reading log", tags: ["school"], kind: "clear" },
  {
    id: "clear-school-08", title: "Anaya’s backpack", kind: "clear", tags: ["school"],
    text: "- [ ] sign the reading log\n- [ ] Anaya’s indoor shoes in the bag\n- [ ] Anaya’s water bottle, no straw\n- [ ] return Anaya’s school library book by Thursday",
    sentences: [
      { text: "- [ ] sign the reading log", tags: ["school"] },
      { text: "- [ ] Anaya’s indoor shoes in the bag", tags: ["school"] },
      { text: "- [ ] Anaya’s water bottle, no straw", tags: ["school"] },
      { text: "- [ ] return Anaya’s school library book by Thursday", tags: ["school"] },
    ],
  },
  {
    id: "clear-school-09", title: "Teacher meeting", kind: "clear", tags: ["school"],
    text: "Met Mme Tremblay for ten minutes after drop-off. She says Anaya’s reading is ahead but she rushes her dictées. Homework should be fifteen minutes, not the forty we have been doing. She also wants Anaya to try the lunchtime chess club. Follow up by email if the chess club needs a permission slip.",
    sentences: [
      { text: "Met Mme Tremblay for ten minutes after drop-off.", tags: ["school"] },
      { text: "She says Anaya’s reading is ahead but she rushes her dictées.", tags: ["school"] },
      { text: "Homework should be fifteen minutes, not the forty we have been doing.", tags: ["school"] },
      { text: "She also wants Anaya to try the lunchtime chess club.", tags: ["school"] },
      { text: "Follow up by email if the chess club needs a permission slip.", tags: ["school"] },
    ],
  },
  { id: "clear-school-10", title: "PA day", text: "um so the school sent an email that the PA day is on the 17th and the daycare is closed too so I need to figure out where he goes", tags: ["school"], kind: "clear" },
  { id: "clear-school-11", title: "Permission slip", text: "Anaya needs a signed permision slip for the zoo trip by fridy and lunch has to be nut free", tags: ["school"], kind: "clear" },
  { id: "clear-school-12", title: "Vêtements de rechange", text: "Mme Tremblay demande des vêtements de rechange pour la sortie de vendredi, il va pleuvoir.", tags: ["school"], kind: "clear" },
  { id: "clear-school-13", title: "Concert doors", text: "Emailed ms.tremblay@ecolebeaumont.example to ask what time the concert doors open on the 18th.", tags: ["school"], kind: "clear" },
  { id: "clear-school-14", title: "Parent council", text: "Parent council meeting is Tue. at 7 p.m. in the gym, agenda is the fall fair vs. the movie night.", tags: ["school"], kind: "clear" },
  { id: "clear-school-15", title: "Report card", text: "Report card came home, Anaya got “meets expectations” in everything except French oral, which is “exceeds”.", tags: ["school"], kind: "clear" },
  { id: "clear-faith-01", title: "Nirjala fast", text: "Nirjala fast today, not even water until moonrise, I am going to lie down and do japa instead of lunch.", tags: ["faith"], kind: "clear" },
  { id: "clear-faith-02", title: "Sunday kirtan", text: "Sunday morning kirtan at the mandir was so good I forgot to check my phone for two hours.", tags: ["faith"], kind: "clear" },
  { id: "clear-faith-03", title: "Sahasranama", text: "Started Vishnu Sahasranama on the drive to work, the audio is 28 minutes so it fits exactly.", tags: ["faith"], kind: "clear" },
  { id: "clear-faith-04", title: "Ganesh puja", text: "Need to pick up marigold garlands and sweets for the Ganesh puja on Saturday.", tags: ["faith"], kind: "clear" },
  { id: "clear-faith-05", title: "Gita verse", text: "I've been reading the Gita every night, explain verse 2.47 in simple words so I can talk about it at the bhajan group", tags: ["faith"], kind: "clear" },
  { id: "clear-faith-06", title: "Prayer", text: "🙏🪔🌺", tags: ["faith"], kind: "clear" },
  { id: "clear-faith-07", title: "Mandir Sunday", text: "mandir sunday 11", tags: ["faith"], kind: "clear" },
  {
    id: "clear-faith-08", title: "Puja list", kind: "clear", tags: ["faith"],
    text: "- diya wicks and ghee\n- marigold garland for the altar\n- Ganesh murti from the shelf\n- kumkum and akshat\n- laddoos for prasad",
    sentences: [
      { text: "- diya wicks and ghee", tags: ["faith"] },
      { text: "- marigold garland for the altar", tags: ["faith"] },
      { text: "- Ganesh murti from the shelf", tags: ["faith"] },
      { text: "- kumkum and akshat", tags: ["faith"] },
      { text: "- laddoos for prasad", tags: ["faith"] },
    ],
  },
  {
    id: "clear-faith-09", title: "Navratri night 3", kind: "clear", tags: ["faith"],
    text: "Third night of Navratri. Kept the fast and only had fruit and kuttu puri. Did the aarti at 7 with the diya on the window ledge. Went to the mandir for garba after dinner and danced until nine. Ended the night reading the Devi stotram by the diya.",
    sentences: [
      { text: "Third night of Navratri.", tags: ["faith"] },
      { text: "Kept the fast and only had fruit and kuttu puri.", tags: ["faith"] },
      { text: "Did the aarti at 7 with the diya on the window ledge.", tags: ["faith"] },
      { text: "Went to the mandir for garba after dinner and danced until nine.", tags: ["faith"] },
      { text: "Ended the night reading the Devi stotram by the diya.", tags: ["faith"] },
    ],
  },
  { id: "clear-faith-10", title: "Prasad seva", text: "so yeah um I signed up to do the prasad seva at the mandir on Sunday and I need to remember to bring my own apron and hairnet", tags: ["faith"], kind: "clear" },
  { id: "clear-faith-11", title: "Ekadasi", text: "Ekadasi tommorow so no grane, only fruit and milk til the evning aarti", tags: ["faith"], kind: "clear" },
  { id: "clear-faith-12", title: "Hanuman Chalisa", text: "Aaj subah Hanuman Chalisa ke baad thoda dhyaan kiya, mann bahut shaant raha.", tags: ["faith"], kind: "clear" },
  { id: "clear-faith-13", title: "सत्संग", text: "आज शाम मंदिर में सत्संग है, गीता का बारहवाँ अध्याय पढ़ना है।", tags: ["faith"], kind: "clear" },
  { id: "clear-faith-14", title: "Aarti livestream", text: "Livestream of the Diwali aarti from the mandir is at https://mandir-live.example/aarti, set an alarm for 7 p.m.", tags: ["faith"], kind: "clear" },
  { id: "clear-faith-15", title: "Missed prayers", text: "Skipped my evening prayers three days in a row and I miss the quiet more than I expected.", tags: ["faith"], kind: "clear" },
  { id: "clear-home-01", title: "Chimney flashing", text: "Vlad says the flashing around the chimney is what has been leaking, not the shingles.", tags: ["home"], kind: "clear" },
  { id: "clear-home-02", title: "Water heater", text: "Water heater is nine years old and the pilot keeps going out, get a technician in before winter.", tags: ["home"], kind: "clear" },
  { id: "clear-home-03", title: "Bathtub caulk", text: "Need to caulk the bathtub, there is black mould creeping along the bottom edge.", tags: ["home"], kind: "clear" },
  { id: "clear-home-04", title: "Porch light", text: "Swap the smoke detector batteries and replace the porch light fixture, the socket is corroded.", tags: ["home"], kind: "clear" },
  { id: "clear-home-05", title: "Basement crack", text: "how do I tell if a basement wall crack is structural or just cosmetic", tags: ["home"], kind: "clear" },
  { id: "clear-home-06", title: "Fix-it", text: "🔧🚿🪠", tags: ["home"], kind: "clear" },
  { id: "clear-home-07", title: "Roof quote", text: "roof quote", tags: ["home"], kind: "clear" },
  {
    id: "clear-home-08", title: "Spring yard list", kind: "clear", tags: ["home"],
    text: "1. rake the front bed\n2. divide the hostas\n3. patch the fence gap by the shed\n4. start tomato seeds under the grow light",
    sentences: [
      { text: "1. rake the front bed", tags: ["home"] },
      { text: "2. divide the hostas", tags: ["home"] },
      { text: "3. patch the fence gap by the shed", tags: ["home"] },
      { text: "4. start tomato seeds under the grow light", tags: ["home"] },
    ],
  },
  {
    id: "clear-home-09", title: "Roof day", kind: "clear", tags: ["home"],
    text: "Roofers started at 7 and the noise was unreal. Vlad found rotten decking under the back slope. He says the plywood has to be replaced before any new shingles go on. The tarp held during the afternoon shower. They swept the yard for nails with a magnet before they left.",
    sentences: [
      { text: "Roofers started at 7 and the noise was unreal.", tags: ["home"] },
      { text: "Vlad found rotten decking under the back slope.", tags: ["home"] },
      { text: "He says the plywood has to be replaced before any new shingles go on.", tags: ["home"] },
      { text: "The tarp held during the afternoon shower.", tags: ["home"] },
      { text: "They swept the yard for nails with a magnet before they left.", tags: ["home"] },
    ],
  },
  { id: "clear-home-10", title: "Backed-up drain", text: "um so the plumber said the drain in the basement is backing up because of the roots so we need to get somebody to camera it before it floods again", tags: ["home"], kind: "clear" },
  { id: "clear-home-11", title: "Leaky dishwasher", text: "The dishwasher is leeking agian and the warrenty runs out in march", tags: ["home"], kind: "clear" },
  { id: "clear-home-12", title: "El árbol", text: "El vecino dice que el árbol del patio trasero se está inclinando hacia nuestra cerca, hay que llamar al jardinero.", tags: ["home"], kind: "clear" },
  { id: "clear-home-13", title: "Infiltração", text: "O senhor Manuel vem na terça para ver a infiltração na parede da cave.", tags: ["home"], kind: "clear" },
  { id: "clear-home-14", title: "Permit office", text: "Permit office on Mt. Pleasant Rd. closes at 4:30 p.m., need the drawings stamped before then.", tags: ["home"], kind: "clear" },
  { id: "clear-home-15", title: "Tomatoes done", text: "The tomatoes are done, pulled the plants and worked compost into the bed.", tags: ["home"], kind: "clear" },
  { id: "subtle-01", title: "Tercera noche", text: "Tercera noche despertando a las tres y mirando el techo, ya siento que la paciencia se me acaba antes del almuerzo.", tags: ["health"], kind: "subtle" },
  { id: "subtle-02", title: "Zigzags", text: "A shimmer crept across my left eye agian, so I sat in the supply cuboard with the lights off until it faded.", tags: ["health"], kind: "subtle" },
  { id: "subtle-03", title: "The hour", text: "I rehearsed what to say for two days and then said none of it, which is apparently what the hour is for.", tags: ["health"], kind: "subtle" },
  { id: "subtle-04", title: "Shoulder knot", text: "The knot between my neck and my back is the size of a golf ball and the stretchy band only makes it angrier.", tags: ["health"], kind: "subtle" },
  { id: "subtle-05", title: "Wiped out", text: "why am I completely wiped out by 2pm even when I was in bed by ten and had a proper breakfast", tags: ["health"], kind: "subtle" },
  { id: "subtle-06", title: "Beta", text: "“Beta, what day is it?” she asked at 6 a.m. for the third time this week, so I set the tablet to show the date in giant letters.", tags: ["mom"], kind: "subtle" },
  { id: "subtle-07", title: "Papa’s chair", text: "Papas chair is still by the window and she still wont let anyone sit in it.", tags: ["mom"], kind: "subtle" },
  { id: "subtle-08", title: "Labeled lids", text: "Froze the dal in single portions and labeled each lid in Hindi so she can read it without her glasses.", tags: ["mom"], kind: "subtle" },
  { id: "subtle-09", title: "Survivor benefit", text: "The office wants a certified copy of Papa’s death certificate before they will pay her a cent, so I am ordering one on Monday.", tags: ["mom"], kind: "subtle" },
  { id: "subtle-10", title: "Driving talk", text: "what is a kind way to tell a 71 year old widow she can't drive anymore without making her feel useless", tags: ["mom"], kind: "subtle" },
  { id: "subtle-11", title: "Lock in", text: "should I lock in a five year fixed now or ride out the variable when the term is up in February, we are both nervous", tags: ["money"], kind: "subtle" },
  { id: "subtle-12", title: "Zero balance", text: "The thing we have owed since the week we moved in is finally paid off, and I said so out loud in the kitchen.", tags: ["money"], kind: "subtle" },
  { id: "subtle-13", title: "Bonus split", text: "so um the accountant said half of whatever Danny gets on friday should go somewhere we cannot touch until we are sixty", tags: ["money"], kind: "subtle" },
  { id: "subtle-14", title: "Carta de fevereiro", text: "Em fevereiro chega a carta com o valor novo e já sei que este ano não haverá viagem nenhuma.", tags: ["money"], kind: "subtle" },
  { id: "subtle-15", title: "Two cars", text: "Ran the numbers agian and if it stays over four percent one of the cars has to go", tags: ["money"], kind: "subtle" },
  { id: "subtle-16", title: "Group photos", text: "The bride’s mother (rosa.p@example.com) wants all the family formals done before the cake, which puts them in the worst light of the day.", tags: ["clients"], kind: "subtle" },
  { id: "subtle-17", title: "Licence", text: "Licence for the coffee brands ads runs twelve months, after that they have to ask me agian.", tags: ["clients"], kind: "subtle" },
  { id: "subtle-18", title: "Swapped lenses", text: "Swapped the 35 for the 50 because the venue is dark and the couple wants candid over posed.", tags: ["clients"], kind: "subtle" },
  { id: "subtle-19", title: "Export crash", text: "Lightroom crashed halfway through the export and I have to redo the whole batch before the couple’s 9 a.m. deadline.", tags: ["clients"], kind: "subtle" },
  { id: "subtle-20", title: "Licence length", text: "what is a fair usage license length when a small brand wants to use my pictures on their packaging", tags: ["clients"], kind: "subtle" },
  { id: "subtle-21", title: "The fort", text: "Nobody has seen the back of the couch in a week because the fort is now permanent.", tags: ["family"], kind: "subtle" },
  { id: "subtle-22", title: "小米粥", text: "奶奶每天早上都給他煮一碗小米粥，還說是我們不會煮。", tags: ["family"], kind: "subtle" },
  { id: "subtle-23", title: "Glitter glue", text: "We ate on the floor tonight because the table was buried in glitter glue, and I am choosing to call it a ritual.", tags: ["family"], kind: "subtle" },
  { id: "subtle-24", title: "Dishwasher fight", text: "Eleven years in and we still have opposing views on how a dishwasher should be loaded, and neither of us is moving.", tags: ["family"], kind: "subtle" },
  { id: "subtle-25", title: "The moon", text: "She asked why the moon follows the car and I had no good anwser, only a bad one", tags: ["family"], kind: "subtle" },
  { id: "subtle-26", title: "Grade 2 reading", text: "is it normal for a grade 2 kid to get fifteen minutes of nightly reading plus a spelling list", tags: ["school"], kind: "subtle" },
  { id: "subtle-27", title: "Pantoufles", text: "Pantoufles, bouteille d’eau étiquetée et une paire de leggings de rechange, tout dans le sac avant 8 h.", tags: ["school"], kind: "subtle" },
  { id: "subtle-28", title: "Front desk", text: "so yeah I was late again at the five thirty gate and the lady at the front desk just looked at her watch", tags: ["school"], kind: "subtle" },
  { id: "subtle-29", title: "Bell schedule", text: "The bell schedual changes wednesday so the drop-off line opens ten minutes earlyer.", tags: ["school"], kind: "subtle" },
  {
    id: "subtle-30", title: "Monday bag", kind: "subtle", tags: ["school"],
    text: "- [ ] gym shoes with the velcro straps\n- [ ] the yellow folder with the signed slip\n- [ ] extra mittens in the cubby",
    sentences: [
      { text: "- [ ] gym shoes with the velcro straps", tags: ["school"] },
      { text: "- [ ] the yellow folder with the signed slip", tags: ["school"] },
      { text: "- [ ] extra mittens in the cubby", tags: ["school"] },
    ],
  },
  { id: "subtle-31", title: "Small flame", text: "Lit a small flame by the window at dusk and said the verses I learned from my grandmother, it took four minutes and reset the whole day.", tags: ["faith"], kind: "subtle" },
  { id: "subtle-32", title: "Beads", text: "Sat on the floor counting 108 beads and for once the list in my head went quiet.", tags: ["faith"], kind: "subtle" },
  { id: "subtle-33", title: "Long vowels", text: "how do I stop stumbling over the long vowels in the Sanskrit songs we sing together on Sundays", tags: ["faith"], kind: "subtle" },
  { id: "subtle-34", title: "Shoes off", text: "Shoes off at the door, head covered, and I sat where the women sit until the humming in the room got into my ribbs.", tags: ["faith"], kind: "subtle" },
  { id: "subtle-35", title: "Jyot", text: "Aaj sham ko andhera hote hi jyot jala di aur thodi der chup baithi rahi.", tags: ["faith"], kind: "subtle" },
  { id: "subtle-36", title: "Wall noise", text: "Something is runing inside the wall behind the bathroom, you can here it at night when nothing else is on.", tags: ["home"], kind: "subtle" },
  { id: "subtle-37", title: "Bubbled paint", text: "The paint on the north wall bubbled again, photos and the moisture reading are at https://photos.example/a/north-wall for whoever comes to look.", tags: ["home"], kind: "subtle" },
  { id: "subtle-38", title: "Foggy windows", text: "Every window on the east side fogs between the panes now, apparently the seals have gone.", tags: ["home"], kind: "subtle" },
  {
    id: "subtle-39", title: "Fixes", kind: "subtle", tags: ["home"],
    text: "1. weatherstrip the back door\n2. reset the float on the sump pump\n3. call about the sagging gutter over the porch",
    sentences: [
      { text: "1. weatherstrip the back door", tags: ["home"] },
      { text: "2. reset the float on the sump pump", tags: ["home"] },
      { text: "3. call about the sagging gutter over the porch", tags: ["home"] },
    ],
  },
  {
    id: "subtle-40", title: "Frost night", kind: "subtle", tags: ["home"],
    text: "Frost warning tonight. Went out at dusk and shook the leaves off the tomato cages. Dragged the hoses in and drained them so the fittings will not split. Wrapped the outdoor faucet in the old towel and the foam cap. Bought the last bag of mulch for the hydrangeas.",
    sentences: [
      { text: "Frost warning tonight.", tags: [] },
      { text: "Went out at dusk and shook the leaves off the tomato cages.", tags: ["home"] },
      { text: "Dragged the hoses in and drained them so the fittings will not split.", tags: ["home"] },
      { text: "Wrapped the outdoor faucet in the old towel and the foam cap.", tags: ["home"] },
      { text: "Bought the last bag of mulch for the hydrangeas.", tags: ["home"] },
    ],
  },
  { id: "multi-01", title: "Ferritin and Ekadashi", text: "Dr. Ferreira says no fasting on Ekadashi until the ferritin is up, so I have to tell the bhajan group I am sitting this one out.", tags: ["health", "faith"], kind: "multi" },
  { id: "multi-02", title: "Daycare note", text: "Kabir’s daycare wants a docter’s note before he can come back after the ear infecton.", tags: ["school", "health"], kind: "multi" },
  { id: "multi-03", title: "Migraine wedding", text: "Migraine hit the morning of the Nguyen wedding, took my meds, wore sunglasses until noon and still shot all nine hours.", tags: ["health", "clients"], kind: "multi" },
  { id: "multi-04", title: "Mould and cough", text: "The black mould behind the tub is probably why Kabir has been coughing all month, calling Tony tomorrow.", tags: ["health", "home"], kind: "multi" },
  { id: "multi-05", title: "Physio cost", text: "Physio isnt covered past ten visits so its $95 a session out of pocket, adding it to the budjet.", tags: ["health", "money"], kind: "multi" },
  { id: "multi-06", title: "Special assessment", text: "Mummy needs $3,000 for her condo’s special assesment and we can cover it from our line of credit.", tags: ["mom", "money"], kind: "multi" },
  { id: "multi-07", title: "Riya’s flight", text: "Riya flies in Friday to help with Mummy’s move and will sleep in the kids’ room, so Kabir is bunking with us.", tags: ["mom", "family"], kind: "multi" },
  { id: "multi-08", title: "Bhajan Sunday", text: "Mummy ko Sunday ke bhajan mein le jaana hai, unhe aage wali bench pasand hai aur mujhe do gaane gaane hain.", tags: ["mom", "faith"], kind: "multi" },
  { id: "multi-09", title: "Basement suite", text: "If Mummy moves into the basment the suite conversion is about $48,000 and we would need to refinance.", tags: ["mom", "home", "money"], kind: "multi" },
  { id: "multi-10", title: "Roof decision", text: "The roofer’s quote is $14,800 (pdf at https://vlad-roofing.example/q/2214) and we have to decide between the line of credit and dipping into savings.", tags: ["home", "money"], kind: "multi" },
  { id: "multi-11", title: "RESP gift", text: "Danny’s parents want to put $2,000 into the kids RESP as a birthday gift, need to open the sub acount.", tags: ["family", "money"], kind: "multi" },
  { id: "multi-12", title: "Tuition up", text: "The daycare’s email (billing@littlefern.example) says tuition goes up $85 a month in January, which wrecks the budget we just set.", tags: ["school", "money"], kind: "multi" },
  { id: "multi-13", title: "Mandir donation", text: "Gave $200 to the mandir building fund and asked for the tax reciept.", tags: ["faith", "money"], kind: "multi" },
  { id: "multi-14", title: "Sitter and shoot", text: "sitter fri, shoot sat", tags: ["family", "clients"], kind: "multi" },
  { id: "multi-15", title: "Concierto", text: "Los Alvarez quieren la sesión el jueves pero ese día es el concierto de la escuela de Anaya, tengo que decirle que no a alguien.", tags: ["clients", "school"], kind: "multi" },
  { id: "multi-16", title: "Diwali photos", text: "The mandir’s events email (events@mandir-toronto.example) asked me to photograph the Diwali evening at their usual day rate.", tags: ["faith", "clients"], kind: "multi" },
  { id: "multi-17", title: "Basement studio", text: "Thinking of turning the corner of the basement into a small photo studio with a backdrop stand and proper outlets, the electrican can add the circuit.", tags: ["home", "clients"], kind: "multi" },
  { id: "multi-18", title: "Diwali dinner", text: "Diwali is on the 8th, puja at 6 and then dinner with all of us and Danny’s parents at the table.", tags: ["faith", "family"], kind: "multi" },
  { id: "multi-19", title: "遊戲室", text: "Danny 和孩子們星期天把遊戲室漆成綠色，踢腳板上到處都是滴漆。", tags: ["family", "home"], kind: "multi" },
  { id: "multi-20", title: "Spectacle Diwali", text: "La classe d’Anaya fait un spectacle sur Diwali et Mme Tremblay m’a demandé d’apporter des diyas et de raconter l’histoire de Rama et Sita.", tags: ["school", "faith"], kind: "multi" },
  { id: "multi-21", title: "Murti shelf", text: "Building a small shelf in the hallway for the murtis, need a stud finder and a levle.", tags: ["home", "faith"], kind: "multi" },
  { id: "multi-22", title: "Couples therapy", text: "Booked couples therapy for Danny and me at https://calm-couples.example/book, Wednesdays at 7, his mom will cover the kids until she flies back.", tags: ["health", "family"], kind: "multi" },
  { id: "multi-23", title: "Reschedule message", text: "write a kind message to a client saying I have to reschedule Saturday's shoot because my son has a fever and daycare won't take him", tags: ["clients", "health", "school"], kind: "multi" },
  { id: "multi-24", title: "Dinner plan", text: "plan a week of easy dinners around a diabetic mother, a toddler who won't eat vegetables and a husband who hates leftovers", tags: ["mom", "health", "family"], kind: "multi" },
  { id: "multi-25", title: "Alternate weekends", text: "how do I tell my photography clients I can only book weekend shoots on alternate weekends because I look after my mother", tags: ["clients", "mom"], kind: "multi" },
  { id: "multi-26", title: "Gear write-off", text: "can I deduct a new lens and a second camera body if I only shoot weddings on weekends and also teach full time", tags: ["clients", "money"], kind: "multi" },
  { id: "multi-27", title: "Guest room leak", text: "so um Danny’s parents arrive on the third and the roofer said he would be done by the first but if it rains we are in trouble because the guest room is right under the back slope", tags: ["family", "home"], kind: "multi" },
  { id: "multi-28", title: "Call list", text: "uh remind me to call Dr. Bose about Mummy’s new tablets and then call the mortgage broker back before she leaves for the day", tags: ["mom", "health", "money"], kind: "multi" },
  { id: "multi-29", title: "Eye thing", text: "so yeah Kabir has that eye thing again so no daycare tomorrow and I have to move the Costa Dental shoot to the afternoon", tags: ["health", "school", "clients"], kind: "multi" },
  { id: "multi-30", title: "Thursday plan", text: "um I need to email Mme Tremblay about Thursday and also ask Danny if he can do pickup because I have the Bloom and Co meeting", tags: ["school", "family", "clients"], kind: "multi" },
  { id: "multi-31", title: "Saturday crunch", text: "okay so Saturday is the Ganesh puja at ten and then Mummy wants to come for lunch and Anaya has her piano recital at three so it is going to be a lot", tags: ["faith", "mom", "family"], kind: "multi" },
  { id: "multi-32", title: "Landing", text: "Riya landing 🛬 Mummy so happy 🥹 kids screaming 🎉", tags: ["family", "mom"], kind: "multi" },
  {
    id: "multi-33", title: "Saturday", kind: "multi", tags: ["clients", "family", "mom"],
    text: "- [ ] beach session with the Alvarez family, 9 a.m.\n- [ ] Kabir’s swim class at 11\n- [ ] drop the groceries at Mummy’s\n- [ ] oat milk",
    sentences: [
      { text: "- [ ] beach session with the Alvarez family, 9 a.m.", tags: ["clients"] },
      { text: "- [ ] Kabir’s swim class at 11", tags: ["family"] },
      { text: "- [ ] drop the groceries at Mummy’s", tags: ["mom"] },
      { text: "- [ ] oat milk", tags: [] },
    ],
  },
  {
    id: "multi-34", title: "Thursday", kind: "multi", tags: ["home", "health", "school"],
    text: "- call Tony about the tap\n- ask Dr. Ferreira for the ferritin referral\n- pay the daycare deposit\n- return the parcel",
    sentences: [
      { text: "- call Tony about the tap", tags: ["home"] },
      { text: "- ask Dr. Ferreira for the ferritin referral", tags: ["health"] },
      { text: "- pay the daycare deposit", tags: ["school"] },
      { text: "- return the parcel", tags: [] },
    ],
  },
  {
    id: "multi-35", title: "Before Diwali", kind: "multi", tags: ["faith", "home", "money"],
    text: "1. clean the puja shelf\n2. get the roofer to cover the back slope before the rain\n3. top up the RESP before the deadline",
    sentences: [
      { text: "1. clean the puja shelf", tags: ["faith"] },
      { text: "2. get the roofer to cover the back slope before the rain", tags: ["home"] },
      { text: "3. top up the RESP before the deadline", tags: ["money"] },
    ],
  },
  {
    id: "multi-36", title: "This week", kind: "multi", tags: ["clients", "money", "school"],
    text: "* send Kestrel the final files\n* mortgage broker call Wednesday\n* Anaya’s dictée practice, ten minutes a night\n* pick up parcel",
    sentences: [
      { text: "* send Kestrel the final files", tags: ["clients"] },
      { text: "* mortgage broker call Wednesday", tags: ["money"] },
      { text: "* Anaya’s dictée practice, ten minutes a night", tags: ["school"] },
      { text: "* pick up parcel", tags: [] },
    ],
  },
  {
    id: "multi-37", title: "Sunday", kind: "multi", tags: ["faith", "family", "mom"],
    text: "- [x] bhajan practice\n- [ ] call Riya about the flights\n- [ ] Mummy’s Sunday call\n- [ ] put the bins out",
    sentences: [
      { text: "- [x] bhajan practice", tags: ["faith"] },
      { text: "- [ ] call Riya about the flights", tags: ["family"] },
      { text: "- [ ] Mummy’s Sunday call", tags: ["mom"] },
      { text: "- [ ] put the bins out", tags: [] },
    ],
  },
  {
    id: "multi-38", title: "Rough morning", kind: "multi", tags: ["health", "clients", "family"],
    text: "Rough morning, the migraine hit at 6. Nearly cancelled the Chen engagement session but the light was too good. Danny took the kids to the pool so I could edit all afternoon. By six the aura was gone and I could look at a screen again. Sent the preview gallery at eight.",
    sentences: [
      { text: "Rough morning, the migraine hit at 6.", tags: ["health"] },
      { text: "Nearly cancelled the Chen engagement session but the light was too good.", tags: ["clients"] },
      { text: "Danny took the kids to the pool so I could edit all afternoon.", tags: ["family", "clients"] },
      { text: "By six the aura was gone and I could look at a screen again.", tags: ["health"] },
      { text: "Sent the preview gallery at eight.", tags: ["clients"] },
    ],
  },
  {
    id: "multi-39", title: "Basement idea", kind: "multi", tags: ["mom", "home", "money"],
    text: "We are seriously thinking about turning the basement into a suite for Mummy. Vlad says the ceiling height is fine but the wiring has to be redone. His quote is $38,000 and we would draw it from the line of credit. I keep telling myself it is cheaper than a care home for her.",
    sentences: [
      { text: "We are seriously thinking about turning the basement into a suite for Mummy.", tags: ["mom", "home"] },
      { text: "Vlad says the ceiling height is fine but the wiring has to be redone.", tags: ["home"] },
      { text: "His quote is $38,000 and we would draw it from the line of credit.", tags: ["home", "money"] },
      { text: "I keep telling myself it is cheaper than a care home for her.", tags: ["mom", "money"] },
    ],
  },
  {
    id: "multi-40", title: "Diwali assembly", kind: "multi", tags: ["school", "faith", "family"],
    text: "Anaya’s class is doing a Diwali assembly on the 6th. Mme Tremblay asked if a parent could explain the story of Rama and Sita. I said yes and then panicked about explaining it in French. Danny’s mom wants to watch the assembly on video from Taipei. I am bringing diyas and a small storybook for the kids to pass around.",
    sentences: [
      { text: "Anaya’s class is doing a Diwali assembly on the 6th.", tags: ["school", "faith"] },
      { text: "Mme Tremblay asked if a parent could explain the story of Rama and Sita.", tags: ["school", "faith"] },
      { text: "I said yes and then panicked about explaining it in French.", tags: ["school"] },
      { text: "Danny’s mom wants to watch the assembly on video from Taipei.", tags: ["family", "school"] },
      { text: "I am bringing diyas and a small storybook for the kids to pass around.", tags: ["faith", "school"] },
    ],
  },
  { id: "overlap-01", title: "Cardiology follow-up", text: "Drive Mummy to Dr. Hegde at 10 a.m. for the cardiology follow-up, the booking is at https://clinic.example/hegde/appt/88213.", tags: ["mom", "health"], kind: "overlap" },
  { id: "overlap-02", title: "Refill request", text: "Refill request for Mummy’s blood pressure tablets went in at https://pharmacy.example/refill, prescripton is ready after five.", tags: ["mom", "health"], kind: "overlap" },
  { id: "overlap-03", title: "Sugar reading", text: "so um Mummy’s sugar was two ten this morning so I texted Dr. Bose’s office and now I am waiting for a call back", tags: ["mom", "health"], kind: "overlap" },
  { id: "overlap-04", title: "Mummy physio", text: "Physio for Mummy’s knee is tues and thurs at 2, have to leave work erly both days", tags: ["mom", "health"], kind: "overlap" },
  { id: "overlap-05", title: "Dawai khatam", text: "Mummy ki dawai khatam ho gayi hai, kal chemist se metformin aur BP ki goli leni hai.", tags: ["mom", "health"], kind: "overlap" },
  { id: "overlap-06", title: "Ibuprofen question", text: "is it safe for a 71 year old with type 2 diabetes and high blood pressure to take ibuprofen for knee pain", tags: ["mom", "health"], kind: "overlap" },
  { id: "overlap-07", title: "Health card", text: "Mummys health card expires in march, need to renew it at the service centre with her old ID.", tags: ["mom"], kind: "overlap" },
  { id: "overlap-08", title: "Greeting cards", text: "so I took Mummy to the pharmacy just to look at the greeting cards because she likes the walk", tags: ["mom"], kind: "overlap" },
  { id: "overlap-09", title: "Rubber soles", text: "Bought Mummy slippers with a rubber sole so she stops sliding on the kitchen tile.", tags: ["mom"], kind: "overlap" },
  { id: "overlap-10", title: "Wrecked back", text: "My back is wrecked from helping Mummy in and out of the tub, booking physio for me this time.", tags: ["mom", "health"], kind: "overlap" },
  { id: "overlap-11", title: "Kept awake", text: "Told Dr. Amari that Mummy’s move is what keeps me up at night.", tags: ["mom", "health"], kind: "overlap" },
  { id: "overlap-12", title: "Lawrence clinic", text: "Mummy told me the clinic on Lawrence is quick, so I will take my rash there this afternoon.", tags: ["health"], kind: "overlap" },
  {
    id: "overlap-13", title: "Mummy’s Thursday", kind: "overlap", tags: ["mom", "health"],
    text: "- [ ] 10 a.m. Dr. Hegde with Mummy, cardiology\n- [ ] pick up Mummy’s metformin refill\n- [ ] take Mummy to the bank after\n- [ ] Mummy’s favourite samosas on the way home",
    sentences: [
      { text: "- [ ] 10 a.m. Dr. Hegde with Mummy, cardiology", tags: ["mom", "health"] },
      { text: "- [ ] pick up Mummy’s metformin refill", tags: ["mom", "health"] },
      { text: "- [ ] take Mummy to the bank after", tags: ["mom"] },
      { text: "- [ ] Mummy’s favourite samosas on the way home", tags: ["mom"] },
    ],
  },
  {
    id: "overlap-14", title: "Cardiology day", kind: "overlap", tags: ["mom", "health"],
    text: "Dr. Hegde ran late, so we waited an hour and a half. Mummy was cranky and hungry by the end. Her pressure was 148 over 92, better than last month. He wants her on a slightly higher dose of the amlodipine. Afterwards we had dosa and she told me the same story about the bus in 1979.",
    sentences: [
      { text: "Dr. Hegde ran late, so we waited an hour and a half.", tags: ["mom", "health"] },
      { text: "Mummy was cranky and hungry by the end.", tags: ["mom"] },
      { text: "Her pressure was 148 over 92, better than last month.", tags: ["mom", "health"] },
      { text: "He wants her on a slightly higher dose of the amlodipine.", tags: ["mom", "health"] },
      { text: "Afterwards we had dosa and she told me the same story about the bus in 1979.", tags: ["mom"] },
    ],
  },
  { id: "overlap-15", title: "Bloom invoice", text: "Invoice 2231 to Bloom & Co for $600, net 15, sent this morning from https://pay.example/inv/2231.", tags: ["clients"], kind: "overlap" },
  { id: "overlap-16", title: "Deposit in", text: "Nguyen deposit in", tags: ["clients"], kind: "overlap" },
  { id: "overlap-17", title: "Tax instalment", text: "Quarterly tax instalment on the photography income is due on the 15th, $1,150.", tags: ["money"], kind: "overlap" },
  { id: "overlap-18", title: "Tax account", text: "Moving 25 percent of every client payment into the tax acount so April does not ambush us.", tags: ["clients", "money"], kind: "overlap" },
  { id: "overlap-19", title: "Retainer and mortgage", text: "The Bloom & Co retainer will cover the mortgage for two months if they pay on time.", tags: ["clients", "money"], kind: "overlap" },
  { id: "overlap-20", title: "Lens from savings", text: "Paid for the new lens out of our savings and I will pay us back from the Nguyen balance.", tags: ["clients", "money"], kind: "overlap" },
  { id: "overlap-21", title: "RESP or lens", text: "Danny’s bonus and my photo income together should cover the RESP top-up, if I dont buy another lens.", tags: ["clients", "money"], kind: "overlap" },
  { id: "overlap-22", title: "Balance reminder", text: "write a polite email asking a wedding client (e.g. the Nguyens) for the remaining 50 percent balance that was due last week", tags: ["clients"], kind: "overlap" },
  { id: "overlap-23", title: "Tracking instalments", text: "how do I track quarterly tax instalments when half my income is a side business and half is a paycheque", tags: ["money"], kind: "overlap" },
  { id: "overlap-24", title: "HST set aside", text: "so um I need to remember to put aside the HST part of what Costa Dental paid me before I spend it on the property tax", tags: ["clients", "money"], kind: "overlap" },
  { id: "overlap-25", title: "Costa paid", text: "Recieved $650 from Costa Dental for the headshots, marking the invoice as paid", tags: ["clients"], kind: "overlap" },
  {
    id: "overlap-26", title: "Money and clients", kind: "overlap", tags: ["clients", "money"],
    text: "- [ ] send the final invoice to Bloom & Co\n- [ ] move 25% of the Bloom payment to the tax account\n- [ ] pay the property tax instalment\n- [ ] book the accountant for March",
    sentences: [
      { text: "- [ ] send the final invoice to Bloom & Co", tags: ["clients"] },
      { text: "- [ ] move 25% of the Bloom payment to the tax account", tags: ["clients", "money"] },
      { text: "- [ ] pay the property tax instalment", tags: ["money"] },
      { text: "- [ ] book the accountant for March", tags: ["money"] },
    ],
  },
  {
    id: "overlap-27", title: "Retainer day", kind: "overlap", tags: ["clients", "money"],
    text: "Bloom & Co paid the March retainer, $1,200, on time for once. I moved a quarter of it into the tax account straight away. The rest goes toward the lens I have been eyeing for a year. The mortgage top-up is competing for the same money, so we are negotiating.",
    sentences: [
      { text: "Bloom & Co paid the March retainer, $1,200, on time for once.", tags: ["clients"] },
      { text: "I moved a quarter of it into the tax account straight away.", tags: ["clients", "money"] },
      { text: "The rest goes toward the lens I have been eyeing for a year.", tags: ["clients"] },
      { text: "The mortgage top-up is competing for the same money, so we are negotiating.", tags: ["money"] },
    ],
  },
  { id: "overlap-28", title: "Trip form", text: "Mme Tremblay emailed (mtremblay@ecolebeaumont.example) the field trip form for Anaya, due back signed by Friday.", tags: ["school"], kind: "overlap" },
  { id: "overlap-29", title: "Wobbly tooth", text: "Anaya has a wobbly tooth and Kabir keeps asking when his will fall out, bedtime was a comedy show.", tags: ["family"], kind: "overlap" },
  { id: "overlap-30", title: "Danny pickup", text: "Danny pickup tues", tags: ["school", "family"], kind: "overlap" },
  { id: "overlap-31", title: "Concert flight", text: "Danny’s parents are flying in early just to see Anaya at the winter concert on the 18th.", tags: ["school", "family"], kind: "overlap" },
  { id: "overlap-32", title: "Drop-off tears", text: "Anaya cried at drop-off again and said nobody plays with her at recess.", tags: ["school", "family"], kind: "overlap" },
  { id: "overlap-33", title: "Daycare biting", text: "Kabir has started bitting at daycare and Miss Josie wants to talk, I feel awful about it.", tags: ["school", "family"], kind: "overlap" },
  { id: "overlap-34", title: "Swim Saturday", text: "Anaya swim 🏊 Sat 10 ☀️ Danny takes her, I take Kabir to the library 📚", tags: ["family"], kind: "overlap" },
  {
    id: "overlap-35", title: "Class party", kind: "overlap", tags: ["school"],
    text: "- [ ] 24 cupcakes for Friday’s class party\n- [ ] sign up for the pizza day rota\n- [ ] return the permission form",
    sentences: [
      { text: "- [ ] 24 cupcakes for Friday’s class party", tags: ["school"] },
      { text: "- [ ] sign up for the pizza day rota", tags: ["school"] },
      { text: "- [ ] return the permission form", tags: ["school"] },
    ],
  },
  { id: "overlap-36", title: "No friends", text: "how do I help my 7 year old who says she has no friends at school and cries every morning before we leave", tags: ["school", "family"], kind: "overlap" },
  { id: "overlap-37", title: "Volunteer sign-up", text: "so um Anaya’s class needs two volunteers for the science centre trip and the form is due friday so I will put my name down", tags: ["school"], kind: "overlap" },
  { id: "overlap-38", title: "音樂會", text: "爺爺奶奶想來看Anaya的學校音樂會，我得問老師可不可以多留兩個位子。", tags: ["school", "family"], kind: "overlap" },
  { id: "overlap-39", title: "Premier livre", text: "Anaya a lu son premier livre en français à Kabir avant de dormir, j’ai pleuré dans le couloir.", tags: ["family"], kind: "overlap" },
  {
    id: "overlap-40", title: "Anaya’s week", kind: "overlap", tags: ["family", "school"],
    text: "Anaya came home quiet on Monday and would not say why. It turned out a group at recess had told her she could not play. I emailed Mme Tremblay and she called back within the hour. She will move Anaya’s carpet spot closer to the reading corner on Monday. We had pancakes for dinner and Kabir built a tower of syrup.",
    sentences: [
      { text: "Anaya came home quiet on Monday and would not say why.", tags: ["family"] },
      { text: "It turned out a group at recess had told her she could not play.", tags: ["school", "family"] },
      { text: "I emailed Mme Tremblay and she called back within the hour.", tags: ["school"] },
      { text: "She will move Anaya’s carpet spot closer to the reading corner on Monday.", tags: ["school"] },
      { text: "We had pancakes for dinner and Kabir built a tower of syrup.", tags: ["family"] },
    ],
  },
  { id: "trap-01", title: "Pet peeve", text: "My pet peeve is people who reply-all just to say thanks.", tags: [], kind: "trap" },
  { id: "trap-02", title: "School of thought", text: "There is a school of thought that says you should never mark on a Sunday and I am starting to agree.", tags: [], kind: "trap" },
  { id: "trap-03", title: "Gaming the system", text: "Gaming the system is the only way to get a spot in the staf parking lot on a snow day.", tags: [], kind: "trap" },
  { id: "trap-04", title: "Home screen", text: "Home screen is a disaster, forty apps and not one folder.", tags: [], kind: "trap" },
  { id: "trap-05", title: "Running late", text: "Running late again, third time this week.", tags: [], kind: "trap" },
  { id: "trap-06", title: "Faith in the process", text: "Faith in the proces is all I have left with this Grade 11 titration.", tags: [], kind: "trap" },
  { id: "trap-07", title: "Interviews Thursday", text: "so uh the parent teacher interviews are thursday and I have to print the mark sheets and um find my good shoes", tags: [], kind: "trap" },
  { id: "trap-08", title: "Therapy dog", text: "The therapy dog visiting the staff room was the best part of my day.", tags: [], kind: "trap" },
  { id: "trap-09", title: "Mother Nature", text: "Mother Natre is showing off today, twenty-two degrees and not a cloud.", tags: [], kind: "trap" },
  { id: "trap-10", title: "Mom jeans", text: "mom jeans, no.", tags: [], kind: "trap" },
  { id: "trap-11", title: "Mummy exhibit", text: "Are you in for the Egyptian mummy exhibit at the museum on the 12th (tickets are at https://museum-tix.example/mummies)?", tags: [], kind: "trap" },
  { id: "trap-12", title: "Sugary drinks", text: "Tax on sugary drinks is being debated on the radio again.", tags: [], kind: "trap" },
  { id: "trap-13", title: "Flea market", text: "Cash is king at the flea market, so bring small bills.", tags: [], kind: "trap" },
  { id: "trap-14", title: "Client-side", text: "what does client-side validation mean and how do I explain it to a 15 year old", tags: [], kind: "trap" },
  { id: "trap-15", title: "Lost invoice", text: "The invoice for the lab supplies got lost again, filing another request with supplies@schoolboard.example.", tags: [], kind: "trap" },
  { id: "trap-16", title: "Quote of the day", text: "Quote of the day on the staff room whiteboard: nobody is a natural at titraton.", tags: [], kind: "trap" },
  { id: "trap-17", title: "Shooting hoops", text: "Shooting hopps with the grade 10s at lunch, my 3 point percentge is a crime.", tags: [], kind: "trap" },
  { id: "trap-18", title: "Gallery walk", text: "Gallery walk in Grade 10 today, the posters are up at https://docs.example/g10-lab-posters and the kids voted with stickers.", tags: [], kind: "trap" },
  { id: "trap-19", title: "Family Guy", text: "Family Guy marathon?", tags: [], kind: "trap" },
  { id: "trap-20", title: "Family size", text: "फ़ैमिली साइज़ चिप्स का पैकेट ही ठीक रहता है, छोटे पैकेट में मज़ा नहीं आता।", tags: [], kind: "trap" },
  { id: "trap-21", title: "Periodic family", text: "Drew the family tree of the periodic table on the board and the Grade 10s loved it.", tags: [], kind: "trap" },
  { id: "trap-22", title: "Homework for me", text: "Homework for me tonight is 72 lab reports and a lot of cofee.", tags: [], kind: "trap" },
  { id: "trap-23", title: "Bakery line", text: "Holy cow, the line at the bakery stretches down the block.", tags: [], kind: "trap" },
  { id: "trap-24", title: "Pray for me", text: "pray for me", tags: [], kind: "trap" },
  { id: "trap-25", title: "Mass and weight", text: "why does the mass of an object stay the same on the moon but its weight changes", tags: [], kind: "trap" },
  { id: "trap-26", title: "Staff room reno", text: "Renovation of the staff room finaly got aproved, two years late and half the size.", tags: [], kind: "trap" },
  { id: "trap-27", title: "Foi et imprimante", text: "Il faut de la foi pour croire que l’imprimante de la salle des profs va tenir jusqu’à la fin du trimestre.", tags: [], kind: "trap" },
  { id: "trap-28", title: "Ghar ka wifi", text: "Ghar ka wifi hamesha tab band hota hai jab mujhe class ke liye slides upload karni hoti hain.", tags: [], kind: "trap" },
  { id: "trap-29", title: "Temple pounding", text: "My left temple has been pounding since lunch and I cannot look at the screen.", tags: ["health"], kind: "trap" },
  { id: "trap-30", title: "Mental note", text: "Mental note: ask Dr. Ferreira about the ferritin retest.", tags: ["health"], kind: "trap" },
  { id: "trap-31", title: "Table holy cow", text: "Kabir said “holy cow” at dinner and now the whole table says it.", tags: ["family"], kind: "trap" },
  { id: "trap-32", title: "Wallpaper", text: "Put a photo of Kabir and Anaya on my home screen and Danny said I am officially a mom.", tags: ["family"], kind: "trap" },
  { id: "trap-33", title: "Sighing Miss Josie", text: "Running late for the daycare pickup again, Miss Josie sighed at me.", tags: ["school"], kind: "trap" },
  {
    id: "trap-34", title: "Staff room to-do", kind: "trap", tags: [],
    text: "- [ ] parent-teacher interview sign-up sheet\n- [ ] photocopy the homework packets\n- [ ] detention slips for Friday\n- [ ] collect field trip forms from the Grade 10s",
    sentences: [
      { text: "- [ ] parent-teacher interview sign-up sheet", tags: [] },
      { text: "- [ ] photocopy the homework packets", tags: [] },
      { text: "- [ ] detention slips for Friday", tags: [] },
      { text: "- [ ] collect field trip forms from the Grade 10s", tags: [] },
    ],
  },
  {
    id: "trap-35", title: "Movie picks", kind: "trap", tags: [],
    text: "- Temple of Doom\n- Home Alone\n- The Family Man\n- Doctor Strange",
    sentences: [
      { text: "- Temple of Doom", tags: [] },
      { text: "- Home Alone", tags: [] },
      { text: "- The Family Man", tags: [] },
      { text: "- Doctor Strange", tags: [] },
    ],
  },
  {
    id: "trap-36", title: "Friday lesson plan", kind: "trap", tags: [],
    text: "- [ ] mass vs weight worksheet\n- [ ] density lab with a mental math warm-up\n- [ ] quiz on physical versus chemical changes",
    sentences: [
      { text: "- [ ] mass vs weight worksheet", tags: [] },
      { text: "- [ ] density lab with a mental math warm-up", tags: [] },
      { text: "- [ ] quiz on physical versus chemical changes", tags: [] },
    ],
  },
  {
    id: "trap-37", title: "Podcast queue", kind: "trap", tags: [],
    text: "- mortgage-backed securities explained\n- a short history of insurance\n- why taxes exist\n- the invoice that broke a supply chain",
    sentences: [
      { text: "- mortgage-backed securities explained", tags: [] },
      { text: "- a short history of insurance", tags: [] },
      { text: "- why taxes exist", tags: [] },
      { text: "- the invoice that broke a supply chain", tags: [] },
    ],
  },
  {
    id: "trap-38", title: "Book club", kind: "trap", tags: [],
    text: "1. Mother Night\n2. The Family Upstairs\n3. Home Fire\n4. The Temple of My Familiar",
    sentences: [
      { text: "1. Mother Night", tags: [] },
      { text: "2. The Family Upstairs", tags: [] },
      { text: "3. Home Fire", tags: [] },
      { text: "4. The Temple of My Familiar", tags: [] },
    ],
  },
  {
    id: "trap-39", title: "Interview night", kind: "trap", tags: [],
    text: "Parent-teacher interviews ran until nine tonight. Twelve parents, six minutes each, and one father who wanted to argue about a mark. I told him physical science is not gym class and immediately regretted it. Homeroom tomorrow starts at 8:10 and I have not printed a single form. Faith in the process.",
    sentences: [
      { text: "Parent-teacher interviews ran until nine tonight.", tags: [] },
      { text: "Twelve parents, six minutes each, and one father who wanted to argue about a mark.", tags: [] },
      { text: "I told him physical science is not gym class and immediately regretted it.", tags: [] },
      { text: "Homeroom tomorrow starts at 8:10 and I have not printed a single form.", tags: [] },
      { text: "Faith in the process.", tags: [] },
    ],
  },
  {
    id: "trap-40", title: "Office cake", kind: "trap", tags: [],
    text: "The temple-shaped cake at the staff party was hideous. Somebody said it looked holy and somebody else said it looked mortgaged. Family-size portions and there were still leftovers. I took two slices for the bus.",
    sentences: [
      { text: "The temple-shaped cake at the staff party was hideous.", tags: [] },
      { text: "Somebody said it looked holy and somebody else said it looked mortgaged.", tags: [] },
      { text: "Family-size portions and there were still leftovers.", tags: [] },
      { text: "I took two slices for the bus.", tags: [] },
    ],
  },
  { id: "distractor-001", title: "Marking pile", text: "Sixty-two lab reports to mark by Monday and I have done nine.", tags: [], kind: "distractor" },
  { id: "distractor-002", title: "Timetable", text: "Timetable draft has me teaching period 1 chem and period 5 bio every day, definately on purpose.", tags: [], kind: "distractor" },
  { id: "distractor-003", title: "Staff meeting", text: "Staff meeting Wed. at 3:45\u202fPM in Rm. 214, bring the mark sheets.", tags: [], kind: "distractor" },
  { id: "distractor-004", title: "Sub plan", text: "so yeah the sub plan for Friday is basically a video and a worksheet and um please lock the lab door", tags: [], kind: "distractor" },
  { id: "distractor-005", title: "Lab prep", text: "lab prep 7:30", tags: [], kind: "distractor" },
  { id: "distractor-006", title: "Titration kit", text: "Two burettes cracked in the titration kit, need to email the supply office before the order deadline.", tags: [], kind: "distractor" },
  { id: "distractor-007", title: "Curriculum article", text: "Article on the new Ontario science curriculum: https://edu-news.example/ontario-science-2026", tags: [], kind: "distractor" },
  { id: "distractor-008", title: "Union vote", text: "Union rep (rep@teachersunion.example) says the vote is Thursday, read the package first.", tags: [], kind: "distractor" },
  { id: "distractor-009", title: "Lab rubric", text: "write a four level rubric for a Grade 10 lab report on acid base titration", tags: [], kind: "distractor" },
  { id: "distractor-010", title: "Bio quiz", text: "Grade 11 bio quiz on cell respiraton is friday, make the answr key tonight", tags: [], kind: "distractor" },
  { id: "distractor-011", title: "Bins", text: "bins tues", tags: [], kind: "distractor" },
  { id: "distractor-012", title: "Laundry", text: "Two loads of laundry still in the dryer since sunday, a new personel record.", tags: [], kind: "distractor" },
  {
    id: "distractor-013", title: "Chore rota", kind: "distractor", tags: [],
    text: "- [ ] vacuum upstairs\n- [ ] wash the bathroom mats\n- [ ] wipe down the fridge shelves\n- [ ] take the recycling out",
    sentences: [
      { text: "- [ ] vacuum upstairs", tags: [] },
      { text: "- [ ] wash the bathroom mats", tags: [] },
      { text: "- [ ] wipe down the fridge shelves", tags: [] },
      { text: "- [ ] take the recycling out", tags: [] },
    ],
  },
  { id: "distractor-014", title: "Dishes", text: "Dishes are piled up agian and I am pretending not to see them", tags: [], kind: "distractor" },
  { id: "distractor-015", title: "Sweeping", text: "Swept the kitchen floor twice and the crumbs came back within the hour.", tags: [], kind: "distractor" },
  {
    id: "distractor-016", title: "Groceries", kind: "distractor", tags: [],
    text: "• oat milk\n• bananas\n• sourdough\n• eggs\n• dish soap",
    sentences: [
      { text: "• oat milk", tags: [] },
      { text: "• bananas", tags: [] },
      { text: "• sourdough", tags: [] },
      { text: "• eggs", tags: [] },
      { text: "• dish soap", tags: [] },
    ],
  },
  { id: "distractor-017", title: "Boots return", text: "Return label for the boots is at https://shoes.example/returns/A81723, drop it at the post office by the 30th.", tags: [], kind: "distractor" },
  { id: "distractor-018", title: "Dry cleaner", text: "dry cleaner", tags: [], kind: "distractor" },
  { id: "distractor-019", title: "Wrong size", text: "The boots dont fit so I need to return them and pick up a size 8 insted", tags: [], kind: "distractor" },
  { id: "distractor-020", title: "Post office", text: "Post office closes at five on saturdays so the parcle run has to happen befor lunch", tags: [], kind: "distractor" },
  {
    id: "distractor-021", title: "Costco run", kind: "distractor", tags: [],
    text: "- [ ] paper towels\n- [ ] rotisserie chicken\n- [ ] AA batteries\n- [ ] trash bags",
    sentences: [
      { text: "- [ ] paper towels", tags: [] },
      { text: "- [ ] rotisserie chicken", tags: [] },
      { text: "- [ ] AA batteries", tags: [] },
      { text: "- [ ] trash bags", tags: [] },
    ],
  },
  {
    id: "distractor-022", title: "Shower gift ideas", kind: "distractor", tags: [],
    text: "- soft grey blanket\n- board book about bears\n- swaddles\n- gift bag and tissue paper",
    sentences: [
      { text: "- soft grey blanket", tags: [] },
      { text: "- board book about bears", tags: [] },
      { text: "- swaddles", tags: [] },
      { text: "- gift bag and tissue paper", tags: [] },
    ],
  },
  { id: "distractor-023", title: "Snow", text: "Snow flurries by four, ninety percent chance, windchill of minus 14 this morning.", tags: [], kind: "distractor" },
  { id: "distractor-024", title: "今天下雪", text: "今天下雪了，路上很滑，開車要小心。", tags: [], kind: "distractor" },
  { id: "distractor-025", title: "ठंड", text: "आज बहुत ठंड है, सुबह तापमान माइनस बारह था।", tags: [], kind: "distractor" },
  { id: "distractor-026", title: "Rate decision", text: "Bank of Canada held the overnight rate again, the radio guy sounded bored.", tags: [], kind: "distractor" },
  { id: "distractor-027", title: "Transit strike", text: "Transit strike talks broke down overnight, so leave forty minutes early on Thursday.", tags: [], kind: "distractor" },
  { id: "distractor-028", title: "Election coverage", text: "Cant believe how long the municipal election coverage goes on for, every candidate is on the same panle", tags: [], kind: "distractor" },
  { id: "distractor-029", title: "Northern lights", text: "what causes the northern lights and why are they green", tags: [], kind: "distractor" },
  { id: "distractor-030", title: "Heat pump ad", text: "The heat pump commercial on the radio promises savings at minus twenty and I do not believe a word.", tags: [], kind: "distractor" },
  { id: "distractor-031", title: "Le Chatelier", text: "explain Le Chatelier's principle with a kitchen example a 15 year old would get", tags: [], kind: "distractor" },
  { id: "distractor-032", title: "Rain check", text: "Can't make Friday after all, rain check on the wine?", tags: [], kind: "distractor" },
  { id: "distractor-033", title: "Happy birthday Neha", text: "🎉🎂 Happy birthday Neha, drinks are on me next week!!", tags: [], kind: "distractor" },
  { id: "distractor-034", title: "Dinner spot", text: "Meet me on St. Clair at 7 p.m., the place with the blue door, I will get us a table.", tags: [], kind: "distractor" },
  { id: "distractor-035", title: "Obrigada", text: "Obrigada pelo convite, mas sábado não posso, vamos marcar para a semana que vem?", tags: [], kind: "distractor" },
  { id: "distractor-036", title: "Keys", text: "Why do I always find my keys the minite after I buy a spare", tags: [], kind: "distractor" },
  {
    id: "distractor-037", title: "Hike list", kind: "distractor", tags: [],
    text: "- trail mix\n- rain shell\n- thermos\n- paper map as backup",
    sentences: [
      { text: "- trail mix", tags: [] },
      { text: "- rain shell", tags: [] },
      { text: "- thermos", tags: [] },
      { text: "- paper map as backup", tags: [] },
    ],
  },
  { id: "distractor-038", title: "Lighthouse podcast", text: "uh what was that podcast Chloe recommended the one about the lighthouse", tags: [], kind: "distractor" },
  {
    id: "distractor-039", title: "Long Wednesday", kind: "distractor", tags: [],
    text: "Long Wednesday. Period 2 chem was a lab and somebody set a paper towel on fire, nothing serious. Lunch was a granola bar at my desk while I entered marks. The staff meeting ran twenty minutes over about the new bell schedule. Got home, ate cereal standing up and went to bed.",
    sentences: [
      { text: "Long Wednesday.", tags: [] },
      { text: "Period 2 chem was a lab and somebody set a paper towel on fire, nothing serious.", tags: [] },
      { text: "Lunch was a granola bar at my desk while I entered marks.", tags: [] },
      { text: "The staff meeting ran twenty minutes over about the new bell schedule.", tags: [] },
      { text: "Got home, ate cereal standing up and went to bed.", tags: [] },
    ],
  },
  {
    id: "distractor-040", title: "Saturday errands", kind: "distractor", tags: [],
    text: "Dropped the boots at the post office and the clerk was oddly cheerful. Picked up a new umbrella because mine died in the wind. Coffee with Chloe, forty minutes of gossip about her landlord. Walked home the long way through the ravine.",
    sentences: [
      { text: "Dropped the boots at the post office and the clerk was oddly cheerful.", tags: [] },
      { text: "Picked up a new umbrella because mine died in the wind.", tags: [] },
      { text: "Coffee with Chloe, forty minutes of gossip about her landlord.", tags: [] },
      { text: "Walked home the long way through the ravine.", tags: [] },
    ],
  },
  {
    id: "distractor-041", title: "Crossword day", kind: "distractor", tags: [],
    text: "Grade 10s finished balancing equations twenty minutes early. I handed out the element crossword as a reward. Somebody argued that oxygen has to be O and not Ox, and won. Nobody complained for the rest of the period.",
    sentences: [
      { text: "Grade 10s finished balancing equations twenty minutes early.", tags: [] },
      { text: "I handed out the element crossword as a reward.", tags: [] },
      { text: "Somebody argued that oxygen has to be O and not Ox, and won.", tags: [] },
      { text: "Nobody complained for the rest of the period.", tags: [] },
    ],
  },
  { id: "distractor-042", title: "PD day", text: "PD day topic is assessment for learning, which is a nice way of saying more spreadsheets.", tags: [], kind: "distractor" },
  {
    id: "distractor-043", title: "Bunsen inventory", kind: "distractor", tags: [],
    text: "- [ ] count the Bunsen burners\n- [ ] order gas tubing\n- [ ] relabel the acid cabinet\n- [ ] safety goggles, 30 pairs",
    sentences: [
      { text: "- [ ] count the Bunsen burners", tags: [] },
      { text: "- [ ] order gas tubing", tags: [] },
      { text: "- [ ] relabel the acid cabinet", tags: [] },
      { text: "- [ ] safety goggles, 30 pairs", tags: [] },
    ],
  },
  { id: "distractor-044", title: "Exam schedule", text: "Exam schedual went out and my Grade 11 bio exam is the last slot of the last day.", tags: [], kind: "distractor" },
  { id: "distractor-045", title: "Safety audit", text: "Mr. Petrov wants the lab safety audit done by the end of the month, i.e. before I have time to do it.", tags: [], kind: "distractor" },
  { id: "distractor-046", title: "Marks portal", text: "Marks portal is down again, status page says https://status.schoolboard.example, of course.", tags: [], kind: "distractor" },
  { id: "distractor-047", title: "Gene editing", text: "give me five discussion questions on the ethics of gene editing for a Grade 11 biology class", tags: [], kind: "distractor" },
  {
    id: "distractor-048", title: "Thank-you cards", kind: "distractor", tags: [],
    text: "- the supply teacher\n- the custodian who fixed the fume hood\n- the office admins",
    sentences: [
      { text: "- the supply teacher", tags: [] },
      { text: "- the custodian who fixed the fume hood", tags: [] },
      { text: "- the office admins", tags: [] },
    ],
  },
  {
    id: "distractor-049", title: "Weekend chores", kind: "distractor", tags: [],
    text: "1. change the bed sheets\n2. clean the oven\n3. sort the recycling\n4. hang the coats back up",
    sentences: [
      { text: "1. change the bed sheets", tags: [] },
      { text: "2. clean the oven", tags: [] },
      { text: "3. sort the recycling", tags: [] },
      { text: "4. hang the coats back up", tags: [] },
    ],
  },
  { id: "distractor-050", title: "Ironing pile", text: "Ironing pile is taler than the lamp and I keep buying more shirts", tags: [], kind: "distractor" },
  { id: "distractor-051", title: "Car wash", text: "Took the car through the wash after the salt and it lasted six hours.", tags: [], kind: "distractor" },
  { id: "distractor-052", title: "Boot shopping", text: "Tried on eleven pairs of boots and bought none, wich is a kind of victory.", tags: [], kind: "distractor" },
  { id: "distractor-053", title: "Stamps", text: "buy stamps", tags: [], kind: "distractor" },
  { id: "distractor-054", title: "Umbrella", text: "New umbrella from the corner store already has a bent spoke.", tags: [], kind: "distractor" },
  { id: "distractor-055", title: "Library hold", text: "Library hold is in, pick it up by Thursday before they send it back.", tags: [], kind: "distractor" },
  { id: "distractor-056", title: "Heat warning", text: "Heat warning until Friday, humidex of 38, drink water and avoid the third floor.", tags: [], kind: "distractor" },
  { id: "distractor-057", title: "Fog", text: "Fog so thick this morning I followed the taillights of a bus for six blocks.", tags: [], kind: "distractor" },
  { id: "distractor-058", title: "Rain", text: "Rain all day, the kind that makes the whole city smell like wet pavement.", tags: [], kind: "distractor" },
  { id: "distractor-059", title: "Warehouse fire", text: "Warehouse fire in the east end has closed two streets untill tomorow morning.", tags: [], kind: "distractor" },
  { id: "distractor-060", title: "Plastic bacteria", text: "New study on plastic-eating bacteria, the whole staff room is talking about it.", tags: [], kind: "distractor" },
  { id: "distractor-061", title: "Hockey", text: "Leafs lost in overtime again and the whole subway car groaned at once.", tags: [], kind: "distractor" },
  { id: "distractor-062", title: "Delayed line", text: "so um they said the eastbound line is delayed again because of a signal problem so leave extra time", tags: [], kind: "distractor" },
  { id: "distractor-063", title: "Jammy egg", text: "how long do you boil an egg for a jammy yolk", tags: [], kind: "distractor" },
  { id: "distractor-064", title: "Quarantine", text: "where does the word quarantine come from", tags: [], kind: "distractor" },
  { id: "distractor-065", title: "Trivia fact", text: "Trivia night fact: the capital of Kazakhstan has been renamed three times in thirty years.", tags: [], kind: "distractor" },
  {
    id: "distractor-066", title: "Brunch plan", kind: "distractor", tags: [],
    text: "- book for four at the Portuguese place\n- bring the board game\n- confirm with Chloe\n- ask Marco about parking",
    sentences: [
      { text: "- book for four at the Portuguese place", tags: [] },
      { text: "- bring the board game", tags: [] },
      { text: "- confirm with Chloe", tags: [] },
      { text: "- ask Marco about parking", tags: [] },
    ],
  },
  { id: "distractor-067", title: "Game night", text: "Marco is hosting the game night, bring the good cards and something salty.", tags: [], kind: "distractor" },
  {
    id: "distractor-068", title: "Neha’s 40th", kind: "distractor", tags: [],
    text: "- rooftop bar\n- ask Chloe about the cake\n- playlist from the 2000s\n- cards or games?",
    sentences: [
      { text: "- rooftop bar", tags: [] },
      { text: "- ask Chloe about the cake", tags: [] },
      { text: "- playlist from the 2000s", tags: [] },
      { text: "- cards or games?", tags: [] },
    ],
  },
  { id: "distractor-069", title: "Llego tarde", text: "Perdona, llego tarde, empiecen sin mí y guárdenme una silla.", tags: [], kind: "distractor" },
  { id: "distractor-070", title: "Reunion pics", text: "📸🎓 college reunion pics are up, you have got to see Marco's haircut", tags: [], kind: "distractor" },
  { id: "distractor-071", title: "Thanks Chloe", text: "Thanks agian for the ride home Chloe, you are a lifesaver", tags: [], kind: "distractor" },
  { id: "distractor-072", title: "Lighthouse", text: "There is a lighthouse on the island in my head where nothing ever needs marking.", tags: [], kind: "distractor" },
  { id: "distractor-073", title: "Floor polish", text: "The hallway at my school smells like floor polish and orange peel every October, and I love it.", tags: [], kind: "distractor" },
  { id: "distractor-074", title: "Moon question", text: "Note to self: look up why the moon looks bigger near the horizon and whether that is actually true.", tags: [], kind: "distractor" },
  { id: "distractor-075", title: "Finally quiet", text: "finally quiet", tags: [], kind: "distractor" },
  { id: "distractor-076", title: "Recipe link", text: "Saved the recipe from https://recipes.example/jammy-eggs for whenever I next crave a proper breakfast.", tags: [], kind: "distractor" },
  {
    id: "distractor-077", title: "Taco ingredients", kind: "distractor", tags: [],
    text: "- tortillas\n- limes\n- red onion\n- cilantro\n- black beans",
    sentences: [
      { text: "- tortillas", tags: [] },
      { text: "- limes", tags: [] },
      { text: "- red onion", tags: [] },
      { text: "- cilantro", tags: [] },
      { text: "- black beans", tags: [] },
    ],
  },
  { id: "distractor-078", title: "Soup", text: "The soup needs another hour and alot more salt", tags: [], kind: "distractor" },
  {
    id: "distractor-079", title: "Marking marathon", kind: "distractor", tags: [],
    text: "Sunday marking marathon. Started at nine with tea and good intentions. By noon I had done twenty reports and developed opinions about the word thus. Lunch was crackers and cheese standing at the counter. The last ten took three hours because I kept reading them out loud in a robot voice. Finished at six and celebrated with absolutely nothing.",
    sentences: [
      { text: "Sunday marking marathon.", tags: [] },
      { text: "Started at nine with tea and good intentions.", tags: [] },
      { text: "By noon I had done twenty reports and developed opinions about the word thus.", tags: [] },
      { text: "Lunch was crackers and cheese standing at the counter.", tags: [] },
      { text: "The last ten took three hours because I kept reading them out loud in a robot voice.", tags: [] },
      { text: "Finished at six and celebrated with absolutely nothing.", tags: [] },
    ],
  },
  {
    id: "distractor-080", title: "Bus cellist", kind: "distractor", tags: [],
    text: "Something odd happened on the 505 this morning. A man got on with a full cello case and no cello inside it. He opened it at the next stop and pulled out a sandwich. Nobody said a word, and I think we all loved him for it. Best commute of the year.",
    sentences: [
      { text: "Something odd happened on the 505 this morning.", tags: [] },
      { text: "A man got on with a full cello case and no cello inside it.", tags: [] },
      { text: "He opened it at the next stop and pulled out a sandwich.", tags: [] },
      { text: "Nobody said a word, and I think we all loved him for it.", tags: [] },
      { text: "Best commute of the year.", tags: [] },
    ],
  },
  { id: "distractor-081", title: "Lab coats", text: "Lab coats came back from the laundry service with somebody else's name stitched inside.", tags: [], kind: "distractor" },
  { id: "distractor-082", title: "Reference letter", text: "Writing a reference letter for a former student who wants to study pharmacy, she deserves a good one.", tags: [], kind: "distractor" },
  {
    id: "distractor-083", title: "Science fair", kind: "distractor", tags: [],
    text: "- [ ] book the gym for the 14th\n- [ ] judges list\n- [ ] extension cords\n- [ ] ribbons",
    sentences: [
      { text: "- [ ] book the gym for the 14th", tags: [] },
      { text: "- [ ] judges list", tags: [] },
      { text: "- [ ] extension cords", tags: [] },
      { text: "- [ ] ribbons", tags: [] },
    ],
  },
  { id: "distractor-084", title: "Bell schedule", text: "The bell schedule at my school changes on Monday and nobody has explained why.", tags: [], kind: "distractor" },
  {
    id: "distractor-085", title: "Fume hood", kind: "distractor", tags: [],
    text: "The fume hood in room 214 has been making a noise like a dying whale. Facilities sent a man who listened to it for a full minute. He said it sounded fine and left. It has been twenty-four hours and it is still singing.",
    sentences: [
      { text: "The fume hood in room 214 has been making a noise like a dying whale.", tags: [] },
      { text: "Facilities sent a man who listened to it for a full minute.", tags: [] },
      { text: "He said it sounded fine and left.", tags: [] },
      { text: "It has been twenty-four hours and it is still singing.", tags: [] },
    ],
  },
  { id: "distractor-086", title: "Self-assessment", text: "turn this marking scheme into a one page checklist students can use to self assess their lab write ups", tags: [], kind: "distractor" },
  { id: "distractor-087", title: "Safety goggles", text: "Ordered the safty goggles in bulk and they came in adult sizes only", tags: [], kind: "distractor" },
  {
    id: "distractor-088", title: "Staff potluck", kind: "distractor", tags: [],
    text: "* Jen: rice\n* Mr. Petrov: sparkling water\n* me: samosas\n* Ms. Okafor: something with cheese",
    sentences: [
      { text: "* Jen: rice", tags: [] },
      { text: "* Mr. Petrov: sparkling water", tags: [] },
      { text: "* me: samosas", tags: [] },
      { text: "* Ms. Okafor: something with cheese", tags: [] },
    ],
  },
  { id: "distractor-089", title: "Pick up list", text: "so um pick up like oat milk and bananas and the good bread on the way home and maybe flowers", tags: [], kind: "distractor" },
  { id: "distractor-090", title: "Return jacket", text: "Retrun the jacket befor the 30 day window closes, reciept is in the blue folder", tags: [], kind: "distractor" },
  {
    id: "distractor-091", title: "Fall bucket list", kind: "distractor", tags: [],
    text: "- try the new ramen place\n- rewatch the whole Knives Out series\n- buy a real winter coat\n- finally read the novel Chloe lent me",
    sentences: [
      { text: "- try the new ramen place", tags: [] },
      { text: "- rewatch the whole Knives Out series", tags: [] },
      { text: "- buy a real winter coat", tags: [] },
      { text: "- finally read the novel Chloe lent me", tags: [] },
    ],
  },
  { id: "distractor-092", title: "Bookstore hours", text: "The bookstore on Queen closes at 6 on Sundays, which I learned the hard way.", tags: [], kind: "distractor" },
  {
    id: "distractor-093", title: "To listen", kind: "distractor", tags: [],
    text: "- the history of salt\n- that lighthouse one\n- something calm for the commute",
    sentences: [
      { text: "- the history of salt", tags: [] },
      { text: "- that lighthouse one", tags: [] },
      { text: "- something calm for the commute", tags: [] },
    ],
  },
  { id: "distractor-094", title: "Thriller twist", text: "Watched that thriller Chloe recomended and figured out the twist in the first ten minutes", tags: [], kind: "distractor" },
  { id: "distractor-095", title: "Tickets", text: "Tickets go on sale Friday at ten for the indie show, set an alarm.", tags: [], kind: "distractor" },
  {
    id: "distractor-096", title: "Sunday reset", kind: "distractor", tags: [],
    text: "☐ meal prep lunches\n☐ charge laptop and headphones\n☑ lay out Monday’s clothes\n☐ print Monday’s handouts",
    sentences: [
      { text: "☐ meal prep lunches", tags: [] },
      { text: "☐ charge laptop and headphones", tags: [] },
      { text: "☑ lay out Monday’s clothes", tags: [] },
      { text: "☐ print Monday’s handouts", tags: [] },
    ],
  },
  { id: "distractor-097", title: "Parcel tracking", text: "Tracking says the parcel is out for delivery: https://tracking.example/CA7719203 so someone has to be home.", tags: [], kind: "distractor" },
  { id: "distractor-098", title: "Borrowed book", text: "Thanks for lending me the book last month, I owe you a coffee or twelve.", tags: [], kind: "distractor" },
  { id: "distractor-099", title: "Lab partner", text: "Ran into my old lab partner at the subway and we both pretended not to recognise each other", tags: [], kind: "distractor" },
  { id: "distractor-100", title: "Pencil kiosk", text: "Sometimes I think the best career move would be a kiosk that sells only good pencils…", tags: [], kind: "distractor" },
  { id: "distractor-101", title: "Tuesday", text: "Tuesday is the longest day of the week and nobody can convince me otherwise.", tags: [], kind: "distractor" },
  { id: "distractor-102", title: "Rainy reading", text: "☕️📚🌧️", tags: [], kind: "distractor" },
  { id: "distractor-103", title: "Sunrise", text: "Watched the sun come up from the bus and it was worth the alarm.", tags: [], kind: "distractor" },
  { id: "distractor-104", title: "Forecast", text: "Weekend forecast: rain Saturday, clearing Sunday, highs of 11–13.", tags: [], kind: "distractor" },
  { id: "distractor-105", title: "Bakery on Gerrard", text: "Walked past the old bakery on Gerrard and the smell alone was worth the detour.", tags: [], kind: "distractor" },
  { id: "distractor-106", title: "Ser and estar", text: "what is the difference between ser and estar, give me three easy examples", tags: [], kind: "distractor" },
  { id: "distractor-107", title: "Cat video", text: "Somebody at work sent a video of a cat learning to open a door and it has been a good afternoon.", tags: [], kind: "distractor" },
  { id: "distractor-108", title: "जूतों की पॉलिश", text: "जूतों की पॉलिश लेनी है", tags: [], kind: "distractor" },
  { id: "distractor-109", title: "Flat lake", text: "The lake was flat as glass at seven this morning and nobody else was there.", tags: [], kind: "distractor" },
  { id: "distractor-110", title: "Playlist", text: "Made a playlist called Tuesday Energy that is 90 percent drum and bass and I regret nothing.", tags: [], kind: "distractor" },
  { id: "distractor-111", title: "Wrong list", text: "Sent the staff email to the whole board insted of the science department, brillant", tags: [], kind: "distractor" },
  {
    id: "distractor-112", title: "Bag check", kind: "distractor", tags: [],
    text: "- laptop\n- charger\n- red marking pen\n- staff parking pass",
    sentences: [
      { text: "- laptop", tags: [] },
      { text: "- charger", tags: [] },
      { text: "- red marking pen", tags: [] },
      { text: "- staff parking pass", tags: [] },
    ],
  },
  { id: "distractor-113", title: "Book club name", text: "Name for the pub thriller book club: Murder and Pints, suggested by Chloe, obviously.", tags: [], kind: "distractor" },
  { id: "distractor-114", title: "Quiz night", text: "Quiz night at the pub on Thursday starts at eight, team name still up for debate.", tags: [], kind: "distractor" },
  { id: "distractor-115", title: "Bike lane", text: "The bike lane on Dundas is finally painted and I nearly cried on the way in.", tags: [], kind: "distractor" },
  { id: "distractor-116", title: "Boot sale", text: "Boots are 40 percent off untill sunday and Im trying to be a person of charcter", tags: [], kind: "distractor" },
  {
    id: "distractor-117", title: "Sunday reading", kind: "distractor", tags: [],
    text: "Rainy Sunday and I finally started the novel Chloe lent me. Two chapters in and I already dislike the narrator in a way I enjoy. Made tea, ignored the marking and moved to the window seat. Read until the light went grey.",
    sentences: [
      { text: "Rainy Sunday and I finally started the novel Chloe lent me.", tags: [] },
      { text: "Two chapters in and I already dislike the narrator in a way I enjoy.", tags: [] },
      { text: "Made tea, ignored the marking and moved to the window seat.", tags: [] },
      { text: "Read until the light went grey.", tags: [] },
    ],
  },
  { id: "distractor-118", title: "Neighbour’s dog", text: "The neighbour's new dog barks at the recycling truck every single Tuesday.", tags: [], kind: "distractor" },
  { id: "distractor-119", title: "Morning radio", text: "The radio host said good morning in nine languages and I only recognised five.", tags: [], kind: "distractor" },
  { id: "distractor-120", title: "Market memory", text: "Ran into Marco's sister at the market and she remembered my order from two years ago.", tags: [], kind: "distractor" },
];

// ---------------------------------------------------------------------------------------------------------
// Validator. Returns a list of problems; an empty list means the set is structurally valid.
// It checks structure and the stated conventions, not the labels themselves (those are the author's).
// ---------------------------------------------------------------------------------------------------------

const EXPECTED_KIND_COUNTS: Record<TagItem['kind'], number> = {
  clear: 120, subtle: 40, multi: 40, distractor: 120, trap: 40, overlap: 40,
};
const EXPECTED_TAGS = 8;
const EXPECTED_STARTERS = 6;
const EXPECTED_ITEMS = 400;
const CLEAR_PER_TAG = 15;
const MIN_PAIRS = 3;
const MIN_OVERLAP_ITEMS_PER_PAIR = 10;
const MIN_CONVENTION_CHARS = 80;

function normText(s: string): string {
  return s
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function sameSet(a: string[], b: string[]): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size !== sb.size) return false;
  for (const x of sa) if (!sb.has(x)) return false;
  return true;
}

function rangeMissing(found: number[], expectedCount: number): number[] {
  const have = new Set(found);
  const missing: number[] = [];
  for (let n = 1; n <= expectedCount; n++) if (!have.has(n)) missing.push(n);
  return missing;
}

export function validateTagsV3(): string[] {
  const errs: string[] = [];
  const err = (m: string): void => {
    errs.push(m);
  };

  // ---- tags -------------------------------------------------------------------------------------------
  if (USER_TAGS_V3.length !== EXPECTED_TAGS) err(`expected ${EXPECTED_TAGS} tags, found ${USER_TAGS_V3.length}`);
  const tagIds = new Set<string>();
  for (const t of USER_TAGS_V3) {
    if (!/^[a-z]{2,12}$/.test(t.id)) err(`tag id "${t.id}" must be 2 to 12 lowercase ascii letters`);
    if (tagIds.has(t.id)) err(`duplicate tag id "${t.id}"`);
    tagIds.add(t.id);
    if (!t.name || !t.name.trim()) err(`tag ${t.id}: empty name`);
    if (!t.description || !t.description.trim()) err(`tag ${t.id}: empty description`);
    else if (/\n/.test(t.description)) err(`tag ${t.id}: description must be one line`);
    if (t.starters.length !== EXPECTED_STARTERS) err(`tag ${t.id}: expected ${EXPECTED_STARTERS} starters, found ${t.starters.length}`);
    t.starters.forEach((s, i) => {
      if (typeof s !== 'string' || !s.trim()) err(`tag ${t.id}: starter ${i + 1} is empty`);
      else if (s !== s.trim()) err(`tag ${t.id}: starter ${i + 1} has whitespace at the edges`);
      else if (/\n/.test(s)) err(`tag ${t.id}: starter ${i + 1} contains a newline`);
    });
  }

  // ---- text uniqueness across starters, one-sentence items and every sentence of every note -------------
  const seen = new Map<string, string>();
  const claim = (text: string, where: string): void => {
    const n = normText(text);
    if (!n) {
      err(`${where}: empty text`);
      return;
    }
    const prev = seen.get(n);
    if (prev !== undefined) err(`duplicate text (case, quote and whitespace insensitive) between ${prev} and ${where}`);
    else seen.set(n, where);
  };
  for (const t of USER_TAGS_V3) t.starters.forEach((s, i) => claim(s, `starter ${t.id}#${i + 1}`));

  // ---- items ------------------------------------------------------------------------------------------
  if (TAG_ITEMS_V3.length !== EXPECTED_ITEMS) err(`expected ${EXPECTED_ITEMS} items, found ${TAG_ITEMS_V3.length}`);
  const ids = new Set<string>();
  const counts: Record<string, number> = {};
  const clearNums: Record<string, number[]> = {};
  const otherNums: Record<string, number[]> = {};

  const checkTags = (tags: string[], label: string): void => {
    const s = new Set<string>();
    for (const g of tags) {
      if (!tagIds.has(g)) err(`${label}: unknown tag "${g}"`);
      if (s.has(g)) err(`${label}: tag "${g}" is repeated`);
      s.add(g);
    }
  };

  for (const it of TAG_ITEMS_V3) {
    const where = it.id;
    if (ids.has(it.id)) err(`duplicate id ${it.id}`);
    ids.add(it.id);

    if (!Object.prototype.hasOwnProperty.call(EXPECTED_KIND_COUNTS, it.kind)) {
      err(`${where}: unknown kind "${it.kind}"`);
      continue;
    }
    counts[it.kind] = (counts[it.kind] ?? 0) + 1;

    // id format
    if (it.kind === 'clear') {
      const m = /^clear-([a-z]+)-(\d{2})$/.exec(it.id);
      if (!m) err(`${where}: clear ids look like clear-<tag>-NN`);
      else {
        const tg = m[1] as string;
        if (!tagIds.has(tg)) err(`${where}: id names unknown tag "${tg}"`);
        else if (it.tags.length === 1 && it.tags[0] !== tg) err(`${where}: id names "${tg}" but the item carries "${it.tags[0]}"`);
        (clearNums[tg] ??= []).push(Number(m[2]));
      }
    } else {
      const width = it.kind === 'distractor' ? 3 : 2;
      const m = new RegExp(`^${it.kind}-(\\d{${width}})$`).exec(it.id);
      if (!m) err(`${where}: ${it.kind} ids look like ${it.kind}-${'N'.repeat(width)}`);
      else (otherNums[it.kind] ??= []).push(Number(m[1]));
    }

    // title and text
    if (typeof it.title !== 'string' || !it.title.trim()) err(`${where}: empty title`);
    else {
      const words = it.title.trim().split(/\s+/).length;
      if (words < 1 || words > 4) err(`${where}: title must be 1 to 4 words, has ${words}`);
    }
    if (typeof it.text !== 'string' || !it.text.trim()) err(`${where}: empty text`);
    else if (it.text !== it.text.trim()) err(`${where}: text has whitespace at the edges`);

    // tags on the item
    if (!Array.isArray(it.tags)) {
      err(`${where}: tags is not an array`);
      continue;
    }
    checkTags(it.tags, where);

    // sentences
    if (it.sentences !== undefined) {
      const ss = it.sentences;
      if (ss.length < 2) err(`${where}: a note with sentences needs at least 2 of them`);
      ss.forEach((s, i) => {
        const w = `${where} sentence ${i + 1}`;
        if (typeof s.text !== 'string' || !s.text.trim()) err(`${w}: empty`);
        else if (s.text !== s.text.trim()) err(`${w}: whitespace at the edges`);
        else if (/\n/.test(s.text)) err(`${w}: contains a newline`);
        checkTags(s.tags, w);
        claim(s.text, w);
      });
      const texts = ss.map((s) => s.text);
      if (it.text !== texts.join(' ') && it.text !== texts.join('\n')) {
        err(`${where}: text is not the sentence texts joined by one space or by one newline`);
      }
      if (!sameSet(it.tags, ss.flatMap((s) => s.tags))) err(`${where}: tags are not the union of the sentence tags`);
      if (it.kind === 'multi') {
        const distinct = new Set(ss.map((s) => [...s.tags].sort().join('+')));
        if (distinct.size < 2) err(`${where}: a multi note must have lines that carry different tags`);
      }
    } else {
      if (/\n/.test(it.text)) err(`${where}: an item without sentences must be one line`);
      claim(it.text, where);
    }

    // tag-count rules per kind
    const n = it.tags.length;
    switch (it.kind) {
      case 'clear':
      case 'subtle':
        if (n !== 1) err(`${where}: ${it.kind} needs exactly 1 tag, has ${n}`);
        break;
      case 'multi':
        if (n < 2 || n > 3) err(`${where}: multi needs 2 or 3 tags, has ${n}`);
        break;
      case 'distractor':
        if (n !== 0) err(`${where}: distractor must have no tags, has ${n}`);
        break;
      case 'trap':
        if (n > 2) err(`${where}: trap has at most 2 tags, has ${n}`);
        break;
      case 'overlap':
        if (n < 1 || n > 3) err(`${where}: overlap needs 1 to 3 tags, has ${n}`);
        break;
    }
  }

  // ---- counts and id sequences --------------------------------------------------------------------------
  for (const k of Object.keys(EXPECTED_KIND_COUNTS) as Array<TagItem['kind']>) {
    const got = counts[k] ?? 0;
    if (got !== EXPECTED_KIND_COUNTS[k]) err(`kind ${k}: expected ${EXPECTED_KIND_COUNTS[k]} items, found ${got}`);
    if (k !== 'clear') {
      const missing = rangeMissing(otherNums[k] ?? [], EXPECTED_KIND_COUNTS[k]);
      if (missing.length) err(`kind ${k}: id numbers missing from 1..${EXPECTED_KIND_COUNTS[k]}: ${missing.slice(0, 5).join(',')}`);
    }
  }
  for (const id of tagIds) {
    const nums = clearNums[id] ?? [];
    if (nums.length !== CLEAR_PER_TAG) err(`clear items for tag ${id}: expected ${CLEAR_PER_TAG}, found ${nums.length}`);
    const missing = rangeMissing(nums, CLEAR_PER_TAG);
    if (missing.length) err(`clear items for tag ${id}: id numbers missing from 1..${CLEAR_PER_TAG}: ${missing.slice(0, 5).join(',')}`);
  }

  // ---- overlapping pairs: conventions in the header and items that exercise them ------------------------
  if (OVERLAP_PAIRS_V3.length < MIN_PAIRS) err(`need at least ${MIN_PAIRS} overlapping pairs, found ${OVERLAP_PAIRS_V3.length}`);
  const header = HEADER_V3;
  if (!/author's own/i.test(header)) err(`header must state that the labels are the author's own`);
  for (const [a, b] of OVERLAP_PAIRS_V3) {
    if (a === b || !tagIds.has(a) || !tagIds.has(b)) {
      err(`overlap pair ${a}+${b} must name two different known tags`);
      continue;
    }
    const marker = `[${a}+${b}]`;
    const at = header.indexOf(marker);
    if (at < 0) err(`header states no convention for the pair ${marker}`);
    else {
      if (header.indexOf(marker, at + 1) >= 0) err(`header states the ${marker} convention more than once`);
      const rest = header.slice(at + marker.length);
      const stop = rest.search(/\n\s*\n|\n\[/);
      const body = (stop < 0 ? rest : rest.slice(0, stop)).trim();
      if (body.length < MIN_CONVENTION_CHARS) err(`header convention for ${marker} is too short (${body.length} chars)`);
      if (!body.includes(a) || !body.includes(b)) err(`header convention for ${marker} must name both tags`);
    }
    const touching = TAG_ITEMS_V3.filter((i) => i.kind === 'overlap' && (i.tags.includes(a) || i.tags.includes(b)));
    const both = touching.filter((i) => i.tags.includes(a) && i.tags.includes(b));
    const one = touching.length - both.length;
    if (touching.length < MIN_OVERLAP_ITEMS_PER_PAIR) err(`pair ${marker}: only ${touching.length} overlap items touch it, need ${MIN_OVERLAP_ITEMS_PER_PAIR}`);
    if (both.length < 3) err(`pair ${marker}: fewer than 3 overlap items carry both tags`);
    if (one < 3) err(`pair ${marker}: fewer than 3 overlap items carry exactly one of the two tags`);
  }

  return errs;
}
