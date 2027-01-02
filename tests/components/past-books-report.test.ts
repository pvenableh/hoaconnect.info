/**
 * Past Years' Summary, Homes and Compare tabs (docs/spec-past-books.md §7, §8,
 * §14, PB.6): totals that open their rows, the paste and its preview, and who
 * may paste. PB.6a: the grid's owed and difference, the fund figures and the
 * rates sheet.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onMounted, resolveComponent } from "vue";
import { yearSummary, type PastBankRow } from "#core/shared/bank/past-summary";
import { compareOldRecords } from "#core/shared/bank/old-records";
import { EmptyStandIn } from "../helpers/stand-ins";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.stubGlobal("formatCalendarDay", (d: string | null) => d ?? "");
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("computed", computed);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => true) }));
const sent = vi.fn(async (_url: string, _o: unknown) => ({}));
vi.stubGlobal("$fetch", sent);

const rows: PastBankRow[] = [
  { id: "r1", date: "2025-03-01", cents: 48000, name: "ZELLE JANE", accountId: "a", lines: [{ cents: 48000, kind: "owner_payment", unitId: "u4b", fundId: null, category: "dues", forMonths: null, confirmed: true }] },
];
const units = [{ id: "u4b", label: "Unit 4B" }, { id: "u5a", label: "Unit 5A" }];
const summary = yearSummary({ year: 2025, startMonth: 1, startDate: "2026-01-01", rows, statements: [], accounts: [{ id: "a", label: "Checking" }], units, funds: [] });
const noFigures = { year: 2025, funds: [], notSplit: { cents: 0, rows: [] }, operatingFundId: null };
const report = (patch: Record<string, unknown> = {}) => ({
  ...summary, orgName: "Acme", startDate: "2026-01-01", canEditRecords: true, closed: false, compare: null, hasRates: false, fundFigures: noFigures, openingFundsTyped: null,
  rows: { r1: { date: "2025-03-01", name: "ZELLE JANE", cents: 48000, accountId: "a", year: 2025 } },
  ...patch,
});

const { default: Amount } = await import("../../app/components/PastBooks/Amount.vue");
const { default: BalanceAmount } = await import("../../app/components/Bank/BalanceAmount.vue");
const { default: Summary } = await import("../../app/components/PastBooks/Summary.vue");
const { default: Homes } = await import("../../app/components/PastBooks/Homes.vue");
const { default: Compare } = await import("../../app/components/PastBooks/Compare.vue");
const { default: FigureSheet } = await import("../../app/components/PastBooks/FigureSheet.vue");
const { default: Rates } = await import("../../app/components/PastBooks/Rates.vue");
const { default: SummaryPart } = await import("../../app/components/PastBooks/SummaryPart.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, [slots.default?.(), slots.actions?.()]) });
const AppButton = defineComponent({ inheritAttrs: false, props: ["asChild"], setup: (p, { slots, attrs }) => () => (p.asChild ? slots.default?.() : h("button", { type: "button", ...attrs }, slots.default?.())) });
const AppTextarea = defineComponent({
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () => h("textarea", { value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLTextAreaElement).value) }),
});
const AppBottomSheet = defineComponent({ props: ["open", "title", "description"], setup: (p, { slots }) => () => (p.open ? h("section", [p.title, p.description, slots.default?.(), slots.footer?.()]) : null) });
const AppInput = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () => h("input", { ...attrs, value: p.modelValue ?? "", onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
});
const AppStatusDot = defineComponent({ props: ["label"], setup: (p) => () => h("span", p.label) });
const global = { components: { PastBooksAmount: Amount, BankBalanceAmount: BalanceAmount, AppButton, AppTextarea, AppBottomSheet, AppStatusDot, AppInput, AppEmptyState: EmptyStandIn, Label: pass("label"), DateInput: AppInput } };

/** The worksheet's reread, which the editors wait for before they close. */
const reread = vi.fn(async () => {});

beforeEach(() => {
  sent.mockClear();
  reread.mockClear();
});

