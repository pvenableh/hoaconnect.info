/**
 * Finance levels — what a community's books do in the app (docs/spec-finance-levels.md).
 *
 * One code path for every level. A level only decides which surfaces exist and
 * which routes answer; with funds off, everything sits in Operating. Nothing
 * else in the codebase names a level: the nav, the server check and the client
 * all ask `featureOn`.
 *
 * The level lives in the org's `modules` map as `modules.finance_level`, and is
 * a ceiling: a feature is on when the level includes it AND its own toggle is
 * not `false`.
 *
 * Pure: no Directus, no clock.
 */

export type FinanceLevel = "records" | "collect" | "track";

export type FinanceFeature =
  | "financial_reports"
  | "payments"
  | "expenses"
  | "funds"
  | "bank_feed"
  | "receivables"
  | "quickbooks";

/** The `modules` key the level is stored under. */
export const FINANCE_LEVEL_KEY = "finance_level";

/** Unset or unknown reads as this (Decided 3). */
export const DEFAULT_FINANCE_LEVEL: FinanceLevel = "collect";

const LEVEL_ORDER: readonly FinanceLevel[] = ["records", "collect", "track"];

/** The features each level adds on top of the one below it. */
const ADDED_AT: Record<FinanceLevel, readonly FinanceFeature[]> = {
  records: ["financial_reports"],
  collect: ["payments", "expenses", "receivables"],
  track: ["funds", "bank_feed", "quickbooks"],
};

function featuresOf(level: FinanceLevel): FinanceFeature[] {
  const upTo = LEVEL_ORDER.indexOf(level);
  return LEVEL_ORDER.slice(0, upTo + 1).flatMap((l) => ADDED_AT[l]);
}

export const FINANCE_FEATURES: readonly FinanceFeature[] = LEVEL_ORDER.flatMap((l) => ADDED_AT[l]);

export const FINANCE_FEATURE_LABELS: Record<FinanceFeature, string> = {
  financial_reports: "Financial reports",
  payments: "Dues, charges and online payments",
  expenses: "Expenses and spending approvals",
  funds: "Funds, transfers and assessments",
  bank_feed: "Bank feed",
  receivables: "Receivables workspace",
  quickbooks: "QuickBooks",
};

/** The level cards on Setup › Features, and what a future plan maps onto. No prices. */
export const FINANCE_LEVELS: ReadonlyArray<{
  readonly key: FinanceLevel;
  readonly label: string;
  readonly blurb: string;
  readonly features: readonly FinanceFeature[];
}> = [
  {
    key: "records",
    label: "Records",
    blurb: "Your bookkeeper keeps the books. The app holds the reports you post for owners and the board.",
    features: featuresOf("records"),
  },
  {
    key: "collect",
    label: "Collect",
    blurb: "Dues, charges, online payments, expenses and past years' bank statements, with reports posted beside them.",
    features: featuresOf("collect"),
  },
  {
    key: "track",
    label: "Track",
    blurb: "Everything in Collect, plus funds, transfers, special assessments, per-fund reports and your bank's feed beside them.",
    features: featuresOf("track"),
  },
];

export function isFinanceLevel(value: unknown): value is FinanceLevel {
  return value === "records" || value === "collect" || value === "track";
}

export function isFinanceFeature(key: string): key is FinanceFeature {
  return (FINANCE_FEATURES as readonly string[]).includes(key);
}

/** The level in a `modules` map; unset, malformed or unknown reads `collect`. */
export function financeLevelOf(modules: unknown): FinanceLevel {
  if (!modules || typeof modules !== "object") return DEFAULT_FINANCE_LEVEL;
  const v = (modules as Record<string, unknown>)[FINANCE_LEVEL_KEY];
  return isFinanceLevel(v) ? v : DEFAULT_FINANCE_LEVEL;
}

export function levelIncludes(level: FinanceLevel, feature: FinanceFeature): boolean {
  return featuresOf(level).includes(feature);
}

/** A missing or null key is on; anything but `false` is on (today's `moduleOn` rule). */
function toggleOn(modules: unknown, key: string): boolean {
  if (!modules || typeof modules !== "object") return true;
  const v = (modules as Record<string, unknown>)[key];
  return v === undefined || v === null ? true : v !== false;
}

