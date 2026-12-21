/**
 * "Go live with payments" (package 5.4, docs/spec-payments-onboarding.md §5):
 * each step ticks itself from the community's own rows, the two marks only a
 * person makes, and `law` stays optional.
 */
import { describe, expect, it } from "vitest";
import {
  LAUNCH_REQUIRED, launchFacts, launchMarksOf, launchStepsFor, paymentsLaunch,
  type LaunchContextFacts, type PaymentsLaunchOrg, type PaymentsLaunchRows,
} from "#core/shared/home/payments-launch";

const ctx = (extra: Partial<LaunchContextFacts> = {}): LaunchContextFacts => ({
  today: "2027-01-10",
  privateTo: ["peter@example.test"],
  viewer: { userId: "u-admin", isAdmin: true, canMark: true },
  nameOf: (id) => (id === "u-admin" ? "Ada Min" : id === "u-tre" ? "Tess Reyes" : null),
  ...extra,
});

const empty: PaymentsLaunchRows = { units: [], links: [], funds: [], schedules: [], balances: [], kit: null, payments: [] };

const readyOrg: PaymentsLaunchOrg = {
  declared_units: 2,
  modules: { payments: true },
  connect_onboarding_status: "active",
  connect_payouts_enabled: true,
  stripe_connect_account_id: "acct_123456784242",
  payments_test_mode: true,
  books_start_date: "2027-01-01",
  late_fee_history: [{ from: "2027-01-01" }],
  state: "FL",
  regime: "condominium",
  payments_launch: { letter_sent: { at: "2026-12-20", by: "u-admin", note: "Mailed 2 letters" } },
};

const link = (member: string, unit: string, extra: Record<string, unknown> = {}) => ({
  member_id: member, unit_id: unit, member_type: "owner", status: "published", start_date: "2019-04-01", ...extra,
});

const ready: PaymentsLaunchRows = {
  units: [{ id: "u1", unit_number: "101" }, { id: "u2", unit_number: "102" }],
  links: [link("m1", "u1"), link("m2", "u2")],
  funds: [{ name: "Operating", kind: "operating", status: "active" }, { name: "Reserve savings", kind: "reserve", status: "active" }],
  schedules: [{ id: "s1", amount: 1600, cadence: "quarterly", frequency: "quarterly", start_date: "2027-01-01", bill_monthly: true, status: "active" } as any],
  balances: [{ status: "posted", unit: "u1", amount: "533.33", fees_amount: "25.00", posted_at: "2026-12-16T10:00:00Z" }],
  kit: { previewed_at: "2026-12-18T10:00:00Z", no_code: [] },
  payments: [{ received_on: null, date_created: "2027-01-03T12:00:00Z" }],
};

const byKey = (org: PaymentsLaunchOrg, rows: PaymentsLaunchRows, c = ctx()) =>
  Object.fromEntries(paymentsLaunch(org, rows, c).steps.map((s) => [s.key, s]));
const step = (key: string, org: Partial<PaymentsLaunchOrg> = {}, rows: Partial<PaymentsLaunchRows> = {}) =>
  byKey({ ...readyOrg, ...org }, { ...ready, ...rows })[key]!;

