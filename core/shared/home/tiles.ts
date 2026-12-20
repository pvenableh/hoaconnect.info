// The home's tiles (docs/plan-home-hybrid.md (a), (d)): two to six numbers each
// person chooses, in the order they choose, saved to their account per
// community. Pure: which tiles exist, which a set of hats may pick, the
// defaults, and how a saved layout meets today's catalog (`mergeLayout`).
//
// Locked tiles are an upsell, so they are shown only to the person who pays
// (an admin hat); residents and the board never see a locked row, the tile is
// simply not in their catalog.
import { HOME_ROLE_ORDER, type HomeRole } from "./roles";

/** At most this many tiles on a home. */
export const TILE_CAP = 6;
/** Defaults for a person with several hats stop at this many. */
export const MULTI_HAT_DEFAULTS = 4;

export type TileKey =
  // admin
  | "past-due"
  | "collected"
  | "open-requests"
  | "members"
  | "owners-tenants"
  | "occupancy"
  | "email-engagement"
  | "acks-outstanding"
  | "forms-outstanding"
  | "ai-briefing"
  | "payments"
  | "unread"
  | "votes-open"
  | "new-requests"
  | "new-neighbours"
  | "funds"
  // manager
  | "open-communities"
  | "hours-to-finish"
  | "oldest-open"
  | "open-by-community"
  // board
  | "contracts-ending"
  | "signatures"
  | "next-meeting"
  | "budget-used"
  // team
  | "tasks-done"
  | "due-this-week"
  | "area-queue"
  // owner, tenant
  | "balance"
  | "my-requests"
  | "paid-this-year"
  | "management-contact"
  | "next-in-building"
  | "recent-documents"
  | "my-votes"
  | "my-notices";

/** The small mark under a tile's number. */
export type TileMark = "sparkline" | "ring" | "meter" | "bars" | "strip" | null;

/** What a tile needs to be offered: a module switched on, or a plan feature. */
export interface TileNeeds {
  module?: string;
  feature?: "forms" | "ai";
}

/**
 * Which side of a person's life a tile is about (docs/plan-home-right-now.md §2):
 * the community they help run, their own home, or both. The home's "Show"
 * control filters by it for a person with hats on both sides.
 */
export type TileSide = "building" | "home" | "both";

export interface TileDef {
  key: TileKey;
  label: string;
  side: TileSide;
  /** The plain next step the tile offers ("Follow up"); a read may say a sharper one. */
  action: string;
  /** One line for the catalog sheet. */
  blurb: string;
  mark: TileMark;
  /** Org-relative page the tile opens. */
  route: string;
  needs?: TileNeeds;
  /** For a locked admin row: the action that unlocks it. */
  unlock?: { action: string; path: string; reason: string };
}

const PLANS = "/admin/settings/organization?tab=subscription";

