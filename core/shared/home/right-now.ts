// "Right now" (docs/plan-home-right-now.md): the building's situation at the
// top of every home, one plain sentence and one button a row, and the "Show"
// control that lets a person with hats on both sides look at one at a time.
//
// Pure. The rows' facts come from the tiles' reads (useHomeTileValues), so a
// fact shown both as a row and as a tile is read once.
import { HOME_ROLE_ORDER, type HomeRole } from "./roles";
import { TILE_CATALOG, type TileKey, type TileSide } from "./tiles";

/** What the home shows: everything, the community a person helps run, or their own home. */
export type HomeLens = "all" | "building" | "home";

const BUILDING_HATS: readonly HomeRole[] = ["admin", "manager", "board", "team"];
const HOME_HATS: readonly HomeRole[] = ["owner", "tenant"];

/** The side a hat is on. */
export const sideOfHat = (r: HomeRole): Exclude<TileSide, "both"> => (HOME_HATS.includes(r) ? "home" : "building");

/** The control shows only for a person with hats on both sides. */
export function showsLens(roles: readonly HomeRole[]): boolean {
  return roles.some((r) => BUILDING_HATS.includes(r)) && roles.some((r) => HOME_HATS.includes(r));
}

/** The hats a lens keeps. "all", or a person the control does not show for, keeps every hat. */
export function hatsFor(roles: readonly HomeRole[], lens: HomeLens): HomeRole[] {
  if (lens === "all" || !showsLens(roles)) return [...roles];
  return roles.filter((r) => sideOfHat(r) === lens);
}

/** Does a tile belong on this side? */
export function tileFits(key: TileKey, lens: HomeLens): boolean {
  if (lens === "all") return true;
  const side = TILE_CATALOG[key].side;
  return side === "both" || side === lens;
}

export const LENS_ITEMS: { value: HomeLens; label: string }[] = [
  { value: "all", label: "Everything" },
  // Not "The building": the strip above already has "Building" (the feed).
  { value: "building", label: "Community" },
  { value: "home", label: "My home" },
];

/** Each hat's rows, in the order the hat reads them. */
export const RIGHT_NOW: Record<HomeRole, readonly TileKey[]> = {
  admin: ["past-due", "open-requests", "votes-open", "acks-outstanding", "contracts-ending", "next-meeting"],
  manager: ["open-communities", "oldest-open"],
  board: ["past-due", "votes-open", "funds", "contracts-ending", "next-meeting"],
  team: ["due-this-week", "area-queue"],
  owner: ["balance", "my-notices", "my-votes", "my-requests", "next-meeting"],
  tenant: ["my-notices", "my-requests", "next-in-building"],
};

/** At most this many rows that ask for something; calm rows are folded into one line, so they are not counted. */
export const RIGHT_NOW_CAP = 6;

/** The row keys for a set of hats, deduped, the widest hat's first. A tile whose needs are unmet is dropped by `allowed`. */
/**
 * Rows that tell the same fact from two hats: the first (the community's)
 * stands for both. A board member who owns a home read "5 votes open" and
 * "5 votes are waiting for you" one above the other; their own vote is still
 * a card in Needs you.
 */
const SAME_FACT: ReadonlyArray<readonly [TileKey, TileKey]> = [["votes-open", "my-votes"]];

export function rightNowKeys(roles: readonly HomeRole[], allowed?: ReadonlySet<TileKey> | ((k: TileKey) => boolean)): TileKey[] {
  const ok = (k: TileKey) => (!allowed ? true : typeof allowed === "function" ? allowed(k) : allowed.has(k));
  const out: TileKey[] = [];
  for (const r of HOME_ROLE_ORDER) {
    if (!roles.includes(r)) continue;
    for (const k of RIGHT_NOW[r]) if (!out.includes(k) && ok(k)) out.push(k);
  }
  return out.filter((k) => !SAME_FACT.some(([keep, drop]) => k === drop && out.includes(keep)));
}

export type RowLevel = "urgent" | "attention" | "info" | "calm";

export interface RightNowRow {
  key: TileKey;
  level: RowLevel;
  /** One plain sentence. */
  say: string;
  /** The button; none on a calm row. */
  action: { label: string; route: string } | null;
}

export interface RowFacts {
  key: TileKey;
  say?: string;
  tone?: "bad" | "warn" | "good" | null;
  calm?: boolean;
  action?: { label: string; route: string } | null;
  value?: string;
  sub?: string;
}

const RANK: Record<RowLevel, number> = { urgent: 0, attention: 1, info: 2, calm: 3 };

export function levelOf(f: Pick<RowFacts, "tone" | "calm">): RowLevel {
  if (f.tone === "bad") return "urgent";
  if (f.tone === "warn") return "attention";
  if (f.calm || f.tone === "good") return "calm";
  return "info";
}

/** Rows ranked: urgent, attention, info, calm; within a level, the hats' order. The rows that ask for something are capped; calm rows are all kept. */
export function rankRows(facts: readonly RowFacts[]): RightNowRow[] {
  const rows = facts.map((f, i) => {
    const level = levelOf(f);
    const def = TILE_CATALOG[f.key];
    const say = f.say ?? [def.label, f.value, f.sub].filter(Boolean).join(" · ");
    const action = level === "calm" ? null : f.action === undefined ? { label: def.action, route: def.route } : f.action;
    return { row: { key: f.key, level, say, action } as RightNowRow, i };
  });
  rows.sort((a, b) => RANK[a.row.level] - RANK[b.row.level] || a.i - b.i);
  const asks = rows.filter((r) => r.row.level !== "calm").slice(0, RIGHT_NOW_CAP);
  return [...asks, ...rows.filter((r) => r.row.level === "calm")].map((r) => r.row);
}

/**
 * The band's one-line summary. Every row with a button counts, so the number
 * matches the buttons a person sees; "All clear" only when every row is calm.
 */
export function rightNowSummary(rows: readonly RightNowRow[]): string {
  const n = rows.filter((r) => r.level !== "calm").length;
  if (!rows.length) return "";
  return n === 0 ? "All clear" : n === 1 ? "1 thing for you" : `${n} things for you`;
}

/** The summary's colour: green when all clear, amber when a row is red or amber, plain otherwise. */
export function rightNowTone(rows: readonly RightNowRow[]): "clear" | "warn" | "plain" {
  if (rows.some((r) => r.level === "urgent" || r.level === "attention")) return "warn";
  return rows.every((r) => r.level === "calm") ? "clear" : "plain";
}