describe("totals", () => {
  it("a total opens its rows, and a row opens from the list", async () => {
    const w = mount(Summary, { props: { report: report(), orgId: "org-1", reread }, global });
    expect(w.text()).toContain("Not proved");
    await w.get('[data-testid="category-line"] [data-testid="amount"]').trigger("click");
    const shown = w.emitted("open")![0]![0] as any;
    expect(shown).toMatchObject({ title: "Dues", figure: { cents: 48000, rows: [{ id: "r1" }] } });
    const sheet = mount(FigureSheet, { props: { shown, rows: report().rows }, global });
    await sheet.get('[data-testid="figure-row"]').trigger("click");
    expect(sheet.emitted("open")![0]).toEqual(["r1"]);
  });

  it("says the row lists include loan rows only in a year with loan money (docs/plan-past-years-simpler.md, C6)", () => {
    const facts = (patch: Record<string, unknown>) => mount(Summary, { props: { report: report(patch) as never, orgId: "org-1", reread }, global }).get('[data-testid="summary-facts"]').text();
    const line = "The Money in and Money out lists of rows do include loan rows.";
    expect(facts({})).not.toContain(line);
    expect(facts({ loans: [{ fundId: null, key: "loan_draw", label: "Loan money received", fund: null, cents: 100, rows: [] }] })).toContain(line);
  });

  it("the grid lists each home, on the phone by its total", () => {
    const desk = mount(Homes, { props: { report: report(), phone: false }, global });
    expect(desk.findAll('[data-testid="home-row"]')).toHaveLength(2);
    expect(desk.text()).toContain("No month");
    const small = mount(Homes, { props: { report: report(), phone: true }, global });
    expect(small.find("table").exists()).toBe(false);
    expect(small.text()).toContain("$480.00");
  });
});

describe("Summary holds the loan money (docs/plan-past-years-simpler.md, Loans)", () => {
  it("keeps the Loans card and the loan line per fund with the year's figures, above the homes", async () => {
    const fig = (cents: number) => ({ cents, rows: cents ? [{ id: "r1", cents }] : [] });
    const loans = [{ fundId: "op", key: "loan_draw", label: "Loan money received", fund: "Operating", ...fig(6_000_000) }];
    const funds = [{ fundId: "op", name: "Operating", openingCents: 0, openingFrom: "none", collected: fig(0), otherIncome: fig(0), spent: fig(0), moved: fig(0), loan: fig(5_800_000), shouldHoldCents: 5_800_000, heldCents: null, elsewhereCents: 0, heldBy: [] }];
    sent.mockImplementation(async (url: string) => (url.endsWith("/summary") ? report({ loans, fundFigures: { ...noFigures, funds } }) : {}));
    const w = mount(SummaryPart, {
      props: { data: { year: 2025, units } as never, orgId: "org-1", year: 2025, startDate: "2026-01-01", helper: true, phone: false, years: [2025], sharedSpan: null, reread },
      global: { components: { ...global.components, PastBooksSummary: Summary, PastBooksHomes: Homes, PastBooksCompare: Compare, PastBooksFigureSheet: FigureSheet, PastBooksAmount: Amount, BankBalanceAmount: BalanceAmount, PastBooksYearTools: pass(), PastBooksIntoBooks: pass() } },
    });
    await flushPromises();
    const figures = w.get('[data-testid="summary-figures"]');
    expect(figures.get('[data-testid="summary-loans"]').text()).toContain("$60,000.00");
    expect(figures.get('[data-testid="fund-figure"]').text()).toContain("Loan money, less principal repaid");
    expect(w.html().indexOf('data-testid="summary-loans"')).toBeLessThan(w.html().indexOf('data-testid="homes-grid"'));
    sent.mockImplementation(async () => ({}));
  });
});

