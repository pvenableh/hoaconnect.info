/**
 * What a payment covers, in words (docs/spec-payments-owner.md §2.8.3). Reads
 * the quote's lines in the order given, which is the order they are booked in;
 * it never sorts or splits them.
 */
import { ORDER_RULES, type ApplyOrder, type ChargeKind } from "../funds/allocate";
import type { Bill, BillLine } from "./bills";
import type { QuoteLine } from "./quote";

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

const MONTHS = /^(January|February|March|April|May|June|July|August|September|October|November|December) /;

/** "December dues" as it is; "Roof assessment" → "the roof assessment". */
function named(title: string): string {
  if (MONTHS.test(title) || title === "Dues" || /^\d/.test(title)) return title;
  const lower = /^[A-Z][a-z]/.test(title) ? title[0]!.toLowerCase() + title.slice(1) : title;
  return `the ${lower}`;
}

function feeName(kind: ChargeKind, cents: number, owesCents: number): string {
  if (kind === "interest") return `${usd(cents)} of interest`;
  if (kind === "collection_cost") return `${usd(cents)} of collection costs`;
  return cents >= owesCents ? `the ${usd(cents)} late fee` : `${usd(cents)} of the late fee`;
}

const list = (names: string[]): string =>
  names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

const capital = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

export function coversSentence(
  lines: QuoteLine[],
  opts: {
    /** To name a line by its bill. */
    bills: Bill[];
    order: ApplyOrder;
    /** Ticked bill keys the amount does not reach. */
    untouched?: string[];
    /** The done state's past tense. */
    paid?: boolean;
  },
): { sentence: string; orderNote: string | null } {
  const billOf = new Map<string, Bill>();
  for (const b of opts.bills) for (const l of b.lines) billOf.set(l.chargeId, b);
  const paidBy = new Map(lines.map((l) => [l.chargeId, l]));
  // A brought-forward fees part ranks as a late fee but is older fees and interest, not "the late fee".
  const forward = new Set(opts.bills.flatMap((b) => b.lines.filter((l) => l.broughtForward).map((l) => l.chargeId)));
  const forwardName = (cents: number) => `${usd(cents)} of fees and interest brought forward`;

  const names: string[] = [];
  const reached: Bill[] = [];
  for (const line of lines) {
    const bill = billOf.get(line.chargeId);
    if (bill && !reached.includes(bill)) reached.push(bill);
    if (line.kind !== "charge") {
      names.push(forward.has(line.chargeId) ? forwardName(line.cents) : feeName(line.kind, line.cents, line.owesCents));
      continue;
    }
    if (!bill) {
      names.push(line.cents >= line.owesCents ? `${named(line.title)} in full` : `${usd(line.cents)} of ${named(line.title)}`);
      continue;
    }
    // The bill's non-fee lines are said once, where the first of them comes.
    const mine = bill.lines.filter((l) => l.kind === "charge");
    if (lines.find((l) => mine.some((m) => m.chargeId === l.chargeId))?.chargeId !== line.chargeId) continue;
    const full = mine.every((m) => {
      const p = paidBy.get(m.chargeId);
      return m.owesCents <= 0 || (!!p && p.cents >= p.owesCents);
    });
    const cents = mine.reduce((s, m) => s + (paidBy.get(m.chargeId)?.cents ?? 0), 0);
    // A pinned or mixed bill is named by the line when its title is not one thing.
    const title = bill.pinned ? line.title : bill.title;
    names.push(full ? `${named(title)} in full` : `${usd(cents)} of ${named(title)}`);
  }

  const more = names.length - 3;
  const said = more > 0 ? `${names.slice(0, 3).join(", ")} and ${more} more ${more === 1 ? "bill" : "bills"}` : list(names);
  const sentences = said ? [`${opts.paid ? "You paid" : "This pays"} ${said}.`] : [];

  const unpaid: BillLine[] = reached.flatMap((b) => b.lines.filter((l) => l.kind !== "charge" && l.owesCents > 0 && !paidBy.has(l.chargeId)));
  const stays: string[] = [];
  for (const key of opts.untouched ?? []) {
    const bill = opts.bills.find((b) => b.key === key);
    if (!bill || reached.includes(bill)) continue;
    const title = capital(named(bill.title));
    stays.push(`${title} ${/(dues|charges|fees)$/i.test(bill.title) ? "stay" : "stays"} unpaid.`);
  }
  for (const l of unpaid) {
    const name = forward.has(l.chargeId)
      ? forwardName(l.owesCents)
      : l.kind === "late_fee" ? `The ${usd(l.owesCents)} late fee` : capital(feeName(l.kind, l.owesCents, l.owesCents));
    stays.push(`${name} stays unpaid.`);
  }

  return {
    sentence: [...sentences, ...stays].join(" "),
    orderNote: ORDER_RULES[opts.order].pinned.length
      ? "Your community applies every payment to interest and fees first, then to dues."
      : null,
  };
}
