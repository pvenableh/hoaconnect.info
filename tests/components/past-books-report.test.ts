/**
 * Past Years' Summary, Homes and Compare tabs (docs/spec-past-books.md §7, §8,
 * §14, PB.6): totals that open their rows, the paste and its preview, and who
 * may paste.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, resolveComponent } from "vue";
import { yearSummary, type PastBankRow } from "#core/shared/bank/past-summary";
import { compareOldRecords } from "#core/shared/bank/old-records";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.stubGlobal("formatCalendarDay", (d: string | null) => d ?? "");
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("computed", computed);
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => true) }));
const sent = vi.fn(async (_url: string, _o: unknown) => ({}));
vi.stubGlobal("$fetch", sent);

const rows: PastBankRow[] = [
  { id: "r1", date: "2025-03-01", cents: 48000, name: "ZELLE JANE", accountId: "a", lines: [{ cents: 48000, kind: "owner_payment", unitId: "u4b", fundId: null, category: "dues", forMonths: null, confirmed: true }] },
];
const units = [{ id: "u4b", label: "Unit 4B" }, { id: "u5a", label: "Unit 5A" }];
const summary = yearSummary({ year: 2025, startMonth: 1, startDate: "2026-01-01", rows, statements: [], accounts: [{ id: "a", label: "Checking" }], units, funds: [] });
const report = (patch: Record<string, unknown> = {}) => ({
  ...summary, orgName: "Acme", startDate: "2026-01-01", canEditRecords: true, closed: false, compare: null,
  rows: { r1: { date: "2025-03-01", name: "ZELLE JANE", cents: 48000, accountId: "a", year: 2025 } },
  ...patch,
});

const { default: Amount } = await import("../../app/components/PastBooks/Amount.vue");
const { default: Summary } = await import("../../app/components/PastBooks/Summary.vue");
const { default: Homes } = await import("../../app/components/PastBooks/Homes.vue");
const { default: Compare } = await import("../../app/components/PastBooks/Compare.vue");
const { default: FigureSheet } = await import("../../app/components/PastBooks/FigureSheet.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, [slots.default?.(), slots.actions?.()]) });
const AppButton = defineComponent({ inheritAttrs: false, props: ["asChild"], setup: (p, { slots, attrs }) => () => (p.asChild ? slots.default?.() : h("button", { type: "button", ...attrs }, slots.default?.())) });
const AppTextarea = defineComponent({
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () => h("textarea", { value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLTextAreaElement).value) }),
});
const AppBottomSheet = defineComponent({ props: ["open", "title", "description"], setup: (p, { slots }) => () => (p.open ? h("section", [p.title, p.description, slots.default?.()]) : null) });
const AppStatusDot = defineComponent({ props: ["label"], setup: (p) => () => h("span", p.label) });
const global = { components: { PastBooksAmount: Amount, AppButton, AppTextarea, AppBottomSheet, AppStatusDot, AppEmptyState: pass(), Label: pass("label") } };

beforeEach(() => sent.mockClear());

describe("totals", () => {
  it("a total opens its rows, and a row opens from the list", async () => {
    const w = mount(Summary, { props: { report: report() }, global });
    expect(w.text()).toContain("Not proved");
    await w.get('[data-testid="category-line"] [data-testid="amount"]').trigger("click");
    const shown = w.emitted("open")![0]![0] as any;
    expect(shown).toMatchObject({ title: "Dues", figure: { cents: 48000, rows: [{ id: "r1" }] } });
    const sheet = mount(FigureSheet, { props: { shown, rows: report().rows }, global });
    await sheet.get('[data-testid="figure-row"]').trigger("click");
    expect(sheet.emitted("open")![0]).toEqual(["r1"]);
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

describe("compare", () => {
  const props = { orgId: "org-1", units, years: [2025, 2024], phone: false };

  it("previews the paste, names a home it cannot match, and saves the text and the years", async () => {
    const w = mount(Compare, { props: { ...props, report: report() }, global });
    await w.get('[data-testid="compare-start"]').trigger("click");
    await w.get("textarea").setValue("4B,480\nLot 9,10");
    expect(w.get('[data-testid="compare-preview"]').text()).toContain("2 homes read; no home matches Lot 9.");
    await w.get('input[type="checkbox"]').setValue(true);
    await w.get('[data-testid="compare-save"]').trigger("click");
    await flushPromises();
    expect(sent).toHaveBeenCalledWith("/api/org/past-books/years/2025", { method: "PUT", body: { orgId: "org-1", oldRecords: { text: "4B,480\nLot 9,10", covers: [2024, 2025] } } });
    expect(w.emitted("saved")).toBeTruthy();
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