describe("compare", () => {
  const props = { orgId: "org-1", units, years: [2025, 2024], phone: false, reread };

  it("previews the paste, names a home it cannot match, and saves the text and the years", async () => {
    const w = mount(Compare, { props: { ...props, report: report() }, global });
    await w.get('[data-testid="compare-start"]').trigger("click");
    await w.get("textarea").setValue("4B,480\nLot 9,10");
    expect(w.get('[data-testid="compare-preview"]').text()).toContain("2 homes read; no home matches Lot 9.");
    await w.get('input[type="checkbox"]').setValue(true);
    await w.get('[data-testid="compare-save"]').trigger("click");
    await flushPromises();
    expect(sent).toHaveBeenCalledWith("/api/org/past-books/years/2025", { method: "PUT", body: { orgId: "org-1", oldRecords: { text: "4B,480\nLot 9,10", covers: [2024, 2025] } } });
    expect(reread).toHaveBeenCalledTimes(1);
  });

  it("shows the homes that differ, and the agreeing ones on request", async () => {
    const records = { covers: [2025], rows: [{ home: "4B", unitId: "u4b", paidCents: 48000, duesCents: null, assessmentCents: null }, { home: "5A", unitId: "u5a", paidCents: 100, duesCents: null, assessmentCents: null }] };
    const compare = { ...compareOldRecords({ records, rows, startMonth: 1, units }), storedOn: 2025, enteredAt: "2026-02-01T00:00:00Z", enteredByName: "Pat Lee" };
    const w = mount(Compare, { props: { ...props, report: report({ compare }) }, global });
    expect(w.findAll('[data-testid="compare-home"]')).toHaveLength(1);
    expect(w.get('[data-testid="compare-reason"]').text()).toBe("No deposits labelled to this home");
    await w.get('[data-testid="show-agreeing"]').trigger("click");
    expect(w.findAll('[data-testid="compare-home"]')).toHaveLength(2);
  });

  it("offers no paste on the phone or to a reader", () => {
    for (const patch of [{ phone: true }, { report: report({ canEditRecords: false }) }]) {
      const w = mount(Compare, { props: { ...props, report: report(), ...patch }, global });
      expect(w.find('[data-testid="compare-start"]').exists()).toBe(false);
    }
  });
});

describe("owed and difference (PB.6a)", () => {
  const owed = new Map([["u4b", ["2025-01", "2025-02", "2025-03"].map((month) => ({ month, lines: [{ cents: 50000 }] }))]]);
  const withRates = () => {
    const s = yearSummary({ year: 2025, startMonth: 1, startDate: "2025-04-01", rows: [{ ...rows[0]!, lines: [{ ...rows[0]!.lines[0]!, forMonths: [{ month: "2025-01", cents: 48000 }] }] }], statements: [], accounts: [{ id: "a", label: "Checking" }], units, funds: [], owed, openingOwed: { u4b: 1000 } });
    return report({ ...s, hasRates: true });
  };

  it("shows what each home owed, the difference, and the months it is behind", () => {
    const desk = mount(Homes, { props: { report: withRates(), phone: false }, global });
    const home = desk.findAll('[data-testid="home-row"]')[0]!;
    expect(home.get('[data-testid="home-owed"]').text()).toBe("$1,500.00");
    expect(home.get('[data-testid="home-difference"]').text()).toBe("$1,030.00");
    expect(home.findAll("td.text-warning").length).toBeGreaterThanOrEqual(3);
    expect(desk.text()).toContain("Owed at start");
    const small = mount(Homes, { props: { report: withRates(), phone: true }, global });
    expect(small.text()).toContain("Behind for Jan, Feb, Mar");
  });

  it("without rates, says where to add them", () => {
    expect(mount(Homes, { props: { report: report(), phone: false }, global }).find('[data-testid="homes-no-rates"]').exists()).toBe(true);
  });
});

describe("fund figures (PB.6a)", () => {
  const fig = (cents: number) => ({ cents, rows: cents ? [{ id: "r1", cents }] : [] });
  const fundFigures = {
    year: 2026,
    operatingFundId: "op",
    notSplit: fig(0),
    funds: [
      { fundId: "op", name: "Operating", kind: "operating", openingCents: 0, openingFrom: "typed", collected: fig(4800000), otherIncome: fig(0), spent: fig(-1200000), moved: fig(0), shouldHoldCents: 7660000, accountIds: ["a"], heldCents: 11842000, heldBy: [], elsewhereCents: 0 },
      { fundId: "sa", name: "Special assessment", kind: "special_assessment", openingCents: 2690000, openingFrom: "carried", collected: fig(1440000), otherIncome: fig(0), spent: fig(0), moved: fig(0), shouldHoldCents: 4130000, accountIds: [], heldCents: null, heldBy: ["a"], elsewhereCents: 4130000 },
    ],
  };
  const withFigures = (patch: Record<string, unknown> = {}) => report({ fundFigures, accounts: [{ ...summary.accounts[0], accountId: "a", label: "Operating checking ••6789" }], ...patch });

  it("says what each fund should hold and which account holds it", () => {
    const w = mount(Summary, { props: { report: withFigures(), orgId: "org-1", reread }, global });
    const card = w.get('[data-testid="fund-figures"]').text();
    expect(card).toContain("Special assessment should hold $41,300.00 at the end of 2025.");
    expect(card).toContain("Operating checking ••6789 holds $41,300.00 that belongs to Special assessment.");
    expect(card).toContain("carried from 2024");
  });

  it("the Treasurer types the first day's balances; a reader cannot", async () => {
    const w = mount(Summary, { props: { report: withFigures(), orgId: "org-1", reread }, global });
    await w.get('[data-testid="edit-opening-funds"]').trigger("click");
    await w.get("#of-sa").setValue("12,500");
    await w.get('[data-testid="opening-funds-editor"]').trigger("submit");
    await flushPromises();
    expect(sent).toHaveBeenCalledWith("/api/org/past-books/years/2025", { method: "PUT", body: { orgId: "org-1", openingFunds: { op: 0, sa: 12500 } } });
    expect(reread).toHaveBeenCalledTimes(1);
    const reader = mount(Summary, { props: { report: withFigures({ canEditRecords: false }), orgId: "org-1", reread }, global });
    expect(reader.find('[data-testid="edit-opening-funds"]').exists()).toBe(false);
  });
});

