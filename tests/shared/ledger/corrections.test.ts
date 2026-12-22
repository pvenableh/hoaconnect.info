/**
 * Corrections (S10; spec L17, L19, L36, G10, §8): a source changed after it posted is reversed and posted again on
 * ONE day, so no month counts it twice, and a rebuild neither undoes that nor counts it again. Made-up ids only.
 */
import { describe, expect, it } from "vitest";
import { deriveLedger, planPosting, planRebuild, type DeriveInput, type StoredEntry } from "#core/shared/ledger/books/derive";
import { trialBalance } from "#core/shared/ledger/books/trial-balance";
import { applyLockedMonths, type DraftEntry } from "#core/shared/ledger/books/draft";
import { expectBalanced } from "./helpers";

const input = (over: Partial<DeriveInput> = {}): DeriveInput => ({
  operatingFund: "OP",
  today: "2026-12-22",
  mode: "test",
  bankAccounts: [{ id: "OPB", fund: "OP" }, { id: "RSB", fund: "RS" }],
  charges: [],
  transactions: [],
  allocations: [],
  expenses: [],
  transfers: [],
  deposits: [],
  ...over,
});
const charge = (over: Record<string, unknown> = {}) => ({ id: "c1", status: "open", member: "m1", unit: "u1", fund: "OP", amount: 340, due_date: "2026-05-01", request_type: "monthly_dues", ...over });
const bill = (over: Record<string, unknown> = {}) => ({ id: "e1", status: "paid", category: "management", fund: "OP", amount: 900, paid_date: "2026-01-15", ...over });
const payment = (method: string, amount = 340) => ({
  charges: [charge()],
  transactions: [{ id: "t1", status: "succeeded", method, received_on: "2026-06-10" }],
  allocations: [{ id: "a1", kind: "payment", amount, date: "2026-06-10", transaction: "t1", payment_request: "c1", fund: "OP", member: "m1" }],
});

/** The stored ledger, as the writer keeps it: ids, dates and which entry a reversal undoes. */
function book(stored: StoredEntry[], write: readonly DraftEntry[], remove: readonly string[] = []): StoredEntry[] {
  const out = stored.filter((s) => !remove.includes(s.id));
  for (const e of write) {
    expectBalanced(e);
    expect(out.some((s) => s.source_key === e.source_key)).toBe(false);
    const undoes = e.reverses_key ? out.find((s) => s.source_key === e.reverses_key)! : null;
    if (e.reverses_key) expect(undoes).toBeTruthy();
    out.push({ id: `${e.source_key}#${e.entry_date}`, source_key: e.source_key, kind: e.kind, period: e.period, entry_date: e.entry_date, reverses: undoes?.id ?? null, lines: e.lines });
  }
  return out;
}
const post = (stored: StoredEntry[], i: DeriveInput, today: string, locked: ReadonlySet<string> = new Set()) => {
  const run = (s: StoredEntry[]) => planPosting(deriveLedger({ ...i, today }).entries, s, { today, reverseMissing: true, place: (e) => applyLockedMonths(e, locked) });
  const plan = run(stored);
  const after = book(stored, plan.write);
  expect(run(after).write).toEqual([]); // posting again writes nothing
  return { write: plan.write, stored: after };
};
/** The rebuild, run twice: the second run must change nothing. */
const rebuild = (stored: StoredEntry[], i: DeriveInput, locked: ReadonlySet<string> = new Set()) => {
  const derived = deriveLedger(i).entries;
  const plan = planRebuild(derived, stored, locked);
  const after = book(stored, plan.write, plan.remove);
  if (!plan.refused.length) expect(planRebuild(derived, after, locked)).toEqual({ remove: [], write: [], refused: [] });
  return { plan, stored: after };
};
/** An account's balance in dollars at the end of a day, over all funds (or one). */
const balance = (stored: StoredEntry[], account: string, asOf: string, fund?: string) =>
  stored.filter((s) => s.entry_date! <= asOf).flatMap((s) => s.lines).filter((l) => l.account === account && (!fund || l.fund === fund)).reduce((n, l) => n + l.amount_cents, 0) / 100;
const days = (write: readonly DraftEntry[]) => write.map((w) => [w.source_key, w.entry_date]);

