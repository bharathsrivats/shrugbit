/**
 * The shared list of things people want to buy: categories and kinds, each with the everyday words people use for it.
 *
 * Why a shared list: a wish is written in the person's own words ("a computer chair with linen lining, no polyester,
 * for my back"), and those words can say anything, including something private. Only a label from this list ever leaves
 * the person's computer ("Furniture › Office chairs"), chosen here from their words; their words, details and exact budget
 * stay local. A board accepts only labels from the list, so a buggy or hostile client cannot broadcast free text either.
 * Everyone's wishes land on the same labels, which is what lets them pool: a seller sees "about 12 people", never one.
 */

export interface Kind { id: string; label: string; words: string[] }
export interface Category { id: string; label: string; words: string[]; kinds: Kind[] }

const k = (id: string, label: string, words: string[]): Kind => ({ id, label, words });
const OTHER = (label = 'Something else'): Kind => k('other', label, []);

export const TAXONOMY: Category[] = [
  { id: 'furniture', label: 'Furniture', words: ['furniture', 'home furniture'], kinds: [
    k('sofa', 'Sofas and couches', ['sofa', 'couch', 'sectional', 'loveseat', 'futon', 'sofa bed', 'settee']),
    k('office-chair', 'Office chairs', ['office chair', 'computer chair', 'desk chair', 'gaming chair', 'ergonomic chair', 'task chair', 'work chair']),
    k('chair', 'Chairs and stools', ['chair', 'dining chair', 'armchair', 'accent chair', 'recliner', 'rocking chair', 'stool', 'bar stool']),
    k('desk', 'Desks', ['desk', 'standing desk', 'sit stand desk', 'writing desk', 'computer desk', 'work desk']),
    k('table', 'Tables', ['table', 'dining table', 'coffee table', 'side table', 'kitchen table', 'console table']),
    k('bed', 'Beds and mattresses', ['bed', 'bed frame', 'bunk bed', 'mattress', 'headboard', 'daybed']),
    k('storage', 'Shelves and storage', ['bookshelf', 'bookcase', 'shelf', 'shelving', 'wardrobe', 'dresser', 'chest of drawers', 'cabinet', 'tv stand', 'closet']),
    k('outdoor', 'Outdoor furniture', ['patio set', 'garden furniture', 'outdoor chair', 'outdoor table', 'hammock', 'deck chair']),
    OTHER('Other furniture'),
  ] },
  { id: 'electronics', label: 'Electronics', words: ['electronics', 'gadget', 'tech'], kinds: [
    k('laptop', 'Laptops', ['laptop', 'notebook computer', 'macbook', 'chromebook', 'ultrabook']),
    k('phone', 'Phones', ['phone', 'smartphone', 'iphone', 'android phone', 'mobile phone', 'cell phone']),
    k('tablet', 'Tablets and e-readers', ['tablet', 'ipad', 'e-reader', 'ereader', 'kindle']),
    k('tv', 'TVs', ['tv', 'television', 'smart tv', 'oled tv', 'projector']),
    k('monitor', 'Monitors', ['monitor', 'computer monitor', 'display', 'computer screen']),
    k('audio', 'Headphones and speakers', ['headphones', 'earbuds', 'speaker', 'soundbar', 'airpods', 'hi-fi', 'turntable', 'record player']),
    k('camera', 'Cameras', ['camera', 'dslr', 'mirrorless camera', 'camera lens', 'action camera', 'gopro']),
    k('gaming', 'Gaming', ['gaming console', 'playstation', 'xbox', 'nintendo switch', 'console', 'gaming pc', 'graphics card']),
    k('wearable', 'Watches and trackers', ['smartwatch', 'smart watch', 'fitness tracker', 'apple watch']),
    k('computer', 'Desktop computers', ['desktop computer', 'desktop', 'pc', 'mac mini', 'imac']),
    OTHER('Other electronics'),
  ] },
  { id: 'appliances', label: 'Home appliances', words: ['appliance', 'appliances', 'home appliance'], kinds: [
    k('washer', 'Washing machines', ['washing machine', 'washer']),
    k('dryer', 'Dryers', ['dryer', 'tumble dryer', 'clothes dryer']),
    k('fridge', 'Fridges and freezers', ['fridge', 'refrigerator', 'freezer']),
    k('dishwasher', 'Dishwashers', ['dishwasher']),
    k('vacuum', 'Vacuum cleaners', ['vacuum', 'vacuum cleaner', 'robot vacuum', 'roomba', 'stick vacuum']),
    k('coffee', 'Coffee machines', ['coffee machine', 'espresso machine', 'coffee maker', 'coffee grinder']),
    k('kitchen', 'Small kitchen appliances', ['microwave', 'blender', 'air fryer', 'toaster', 'kettle', 'stand mixer', 'food processor', 'rice cooker']),
    k('climate', 'Heating, cooling and air', ['air purifier', 'air conditioner', 'fan', 'heater', 'dehumidifier', 'humidifier']),
    OTHER('Other appliances'),
  ] },
  { id: 'bikes', label: 'Bikes and scooters', words: ['bike', 'bicycle', 'cycle'], kinds: [
    k('road', 'Road and gravel bikes', ['road bike', 'racing bike', 'gravel bike']),
    k('ebike', 'E-bikes', ['e-bike', 'ebike', 'electric bike', 'electric bicycle']),
    k('city', 'City and commuter bikes', ['city bike', 'commuter bike', 'hybrid bike', 'cruiser bike']),
    k('mountain', 'Mountain bikes', ['mountain bike', 'mtb']),
    k('kids', "Kids' bikes", ['kids bike', 'balance bike', 'childrens bike', 'child bike']),
    k('scooter', 'Scooters', ['scooter', 'e-scooter', 'electric scooter', 'kick scooter']),
    k('cargo', 'Cargo bikes', ['cargo bike', 'bakfiets']),
    OTHER('Other bikes'),
  ] },
  { id: 'baby', label: 'Baby and kids', words: ['baby', 'kids', 'children', 'toddler'], kinds: [
    k('stroller', 'Strollers', ['stroller', 'pram', 'pushchair', 'buggy']),
    k('car-seat', 'Car seats', ['car seat', 'booster seat', 'infant seat']),
    k('crib', 'Cribs and bassinets', ['crib', 'cot', 'bassinet']),
    k('high-chair', 'High chairs', ['high chair', 'highchair']),
    k('toys', 'Toys and games', ['toys', 'toy', 'lego', 'board game', 'doll']),
    k('clothes', "Kids' clothes", ['kids clothes', 'baby clothes', 'childrens clothes']),
    OTHER('Other baby and kids'),
  ] },
  { id: 'clothing', label: 'Clothing and shoes', words: ['clothing', 'clothes', 'fashion', 'apparel'], kinds: [
    k('jacket', 'Jackets and coats', ['jacket', 'coat', 'parka', 'raincoat', 'puffer']),
    k('shoes', 'Shoes', ['shoes', 'sneakers', 'trainers', 'running shoes', 'boots', 'sandals', 'heels']),
    k('suit', 'Suits and blazers', ['suit', 'blazer', 'tuxedo']),
    k('dress', 'Dresses', ['dress', 'gown']),
    k('bag', 'Bags and luggage', ['bag', 'backpack', 'handbag', 'suitcase', 'luggage']),
    k('jewellery', 'Jewellery', ['jewelry', 'jewellery', 'ring', 'necklace', 'earrings', 'bracelet']),
    OTHER('Other clothing'),
  ] },
  { id: 'sports', label: 'Sports and outdoors', words: ['sports', 'outdoors', 'fitness'], kinds: [
    k('fitness', 'Home fitness', ['treadmill', 'exercise bike', 'rowing machine', 'dumbbells', 'weights', 'home gym', 'yoga mat', 'kettlebell']),
    k('camping', 'Camping', ['tent', 'sleeping bag', 'camping stove', 'camping gear']),
    k('water', 'Water sports', ['kayak', 'paddle board', 'paddleboard', 'sup', 'surfboard', 'wetsuit']),
    k('winter', 'Winter sports', ['skis', 'ski', 'snowboard', 'ski boots']),
    k('golf', 'Golf', ['golf clubs', 'golf bag']),
    OTHER('Other sports'),
  ] },
  { id: 'tools', label: 'Tools and garden', words: ['tools', 'garden', 'diy'], kinds: [
    k('power', 'Power tools', ['drill', 'power drill', 'saw', 'circular saw', 'power tools', 'sander', 'impact driver']),
    k('hand', 'Hand tools', ['hand tools', 'toolbox', 'wrench set', 'socket set']),
    k('garden', 'Garden and yard', ['lawn mower', 'mower', 'hedge trimmer', 'leaf blower', 'pressure washer']),
    k('grill', 'Grills', ['grill', 'bbq', 'barbecue', 'smoker']),
    OTHER('Other tools'),
  ] },
  { id: 'home', label: 'Home and decor', words: ['home', 'decor', 'homeware'], kinds: [
    k('lighting', 'Lamps and lighting', ['lamp', 'floor lamp', 'desk lamp', 'light fixture', 'chandelier']),
    k('rug', 'Rugs', ['rug', 'carpet']),
    k('curtains', 'Curtains and blinds', ['curtains', 'blinds', 'drapes']),
    k('bedding', 'Bedding', ['bedding', 'duvet', 'sheets', 'pillow', 'comforter']),
    k('art', 'Art and frames', ['art', 'painting', 'print', 'poster', 'frame']),
    k('kitchenware', 'Kitchenware', ['pots', 'pans', 'cookware', 'knives', 'dinnerware', 'dishes']),
    OTHER('Other home'),
  ] },
  { id: 'vehicles', label: 'Cars and motorbikes', words: ['vehicle', 'vehicles', 'auto'], kinds: [
    k('car', 'Cars', ['car', 'used car', 'sedan', 'suv', 'hatchback', 'electric car', 'ev', 'minivan']),
    k('motorbike', 'Motorbikes and mopeds', ['motorcycle', 'motorbike', 'moped']),
    OTHER('Other vehicles'),
  ] },
  { id: 'music', label: 'Musical instruments', words: ['music', 'instrument', 'instruments'], kinds: [
    k('guitar', 'Guitars', ['guitar', 'acoustic guitar', 'electric guitar', 'bass guitar', 'ukulele']),
    k('keys', 'Pianos and keyboards', ['piano', 'digital piano', 'keyboard piano', 'synthesizer', 'synth']),
    k('drums', 'Drums', ['drums', 'drum kit', 'electronic drums']),
    OTHER('Other instruments'),
  ] },
  { id: 'other', label: 'Something else', words: [], kinds: [OTHER()] },
];