describe("paymentsLaunch — the whole list", () => {
  it("lists the steps in the spec's order, each with its screen", () => {
    const p = paymentsLaunch(readyOrg, ready, ctx());
    expect(p.steps.map((s) => [s.key, s.path])).toEqual([
      ["payouts", "/admin/settings/payments"],
      ["funds", "/admin/settings/funds"],
      ["law", "/admin/settings/organization"],
      ["homes", "/admin/settings/building"],
      ["owned_since", "/admin/settings/building"],
      ["books", "/admin/payments/opening"],
      ["balances", "/admin/payments/opening#first-day-balances"],
      ["dues", "/admin/settings/dues"],
      ["fees", "/admin/settings/payments"],
      ["kit", "/admin/payments/launch"],
      ["letter_sent", "/admin/payments/launch"],
      ["owners_invited", "/admin/members?tab=invite"],
      ["first_payment", "/admin/receivables?tab=payments"],
    ]);
  });

  it("sends Balances to the homes import until the books are open, then to the opening page", () => {
    expect(step("balances", { books_start_date: null }).path).toBe("/admin/settings/building");
    expect(step("balances").path).toBe("/admin/payments/opening#first-day-balances");
  });

  it("is done with every required step, and says since when", () => {
    const p = paymentsLaunch(readyOrg, ready, ctx());
    expect([p.done, p.required, p.liveSince, p.next]).toEqual([true, { done: 9, of: 9 }, "2027-01-03", null]);
  });

  it("an empty community has nothing done and names the next step", () => {
    const p = paymentsLaunch({ modules: { payments: true } }, empty, ctx());
    expect(p.steps.filter((s) => s.done)).toEqual([]);
    expect(p.required).toEqual({ done: 0, of: 9 });
    expect(launchFacts(p)).toBe("0 of 9 done · next: Payouts connected");
  });

  it("law reads state and kind until it is set, and is left out of the required tally", () => {
    const law = step("law");
    expect(law).toMatchObject({ required: false, done: false, detail: "FL · Condominium" });
    expect(LAUNCH_REQUIRED.law).toBe(false);
    const p = paymentsLaunch(readyOrg, ready, ctx());
    expect(p.required.of).toBe(p.steps.filter((s) => s.required && s.key !== "law").length);
    expect(p.done).toBe(true);
  });

  it("law is done once governing_law is set", () => {
    expect(step("law", { governing_law: "fl_718" })).toMatchObject({ done: true, detail: "Florida · Condominium (Chapter 718)" });
    expect(step("law", { governing_law: "other", state: "GA", regime: "hoa" })).toMatchObject({ done: true, detail: "Georgia · Homeowners' association" });
  });
});

