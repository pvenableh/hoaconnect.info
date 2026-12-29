/**
 * The vendor pack (docs/spec-bank-learner.md §4, row 5): a small built-in list
 * of payees whose category is nearly the same for every community.
 *
 * A hit is a suggestion, never strong, and counts nowhere until a person
 * confirms a row with it. It names a category only (the community's vendor
 * directory is its own). Left out on purpose: marketplaces and big-box stores
 * (Amazon, Home Depot, Lowe's, Walmart, Costco, Target), payment apps and
 * processors (PayPal, Venmo, Square), Apple, Microsoft, bare Google and Intuit,
 * restaurants and gas stations: what they sold is not knowable from the payee.
 *
 * Matching is on the payee key (`payee-key.ts`), whole words only; the longest
 * match wins. Pure: no Directus.
 */
import type { ExpenseCategory } from "#core/shared/finance/categories";
import { payeeOfRow, type PayeeKeyInput } from "./payee-key";

export interface PackEntry {
  match: { mode: "prefix" | "exact"; key: string };
  category: ExpenseCategory;
}

const prefix = (key: string, category: ExpenseCategory): PackEntry => ({ match: { mode: "prefix", key }, category });

export const VENDOR_PACK: readonly PackEntry[] = [
  // Power, gas, water, waste
  prefix("duke energy", "utilities"),
  prefix("florida power", "utilities"),
  prefix("fpl", "utilities"),
  prefix("pacific gas", "utilities"),
  prefix("pg e", "utilities"),
  prefix("southern california edison", "utilities"),
  prefix("con edison", "utilities"),
  prefix("dominion energy", "utilities"),
  prefix("georgia power", "utilities"),
  prefix("xcel energy", "utilities"),
  prefix("centerpoint energy", "utilities"),
  prefix("national grid", "utilities"),
  prefix("american water", "utilities"),
  prefix("waste management", "utilities"),
  prefix("republic services", "utilities"),
  prefix("waste connections", "utilities"),
  prefix("city of water", "utilities"),
  prefix("water utility", "utilities"),
  prefix("electric coop", "utilities"),
  // Internet, cable, phone and gas
  prefix("breezeline", "utilities"),
  prefix("comcast", "utilities"),
  prefix("xfinity", "utilities"),
  prefix("spectrum", "utilities"),
  prefix("at and t", "utilities"),
  prefix("att", "utilities"),
  prefix("teco peoples gas", "utilities"),
  prefix("teco people gas", "utilities"),
  prefix("florida city gas", "utilities"),
  // Elevators
  prefix("otis", "maintenance"),
  prefix("kone", "maintenance"),
  prefix("schindler", "maintenance"),
  prefix("tk elevator", "maintenance"),
  // Pool supplies and pest control
  prefix("leslies pool", "maintenance"),
  prefix("leslie s pool", "maintenance"),
  prefix("pool corp", "maintenance"),
  prefix("scp pool", "maintenance"),
  prefix("orkin", "maintenance"),
  prefix("terminix", "maintenance"),
  prefix("rollins", "maintenance"),
  // HOA management software
  prefix("appfolio", "management"),
  prefix("buildium", "management"),
  prefix("vantaca", "management"),
  prefix("townsq", "management"),
  prefix("frontsteps", "management"),
  prefix("caliber", "management"),
  // State filings and insurers
  prefix("secretary of state", "taxes_licenses"),
  prefix("sos annual report", "taxes_licenses"),
  prefix("state farm", "insurance"),
  prefix("citizens property", "insurance"),
  prefix("travelers", "insurance"),
  prefix("hartford", "insurance"),
  prefix("liberty mutual", "insurance"),
  prefix("chubb", "insurance"),
  prefix("nationwide insurance", "insurance"),
  prefix("allstate", "insurance"),
];

const hits = (e: PackEntry, key: string): boolean =>
  e.match.mode === "exact" ? key === e.match.key : key === e.match.key || key.startsWith(`${e.match.key} `);

/** The pack's category for a payee key; the longest matching entry wins. Null when none. */
export function packCategory(key: string): ExpenseCategory | null {
  if (!key) return null;
  let best: PackEntry | null = null;
  for (const e of VENDOR_PACK) if (hits(e, key) && (!best || e.match.key.length > best.match.key.length)) best = e;
  return best?.category ?? null;
}

/**
 * What `suggestLines` takes as `facts.pack` for a row: money out only, a key,
 * never a person rail (Zelle, Venmo, Cash App, "payment to"). `payeeKey` is the
 * row's stored key, when it has one.
 */
export function packFact(row: PayeeKeyInput & { amount: number | string | null | undefined; payeeKey?: string | null }): { category: string } | null {
  if (!(Number(row.amount) < 0)) return null;
  const payee = payeeOfRow(row);
  if (payee.rail === "person") return null;
  const category = packCategory(row.payeeKey || payee.key);
  return category ? { category } : null;
}