/** Normal form for matching: lower case, no accents or punctuation, simple plurals folded ("chairs" is "chair"). */
export function norm(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
    .split(' ').map(w => (w.length > 3 && /(?:ches|shes|sses|xes)$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)).join(' ');
}

const tokens = (s: string) => new Set(norm(s).split(' ').filter(Boolean));

/** How well the person's words name a kind: 1 for an exact phrase, less for a phrase inside the words, 0 for none. */
function score(text: string, words: string[]): number {
  const t = ` ${norm(text)} `;
  let best = 0;
  for (const w of words) {
    const n = norm(w);
    if (!n) continue;
    if (t.trim() === n) return 1;
    if (t.includes(` ${n} `)) best = Math.max(best, 0.9 - 0.02 * Math.max(0, t.trim().split(' ').length - n.split(' ').length));
    else {
      const a = tokens(text); const b = tokens(n);
      const inter = [...b].filter(x => a.has(x)).length;
      if (inter === b.size && b.size > 1) best = Math.max(best, 0.75);
    }
  }
  return best;
}

export interface Label { cat: string; kind: string; label: string; catLabel: string; kindLabel: string; exact: boolean }

/**
 * The label for what the person typed. Only this leaves their computer. `exact` is false when their kind did not match
 * one on the list closely enough: then only the category is used ("Something else" within it), never their words.
 */
