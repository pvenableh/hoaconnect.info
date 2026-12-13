/**
 * Interest taken back when money is entered late (docs/spec-payments-desk.md
 * §19.3; package 4.9c). A check received on the 5th but recorded after
 * interest was posted through the 15th leaves interest for days the balance
 * was not owed. The posted lines stay (books rule 18 checks each against what
 * was recorded when it was posted); the excess comes back as a credit. Pure.
 *
 * The credit itself pays what is still owed, so the figure is worked until it
 * stops moving: the household ends where recording on the day would have left
 * it. The day received is charged, as it is when recording on the day.
 */
import { applyCredit, type AllocCharge, type ApplyOrder } from "../funds/allocate";
import { addDays, interestFor, type RateChange } from "./interest";

/** A posted interest line: its parent, its cents, its first and last day. */
export interface PostedInterest {
  parent: string;
  cents: number;
  from: string;
  to: string;
}

export interface TakeBackInput {
  /** The household's interest lines ending after `receivedOn`. */
  lines: readonly PostedInterest[];
  /** The charges those lines are on. */
  parents: ReadonlyMap<string, { dueDate: string; amountCents: number }>;
  /** Every other allocation on each parent (not this payment's, nor its credit's). */
  others: ReadonlyMap<string, ReadonlyArray<{ date: string; cents: number }>>;
  /** What this payment put on each charge. */
  paid: ReadonlyMap<string, number>;
  receivedOn: string;
  history: readonly RateChange[];
  /** The household's charges as they stand with this payment booked. */
  open: readonly AllocCharge[];
  order: ApplyOrder;
}

/** The excess over the lines, for these cents paid on each parent the day received. */
function excessFor(input: TakeBackInput, paid: ReadonlyMap<string, number>): number {
  const from = addDays(input.receivedOn, 1);
  let out = 0;
  for (const line of input.lines) {
    const parent = input.parents.get(line.parent);
    const cents = paid.get(line.parent) ?? 0;
    if (!parent || cents <= 0 || line.to <= input.receivedOn) continue;
    const others = [...(input.others.get(line.parent) ?? [])];
    const base = { chargeId: line.parent, dueDate: parent.dueDate, amountCents: parent.amountCents };
    const after = addDays(line.from, -1);
    const was = interestFor({ ...base, paid: others }, after, line.to, input.history);
    const now = interestFor({ ...base, paid: [...others, { date: from, cents }] }, after, line.to, input.history);
    out += Math.max(0, Math.min(line.cents, was) - now);
  }
  return out;
}

export function interestTakeBackCents(input: TakeBackInput): number {
  let back = excessFor(input, input.paid);
  // The credit lands on what is still owed, which stops more interest: again until it settles.
  for (let i = 0; i < 20 && back > 0; i++) {
    const paid = new Map(input.paid);
    for (const l of applyCredit(back, [...input.open], input.order, "")) {
      if (l.chargeId) paid.set(l.chargeId, (paid.get(l.chargeId) ?? 0) + l.amountCents);
    }
    const next = excessFor(input, paid);
    if (next <= back) break;
    back = next;
  }
  return back;
}