describe("each step's done rule", () => {
  it("payouts: active and payouts on", () => {
    expect(step("payouts")).toMatchObject({ done: true, detail: "Test account ••4242 · payouts on" });
    expect(step("payouts", { connect_payouts_enabled: false }).done).toBe(false);
    expect(step("payouts", { connect_onboarding_status: "pending" }).done).toBe(false);
  });

  it("funds: an active Operating fund, every active fund named", () => {
    expect(step("funds")).toMatchObject({ done: true, detail: "Operating · Reserve savings" });
    expect(step("funds", {}, { funds: [{ name: "Operating", kind: "operating", status: "closed" }] }).done).toBe(false);
    expect(step("funds", {}, { funds: [...ready.funds, { name: " ", kind: "reserve", status: "active" }] })).toMatchObject({ done: false, detail: "1 fund without a name" });
    expect(step("funds", {}, { funds: [{ name: "Reserve", kind: "reserve", status: "active" }] }).done).toBe(false);
  });

  it("homes: the declared count, each with a current owner", () => {
    expect(step("homes")).toMatchObject({ done: true, detail: "2 homes · every home has an owner", path: "/admin/settings/building" });
    expect(step("homes", { declared_units: 28 })).toMatchObject({ done: false, detail: "2 of 28 homes in · every home has an owner", path: "/admin/settings/building" });
    expect(step("homes", {}, { links: [link("m1", "u1")] })).toMatchObject({ done: false, detail: "2 homes · 1 without an owner" });
    expect(step("homes", {}, { links: [link("m1", "u1"), link("m2", "u2", { end_date: "2027-01-01" })] }).done).toBe(false);
    expect(step("homes", { declared_units: null }, { units: [], links: [] })).toMatchObject({ done: false, detail: "No homes yet" });
  });

  it("owners' start dates: every current owner link", () => {
    expect(step("owned_since")).toMatchObject({ done: true, required: false });
    expect(step("owned_since", {}, { links: [link("m1", "u1", { start_date: null }), link("m2", "u2")] })).toMatchObject({ done: false, detail: "1 owner without a date" });
    // An owner who sold is not counted.
    expect(step("owned_since", {}, { links: [...ready.links, link("m3", "u1", { start_date: null, end_date: "2026-05-01" })] }).done).toBe(true);
  });

  it("books: a start date", () => {
    expect(step("books")).toMatchObject({ done: true, detail: "From Jan 1, 2027" });
    expect(step("books", { books_start_date: null }).done).toBe(false);
  });

  it("balances: nothing waiting, and posted or marked", () => {
    expect(step("balances")).toMatchObject({ done: true, detail: "1 home owes $558.33 · approved Dec 16, 2026", canMark: false });
    // A home that paid ahead is a credit, not one more home owing (Payments Test read "2 homes · $140.50").
    const credit = { ...ready.balances[0]!, unit: "u2", amount: "-40", fees_amount: "0" };
    expect(step("balances", {}, { balances: [...ready.balances, credit] }).detail).toBe("1 home owes $558.33 · 1 credit · approved Dec 16, 2026");
    expect(step("balances", {}, { balances: [...ready.balances, { status: "proposed", unit: "u2", amount: "10" }] })).toMatchObject({ done: false, detail: "1 line waiting for the board", canMark: false });
    expect(step("balances", {}, { balances: [] })).toMatchObject({ done: false, mark: "no_old_balances", canMark: true });
    const marked = step("balances", { payments_launch: { no_old_balances: { at: "2026-12-20", by: "u-tre" } } }, { balances: [] });
    expect(marked).toMatchObject({ done: true, detail: "No old balances · Tess Reyes · Dec 20, 2026", canMark: false, canUndo: true });
  });

  it("dues: a community schedule whose first bill is on or after the start", () => {
    expect(step("dues")).toMatchObject({ done: true, detail: "First bill due Jan 1, 2027" });
    const s = (extra: Record<string, unknown>) => step("dues", {}, { schedules: [{ ...ready.schedules[0]!, ...extra } as any] });
    expect(s({ start_date: "2026-09-01" })).toMatchObject({ done: false, detail: "No schedule starts on or after Jan 1, 2027" });
    expect(s({ member: "m1" }).done).toBe(false);
    expect(s({ status: "paused" }).done).toBe(false);
    expect(step("dues", { books_start_date: null })).toMatchObject({ done: false, detail: "Open the books first" });
    expect(step("dues", {}, { schedules: [] }).detail).toBe("No dues schedule yet");
  });

  it("late fees: saved once or a preset", () => {
    expect(step("fees").done).toBe(true);
    expect(step("fees", { late_fee_history: null }).done).toBe(false);
    expect(step("fees", { late_fee_history: [], collection_rules_preset: "fl_condo" }).done).toBe(true);
  });

  it("launch letter: previewed and every household has a code", () => {
    expect(step("kit").done).toBe(true);
    expect(step("kit", {}, { kit: null }).done).toBe(false);
    expect(step("kit", {}, { kit: { previewed_at: null, no_code: [] } })).toMatchObject({ done: false, detail: "Preview one letter first" });
    expect(step("kit", {}, { kit: { previewed_at: "x", no_code: [{ memberId: "m1" }] } })).toMatchObject({ done: false, detail: "1 household without a pay code" });
  });

  it("first payment: one on or after the start", () => {
    expect(step("first_payment")).toMatchObject({ done: true, detail: "Jan 3, 2027" });
    expect(step("first_payment", {}, { payments: [{ received_on: "2026-12-30", date_created: "2027-01-02T00:00:00Z" }] }).done).toBe(false);
    expect(step("first_payment", { books_start_date: null })).toMatchObject({ done: false, detail: "Counts from your books' first day" });
  });

  it("first payment and the approved day are the community's days, never UTC's (5.5)", () => {
    // 8 PM in New York on Dec 31 is Jan 1 in UTC: before a Jan 1 start, not the first payment.
    const evening = { payments: [{ received_on: null, date_created: "2027-01-01T01:00:00Z" }] };
    expect(byKey(readyOrg, { ...ready, ...evening }, ctx({ timeZone: "America/New_York" })).first_payment!.done).toBe(false);
    expect(byKey(readyOrg, { ...ready, ...evening }, ctx()).first_payment!.done).toBe(true);
    const late = { balances: [{ status: "posted", unit: "u1", amount: "533.33", fees_amount: "0", posted_at: "2026-12-17T02:00:00Z" }] };
    expect(byKey(readyOrg, { ...ready, ...late }, ctx({ timeZone: "America/New_York" })).balances!.detail).toContain("approved Dec 16, 2026");
  });

  it("answers the community's day, for the mark's date picker (5.5)", () => {
    expect(paymentsLaunch(readyOrg, ready, ctx()).today).toBe("2027-01-10");
  });
});

