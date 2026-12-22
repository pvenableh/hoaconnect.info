/**
 * The jurisdiction rules table, read (docs/spec-month-close.md §10; packages Y.1, Y.4).
 *
 * Report tiers, dollar limits, report names and the accrual rule are data, not
 * code: they live in `jurisdiction_rules`, one row per jurisdiction, kind and
 * effective date. This file only picks the row in effect and reads its values;
 * it holds no threshold, tier name, report name, day count or statute wording.
 *
 * Pure: no Directus, no Nuxt, no clock.
 */

/** The fields of a `jurisdiction_rules` row this reader uses. */
export interface JurisdictionRuleRow {
  id?: string;
  jurisdiction: string;
  community_kind: string;
  rule: string;
  effective_from: string;
  effective_to?: string | null;
  data?: Record<string, unknown> | null;
  citation?: string | null;
  source_url?: string | null;
  confirmed?: string | null;
  note?: string | null;
}

export interface CommunityKind {
  jurisdiction: string;
  kind: "condominium" | "hoa" | "cooperative";
}

/**
 * A community's jurisdiction and kind from `hoa_organizations.governing_law`
 * (spec §10.1). Null when the law is not one the table is keyed by yet.
 */
export function communityKind(governingLaw: string | null | undefined): CommunityKind | null {
  switch (governingLaw) {
    case "fl_718":
      return { jurisdiction: "US-FL", kind: "condominium" };
    case "fl_720":
      return { jurisdiction: "US-FL", kind: "hoa" };
    case "fl_719":
      return { jurisdiction: "US-FL", kind: "cooperative" };
    default:
      return null;
  }
}

/**
 * The row in effect on a day (spec §10.1): `effective_from` ≤ day < `effective_to`
 * (null: open), for the jurisdiction and kind, falling back to kind `any`.
 * When two rows of the same kind match, the later `effective_from` wins.
 */
export function ruleInEffect<R extends JurisdictionRuleRow>(
  rows: readonly R[],
  q: { jurisdiction: string; kind: string; rule: string; on: string },
): R | null {
  const live = rows.filter(
    (r) => r.jurisdiction === q.jurisdiction && r.rule === q.rule && r.effective_from <= q.on && (r.effective_to == null || q.on < r.effective_to),
  );
  const latest = (list: R[]) => list.sort((a, b) => (a.effective_from < b.effective_from ? 1 : a.effective_from > b.effective_from ? -1 : 0))[0] ?? null;
  return latest(live.filter((r) => r.community_kind === q.kind)) ?? latest(live.filter((r) => r.community_kind === "any"));
}

/** One tier of a `report_tiers` row: amounts in cents, `to` open when absent. */
export interface ReportTier {
  code: string;
  name: string;
  from: number;
  to?: number | null;
  basis: string;
}

export function tiersOf(row: JurisdictionRuleRow | null | undefined): ReportTier[] {
  const tiers = (row?.data as { tiers?: unknown } | null | undefined)?.tiers;
  if (!Array.isArray(tiers)) return [];
  return tiers
    .filter((t): t is ReportTier => !!t && typeof t === "object" && typeof (t as ReportTier).code === "string" && typeof (t as ReportTier).from === "number")
    .map((t) => ({ code: t.code, name: String(t.name ?? t.code), from: t.from, to: typeof t.to === "number" ? t.to : null, basis: String(t.basis ?? "") }));
}

/** The `revenue_measure` row's values: credit balance of accounts `accounts_from`..`accounts_to`, less `less`. */
export interface RevenueMeasure {
  accounts_from: string;
  accounts_to: string;
  less: string[];
}

export function revenueMeasureOf(row: JurisdictionRuleRow | null | undefined): RevenueMeasure | null {
  const d = row?.data as Partial<RevenueMeasure> | null | undefined;
  if (!d || typeof d.accounts_from !== "string" || typeof d.accounts_to !== "string") return null;
  return { accounts_from: d.accounts_from, accounts_to: d.accounts_to, less: Array.isArray(d.less) ? d.less.map(String) : [] };
}

/**
 * Total annual revenue by the measure (spec-month-close §6.2): the credit balance of
 * the accounts in range, less the accounts in `less`, from the year's lines (no closing).
 */
export function revenueFor(lines: ReadonlyArray<{ account: string; amount_cents: number }>, m: RevenueMeasure): number {
  let cents = 0;
  for (const l of lines) {
    if (l.account >= m.accounts_from && l.account <= m.accounts_to) cents -= l.amount_cents;
    if (m.less.includes(l.account)) cents -= l.amount_cents;
  }
  return cents;
}

/**
 * The tier for a revenue: the row's tier with `from` ≤ revenue < `to` (open `to`
 * when absent). A `parcel_override` row moves the tier to its `code` when the
 * community has at least `min_parcels` parcels.
 */
export function tierForRevenue(
  tiersRow: JurisdictionRuleRow | null | undefined,
  revenueCents: number,
  opts: { parcelOverride?: JurisdictionRuleRow | null; parcels?: number | null } = {},
): ReportTier | null {
  const tiers = tiersOf(tiersRow);
  const o = opts.parcelOverride?.data as { min_parcels?: unknown; code?: unknown } | null | undefined;
  if (o && typeof o.min_parcels === "number" && typeof o.code === "string" && (opts.parcels ?? 0) >= o.min_parcels) {
    const forced = tiers.find((t) => t.code === o.code);
    if (forced) return forced;
  }
  return tiers.find((t) => t.from <= revenueCents && (t.to == null || revenueCents < t.to)) ?? null;
}