/** Is any money surface on? False once the level and toggles switch all of finance off. */
export function anyFinanceOn(modules: unknown): boolean {
  return FINANCE_FEATURES.some((f) => featureOn(modules, f));
}

/**
 * Whether a module key is on. A finance feature needs the level and its own
 * toggle; any other key follows the plain toggle rule.
 */
export function featureOn(modules: unknown, key: string): boolean {
  if (!isFinanceFeature(key)) return toggleOn(modules, key);
  if (!levelIncludes(financeLevelOf(modules), key)) return false;
  // The Records level's own features are the floor of every level: the level is
  // their switch, so a stored `false` never turns them off (a Records community
  // with reports off had no Money at all). An operator lock still does.
  return isFloorFeature(key) || toggleOn(modules, key);
}

/** On at every level, whatever its own toggle says: what Records itself gives. */
export function isFloorFeature(key: string): boolean {
  return (ADDED_AT.records as readonly string[]).includes(key);
}

/**
 * The orgs the billing worker should generate dues, late fees and autopay
 * for: those with `payments` on. A Records org is skipped.
 */
export function orgsToBill<T extends { readonly modules?: unknown }>(orgs: readonly T[]): T[] {
  return orgs.filter((o) => featureOn(o.modules, "payments"));
}

export interface LevelChangeState {
  readonly openCharges: number;
  readonly activeSchedules: number;
  readonly fundsWithBalance: ReadonlyArray<{ readonly name: string; readonly cents: number }>;
  /** Dues lines billing a fund other than Operating (`linesToPause`): they pause without funds. */
  readonly linesToPause?: ReadonlyArray<{ readonly name: string; readonly lines: number }>;
}

export interface LevelChangeResult {
  readonly allowed: boolean;
  readonly reason?: string;
  /** Features the move turns off, in level order. */
  readonly hides: FinanceFeature[];
  readonly warnings: string[];
}

function dollars(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Moving between levels (Decided 6): down is allowed with warnings and the
 * data stays; Records is refused while open charges or active schedules remain.
 */
export function levelChange(from: FinanceLevel, to: FinanceLevel, state: LevelChangeState): LevelChangeResult {
  const kept = new Set(featuresOf(to));
  const hides = featuresOf(from).filter((f) => !kept.has(f));
  if (from === to) return { allowed: true, hides: [], warnings: [] };

  if (to === "records" && (state.openCharges > 0 || state.activeSchedules > 0)) {
    const parts: string[] = [];
    if (state.openCharges > 0) parts.push(plural(state.openCharges, "open charge", "open charges"));
    if (state.activeSchedules > 0) parts.push(plural(state.activeSchedules, "active billing schedule", "active billing schedules"));
    return {
      allowed: false,
      reason: `Records can't be chosen while ${parts.join(" and ")} remain. Settle or end them first.`,
      hides,
      warnings: [],
    };
  }

  const warnings: string[] = [];
  if (hides.length) {
    warnings.push(`${hides.map((f) => FINANCE_FEATURE_LABELS[f]).join(", ")} will be hidden. Nothing is deleted; choose ${levelLabel(from)} again to bring it back.`);
  }
  if (hides.includes("bank_feed")) {
    // Decided 5 (docs/spec-bank-accounts.md): the bank stops syncing but stays connected, and Plaid bills it, until an admin disconnects it.
    warnings.push("A connected bank stops syncing but stays connected. To end it, disconnect it under Setup, Bank accounts, before you switch.");
  }
  if (hides.includes("funds")) {
    for (const l of state.linesToPause ?? []) {
      warnings.push(`${plural(l.lines, "dues line bills", "dues lines bill")} ${l.name} and will stop until funds are back. Months that fall due meanwhile are never billed.`);
    }
    for (const f of state.fundsWithBalance) {
      if (f.cents !== 0) warnings.push(`${f.name} still holds ${dollars(f.cents)}. It stays on record, and new money can only go to Operating.`);
    }
  }
  return { allowed: true, hides, warnings };
}

export function levelLabel(level: FinanceLevel): string {
  return FINANCE_LEVELS.find((l) => l.key === level)?.label ?? level;
}
