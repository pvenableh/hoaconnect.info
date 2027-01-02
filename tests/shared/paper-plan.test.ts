/** `planFromPaper` (docs/plan-contract-to-project.md §6.2). Every vendor here is invented. */
import { describe, expect, it } from "vitest";
import { emptyPaperFacts, paperIsEmpty, planFromPaper, type PaperFacts, type PaperValue } from "#core/shared/projects/from-paper";

const TODAY = "2027-01-01";
const v = <T>(value: T, page: number | null = 1): PaperValue<T> => ({ value, page, words: "as printed" });
const pay = (label: string | null, amount: number | null, when: PaperFacts["payments"][number]["when"], percent: number | null = null) =>
  ({ label, amount, percent, when, page: 2, words: "payment terms" });
const facts = (over: Partial<PaperFacts>): PaperFacts => ({ ...emptyPaperFacts(), ...over });
const dates = (f: PaperFacts) => planFromPaper(f, TODAY).steps.map((s) => [s.key, s.date]);

describe("a fixed-price proposal", () => {
  const f = facts({
    vendorName: v("Blue Heron Roofing"),
    kind: v("proposal" as const),
    title: v("Flat roof replacement"),
    price: v(84000),
    startsOn: v({ on: "2027-03-01" }),
    endsOn: v({ after: { count: 45, unit: "days", from: "start" } }),
    warrantyEndsOn: v({ after: { count: 10, unit: "years", from: "finish" } }),
  });
  const plan = planFromPaper(f, TODAY);

  it("is a Planning project residents do not see, with an undecided record", () => {
    expect(plan.project).toEqual({ title: "Flat roof replacement", status: "planning", budget: 84000, memberVisible: false, startDate: "2027-03-01", dueDate: "2027-04-15" });
    expect(plan.record).toMatchObject({ kind: "proposal", outcome: "open", amount: 84000, amountPer: "once" });
  });

  it("dates the start, finish and warranty, with reminders on", () => {
    expect(plan.steps.map((s) => [s.kind, s.date, s.remind])).toEqual([
      ["start", "2027-03-01", true],
      ["finish", "2027-04-15", true],
      ["warranty", "2037-04-15", true],
    ]);
    expect(plan.steps[0]!.source).toEqual({ page: 1, words: "as printed" });
  });

  it("offers no notice deadline, and keeps its end: nothing is signed to stop or renew", () => {
    const renewing = planFromPaper({ ...f, renewal: v("renews" as const), noticeByDays: v(60) }, TODAY);
    expect(renewing.steps.map((s) => s.kind)).toEqual(["start", "finish", "warranty"]);
    expect(renewing.project.dueDate).toBe("2027-04-15");
  });
});

describe("a contract with a deposit and three progress payments", () => {
  const f = facts({
    vendorName: v("Palm Court Elevator Co."),
    kind: v("contract" as const),
    title: v("Elevator modernisation"),
    price: v(120000),
    signedOn: v("2027-01-10"),
    startsOn: v({ after: { count: 30, unit: "days", from: "signing" } }),
    endsOn: v({ on: "2027-08-01" }),
    payments: [
      pay("Deposit", null, { after: { count: 0, unit: "days", from: "signing" } }, 10),
      pay(null, 36000, { on: "2027-04-01" }),
      pay(null, 36000, null),
      pay("Final payment", 36000, { after: { count: 30, unit: "days", from: "finish" } }),
    ],
    milestones: [{ label: "County inspection", when: { on: "2027-07-15" }, page: 3, words: null }],
  });
  const plan = planFromPaper(f, TODAY);

  it("is an Active project residents see, marked Went ahead", () => {
    expect(plan.project).toMatchObject({ status: "active", memberVisible: true, budget: 120000 });
    expect(plan.record).toMatchObject({ kind: "contract", outcome: "accepted", datedOn: "2027-01-10", startsOn: "2027-02-09", endsOn: "2027-08-01" });
  });

  it("puts every step in date order, the undated last", () => {
    expect(plan.steps.map((s) => [s.key, s.date])).toEqual([
      ["payment-1", "2027-01-10"],
      ["start", "2027-02-09"],
      ["payment-2", "2027-04-01"],
      ["milestone-1", "2027-07-15"],
      ["finish", "2027-08-01"],
      ["payment-4", "2027-08-31"],
      ["payment-3", null],
    ]);
    expect(plan.steps.at(-1)).toMatchObject({ title: "Payment 3", why: "The paper does not give a date.", remind: false });
  });

  it("works a share out of the price, and leaves it empty without one", () => {
    expect(plan.steps[0]).toMatchObject({ title: "Deposit", amount: 12000 });
    expect(planFromPaper({ ...f, price: null }, TODAY).steps[0]!.amount).toBeNull();
  });

  it("says why a date counted from signing is missing when it is not signed", () => {
    const unsigned = planFromPaper({ ...f, signedOn: null }, TODAY).steps;
    expect(unsigned.find((s) => s.key === "start")).toMatchObject({ date: null, why: "It is 30 days after signing, and the day it was signed is not known." });
    expect(unsigned.find((s) => s.key === "payment-1")!.why).toBe("It is on signing, and the day it was signed is not known.");
  });
});

describe("a renewing service contract", () => {
  const f = facts({
    vendorName: v("Gulfside Pool Care"),
    kind: v("contract" as const),
    title: v("Pool service"),
    price: v(450),
    pricePer: v("month" as const),
    startsOn: v({ on: "2026-06-01" }),
    endsOn: v({ on: "2027-05-31" }),
    renewal: v("renews" as const),
    renewsMonths: v(12),
    noticeByDays: v(60, 4),
  });
  const plan = planFromPaper(f, TODAY);

  it("has the notice deadline and no finish, and no budget from a monthly price", () => {
    expect(plan.steps.map((s) => [s.kind, s.date, s.remind])).toEqual([
      ["start", "2026-06-01", false],
      ["notice", "2027-04-01", true],
    ]);
    expect(plan.steps[1]!.source?.page).toBe(4);
    expect(plan.project).toMatchObject({ budget: null, dueDate: null });
    expect(plan.record).toMatchObject({ renewal: "renews", renewsMonths: 12, noticeByDays: 60, endsOn: "2027-05-31" });
  });

  it("names the deadline of the term running today once the first has renewed", () => {
    expect(planFromPaper(f, "2027-07-01").steps.find((s) => s.kind === "notice")!.date).toBe("2028-04-01");
  });

  it("asks for what is missing rather than guessing", () => {
    const why = (over: Partial<PaperFacts>) => planFromPaper({ ...f, ...over }, TODAY).steps.find((s) => s.kind === "notice")!.why;
    expect(why({ noticeByDays: null })).toBe("The paper does not say how many days' notice it takes.");
    expect(why({ endsOn: null })).toBe("The day the contract ends is not known.");
  });
});

describe("a paper with no dates", () => {
  it("proposes no dates and invents no steps", () => {
    const f = facts({ vendorName: v("Seagrape Painting"), title: v("Paint the stairwells"), price: v(9000) });
    const plan = planFromPaper(f, TODAY);
    expect(plan.steps).toEqual([]);
    expect(plan.project).toMatchObject({ startDate: null, dueDate: null, status: "planning" });
    expect(paperIsEmpty(f)).toBe(false);
  });

  it("empty facts give an empty plan", () => {
    const plan = planFromPaper(emptyPaperFacts(), TODAY);
    expect(plan).toMatchObject({ project: { title: "", budget: null }, steps: [] });
    expect(paperIsEmpty(emptyPaperFacts())).toBe(true);
    expect(dates(emptyPaperFacts())).toEqual([]);
  });
});
