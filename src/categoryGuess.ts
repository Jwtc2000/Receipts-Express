import type { CATEGORIES } from './types'
import { fold } from './receiptLocale'

type Guessable = Exclude<(typeof CATEGORIES)[number], 'Other'>

/**
 * Words that say what a receipt is for, whole words only and without accents
 * (see fold). `name` is looked for in the merchant and settles it alone;
 * `text` is looked for on the whole receipt, where it takes two different
 * words, since one can be there by chance: a hotel bill lists a breakfast.
 *
 * Written out as patterns, not built from strings: the security scan refuses a
 * pattern made from a function's argument. And without a lookbehind, which
 * Safari before 16.4 can't read: the whole app would fail to open there.
 *
 * Travel is getting to the trip (flights, trains), Transport is getting about.
 */
const WORDS: Record<Guessable, { name: RegExp; text: RegExp }> = {
  Meals: {
    name: /(?:^|[^\p{L}\p{N}])(restaurants?|ristorante|restaurante|trattoria|osteria|pizzeria|pizza|brasserie|bistrot?|cafes?|caffe|cafeteria|coffee|espresso|diner|deli|delicatessen|bakery|boulangerie|backerei|grill|kitchen|eatery|steakhouse|taqueria|cantina|sushi|ramen|noodles?|burgers?|bbq|barbecue|tavern|pub|gasthaus|gasthof|starbucks|dunkin|mcdonald'?s|chipotle|subway|panera|wendy'?s|chick-fil-a|taco bell|kfc|burger king|five guys|domino'?s|doordash|grubhub|uber\s*eats)(?![\p{L}\p{N}])/gu,
    text: /(?:^|[^\p{L}\p{N}])(server|gratuity|dine[ -]?in|take[ -]?out|to[ -]go|guests?|table|tbl|covers?|entrees?|appetizers?|desserts?|sandwich|salad|soup|fries|burger|pizza|pasta|chicken|steak|taco|burrito|latte|cappuccino|espresso|coffee|tea|soda|beer|wine|bagel|breakfast|lunch|dinner|kellner|tisch|bedienung|serveur|couverts?|cubiertos|coperto|coperti|tavolo)(?![\p{L}\p{N}])/gu,
  },
  Travel: {
    name: /(?:^|[^\p{L}\p{N}])(airlines?|airways|aerolineas|air (?:france|canada|china|india|new zealand)|lufthansa|ryanair|easyjet|jetblue|klm|amtrak|eurostar|greyhound|flixbus|deutsche bahn|sncf|trenitalia|renfe)(?![\p{L}\p{N}])/gu,
    text: /(?:^|[^\p{L}\p{N}])(flight|boarding|e-?ticket|ticket number|passengers?|pnr|record locator|baggage|checked bag|airfare|carrier|depart(?:ure|s)?|arriv(?:al|es))(?![\p{L}\p{N}])/gu,
  },
  Lodging: {
    name: /(?:^|[^\p{L}\p{N}])(hotels?|motel|inn|hostel|lodge|resort|suites|airbnb|marriott|hilton|hyatt|sheraton|westin|radisson|courtyard|hampton|ibis|novotel|mercure|albergo|pension)(?![\p{L}\p{N}])/gu,
    text: /(?:^|[^\p{L}\p{N}])(room (?:rate|charge|no|number|tax)|room|folio|nights?|check[ -]?in|check[ -]?out|occupancy tax|lodging tax|city tax|arrival|zimmer|ubernachtung(?:en)?|chambre|nuitees?|habitacion|noches|notti)(?![\p{L}\p{N}])/gu,
  },
  Transport: {
    name: /(?:^|[^\p{L}\p{N}])(taxis?|cabs?|shuttles?|limo(?:usine)?|uber|lyft|parking|garage|car ?park|parkhaus|car rental|rent[ -]a[ -]car|hertz|avis|sixt|enterprise rent|shell|chevron|exxon(?:mobil)?|mobil|texaco|arco|aral|esso|fuel|petrol|gas station|tankstelle|transit|toll)(?![\p{L}\p{N}])/gu,
    text: /(?:^|[^\p{L}\p{N}])(gallons?|gal|ppg|pump|unleaded|diesel|octane|litres?|liters?|fuel|petrol|benzin|parking|entry time|exit time|license plate|fare|driver|trip|pick[ -]?up|drop[ -]?off|taxi|toll(?![ -]?free)|rental agreement|mileage|vehicle)(?![\p{L}\p{N}])/gu,
  },
  Supplies: {
    name: /(?:^|[^\p{L}\p{N}])(staples|office ?depot|officemax|office supplies|stationery|stationers|papeterie|hardware|home depot|lowe'?s|best buy|fedex office)(?![\p{L}\p{N}])/gu,
    text: /(?:^|[^\p{L}\p{N}])(paper|pens?|pencils?|notebooks?|toner|ink cartridge|stapler|folders?|binders?|envelopes?|batteries|cable|charger|adapter)(?![\p{L}\p{N}])/gu,
  },
  Entertainment: {
    name: /(?:^|[^\p{L}\p{N}])(cinemas?|theat(?:er|re)s?|museums?|museo|musee|bowling|arcade|stadium|arena|golf)(?![\p{L}\p{N}])/gu,
    text: /(?:^|[^\p{L}\p{N}])(admission|admit one|screen|seat|showtime|matinee|box office|exhibition|green fee)(?![\p{L}\p{N}])/gu,
  },
}

const PATTERNS = (Object.keys(WORDS) as Guessable[]).map((category) => ({ category, ...WORDS[category] }))

/** The one entry ahead of all the others, or null when none is or two are level. */
function clearWinner(scores: { category: Guessable; score: number }[], atLeast: number): Guessable | null {
  const [first, second] = [...scores].sort((a, b) => b.score - a.score)
  return first.score >= atLeast && first.score > second.score ? first.category : null
}

/**
 * What a receipt from a merchant not seen before is probably for, or null when
 * it isn't clear: a wrong category is worse than "Other", because it looks
 * like someone chose it.
 */
export function guessCategory(merchant: string, text: string): Guessable | null {
  const name = fold(merchant)
  const page = fold(text)
  const found = (pattern: RegExp, s: string) => new Set(Array.from(s.matchAll(pattern), (m) => m[1])).size
  const onPage = PATTERNS.map((p) => ({ category: p.category, score: found(p.text, page) }))
  // "Hilton Garden Inn Restaurant" names two things, and the page settles it.
  const named = PATTERNS.filter((p) => found(p.name, name) > 0).map((p) => p.category)
  if (named.length === 1) return named[0]
  if (named.length > 1) return clearWinner(onPage.map((s) => (named.includes(s.category) ? s : { ...s, score: 0 })), 1)
  return clearWinner(onPage, 2)
}
