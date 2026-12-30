/**
 * What a payment's amount is, by the past rates (docs/spec-past-books.md §6.4).
 * Pure, in cents. It reads each home's bills from `owedTable` and says whether
 * an amount is dues, an assessment, both, or neither. The app proposes; a
 * person confirms.
 */
import { addMonths, type OwedMonth } from "./past-rates";

/** How far ahead a payment may be for an assessment that is not billed yet. */
export const AHEAD_MONTHS = 6;
/** The most months of dues one payment is still read as dues. */
const DUES_MONTHS = 12;

export interface ChargeLine {
  fundId: string | null;
  cents: number;
}

/** One bill of one home: a month's dues, or one assessment's amount. */
export interface Charge {
  month: string;
  cents: number;
  title: string;
  lines: ChargeLine[];
}

export interface HomeCharges {
  dues: Charge[];
  assessments: Charge[];
}

/** Each home's bills, oldest first. Months on or after `startMonth` are not past bills. */
export function chargesByHome(owed: ReadonlyMap<string, readonly OwedMonth[]>, startMonth: string | null): Map<string, HomeCharges> {
  const out = new Map<string, HomeCharges>();
  for (const [unitId, months] of owed) {
    const home: HomeCharges = { dues: [], assessments: [] };
    for (const m of months) {
      if (startMonth && m.month >= startMonth) continue;
      const bills = new Map<string, { stream: string; charge: Charge }>();
      for (const l of m.lines) {
        const key = l.stream === "dues" ? "dues" : `a:${l.rateId ?? l.title}`;
        const bill = bills.get(key) ?? { stream: l.stream, charge: { month: m.month, cents: 0, title: l.title, lines: [] } };
        bill.charge.cents += l.cents;
        bill.charge.lines.push({ fundId: l.fundId, cents: l.cents });
        bills.set(key, bill);
      }
      for (const { stream, charge } of bills.values()) (stream === "dues" ? home.dues : home.assessments).push(charge);
    }
    out.set(unitId, home);
  }
  return out;
}

export type ChargeMatch =
  | { type: "dues" }
  | { type: "assessment"; assessment: Charge }
  | { type: "both"; assessment: Charge; dues: Charge }
  | { type: "neither" };

/** The bill in force for the month the money arrived: the latest up to it, else the first after. */
const nearest = (list: readonly Charge[], arrived: string): Charge | undefined =>
  [...list].reverse().find((c) => c.month <= arrived) ?? list[0];

/**
 * What `amountCents`, arriving on `date`, is for this home. One month's dues
 * first (an assessment of the same amount stays dues until someone says
 * otherwise), then an assessment, then an assessment plus a month's dues, then
 * several months of dues. Null when the rates cannot say: the home has no dues
 * on record and no assessment of this amount.
 */
export function matchCharge(home: HomeCharges | undefined, amountCents: number, date: string): ChargeMatch | null {
  if (!home || !(amountCents > 0)) return null;
  const arrived = date.slice(0, 7);
  const horizon = addMonths(arrived, AHEAD_MONTHS);
  if (home.dues.some((d) => d.cents === amountCents)) return { type: "dues" };

  const billed = home.assessments.filter((a) => a.month <= horizon);
  const exact = nearest(billed.filter((a) => a.cents === amountCents), arrived);
  if (exact) return { type: "assessment", assessment: exact };

  for (const a of billed) {
    const rest = amountCents - a.cents;
    const dues = nearest(home.dues.filter((d) => d.cents === rest), arrived);
    if (dues) return { type: "both", assessment: a, dues };
  }

  if (home.dues.some((d) => amountCents % d.cents === 0 && amountCents / d.cents <= DUES_MONTHS)) return { type: "dues" };
  return home.dues.length ? { type: "neither" } : null;
}

const money = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The sentence a person reads beside the suggestion. */
export function chargeReason(match: Exclude<ChargeMatch, { type: "dues" }>, amountCents: number): string {
  if (match.type === "assessment") return `Equal to the assessment "${match.assessment.title}"`;
  if (match.type === "both") return `The assessment "${match.assessment.title}" (${money(match.assessment.cents)}) and a month of dues (${money(match.dues.cents)})`;
  return `${money(amountCents)} is not this home's dues or an assessment. Check what it is.`;
}