export const TILE_CATALOG: Record<TileKey, TileDef> = {
  "past-due": { key: "past-due", label: "Past due", side: "building", action: "Follow up", blurb: "Owed past its due date, of all that is owed", mark: "meter", route: "/admin/receivables" },
  collected: { key: "collected", label: "Collected", side: "building", action: "See payments", blurb: "Money in this month, with the last 12", mark: "sparkline", route: "/admin/payments" },
  "open-requests": { key: "open-requests", label: "Open requests", side: "building", action: "See requests", blurb: "Open requests by age", mark: "bars", route: "/admin/requests" },
  members: { key: "members", label: "Members", side: "building", action: "See members", blurb: "People in the community", mark: null, route: "/admin/members" },
  "owners-tenants": { key: "owners-tenants", label: "Owners vs tenants", side: "building", action: "See members", blurb: "Who lives in the homes", mark: "meter", route: "/admin/members" },
  occupancy: { key: "occupancy", label: "Occupancy", side: "building", action: "See homes", blurb: "Homes lived in", mark: "ring", route: "/admin/units" },
  "email-engagement": { key: "email-engagement", label: "Email engagement", side: "building", action: "See email", blurb: "Open rate over 30 days", mark: "sparkline", route: "/admin/email" },
  "acks-outstanding": { key: "acks-outstanding", label: "Acknowledgments", side: "building", action: "Remind them", blurb: "Notices people still owe", mark: null, route: "/admin/announcements" },
  "forms-outstanding": {
    key: "forms-outstanding",
    label: "Forms to sign", side: "building", action: "Remind them",
    blurb: "Signatures still owed",
    mark: null,
    route: "/admin/announcements",
    needs: { feature: "forms" },
    unlock: { action: "See plans", path: PLANS, reason: "On Plus" },
  },
  "ai-briefing": {
    key: "ai-briefing",
    label: "AI briefing", side: "building", action: "Read it",
    blurb: "Your assistant's saved briefing",
    mark: null,
    route: "/admin/boardroom",
    needs: { feature: "ai" },
    unlock: { action: "See plans", path: PLANS, reason: "With the AI add-on" },
  },
  payments: {
    key: "payments",
    label: "Payments", side: "building", action: "See payments",
    blurb: "Paid online this month",
    mark: "sparkline",
    route: "/admin/payments",
    needs: { module: "payments" },
    unlock: { action: "Turn on payments", path: "/admin/settings/payments", reason: "Payments are off" },
  },
  unread: { key: "unread", label: "Unread messages", side: "both", action: "Open messages", blurb: "Conversations waiting", mark: null, route: "/inbox" },

  "open-communities": { key: "open-communities", label: "Open", side: "building", action: "Work the queue", blurb: "Open requests across your communities", mark: null, route: "/manage/inquiries" },
  "hours-to-finish": { key: "hours-to-finish", label: "Hours to finish", side: "building", action: "See requests", blurb: "Average hours to finish, 8 weeks", mark: "sparkline", route: "/manage/inquiries" },
  "oldest-open": { key: "oldest-open", label: "Oldest open", side: "building", action: "Open it", blurb: "The request that has waited longest", mark: null, route: "/manage/inquiries" },
  "open-by-community": { key: "open-by-community", label: "Open by community", side: "building", action: "See requests", blurb: "Where the work is", mark: "bars", route: "/manage/inquiries" },

  "contracts-ending": { key: "contracts-ending", label: "Contracts ending", side: "building", action: "Review contracts", blurb: "Vendor contracts ending in 90 days", mark: null, route: "/vendors" },
  signatures: { key: "signatures", label: "Signatures", side: "building", action: "See forms", blurb: "Forms signed so far", mark: "ring", route: "/board", needs: { feature: "forms" } },
  "next-meeting": { key: "next-meeting", label: "Next meeting", side: "both", action: "See meeting", blurb: "When and where", mark: null, route: "/meetings", needs: { module: "meetings" } },
  "budget-used": { key: "budget-used", label: "Budget used", side: "building", action: "See budget", blurb: "Spent of this year's budget", mark: "meter", route: "/financials", needs: { module: "funds" } },

  "tasks-done": { key: "tasks-done", label: "Tasks done", side: "building", action: "See tasks", blurb: "Done this month of all you hold", mark: "ring", route: "/tasks" },
  "due-this-week": { key: "due-this-week", label: "Due this week", side: "building", action: "See tasks", blurb: "Your tasks, day by day", mark: "strip", route: "/tasks" },
  "area-queue": { key: "area-queue", label: "Area queue", side: "building", action: "Work the queue", blurb: "Waiting in your areas", mark: null, route: "/tasks" },

  balance: { key: "balance", label: "Balance", side: "home", action: "See payments", blurb: "What you owe now, or your next dues", mark: null, route: "/payments" },
  "my-requests": { key: "my-requests", label: "My requests", side: "home", action: "See requests", blurb: "Your open requests and where they stand", mark: null, route: "/requests" },
  "paid-this-year": { key: "paid-this-year", label: "Paid this year", side: "home", action: "See payments", blurb: "Paid of this year's charges", mark: "ring", route: "/payments" },
  "management-contact": { key: "management-contact", label: "Management", side: "home", action: "Get help", blurb: "Who to call", mark: null, route: "/support" },
  "next-in-building": { key: "next-in-building", label: "Next in your building", side: "home", action: "See what's on", blurb: "The next event or meeting", mark: null, route: "/meetings", needs: { module: "meetings" } },
  "recent-documents": { key: "recent-documents", label: "Recent documents", side: "home", action: "See documents", blurb: "Newest shared files", mark: null, route: "/documents" },
  "votes-open": { key: "votes-open", label: "Open votes", side: "building", action: "See votes", blurb: "Votes open now, and how many have voted", mark: "ring", route: "/polls", needs: { module: "polls" } },
  "new-requests": { key: "new-requests", label: "New requests", side: "building", action: "See requests", blurb: "Requests sent in the last 7 days", mark: "strip", route: "/admin/requests" },
  "new-neighbours": { key: "new-neighbours", label: "New neighbours", side: "building", action: "Say hello", blurb: "People who joined in the last 30 days", mark: null, route: "/admin/members" },
  funds: { key: "funds", label: "Funds", side: "both", action: "See funds", blurb: "What the community holds, and the reserve's progress", mark: "ring", route: "/financials", needs: { module: "funds" } },
  "my-votes": { key: "my-votes", label: "Your votes", side: "home", action: "Vote", blurb: "Votes waiting for you", mark: null, route: "/polls", needs: { module: "polls" } },
  "my-notices": { key: "my-notices", label: "Your notices", side: "home", action: "Read them", blurb: "Notices to acknowledge and forms to sign", mark: null, route: "/announcements" },
};

