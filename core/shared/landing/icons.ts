// The icons a community admin picks from, in plain words.
//
// Stored values are `lucide:<name>`; an admin never sees one. Names here are
// BARE on purpose: the client bundle scans source for `lucide:…`, and this list
// would otherwise ship in every visitor's JavaScript. The grid loads its icons
// when it opens.

export interface LandingIcon {
  /** Lucide name, without the collection. */
  name: string;
  /** What the admin reads (and a screen reader says). */
  label: string;
  /** Other everyday words that should find it, space separated. */
  words: string;
}
export interface LandingIconGroup {
  label: string;
  icons: LandingIcon[];
}

const i = (name: string, label: string, words: string): LandingIcon => ({ name, label, words });

export const LANDING_ICON_GROUPS: LandingIconGroup[] = [
  {
    label: "Building",
    icons: [
      i("building-2", "Building", "condo tower high-rise apartment property architecture"),
      i("building", "Mid-rise", "block boutique floors stories"),
      i("house", "Home", "house residence unit townhouse living"),
      i("door-open", "Door", "entrance entry lobby foyer doors"),
      i("app-window", "Window", "windows impact glass view"),
      i("bed-double", "Bedroom", "bed guest sleep suite"),
      i("bath", "Bathroom", "bath tub shower"),
      i("cooking-pot", "Kitchen", "cook cooking appliances stove"),
      i("sofa", "Lounge", "living room furniture clubroom couch lobby"),
      i("arrow-up-down", "Elevator", "lift elevators"),
      i("hard-hat", "Roof and works", "roof roofing construction concrete structural restoration reserve"),
      i("hammer", "Renovation", "renovated remodel capital improvement project"),
      i("wrench", "Maintenance", "repair repairs fix plumbing handyman service"),
      i("paint-roller", "Paint", "painting painted facade finish"),
      i("ruler", "Size", "square feet footage dimensions plan spacious"),
      i("layers", "Floors", "levels flooring tile stories"),
      i("key-round", "Key", "keys turnkey move-in ownership owner"),
      i("sparkles", "Highlight", "new special clean sparkling modern luxury"),
    ],
  },
  {
    label: "Outdoors",
    icons: [
      i("waves", "Water", "pool swim swimming ocean sea lake bay waterfront hot tub"),
      i("umbrella", "Beach", "sand shade rooftop cabana sunbed"),
      i("sun", "Sun", "sunny sunshine deck terrace light bright"),
      i("sunset", "Sunset", "sunrise evening view views rooftop"),
      i("trees", "Trees", "park landscaping landscape gardens courtyard woods"),
      i("leaf", "Green", "eco nature sustainable quiet calm plants"),
      i("flower-2", "Garden", "flower flowers planting courtyard"),
      i("mountain", "Mountain", "hills hiking trail view"),
      i("flame-kindling", "Fire pit", "bbq barbecue grill fire campfire outdoor"),
      i("anchor", "Marina", "dock boat boats harbor slip"),
      i("palmtree", "Palm tree", "tropical island palm vacation"),
      i("wind", "Breeze", "fresh air balcony patio hurricane wind"),
    ],
  },
  {
    label: "Safety",
    icons: [
      i("shield-check", "Security", "secure safe safety protected protection guard"),
      i("cctv", "Camera", "cameras surveillance video monitored cctv"),
      i("fence", "Gate", "gated fence fenced gates perimeter"),
      i("lock", "Lock", "locked access private secured"),
      i("key-square", "Key fob", "fob card keycard access entry"),
      i("bell-ring", "Alarm", "alarms alert intercom doorbell"),
      i("fire-extinguisher", "Fire safety", "fire sprinkler sprinklers extinguisher smoke"),
      i("lightbulb", "Lighting", "lights light led lit"),
      i("cloud-lightning", "Storm ready", "storm hurricane impact weather generator"),
      i("droplets", "Flood and water", "flood leak drainage plumbing pipes water"),
      i("badge-check", "Certified", "approved certified inspection inspected recertification passed compliant"),
      i("heart-pulse", "First aid", "health medical defibrillator emergency"),
    ],
  },
  {
    label: "Amenities",
    icons: [
      i("dumbbell", "Gym", "fitness exercise workout weights"),
      i("car", "Parking", "garage car cars covered valet spaces driveway"),
      i("plug-zap", "Car charging", "ev electric charger charging power"),
      i("bike", "Bikes", "bicycle bicycles cycling storage"),
      i("washing-machine", "Laundry", "washer dryer washing"),
      i("package", "Packages", "parcel delivery mail lockers storage"),
      i("wifi", "Wi-Fi", "internet wireless broadband cable"),
      i("air-vent", "Air conditioning", "ac cooling hvac heating air conditioner"),
      i("briefcase", "Work space", "office coworking business meeting"),
      i("concierge-bell", "Concierge", "front desk reception doorman service"),
      i("utensils", "Dining", "restaurant restaurants food eat grill barbecue"),
      i("wine", "Wine and social", "bar party drinks club entertaining"),
      i("gamepad-2", "Games", "game play arcade"),
      i("clapperboard", "Cinema", "movie theater theatre screening media"),
      i("book-open", "Library", "books reading read study"),
      i("volleyball", "Sports", "tennis pickleball basketball court courts ball"),
      i("archive", "Storage", "locker lockers closet storeroom"),
      i("accessibility", "Accessible", "wheelchair ramp ada access"),
      i("toy-brick", "Play area", "playground kids children toys"),
    ],
  },
  {
    label: "Neighborhood",
    icons: [
      i("map-pin", "Location", "address place near nearby central map"),
      i("map", "Map", "area district directions neighborhood"),
      i("footprints", "Walkable", "walk walking steps stroll"),
      i("bus", "Transit", "bus buses trolley transport public"),
      i("train-front", "Train", "rail metro subway station"),
      i("plane", "Airport", "flight travel fly"),
      i("shopping-bag", "Shops", "shopping store stores retail boutiques"),
      i("shopping-cart", "Groceries", "grocery supermarket market"),
      i("coffee", "Café", "coffee cafe cafes breakfast"),
      i("graduation-cap", "Schools", "school education university college"),
      i("hospital", "Hospital", "doctor clinic medical health"),
      i("landmark", "Landmark", "historic history art deco museum culture"),
      i("music", "Nightlife", "music concerts live entertainment"),
      i("palette", "Arts", "art gallery design creative"),
    ],
  },
  {
    label: "Money",
    icons: [
      i("piggy-bank", "Reserves", "savings saving save reserve funded"),
      i("trending-up", "Growth", "value rising appreciation investment increase"),
      i("circle-dollar-sign", "Price", "cost dollar fee fees dues low money"),
      i("wallet", "Payments", "pay payment wallet bills"),
      i("receipt", "Included", "bill bills utilities included tax taxes"),
      i("chart-column", "Numbers", "stats chart market analytics budget report"),
      i("percent", "Rate", "percentage financing mortgage interest"),
      i("hand-coins", "Rental income", "rent rental rentals income lease leasing"),
      i("file-text", "Documents", "document paperwork rules records minutes"),
      i("scale", "Legal", "law fair bylaws governance"),
      i("badge-dollar-sign", "For sale", "sale sell selling offer buy listing"),
    ],
  },
  {
    label: "People",
    icons: [
      i("users", "Community", "people neighbors neighbours residents owners members together"),
      i("user-round-check", "Management", "manager managed professional staff"),
      i("handshake", "Welcome", "volunteer volunteers partner agreement friendly"),
      i("heart", "Loved", "love care caring favorite"),
      i("dog", "Dogs", "dog pet pets puppy friendly"),
      i("cat", "Cats", "cat pet pets kitten"),
      i("baby", "Families", "baby family child children kids"),
      i("vote", "Voting", "vote board election elections decision"),
      i("megaphone", "News", "announcement announcements updates notice"),
      i("calendar-days", "Events", "calendar event date schedule gathering"),
      i("message-circle", "Contact", "chat message talk inquiry"),
      i("phone", "Phone", "call telephone"),
      i("mail", "Email", "mail letter inbox"),
      i("clock", "Hours", "time open 24 hour quiet minutes"),
      i("star", "Star", "best top rated featured quality"),
      i("award", "Award", "winner excellence prize"),
      i("check", "Check", "yes included done complete tick"),
      i("info", "Information", "about details help"),
    ],
  },
];

