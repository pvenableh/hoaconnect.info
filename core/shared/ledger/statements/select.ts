/**
 * Which statements a year needs (docs/spec-month-close.md §6.2; package Y.1).
 *
 * The tier, its name and whether it needs the cash set or the accrual set come
 * only from the jurisdiction rules table's rows in effect on the year's last day.
 * No threshold, tier name or report name is written here.
 *
 * Pure: no Directus, no Nuxt, no clock.
 */
import {
  communityKind, revenueFor, revenueMeasureOf, ruleInEffect, tierForRevenue,
  type CommunityKind, type JurisdictionRuleRow, type ReportTier,
} from "../rules/jurisdiction";
import { NO_RULES_LINE, type StatementId } from "./common";

/** The row's `basis` → the statements it needs (§6.2's table). */
export const STATEMENT_SETS: Readonly<Record<string, readonly StatementId[]>> = {
  cash: ["cash_receipts", "reserve_schedule", "special_assessments"],
  accrual_fund: ["balance_sheet", "revenues_expenses", "changes_in_fund_balances", "cash_flows", "reserve_schedule", "special_assessments"],
};

export interface StatementSet {
  /** The tier the revenue falls in; null when no row covers the community. */
  tier: ReportTier | null;
  /** The `report_tiers` row used (its citation is shown with the tier). */
  tierRule: JurisdictionRuleRow | null;
  /** The `revenue_measure` row used. */
  revenueRule: JurisdictionRuleRow | null;
  /** Total annual revenue by that row; null without one. */
  revenueCents: number | null;
  /** The tier's set first, then the rest of the other set: every statement once. */
  order: StatementId[];
  /** How many of `order` are the tier's own set (all of them when there is no tier). */
  tierCount: number;
  /** The cover line when no rules row covers the community. */
  cover: string | null;
  /** The `no_reserves_statement` row's wording, when the community has no reserve fund. */
  noReservesText: string | null;
  /** The `no_reserves_statement` row used. */
  noReservesRule: JurisdictionRuleRow | null;
}

export interface StatementSetQuery {
  rows: readonly JurisdictionRuleRow[];
  governingLaw: string | null | undefined;
  /** The community's jurisdiction and kind when known otherwise; else read from `governingLaw`. */
  community?: CommunityKind | null;
  /** The fiscal year's last day. */
  yearEnd: string;
  /** The year's lines, no closing entry: the revenue is read from them. */
  lines: ReadonlyArray<{ account: string; amount_cents: number }>;
  parcels?: number | null;
  hasReserveFund?: boolean;
}

function bothSets(): StatementId[] {
  return [...new Set([...STATEMENT_SETS.accrual_fund!, ...STATEMENT_SETS.cash!])];
}

export function statementSetFor(q: StatementSetQuery): StatementSet {
  const ck = q.community ?? communityKind(q.governingLaw);
  const find = (rule: string) => (ck ? ruleInEffect(q.rows, { jurisdiction: ck.jurisdiction, kind: ck.kind, rule, on: q.yearEnd }) : null);
  const tierRule = find("report_tiers");
  const revenueRule = find("revenue_measure");
  const measure = revenueMeasureOf(revenueRule);
  const revenueCents = measure ? revenueFor(q.lines, measure) : null;
  const tier = tierRule && revenueCents != null ? tierForRevenue(tierRule, revenueCents, { parcelOverride: find("parcel_override"), parcels: q.parcels }) : null;
  const noReservesRule = q.hasReserveFund ? null : find("no_reserves_statement");
  const noReservesText = typeof noReservesRule?.data?.text === "string" ? (noReservesRule.data.text as string) : null;

  const own = tier ? STATEMENT_SETS[tier.basis] : undefined;
  if (!tier || !own) {
    const order = bothSets();
    return { tier: null, tierRule, revenueRule, revenueCents, order, tierCount: order.length, cover: NO_RULES_LINE, noReservesText, noReservesRule };
  }
  const order = [...new Set([...own, ...bothSets()])];
  return { tier, tierRule, revenueRule, revenueCents, order, tierCount: own.length, cover: null, noReservesText, noReservesRule };
}
