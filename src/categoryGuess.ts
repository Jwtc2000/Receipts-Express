import type { CATEGORIES } from './types'
import { fold } from './receiptLocale'

type Guessable = Exclude<(typeof CATEGORIES)[number], 'Other'>

/**
 * Words that say what a receipt is for, whole words only and without accents
 * (see fold). `name` is looked for in the merchant and settles it alone;
 * `text` is looked for on the whole receipt, where it takes two different
 * words, since one can be there by chance: a hotel bill lists a breakfast.
 *
 * Travel is getting to the trip (flights, trains), Transport is getting about.
 */
const WORDS: Record<Guessable, { name: string; text: string }> = {
  Meals: {
    name: String.raw`restaurants?|ristorante|restaurante|trattoria|osteria|pizzeria|pizza|brasserie|bistrot?|cafes?|caffe|cafeteria|coffee|espresso|diner|deli|delicatessen|bakery|boulangerie|backerei|grill|kitchen|eatery|steakhouse|taqueria|cantina|sushi|ramen|noodles?|burgers?|bbq|barbecue|tavern|pub|gasthaus|gasthof|starbucks|dunkin|mcdonald'?s|chipotle|subway|panera|wendy'?s|chick-fil-a|taco bell|kfc|burger king|five guys|domino'?s|doordash|grubhub|uber\s*eats`,
    text: String.raw`server|gratuity|dine[ -]?in|take[ -]?out|to[ -]go|guests?|table|tbl|covers?|entrees?|appetizers?|desserts?|sandwich|salad|soup|fries|burger|pizza|pasta|chicken|steak|taco|burrito|latte|cappuccino|espresso|coffee|tea|soda|beer|wine|bagel|breakfast|lunch|dinner|kellner|tisch|bedienung|serveur|couverts?|cubiertos|coperto|coperti|tavolo`,
  },
  Travel: {
    name: String.raw`airlines?|airways|aerolineas|air (?:france|canada|china|india|new zealand)|lufthansa|ryanair|easyjet|jetblue|klm|amtrak|eurostar|greyhound|flixbus|deutsche bahn|sncf|trenitalia|renfe`,
    text: String.raw`flight|boarding|e-?ticket|ticket number|passengers?|pnr|record locator|baggage|checked bag|airfare|carrier|depart(?:ure|s)?|arriv(?:al|es)`,
  },
  Lodging: {
    name: String.raw`hotels?|motel|inn|hostel|lodge|resort|suites|airbnb|marriott|hilton|hyatt|sheraton|westin|radisson|courtyard|hampton|ibis|novotel|mercure|albergo|pension`,
    text: String.raw`room (?:rate|charge|no|number|tax)|room|folio|nights?|check[ -]?in|check[ -]?out|occupancy tax|lodging tax|city tax|arrival|zimmer|ubernachtung(?:en)?|chambre|nuitees?|habitacion|noches|notti`,
  },
  Transport: {
    name: String.raw`taxis?|cabs?|shuttles?|limo(?:usine)?|uber|lyft|parking|garage|car ?park|parkhaus|car rental|rent[ -]a[ -]car|hertz|avis|sixt|enterprise rent|shell|chevron|exxon(?:mobil)?|mobil|texaco|arco|aral|esso|fuel|petrol|gas station|tankstelle|transit|toll`,
    text: String.raw`gallons?|gal|ppg|pump|unleaded|diesel|octane|litres?|liters?|fuel|petrol|benzin|parking|entry time|exit time|license plate|fare|driver|trip|pick[ -]?up|drop[ -]?off|taxi|toll(?![ -]?free)|rental agreement|mileage|vehicle`,
  },
  Supplies: {
    name: String.raw`staples|office ?depot|officemax|office supplies|stationery|stationers|papeterie|hardware|home depot|lowe'?s|best buy|fedex office`,
    text: String.raw`paper|pens?|pencils?|notebooks?|toner|ink cartridge|stapler|folders?|binders?|envelopes?|batteries|cable|charger|adapter`,
  },
  Entertainment: {
    name: String.raw`cinemas?|theat(?:er|re)s?|museums?|museo|musee|bowling|arcade|stadium|arena|golf`,
    text: String.raw`admission|admit one|screen|seat|showtime|matinee|box office|exhibition|green fee`,
  },
}

const find = (words: string) => new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${words})(?![\p{L}\p{N}])`, 'gu')
const PATTERNS = (Object.keys(WORDS) as Guessable[]).map((category) => ({
  category,
  name: find(WORDS[category].name),
  text: find(WORDS[category].text),
}))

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
  const found = (pattern: RegExp, s: string) => new Set(s.match(pattern) ?? []).size
  const onPage = PATTERNS.map((p) => ({ category: p.category, score: found(p.text, page) }))
  // "Hilton Garden Inn Restaurant" names two things, and the page settles it.
  const named = PATTERNS.filter((p) => found(p.name, name) > 0).map((p) => p.category)
  if (named.length === 1) return named[0]
  if (named.length > 1) return clearWinner(onPage.map((s) => (named.includes(s.category) ? s : { ...s, score: 0 })), 1)
  return clearWinner(onPage, 2)
}