describe("a correction is dated the edit day, both halves", () => {
  it("L17: a May charge corrected in June keeps May as it was; June carries the difference", () => {
    const first = post([], input({ charges: [charge()] }), "2026-05-02");
    const { write, stored } = post(first.stored, input({ charges: [charge({ amount: 300 })] }), "2026-06-20");
    expect(days(write)).toEqual([["rev:L1:payment_requests:c1:1", "2026-06-20"], ["L1:payment_requests:c1~1", "2026-06-20"]]);
    expect(balance(stored, "4000", "2026-05-31")).toBe(-340);
    expect(balance(stored, "4000", "2026-06-19")).toBe(-340);
    expect(balance(stored, "4000", "2026-06-20")).toBe(-300);
  });

  it("L17: a charge whose type changes moves rule, and is still one correction on one day", () => {
    const first = post([], input({ charges: [charge()] }), "2026-05-02");
    const { write, stored } = post(first.stored, input({ charges: [charge({ request_type: "assessment" })] }), "2026-06-20");
    expect(new Set(write.map((w) => w.entry_date))).toEqual(new Set(["2026-06-20"]));
    expect(balance(stored, "1100", "2026-06-19")).toBe(340);
    expect(balance(stored, "1100", "2026-06-20")).toBe(340);
    expect(balance(stored, "4010", "2026-06-19")).toBe(0);
  });

  it("L36: a payment whose method changes is reversed and posted again on the edit day, not twice in between", () => {
    const first = post([], input(payment("zelle")), "2026-06-11");
    const { write, stored } = post(first.stored, input(payment("check")), "2026-08-04");
    expect(days(write)).toEqual([["rev:L7:payment_transactions:t1:1", "2026-08-04"], ["L5:payment_transactions:t1", "2026-08-04"]]);
    expect(balance(stored, "1100", "2026-07-31")).toBe(0);
    expect(balance(stored, "1100", "2026-08-31")).toBe(0);
    expect(rebuild(stored, input(payment("check"))).plan).toEqual({ remove: [], write: [], refused: [] });
  });

  it("G10: Stripe's fee learned late is dated the payment's date, not the edit day", () => {
    const at = (fee: number) => input({ ...payment("online"), transactions: [{ id: "t1", status: "succeeded", method: "online", received_on: "2026-06-10", stripe_fee: fee }] });
    const { write, stored } = post(post([], at(0), "2026-06-10").stored, at(0.8), "2026-07-02");
    expect(new Set(write.map((w) => w.entry_date))).toEqual(new Set(["2026-06-10"]));
    expect(balance(stored, "5080", "2026-06-30")).toBe(0.8);
  });

  it("a source that goes away and comes back is not counted between, nor twice before", () => {
    const on = input({ expenses: [bill()] });
    const gone = post(post([], on, "2026-01-16").stored, input(), "2026-03-05");
    const back = post(gone.stored, on, "2026-04-09");
    expect(days(back.write)).toEqual([["L18:payment_expenses:e1~1", "2026-04-09"]]);
    expect(["2026-02-28", "2026-03-31", "2026-04-30"].map((d) => balance(back.stored, "5040", d))).toEqual([900, 0, 900]);
    expect(rebuild(back.stored, on).plan).toEqual({ remove: [], write: [], refused: [] });
  });
});