export const ALL_TILE_KEYS = Object.keys(TILE_CATALOG) as TileKey[];
export const isTileKey = (v: unknown): v is TileKey => typeof v === "string" && v in TILE_CATALOG;

/** Each role's catalog (in catalog-sheet order) and its defaults (a prefix choice, in order). */
export const ROLE_TILES: Record<HomeRole, { catalog: readonly TileKey[]; defaults: readonly TileKey[] }> = {
  admin: {
    catalog: [
      "past-due",
      "collected",
      "open-requests",
      "members",
      "owners-tenants",
      "occupancy",
      "email-engagement",
      "acks-outstanding",
      "forms-outstanding",
      "ai-briefing",
      "payments",
      "unread",
      "votes-open",
      "new-requests",
      "new-neighbours",
      "funds",
    ],
    defaults: ["past-due", "open-requests", "members"],
  },
  manager: {
    catalog: ["open-communities", "hours-to-finish", "oldest-open", "open-by-community", "unread", "new-requests"],
    defaults: ["open-communities", "hours-to-finish"],
  },
  board: {
    catalog: ["past-due", "collected", "contracts-ending", "signatures", "members", "next-meeting", "budget-used", "votes-open", "funds", "new-neighbours"],
    defaults: ["past-due", "collected", "contracts-ending"],
  },
  team: {
    catalog: ["tasks-done", "due-this-week", "area-queue", "next-meeting"],
    defaults: ["tasks-done", "due-this-week"],
  },
  owner: {
    catalog: ["balance", "my-requests", "paid-this-year", "next-meeting", "management-contact", "my-votes", "my-notices", "funds"],
    defaults: ["balance", "my-requests"],
  },
  tenant: {
    catalog: ["my-requests", "next-in-building", "management-contact", "recent-documents", "my-notices"],
    defaults: ["my-requests", "next-in-building"],
  },
};

/** What the community has: modules switched on, plan features. */
export interface TileContext {
  /** Module keys switched on. A module absent from the map counts as on. */
  modules?: Record<string, boolean>;
  features?: { forms?: boolean; ai?: boolean };
}

export interface CatalogEntry {
  def: TileDef;
  /** Locked: shown (admin only) greyed, with what unlocks it; cannot be added. */
  locked: boolean;
}

export interface TileOffer {
  /** The catalog sheet's rows, in order. */
  catalog: CatalogEntry[];
  /** Keys that may be on the home now (catalog minus locked). */
  allowed: Set<TileKey>;
  /** The defaults for these hats, allowed only. */
  defaults: TileKey[];
}