export function labelFor(category: string, kind: string): Label {
  const both = `${kind} ${category}`;
  let cat = TAXONOMY.find(c => norm(c.label) === norm(category) || c.id === norm(category) || c.words.some(w => norm(w) === norm(category)));
  let best: { c: Category; k: Kind; s: number } | null = null;
  for (const c of cat ? [cat] : TAXONOMY) {
    for (const x of c.kinds) {
      const s = Math.max(score(kind, [x.label, ...x.words]), cat ? 0 : score(both, x.words) * 0.95);
      if (!best || s > best.s) best = { c, k: x, s };
    }
  }
  if (best && best.s >= 0.7) cat = best.c;
  cat ??= TAXONOMY.find(c => c.id === 'other')!;
  const exact = !!best && best.s >= 0.7 && best.c === cat && best.k.id !== 'other';
  const kindObj = exact ? best!.k : cat.kinds.find(x => x.id === 'other')!;
  return { cat: cat.id, kind: kindObj.id, label: `${cat.label} › ${kindObj.label}`, catLabel: cat.label, kindLabel: kindObj.label, exact };
}

/** True if a board should accept this label: from the list, nothing else. */
export function isKnown(cat: string, kind: string): boolean {
  return TAXONOMY.some(c => c.id === cat && c.kinds.some(x => x.id === kind));
}

export function kindLabel(cat: string, kind: string): string {
  const c = TAXONOMY.find(x => x.id === cat);
  const x = c?.kinds.find(y => y.id === kind);
  return c && x ? `${c.label} › ${x.label}` : 'Something else';
}

/** Wishes and offers written before the list existed used 13 fixed item types. */
export const LEGACY: Record<string, [string, string]> = {
  couch: ['furniture', 'sofa'], desk: ['furniture', 'desk'], chair: ['furniture', 'chair'], bed: ['furniture', 'bed'], table: ['furniture', 'table'],
  bike: ['bikes', 'city'], laptop: ['electronics', 'laptop'], phone: ['electronics', 'phone'], tv: ['electronics', 'tv'], camera: ['electronics', 'camera'],
  stroller: ['baby', 'stroller'], appliance: ['appliances', 'other'], other: ['other', 'other'],
};