describe("the marks only a person makes", () => {
  it("stay open whatever the data says", () => {
    const p = byKey({ ...readyOrg, payments_launch: null }, ready);
    expect([p.letter_sent!.done, p.owners_invited!.done]).toEqual([false, false]);
    expect(p.owners_invited!.detail).toBe("HOA Connect is private: invitations would go only to peter@example.test");
    expect(byKey({ ...readyOrg, payments_launch: null }, ready, ctx({ privateTo: null })).owners_invited!.detail).toBe("You invite owners when you choose");
  });

  it("show who marked them, and who may undo", () => {
    expect(step("letter_sent")).toMatchObject({ done: true, by: "Ada Min", at: "2026-12-20", detail: "Ada Min · Dec 20, 2026 · Mailed 2 letters", canUndo: true, canMark: false });
    const other = byKey(readyOrg, ready, ctx({ viewer: { userId: "u-tre", isAdmin: false, canMark: true } }));
    expect(other.letter_sent!.canUndo).toBe(false);
    expect(other.owners_invited!.canMark).toBe(true);
    const reader = byKey(readyOrg, ready, ctx({ viewer: { userId: "u-x", isAdmin: false, canMark: false } }));
    expect(reader.owners_invited!.canMark).toBe(false);
  });

  it("reads only well-formed marks", () => {
    expect(launchMarksOf('{"letter_sent":{"at":"2026-12-20","by":"u1"},"other":{"at":"x","by":"y"}}')).toEqual({ letter_sent: { at: "2026-12-20", by: "u1", note: null } });
    expect(launchMarksOf({ owners_invited: { at: "2026-12-20" } })).toEqual({});
    expect(launchMarksOf("nope")).toEqual({});
  });
});

describe("the steps follow the setup (spec-guides §4)", () => {
  const table: Record<string, string> = {
    // A B C D: r required, o optional, - absent
    setup: "rrrr", ways: "rrrr", homes: "rrrr", funds: "rrro",
    law: "oooo", owned_since: "oooo", owners_invited: "oooo",
    payouts: "rrr-", fees: "ooo-",
    books: "rr--", balances: "rr--", dues: "rr--",
    quickbooks: "-rr-", quickbooks_ready: "-rr-",
    external: "---r",
    kit: "rrrr", letter_sent: "rrrr",
    first_payment: "rrr-",
  };
  const setups = ["hoa_connect", "quickbooks_app_bills", "quickbooks_bookkeeper_bills", "other_system"] as const;
  const cell = (steps: ReturnType<typeof launchStepsFor>, key: string) => {
    const s = steps.find((x) => x.key === key);
    return !s ? "-" : s.required ? "r" : "o";
  };

  it("matches the table, every cell", () => {
    for (const [i, setup] of setups.entries()) {
      const steps = launchStepsFor(setup, true);
      expect(steps.length, setup).toBe(Object.values(table).filter((row) => row[i] !== "-").length);
      for (const [key, row] of Object.entries(table)) expect(cell(steps, key), `${setup} ${key}`).toBe(row[i]);
    }
  });

  it("drops payouts and late fees when online payments are off", () => {
    const keys = launchStepsFor("hoa_connect", false).map((s) => s.key);
    expect(keys).not.toContain("payouts");
    expect(keys).not.toContain("fees");
  });

  const facts = {
    setup: "other_system" as const, chosen: true, online: false, methodsOn: ["external"], methodsIncomplete: [],
    quickbooks: { live: false, unmatched: 0, writing: false }, external: { set: true, imported: false },
  };

  it("asks another system for its link and first balances", () => {
    const p = paymentsLaunch(readyOrg, { ...ready, setup: facts }, ctx());
    expect(p.steps.find((s) => s.key === "external")).toMatchObject({ done: false, detail: "Bring in the first balances" });
    expect(p.steps.map((s) => s.key)).not.toContain("first_payment");
  });

  it("counts a payment without books in a bookkeeper-billed community", () => {
    const p = paymentsLaunch(
      { modules: { payments: true } },
      { ...empty, payments: [{ received_on: "2027-01-02" }], setup: { ...facts, setup: "quickbooks_bookkeeper_bills" } },
      ctx(),
    );
    expect(p.steps.find((s) => s.key === "first_payment")?.done).toBe(true);
  });
});
