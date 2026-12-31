/**
 * Earlier history on screen (package PB.7a, plan §2.7): the owner's year (also
 * the board's preview), Something Looks Wrong, and the board's Share With
 * Owners, refused with its reason until the year is closed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onMounted, ref, resolveComponent, watch } from "vue";
import { earlierHistory } from "#core/shared/money/earlier-history";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.stubGlobal("formatCalendarDay", (d: string | null) => d ?? "");
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("computed", computed);
vi.stubGlobal("ref", ref);
vi.stubGlobal("watch", watch);
vi.stubGlobal("onMounted", onMounted);
const confirm = vi.fn(async () => true);
vi.stubGlobal("useConfirm", () => ({ confirm, prompt: vi.fn(async () => "Fixed.") }));
const sent = vi.fn(async (_url: string, _o?: unknown): Promise<any> => ({}));
vi.stubGlobal("$fetch", sent);
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (path: string) => `/acme${path}` }));

const MONTHS = ["2026-01", "2026-02", "2026-03"];
const year = earlierHistory({
  year: 2026,
  source: "statements",
  unitId: "u4b",
  unitLabel: "Unit 4B",
  months: MONTHS,
  ownership: [{ start: null, end: null }],
  owed: MONTHS.map((month) => ({ month, lines: [{ title: "Dues", cents: 40_000 }] })),
  lines: [{ kind: "owner_payment", unitId: "u4b", cents: 40_000, forMonths: [{ month: "2026-01", cents: 40_000 }], confirmed: true, rowDate: "2025-12-28", rowName: "ZELLE FROM JANE" }],
})!;

const { default: EarlierYear } = await import("../../app/components/Payment/EarlierYear.vue");
const { default: Owners } = await import("../../app/components/PastBooks/Owners.vue");

const AppButton = defineComponent({ inheritAttrs: false, props: ["asChild", "disabled"], setup: (p, { slots, attrs }) => () => h("button", { type: "button", disabled: p.disabled, ...attrs }, slots.default?.()) });
const NuxtLink = defineComponent({ props: ["to"], setup: (p, { slots }) => () => h("a", { href: p.to }, slots.default?.()) });
const global = { components: { AppButton, NuxtLink, PaymentEarlierYear: EarlierYear } };

beforeEach(() => {
  sent.mockReset();
  confirm.mockClear();
});

describe("the owner's year", () => {
  it("months with owed, paid and the day and method; no bank wording; the foot", () => {
    const w = mount(EarlierYear, { props: { y: year, canNote: true }, global });
    expect(w.findAll('[data-testid="earlier-month"]')).toHaveLength(3);
    expect(w.text()).toContain("Dec 28, 2025 (Zelle)");
    expect(w.text()).toContain("Short by $800.00");
    expect(w.text()).toContain("No balance was carried into your account from this year.");
    expect(w.text()).not.toContain("JANE");
  });

  it("Something Looks Wrong asks the parent to open the note sheet; a preview has no button", async () => {
    const w = mount(EarlierYear, { props: { y: year, canNote: true }, global });
    await w.get('[data-testid="earlier-something-wrong"]').trigger("click");
    expect(w.emitted("note")).toHaveLength(1);
    expect(mount(EarlierYear, { props: { y: year }, global }).find('[data-testid="earlier-something-wrong"]').exists()).toBe(false);
  });

  it("shows the owner's own notes with the board's answer", () => {
    const notes = [{ id: "n1", year: 2026, unitId: "u4b", note: "March was paid", hasPhoto: false, state: "answered" as const, answer: "Fixed.", answeredAt: "2027-02-01", sentAt: "2027-01-20" }];
    const w = mount(EarlierYear, { props: { y: year, notes }, global });
    expect(w.get('[data-testid="earlier-notes"]').text()).toContain("The board answered on Feb 1, 2027: Fixed.");
  });
});

describe("money not matched yet (docs/plan-past-years-shared-unlabelled.md)", () => {
  const open = { ...year, unmatched: true, community: { span: "January to March 2026", inCents: 120_000, outCents: 30_000, unlabelledInCents: 40_000, unlabelledOutCents: 0 } };

  it("no 'Not paid', the community's totals with the unlabelled part, and a way to say so", async () => {
    const w = mount(EarlierYear, { props: { y: open, canNote: true }, global });
    expect(w.text()).not.toContain("Not paid");
    expect(w.text()).toContain("No payment matched yet");
    expect(w.get('[data-testid="earlier-community"]').text()).toContain("Money in $1,200.00");
    expect(w.get('[data-testid="earlier-community"]').text()).toContain("includes $400.00 not yet labelled");
    expect(w.get('[data-testid="earlier-community"]').text()).toContain("Money out $300.00");
    expect(w.get('[data-testid="earlier-unmatched"]').text()).toBe("Some money is not matched to a home yet. If you paid and it is not shown, tell us.");
    await w.get('[data-testid="earlier-something-wrong"]').trigger("click");
    expect(w.emitted("note")).toHaveLength(1);
  });

  it("the board's preview shows the same, with nothing to press; all matched shows neither", () => {
    const preview = mount(EarlierYear, { props: { y: open }, global });
    expect(preview.find('[data-testid="earlier-unmatched"]').exists()).toBe(true);
    expect(preview.get('[data-testid="earlier-something-wrong"]').attributes("disabled")).toBeDefined();
    const matched = mount(EarlierYear, { props: { y: year }, global });
    expect(matched.text()).toContain("Not paid");
    expect(matched.find('[data-testid="earlier-unmatched"]').exists()).toBe(false);
    expect(matched.find('[data-testid="earlier-community"]').exists()).toBe(false);
  });
});

describe("the board's Owners part", () => {
  const part = (patch: Record<string, unknown> = {}) => ({
    year: 2026, source: "statements", shared: false, sharedAt: null, sharedBy: null, takenBackAt: null, canShare: true,
    sharedThrough: null, stateWords: "Not shared. Owners do not see any of 2026.", months: [], changed: [], ownersSeeFinances: true,
    shareProblem: "January 2026 has not ended.", units: [{ id: "u4b", label: "Unit 4B" }], notes: [], loads: [], ...patch,
  });

  it("a reference ledger waits for rows, then is shared whole after a confirm", async () => {
    sent.mockResolvedValueOnce(part({ source: "reference_ledger" }));
    const w = mount(Owners, { props: { orgId: "org-1", year: 2026, readOnly: false }, global });
    await flushPromises();
    expect(w.text()).toContain("January 2026 has not ended.");
    expect(w.get('[data-testid="share-year"]').attributes("disabled")).toBeDefined();

    sent.mockResolvedValueOnce(part({ source: "reference_ledger", shareProblem: null }));
    const v = mount(Owners, { props: { orgId: "org-1", year: 2026, readOnly: false }, global });
    await flushPromises();
    sent.mockResolvedValueOnce({ shared: true }).mockResolvedValueOnce(part({ source: "reference_ledger", shareProblem: null, shared: true, stateWords: "Owners see all of 2026.", sharedAt: "2027-01-10" }));
    await v.get('[data-testid="share-year"]').trigger("click");
    await flushPromises();
    expect(confirm).toHaveBeenCalledOnce();
    expect(sent.mock.calls.map((c) => c[0])).toContain("/api/org/past-books/years/2026/share");
    expect(v.get('[data-testid="share-state"]').text()).toMatch(/^Owners see all of 2026\. Shared \w{3} \d+, 2027\.$/);
  });

  it("lists each home with no start date: a link to its owner row, and one confirmation per home", async () => {
    const home = (n: string, name: string) => ({ unitId: `u${n}`, label: `Unit ${n}`, owners: [{ linkId: n, name, endDate: null }], ended: [] });
    const noStart = { oldestYear: 2025, oldestDay: "2025-01-01", homes: [home("2", "Cy Home"), home("3", "Dee Home")] };
    sent.mockResolvedValueOnce(part({ shareProblem: "Add the day each owner took over first.", noStart }));
    const w = mount(Owners, { props: { orgId: "org-1", year: 2026, readOnly: false }, global });
    await flushPromises();
    expect(w.findAll('[data-testid="no-start-homes"] li')).toHaveLength(2);
    expect(w.get('[data-testid="no-start-homes"] a').attributes("href")).toBe("/acme/admin/units/u2?owner=2");
    const buttons = w.findAll('[data-testid="owned-before"]');
    expect(buttons[0]!.text()).toBe("Owned This Home Before 2025");
    sent.mockResolvedValueOnce({}).mockResolvedValueOnce(part({ shareProblem: null, noStart: null }));
    await buttons[1]!.trigger("click");
    await flushPromises();
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Did Dee Home own Unit 3 before 2025?" }));
    expect(sent.mock.calls.filter((c) => String(c[0]).endsWith("/owned-before"))).toEqual([["/api/org/past-books/years/2026/owned-before", { method: "POST", body: { orgId: "org-1", unitId: "u3" } }]]);
  });

  const month = (n: number, patch: Record<string, unknown> = {}) => ({
    month: `2026-0${n}`, label: `${["January", "February", "March"][n - 1]} 2026`, reason: null, problem: null, openRows: 0, warnings: [], canPick: true, ...patch,
  });
  const months = [month(1), month(2), month(3, { reason: "month_not_ended", problem: "March 2026 has not ended.", canPick: false })];

  it("shares, extends and shortens through a picked month, sending what was shared before", async () => {
    sent.mockResolvedValueOnce(part({ shareProblem: null, months }));
    const w = mount(Owners, { props: { orgId: "org-1", year: 2026, readOnly: false }, global });
    await flushPromises();
    const button = () => w.get('[data-testid="share-year"]');
    const pick = w.get('[data-testid="share-through"]');
    expect(button().text()).toBe("Share Through February");
    expect(pick.findAll("option").at(-1)!.text()).toBe("March 2026 has not ended.");
    expect(pick.findAll("option").at(-1)!.attributes("disabled")).toBeDefined();

    const shared = part({ shareProblem: null, months, shared: true, sharedThrough: "2026-02", sharedAt: "2027-01-10", stateWords: "Owners see January to February 2026." });
    sent.mockResolvedValueOnce({}).mockResolvedValueOnce(shared);
    await button().trigger("click");
    await flushPromises();
    expect(confirm).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Share January to February 2026 with owners?" }));
    expect(sent.mock.calls.find((c) => String(c[0]).endsWith("/share"))![1]).toMatchObject({ body: { through: "2026-02", was: null } });
    expect(w.find('[data-testid="share-year"]').exists()).toBe(false);

    await w.get('[data-testid="share-through"]').setValue("2026-01");
    expect(button().text()).toBe("Shorten to January");
    sent.mockResolvedValueOnce({}).mockResolvedValueOnce(shared);
    await button().trigger("click");
    await flushPromises();
    expect(confirm).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Take February 2026 back from owners?" }));
    expect(sent.mock.calls.filter((c) => String(c[0]).endsWith("/share")).at(-1)![1]).toMatchObject({ body: { through: "2026-01", was: "2026-02" } });
  });

  it("warns about rows not labelled before sharing, and still shares", async () => {
    sent.mockResolvedValueOnce(part({ shareProblem: null, months: [month(1), month(2, { openRows: 4 })] }));
    const w = mount(Owners, { props: { orgId: "org-1", year: 2026, readOnly: false }, global });
    await flushPromises();
    expect(w.get('[data-testid="share-unlabelled"]').text()).toContain("February has 4 rows not labelled yet. Owners see them as Not yet labelled.");
    expect(w.get('[data-testid="share-year"]').attributes("disabled")).toBeUndefined();
    await w.get('[data-testid="share-unlabelled-rows"]').trigger("click");
    expect(w.emitted("rows")).toEqual([["2026-02"]]);
  });

  it("previews a home as its owner will see it", async () => {
    sent.mockResolvedValueOnce(part({ shareProblem: null }));
    const w = mount(Owners, { props: { orgId: "org-1", year: 2026, readOnly: false }, global });
    await flushPromises();
    sent.mockResolvedValueOnce({ shared: false, owner: "Bea Home", ownerWords: null, history: year });
    await w.get('[data-testid="owner-preview"]').setValue("u4b");
    await flushPromises();
    expect(sent.mock.calls.at(-1)![0]).toBe("/api/org/past-books/years/2026/owner-view");
    expect(w.get('[data-testid="owner-preview-card"]').text()).toContain("As Bea Home sees it once shared.");
    expect(w.findAll('[data-testid="earlier-month"]')).toHaveLength(3);
  });
});
