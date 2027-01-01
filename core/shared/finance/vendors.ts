/**
 * Vendors on expenses (docs/plan-finance-dashboard.md §4a). Pure.
 *
 * - `vendorLabel`: what a vendor is called (company, else contact name).
 * - `searchVendors`: the expense form's field. Matches the vendor's name and
 *   its other names (the `payment_names` rows), so "FPL" finds Florida Power
 *   & Light. A match is on whole words of a name, or the start of a word.
 * - `nearMatches`: shown before "Add X as a Vendor", so a typo or a trailing
 *   "LLC" does not become a second vendor.
 * - `tidyGroups`: expenses that carry only typed text, one row per distinct name.
 * - `mergePlan`: what Merge Vendors moves, so the route and the tests agree.
 */
import { nameKey } from "../bank/payment-names";
import { REFERENCE } from "../vendors/history";

export interface DirectoryVendor {
  id: string;
  company?: string | null;
  name?: string | null;
  status?: string | null;
  category?: string | null;
  default_category?: string | null;
}

export interface VendorName {
  vendor: string;
  name: string;
  end_date?: string | null;
}

export const vendorLabel = (v: Pick<DirectoryVendor, "company" | "name"> | null | undefined): string =>
  (v?.company || v?.name || "").trim() || "Vendor";

const words = (s: string) => nameKey(s).split(" ").filter(Boolean);

export interface VendorHit {
  id: string;
  label: string;
  /** The other name that matched, when the vendor's own did not. */
  matchedName: string | null;
  default_category: string | null;
  category: string | null;
}

const matchesWords = (query: string[], text: string): boolean => {
  const have = words(text);
  return query.every((q) => have.some((w) => w.startsWith(q)));
};

/** Active vendors whose name or other names fit what was typed; own name before other names, then A to Z. */
export function searchVendors(vendors: readonly DirectoryVendor[], names: readonly VendorName[], typed: string, limit = 8): VendorHit[] {
  const q = words(typed);
  const out: Array<VendorHit & { rank: number }> = [];
  for (const v of vendors) {
    if (v.status === "archived" || v.status === "inactive") continue;
    const label = vendorLabel(v);
    // One on file and never hired is offered only once its name is typed.
    if (v.status === REFERENCE && !q.length) continue;
    const own = [v.company, v.name].filter(Boolean) as string[];
    let matchedName: string | null = null;
    let rank = 9;
    if (!q.length) rank = 5;
    else if (own.some((o) => nameKey(o) === nameKey(typed))) rank = 0;
    else if (own.some((o) => matchesWords(q, o))) rank = 1;
    else {
      const other = names.find((n) => n.vendor === v.id && !n.end_date && (nameKey(n.name) === nameKey(typed) || matchesWords(q, n.name)));
      if (other) {
        matchedName = other.name;
        rank = nameKey(other.name) === nameKey(typed) ? 0 : 2;
      }
    }
    if (rank < 9) out.push({ id: v.id, label, matchedName, default_category: v.default_category ?? null, category: v.category ?? null, rank });
  }
  out.sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label));
  return out.slice(0, limit).map(({ rank: _r, ...hit }) => hit);
}

/** Bigram overlap, 0 to 1. */
function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = (s: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) ?? 0) + 1);
    return m;
  };
  const x = grams(a);
  const y = grams(b);
  let shared = 0;
  for (const [g, n] of x) shared += Math.min(n, y.get(g) ?? 0);
  return (2 * shared) / (a.length - 1 + b.length - 1);
}

/** Vendors that look like the typed name though it matched none: "Acme Roofing" near "Acme Roofing LLC". */
export function nearMatches(vendors: readonly DirectoryVendor[], names: readonly VendorName[], typed: string, limit = 3): VendorHit[] {
  const key = nameKey(typed);
  if (key.length < 3) return [];
  const out: Array<VendorHit & { score: number }> = [];
  for (const v of vendors) {
    if (v.status === "archived") continue;
    const candidates = [v.company, v.name, ...names.filter((n) => n.vendor === v.id && !n.end_date).map((n) => n.name)].filter(Boolean) as string[];
    let best = 0;
    for (const c of candidates) {
      const k = nameKey(c);
      if (!k) continue;
      const contained = k.includes(key) || key.includes(k) ? 0.85 : 0;
      best = Math.max(best, contained, similarity(key, k));
    }
    if (best >= 0.6) out.push({ id: v.id, label: vendorLabel(v), matchedName: null, default_category: v.default_category ?? null, category: v.category ?? null, score: best });
  }
  out.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  return out.slice(0, limit).map(({ score: _s, ...hit }) => hit);
}