export const LANDING_ICONS: LandingIcon[] = LANDING_ICON_GROUPS.flatMap((g) => g.icons);

/**
 * The name to hand `<Icon>` for any stored value: `lucide:x`, a bare lucide
 * name, or the older `i-lucide-x` / `i-heroicons-x`. "" when there is none.
 */
export function iconSrc(value: string | null | undefined): string {
  const v = (value ?? "").trim();
  if (!v || v.includes(":")) return v;
  const old = /^i-(lucide|heroicons-outline|heroicons-solid|heroicons)-(.+)$/.exec(v);
  return old ? `${old[1]}:${old[2]}` : `lucide:${v}`;
}

/** Plain words for a stored icon, never its code. */
export function iconLabel(value: string | null | undefined): string {
  const src = iconSrc(value);
  if (!src) return "No icon";
  return LANDING_ICONS.find((x) => `lucide:${x.name}` === src)?.label ?? "Current icon";
}

const STOP = new Set(
  "a an and are at by for from has have in into is it its of on only or our over per that the this to with within you your all no not new fully hour welcome".split(" ")
);
const singular = (w: string) =>
  w.length > 4 && w.endsWith("ies") ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;
const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/wi-fi/g, "wifi")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(singular);

const INDEX = LANDING_ICONS.map((icon) => ({
  icon,
  label: wordsOf(icon.label),
  words: [...wordsOf(icon.words), ...wordsOf(icon.name)],
}));