const ordered = (roles: readonly HomeRole[]) => HOME_ROLE_ORDER.filter((r) => roles.includes(r));

function met(needs: TileNeeds | undefined, ctx: TileContext): boolean {
  if (!needs) return true;
  if (needs.module && ctx.modules?.[needs.module] === false) return false;
  if (needs.feature && ctx.features?.[needs.feature] === false) return false;
  return true;
}

/** The catalog for a set of hats: the union of each hat's, first hat's order wins. */
export function tilesFor(roles: readonly HomeRole[], ctx: TileContext = {}): TileOffer {
  const hats = ordered(roles);
  const pays = hats.includes("admin");
  const seen = new Set<TileKey>();
  const catalog: CatalogEntry[] = [];
  for (const r of hats) {
    for (const k of ROLE_TILES[r].catalog) {
      if (seen.has(k)) continue;
      seen.add(k);
      const def = TILE_CATALOG[k];
      const ok = met(def.needs, ctx);
      if (ok) catalog.push({ def, locked: false });
      else if (pays && def.unlock) catalog.push({ def, locked: true });
    }
  }
  const allowed = new Set(catalog.filter((c) => !c.locked).map((c) => c.def.key));
  return { catalog, allowed, defaults: defaultTiles(hats, allowed) };
}

/**
 * One hat: its defaults. Several: dealt round-robin in role order (the first
 * hat's first, the second hat's first, the first hat's second…) up to 4, so a
 * person with more hats gets a bigger catalog, not a busier home.
 */
export function defaultTiles(roles: readonly HomeRole[], allowed?: ReadonlySet<TileKey>): TileKey[] {
  const hats = ordered(roles);
  const lists = hats.map((r) => ROLE_TILES[r].defaults.filter((k) => !allowed || allowed.has(k)));
  if (hats.length <= 1) return [...(lists[0] ?? [])].slice(0, TILE_CAP);
  const out: TileKey[] = [];
  const depth = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < depth && out.length < MULTI_HAT_DEFAULTS; i++) {
    for (const l of lists) {
      const k = l[i];
      if (k && !out.includes(k)) out.push(k);
      if (out.length >= MULTI_HAT_DEFAULTS) break;
    }
  }
  return out;
}

/** What the account stores for one community. */
export interface SavedLayout {
  tiles: string[];
  roles: HomeRole[];
  at?: string;
}

/** Known keys, once each, capped: what a write keeps. */
export function cleanTiles(keys: readonly unknown[], allowed?: ReadonlySet<TileKey>): TileKey[] {
  const out: TileKey[] = [];
  for (const k of keys) {
    if (!isTileKey(k) || out.includes(k)) continue;
    if (allowed && !allowed.has(k)) continue;
    out.push(k);
    if (out.length >= TILE_CAP) break;
  }
  return out;
}

/**
 * The layout to show (plan (d), merge rules):
 *  1. nothing saved → the hats' defaults;
 *  2. saved keys not allowed today (a hat lost, a module off, a tile retired)
 *     are hidden on read (storage keeps them until the next save);
 *  3. new catalog tiles are never added on their own;
 *  4. a hat the saved layout did not know adds that hat's first default, under the cap;
 *  5. at most six.
 */
export function mergeLayout(saved: SavedLayout | null | undefined, offer: Pick<TileOffer, "allowed" | "defaults">, roles: readonly HomeRole[]): TileKey[] {
  if (!saved || !Array.isArray(saved.tiles)) return offer.defaults.slice(0, TILE_CAP);
  const out = cleanTiles(saved.tiles, offer.allowed);
  const known = new Set(saved.roles ?? []);
  for (const r of ordered(roles)) {
    if (known.has(r) || out.length >= TILE_CAP) continue;
    const first = ROLE_TILES[r].defaults.find((k) => offer.allowed.has(k));
    if (first && !out.includes(first)) out.push(first);
  }
  return out.slice(0, TILE_CAP);
}