export interface TidyGroup {
  /** The typed text as most often written. */
  name: string;
  key: string;
  count: number;
  total: number;
  expenseIds: string[];
}

/** Counted expenses with typed text and no directory vendor, one group per distinct name (case, spacing and punctuation aside). */
export function tidyGroups(expenses: ReadonlyArray<{ id: string; vendor?: string | null; vendor_ref?: unknown; amount?: unknown; status?: string | null }>): TidyGroup[] {
  const groups = new Map<string, TidyGroup & { spellings: Map<string, number> }>();
  const empty = (name: string, key: string): TidyGroup & { spellings: Map<string, number> } => ({ name, key, count: 0, total: 0, expenseIds: [], spellings: new Map() });
  for (const e of expenses) {
    if (e.vendor_ref) continue;
    if (!["submitted", "approved", "paid"].includes(String(e.status ?? ""))) continue;
    const typed = String(e.vendor ?? "").replace(/\s+/g, " ").trim();
    const key = nameKey(typed);
    if (!key) continue;
    const g = groups.get(key) ?? empty(typed, key);
    g.count += 1;
    g.total = Math.round((g.total + Number(e.amount ?? 0)) * 100) / 100;
    g.expenseIds.push(e.id);
    g.spellings.set(typed, (g.spellings.get(typed) ?? 0) + 1);
    groups.set(key, g);
  }
  return [...groups.values()]
    .map(({ spellings, ...g }) => ({ ...g, name: [...spellings.entries()].sort((a, b) => b[1] - a[1] || Number(/[A-Z]/.test(b[0])) - Number(/[A-Z]/.test(a[0])) || a[0].localeCompare(b[0]))[0]![0] }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

/** Every collection that points at `hoa_vendors`, with the field that does (core/server/generated/directus-layout.json `m2o`). */
export const VENDOR_RELATIONS: ReadonlyArray<{ collection: string; field: string; scoped: boolean }> = [
  { collection: "payment_expenses", field: "vendor_ref", scoped: true },
  { collection: "bank_transactions", field: "vendor", scoped: true },
  { collection: "bank_row_lines", field: "vendor", scoped: true },
  { collection: "payment_names", field: "vendor", scoped: true },
  // A loan's lender (docs/plan-loan-tracking.md §3.1).
  { collection: "hoa_loans", field: "lender", scoped: true },
  // Their people, and their proposals and contracts (docs/spec-vendor-history.md).
  { collection: "vendor_contacts", field: "vendor", scoped: true },
  { collection: "vendor_records", field: "vendor", scoped: true },
  { collection: "hoa_channels", field: "vendor", scoped: true },
  { collection: "hoa_responsibility_assignees", field: "vendor", scoped: true },
  // The project's vendor list is a junction: no organization of its own.
  { collection: "hoa_projects_vendors", field: "hoa_vendors_id", scoped: false },
];

export type MergeRefusal = "same" | "missing" | "other_community" | "archived";

/** Why two vendors may not be merged, or null. `keep` stays; `drop` is archived. */
export function mergeRefusal(
  keep: { id: string; organization?: string | null } | null | undefined,
  drop: { id: string; organization?: string | null; status?: string | null } | null | undefined,
  orgId: string,
): { reason: MergeRefusal; message: string } | null {
  if (!keep || !drop) return { reason: "missing", message: "Choose two vendors of this community." };
  if (keep.id === drop.id) return { reason: "same", message: "Choose two different vendors." };
  if (keep.organization !== orgId || drop.organization !== orgId) return { reason: "other_community", message: "Both vendors must belong to this community." };
  return null;
}