/** 4 the label says it, 3 another word does, 2 / 1 the same from its first letters. */
function score(entry: (typeof INDEX)[number], word: string, prefix: boolean): number {
  if (entry.label.includes(word)) return 4;
  if (entry.words.includes(word)) return 3;
  if (!prefix) return 0;
  if (entry.label.some((w) => w.startsWith(word))) return 2;
  return entry.words.some((w) => w.startsWith(word)) ? 1 : 0;
}

function ranked(words: string[], prefix: boolean, every: boolean): LandingIcon[] {
  return INDEX.map((entry) => {
    const scores = words.map((w) => score(entry, w, prefix));
    const keep = every ? scores.every(Boolean) : scores.some(Boolean);
    return { icon: entry.icon, total: keep ? scores.reduce((a, b) => a + b, 0) : 0 };
  })
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total)
    .map((r) => r.icon);
}

/** The stored value of the best icon for some words, or "" when none fits. */
export function iconFor(text: string): string {
  const best = suggestIcons(text, 1)[0];
  return best ? `lucide:${best.name}` : "";
}

/** Icons for what the admin typed: every word if any icon has them all, else any word. */
export function searchIcons(query: string): LandingIcon[] {
  const all = wordsOf(query);
  const words = all.filter((w) => !STOP.has(w));
  const use = words.length ? words : all;
  if (!use.length) return [];
  const strict = ranked(use, true, true);
  return strict.length ? strict : ranked(use, true, false);
}

/** Up to `max` icons read from an item's own words. Whole words only, so nothing odd is offered. */
export function suggestIcons(text: string, max = 3): LandingIcon[] {
  const words = [...new Set(wordsOf(text).filter((w) => w.length > 1 && !STOP.has(w) && !/^\d+$/.test(w)))];
  return words.length ? ranked(words, false, false).slice(0, max) : [];
}