describe("the rebuild and a correction", () => {
  const before = input({ expenses: [bill({ amount: 900 })] });
  const after = input({ expenses: [bill({ amount: 800 })] });

  it("keeps it where it was booked, twice over", () => {
    const { stored } = post(post([], before, "2026-01-16").stored, after, "2026-06-20");
    const r = rebuild(stored, after);
    expect(r.plan).toEqual({ remove: [], write: [], refused: [] });
    expect(["2026-05-31", "2026-06-30"].map((d) => balance(r.stored, "5040", d))).toEqual([900, 800]);
  });

  it("leaves it alone while it writes another source", () => {
    const { stored } = post(post([], before, "2026-01-16").stored, after, "2026-06-20");
    const more = input({ expenses: [bill({ amount: 800 }), bill({ id: "e2", amount: 50, paid_date: "2026-03-01" })] });
    const r = rebuild(stored, more);
    expect(r.plan.remove).toEqual([]);
    expect(days(r.plan.write)).toEqual([["L18:payment_expenses:e2", "2026-03-01"]]);
  });

  it("repairs one booked the old way (reversed on the edit day, posted again on the original day)", () => {
    const { stored } = post(post([], before, "2026-01-16").stored, after, "2026-06-20");
    const old = stored.map((s) => (s.source_key.endsWith("~1") ? { ...s, entry_date: "2026-01-15", period: "2026-01" } : s));
    expect(balance(old, "5040", "2026-05-31")).toBe(1700);
    const r = rebuild(old, after);
    expect(["2026-01-31", "2026-05-31", "2026-06-30"].map((d) => balance(r.stored, "5040", d))).toEqual([800, 800, 800]);
  });

  it("does not bring back a voided bill whose month was signed off since", () => {
    const { stored } = post(post([], before, "2026-01-16").stored, input(), "2026-02-10");
    const r = rebuild(stored, input(), new Set(["2026-01"]));
    expect(balance(r.stored, "5040", "2026-12-31")).toBe(0);
  });
});

describe("a paid bill tagged again after its month is signed off (walk finding 9)", () => {
  const january = new Set(["2026-01"]);
  const tagged = (category: string) => input({ expenses: [bill({ category })] });
  const monthEnds = ["02-28", "03-31", "04-30", "05-31", "06-30", "07-31", "08-31", "09-30", "10-31", "11-30", "12-31"].map((d) => `2026-${d}`);
  const signedOff = () => post(post([], tagged("management"), "2026-01-16").stored, tagged("professional"), "2026-12-22", january);

  it("both halves are dated the first day of the open month, name January, and carry the bill as their source", () => {
    expect(signedOff().write.map((w) => [w.kind, w.entry_date, w.corrects_period, w.source_collection, w.source_id])).toEqual([
      ["reversal", "2026-02-01", "2026-01", "payment_expenses", "e1"],
      ["event", "2026-02-01", "2026-01", "payment_expenses", "e1"],
    ]);
  });

  it("the trial balance of every month from February counts the bill once; January is untouched", () => {
    const { stored } = signedOff();
    const at = (asOf: string) => {
      const tb = trialBalance(stored.filter((s) => s.entry_date! <= asOf).flatMap((s) => s.lines));
      expect(tb.total).toBe(0);
      return ["5040", "5050", "1000"].map((a) => balance(stored, a, asOf));
    };
    expect(at("2026-01-31")).toEqual([900, 0, -900]);
    for (const end of monthEnds) expect(at(end)).toEqual([0, 900, -900]);
  });

  it("the rebuild keeps it, and does not refuse because January differs", () => {
    const { stored } = signedOff();
    expect(rebuild(stored, tagged("professional"), january).plan).toEqual({ remove: [], write: [], refused: [] });
    // February signed off too: nothing changes either.
    expect(rebuild(stored, tagged("professional"), new Set(["2026-01", "2026-02"])).plan).toEqual({ remove: [], write: [], refused: [] });
  });

  it("the rebuild repairs one booked the old way (reversal dated today), leaving January alone", () => {
    const { stored } = signedOff();
    const old = stored.map((s) => (s.kind === "reversal" ? { ...s, entry_date: "2026-12-22", period: "2026-12" } : s));
    expect(balance(old, "1000", "2026-06-30")).toBe(-1800);
    const r = rebuild(old, tagged("professional"), january);
    expect(r.plan.refused).toEqual([]);
    for (const end of monthEnds) expect(["5040", "5050", "1000"].map((a) => balance(r.stored, a, end))).toEqual([0, 900, -900]);
    expect(balance(r.stored, "5040", "2026-01-31")).toBe(900);
  });

  it("a bill voided after its month is signed off is undone on the day of the undoing (G7)", () => {
    const { write } = post(post([], tagged("management"), "2026-01-16").stored, input(), "2026-12-22", january);
    expect(days(write)).toEqual([["rev:L18:payment_expenses:e1:1", "2026-12-22"]]);
    expect(write[0]).toMatchObject({ source_collection: "payment_expenses", source_id: "e1" });
  });
});
