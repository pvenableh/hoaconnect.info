/**
 * Report tier and deadline reminders, read from the jurisdiction rules table
 * (docs/spec-month-close.md §10.3; package Y.4, plan call 11).
 *
 * Every number, name, day count and citation here comes from a row. This file
 * holds none: a new state or a changed statute is a new row, not a release.
 * Reminders, not legal advice: callers show NOT_LEGAL_ADVICE beside them.
 * Pure: no Directus, no clock.
 */
import { communityKind, ruleInEffect, tierForRevenue, tiersOf, type JurisdictionRuleRow, type ReportTier } from "./jurisdiction";

export interface ReminderSource {
  citation: string | null;
  effective_from: string;
  confirmed: string | null;
}

export interface ReportReminders {
  /** False when no row covers the community: the app says "No reporting rules for your state yet." */
  covered: boolean;
  tier: (ReportTier & ReminderSource) | null;
  /** The next tier up and how far revenue is from it; null at the top tier. */
  nextTier: { name: string; at_cents: number; gap_cents: number; per_unit_month_cents: number | null } | null;
  deadlines: { prepare_by: string | null; give_owners_by: string | null; after_complete_days: number | null; source: ReminderSource } | null;
  website: { threshold: number; unit: "units" | "parcels"; days: number | null; applies: boolean; source: ReminderSource } | null;
  tax: { forms: string[]; due: string; /** The day the words work out to, when they can be read. */ due_on: string | null; source: ReminderSource } | null;
  /** Column of the row's own open question, shown with the item (the row's `note`). */
  notes: string[];
}

export interface ReminderQuery {
  rows: readonly JurisdictionRuleRow[];
  governingLaw: string | null | undefined;
  /** The fiscal year's last day (YYYY-MM-DD). */
  yearEnd: string;
  revenueCents: number | null;
  /** Units (or parcels) in the community. */
  units?: number | null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** A day plus n days, as YYYY-MM-DD (UTC, so no clock or zone drift). */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** "15th day of the 4th month" after the year's last day → that day (`2027-04-15` for a year ending 2026-12-31); null when the words are another shape. */
export function dueDayFromWords(yearEnd: string, words: string): string | null {
  const m = /(\d{1,2})(?:st|nd|rd|th)\s+day\s+of\s+the\s+(\d{1,2})(?:st|nd|rd|th)\s+month/i.exec(words);
  const y = /^(\d{4})-(\d{2})/.exec(yearEnd);
  if (!m || !y) return null;
  const idx = Number(y[1]) * 12 + (Number(y[2]) - 1) + Number(m[2]);
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
}

const sourceOf = (r: JurisdictionRuleRow): ReminderSource => ({ citation: r.citation ?? null, effective_from: r.effective_from, confirmed: r.confirmed ?? null });

export function reportReminders(q: ReminderQuery): ReportReminders {
  const ck = communityKind(q.governingLaw);
  const find = (rule: string, jurisdiction?: string, kind?: string) =>
    ck || jurisdiction ? ruleInEffect(q.rows, { jurisdiction: jurisdiction ?? ck!.jurisdiction, kind: kind ?? ck!.kind, rule, on: q.yearEnd }) : null;
  const notes: string[] = [];
  const keep = (r: JurisdictionRuleRow | null) => { if (r?.note) notes.push(r.note); return r; };

  const tiersRow = keep(find("report_tiers"));
  const tierPicked = tiersRow && q.revenueCents != null ? tierForRevenue(tiersRow, q.revenueCents, { parcelOverride: find("parcel_override"), parcels: q.units }) : null;
  const tier = tierPicked && tiersRow ? { ...tierPicked, ...sourceOf(tiersRow) } : null;

  let nextTier: ReportTier | null = null;
  if (tier && tiersRow) {
    nextTier = tiersOf(tiersRow).filter((t) => t.from > tier.from).sort((a, b) => a.from - b.from)[0] ?? null;
  }
  const units = q.units && q.units > 0 ? q.units : null;
  const gap = nextTier && q.revenueCents != null ? Math.max(0, nextTier.from - q.revenueCents) : 0;

  const dRow = keep(find("report_deadlines"));
  const prep = num(dRow?.data?.prepare_days);
  const latest = num(dRow?.data?.deliver_latest_days);
  const wRow = keep(find("website_posting"));
  const minUnits = num(wRow?.data?.min_units);
  const minParcels = num(wRow?.data?.min_parcels);
  const tRow = ruleInEffect(q.rows, { jurisdiction: "US", kind: "any", rule: "tax_return", on: q.yearEnd });

  return {
    covered: !!(tiersRow || dRow || wRow),
    tier,
    nextTier: nextTier ? { name: nextTier.name, at_cents: nextTier.from, gap_cents: gap, per_unit_month_cents: units ? Math.round(gap / units / 12) : null } : null,
    deadlines: dRow
      ? { prepare_by: prep != null ? addDays(q.yearEnd, prep) : null, give_owners_by: latest != null ? addDays(q.yearEnd, latest) : null, after_complete_days: num(dRow.data?.deliver_after_complete_days), source: sourceOf(dRow) }
      : null,
    website: wRow && (minUnits != null || minParcels != null)
      ? { threshold: (minUnits ?? minParcels) as number, unit: minUnits != null ? "units" : "parcels", days: num(wRow.data?.days), applies: units != null && units >= ((minUnits ?? minParcels) as number), source: sourceOf(wRow) }
      : null,
    tax: tRow && Array.isArray(tRow.data?.forms) ? { forms: (tRow.data!.forms as unknown[]).map(String), due: String(tRow.data?.due ?? ""), due_on: dueDayFromWords(q.yearEnd, String(tRow.data?.due ?? "")), source: sourceOf(tRow) } : null,
    notes,
  };
}
