/**
 * The collections desk (docs/spec-payments-desk.md §5.2): stages at the grace
 * boundaries and 60 days, on-its-way and held homes not late, and stage cents
 * plus current adding up to what is outstanding.
 */
import { describe, it, expect } from "vitest";
import { collectionsDesk, defaultStage, lastReminderOf, stageOf, type DeskCharge, type DeskInput } from "#core/shared/money/desk";

const TODAY = "2026-12-12";
const daysAgo = (n: number) => new Date(Date.parse(`${TODAY}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const charge = (id: string, who: string, late: number, remaining: number, extra: Partial<DeskCharge> = {}): DeskCharge => ({
  id,
  title: "Dues",
  status: "active",
  due_date: daysAgo(late),
  amount: remaining,
  amount_remaining: remaining,
  member: { id: who, first_name: who, last_name: "" },
  unit: { id: `u-${who}`, unit_number: who.slice(1) },
  ...extra,
});
const desk = (charges: DeskCharge[], extra: Partial<DeskInput> = {}) =>
  collectionsDesk({ today: TODAY, allocations: [], charges, graceDays: 10, ...extra });
const byName = (d: ReturnType<typeof desk>, name: string) => d.households.find((h) => h.name === name)!;

describe("stageOf", () => {
  it("splits at the grace day and at 60", () => {
    expect([0, 1, 10, 11, 59, 60, 200].map((d) => stageOf(d, 10))).toEqual(["current", "reminded", "reminded", "past_grace", "past_grace", "sixty", "sixty"]);
  });
  it("60 days is 60 days whatever the grace", () => {
    expect(stageOf(60, 90)).toBe("sixty");
  });
});

describe("collectionsDesk", () => {
  const charges = [
    charge("c1", "m1", 0, 100),
    charge("c2", "m2", 10, 200),
    charge("c3", "m3", 11, 300),
    charge("c4", "m4", 64, 400),
    charge("c5", "m4", 3, 50),
    charge("c6", "m5", -5, 60),
    charge("paid", "m6", 30, 0, { status: "paid", amount: 90 }),
    charge("draft", "m7", 30, 70, { status: "draft" }),
  ];

  it("stages each household by its oldest charge, longest late first", () => {
    const d = desk(charges);
    expect(d.households.map((h) => [h.name, h.stage, h.daysLate, h.owedCents])).toEqual([
      ["m4", "sixty", 64, 45000],
      ["m3", "past_grace", 11, 30000],
      ["m2", "reminded", 10, 20000],
      ["m1", "current", 0, 10000],
      ["m5", "current", 0, 6000],
    ]);
    expect(defaultStage(d.stages)).toBe("sixty");
  });

  it("stage cents plus current equals outstanding", () => {
    const d = desk(charges);
    const staged = d.stages.reduce((s, x) => s + x.cents, 0);
    const current = d.households.filter((h) => h.stage === "current").reduce((s, h) => s + h.owedCents, 0);
    expect(staged + current).toBe(d.figures.outstandingCents);
    expect(d.figures.outstandingCents).toBe(111000);
  });

  it("a payment on its way, or a paid-ahead credit waiting, is owed but not late", () => {
    const d = desk(charges, { onItsWay: new Set(["c4", "c5"]), held: new Set(["c3"]) });
    expect(byName(d, "m4")).toMatchObject({ stage: "current", daysLate: 0, owedCents: 45000, onItsWayCents: 45000, heldCents: 0 });
    expect(byName(d, "m3")).toMatchObject({ stage: "current", daysLate: 0, heldCents: 30000 });
    expect(d.figures.outstandingCents).toBe(111000);
  });

  it("an older charge on its way leaves the next one to set the stage", () => {
    const d = desk(charges, { onItsWay: new Set(["c4"]) });
    expect(byName(d, "m4")).toMatchObject({ stage: "reminded", daysLate: 3 });
  });

  it("says who has email and autopay, and which homes", () => {
    const d = desk(charges, { withEmail: new Set(["m1"]), autopay: new Set(["m2"]) });
    expect(byName(d, "m1")).toMatchObject({ email: true, autopay: false, unitLabels: ["Unit 1"] });
    expect(byName(d, "m2")).toMatchObject({ email: false, autopay: true });
  });

  it("before the books start, the month says so", () => {
    expect(desk(charges, { booksStart: "2027-01-01" }).booksStart).toBe("2027-01-01");
    expect(desk(charges, { booksStart: "2026-12-01" }).booksStart).toBeNull();
  });
});

describe("lastReminderOf", () => {
  it("is the newest stamp, the scheduled stages' or a hand reminder's", () => {
    expect(lastReminderOf({ reminders: { due: "2026-12-01", past_grace: "2026-12-07" } })).toEqual({ at: "2026-12-07", how: "auto" });
    expect(lastReminderOf({ reminders: { due: "2026-12-01", manual: { at: "2026-12-09T15:00:00Z", by: "u" } } })).toEqual({ at: "2026-12-09T15:00:00Z", how: "manual" });
    expect(lastReminderOf({})).toBeNull();
  });

  it("passes over the stages the worker marked skipped (4.6)", () => {
    expect(lastReminderOf({ reminders: { before_due: "skipped", due: "2026-12-12T13:00:00Z" } })).toEqual({ at: "2026-12-12T13:00:00Z", how: "auto" });
    expect(lastReminderOf({ reminders: { before_due: "skipped" } })).toBeNull();
  });
});

describe("the homes a household owes on", () => {
  it("carries each home's id with its label, for a payment plan ask", () => {
    const d = desk([charge("a", "m1", 40, 100, { unit: { id: "u-4b", unit_number: "4B" } }), charge("b", "m1", 10, 50, { unit: { id: "u-12", unit_number: "12" } })]);
    expect(byName(d, "m1").homes).toEqual([{ id: "u-4b", label: "Unit 4B" }, { id: "u-12", label: "Unit 12" }]);
  });
});