describe("the rates sheet (PB.6a)", () => {
  const sheet = {
    canEdit: true, startDate: "2027-01-01", closedThrough: null,
    rates: [{ id: "r1", fromMonth: "2025-01", stream: "dues", scope: "all", units: [], method: "equal", amount: 380, unitAmounts: null, frequency: "monthly", dueDate: null, title: "Dues", fundLines: [{ fundId: "op", cents: 38000 }], basis: "record" }],
    units, funds: [{ id: "op", name: "Operating", kind: "operating" }, { id: "sa", name: "Special assessment", kind: "special_assessment" }],
  };

  it("lists the rates and saves a new assessment beside the dues", async () => {
    sent.mockImplementation(async (_url: string, o: any) => (o?.method === "PUT" ? { ...sheet, rates: [...sheet.rates, { ...o.body.rates[1], id: "r2" }] } : sheet) as any);
    const w = mount(Rates, { props: { orgId: "org-1", closed: false }, global });
    await flushPromises();
    expect(w.get('[data-testid="rate-row"]').text()).toContain("$380.00 a month from Jan 2025 · Every home");
    await w.get('[data-testid="rate-add"]').trigger("click");
    await w.get("#pr-title").setValue("Roof and siding");
    await w.get("#pr-stream").setValue("assessment");
    await w.get("#pr-from").setValue("2025-01");
    await w.get("#pr-amount").setValue("120");
    await w.get('[data-testid="rate-editor"] select[aria-label="Fund 1"]').setValue("sa");
    await w.get('[data-testid="rate-save"]').trigger("click");
    await flushPromises();
    const put = sent.mock.calls.find((c) => (c[1] as any)?.method === "PUT")!;
    expect((put[1] as any).body.rates).toEqual([
      sheet.rates[0],
      expect.objectContaining({ id: "", title: "Roof and siding", stream: "assessment", fromMonth: "2025-01", amount: 120, fundLines: [{ fundId: "sa", bps: 10000 }] }),
    ]);
    expect(w.findAll('[data-testid="rate-row"]')).toHaveLength(2);
    sent.mockReset();
    sent.mockImplementation(async () => ({}));
  });

  it("shows the route's words for a rate that cannot be saved, and sends nothing", async () => {
    sent.mockImplementation(async () => sheet as any);
    const w = mount(Rates, { props: { orgId: "org-1", closed: false }, global });
    await flushPromises();
    await w.get('[data-testid="rate-add"]').trigger("click");
    await w.get("#pr-title").setValue("Dues");
    await w.get("#pr-amount").setValue("400");
    await w.get('[data-testid="rate-editor"] input[aria-label="Dollars"]').setValue("300");
    expect(w.get('[data-testid="rate-editor"] [role="alert"]').text()).toBe("The fund lines do not add up to the amount.");
    expect(w.get('[data-testid="rate-save"]').attributes("disabled")).toBeDefined();
    sent.mockReset();
    sent.mockImplementation(async () => ({}));
  });

  it("is read only in a closed year", async () => {
    sent.mockImplementation(async () => sheet as any);
    const w = mount(Rates, { props: { orgId: "org-1", closed: true }, global });
    await flushPromises();
    expect(w.find('[data-testid="rate-add"]').exists()).toBe(false);
    sent.mockReset();
    sent.mockImplementation(async () => ({}));
  });
});
