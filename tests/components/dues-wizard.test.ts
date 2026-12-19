/**
 * The dues wizard (docs/spec-payments-desk.md §4): each step gates Next, the
 * fund parts must all be placed, percentage interest blocks on a missing
 * weight, Start Dues posts one group, and editing a group opens on step 3.
 * The routes are fakes.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import { useSaveGuard as realSaveGuard } from "#core/app/composables/useSaveGuard";
vi.stubGlobal("useEditingPresence", () => ({ others: { value: [] } }));
vi.stubGlobal("useSaveGuard", realSaveGuard);

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const unit = (id: string, label: string, weight: number | null, name: string) => ({
  id,
  label,
  duesRate: null as number | null,
  weight,
  owners: [{ memberId: `m-${id}`, name, primary: true }],
});
const setup = () => ({
  quickbooksLeads: false,
  booksStart: "2027-01-01",
  today: "2026-12-12",
  lateFee: "A $25 fee is added 15 days after the due date, once.",
  units: [unit("u1", "201", 60, "Ann"), unit("u2", "202", null, "Bob")],
  funds: [{ id: "op", name: "Operating", kind: "operating" }, { id: "res", name: "Reserve savings", kind: "reserve" }],
});
const previewAnswer = {
  postsOn: "2026-12-18",
  firstDue: "2027-01-01",
  plan: {
    periods: [{ key: "2027-01", start: "2027-01-01", end: "2027-01-31", due: "2027-01-01", charges: [{ unitId: "u1", memberId: "m-u1", fundId: null, cents: 40000, prorated: false }], byFund: [{ fundId: null, cents: 40000 }], totalCents: 40000 }],
    skipped: [],
  },
  credit: { applied: {}, waiting: {} },
  units: { u1: "201" },
  members: { "m-u1": "Ann" },
  funds: {},
};
const fetchMock = vi.fn(async (url: string, _o?: any) => {
  if (url === "/api/org/money/schedules/setup") return setup();
  if (url === "/api/org/money/schedules/preview") return previewAnswer;
  return {};
});
vi.stubGlobal("$fetch", fetchMock);
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));

const { default: Wizard } = await import("../../app/components/Dues/Wizard.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const model = (tag: "input" | "select") =>
  defineComponent({
    inheritAttrs: false,
    props: ["modelValue"],
    emits: ["update:modelValue"],
    setup: (p, { attrs, emit }) => () =>
      h(
        tag,
        { ...attrs, value: p.modelValue ?? "", [tag === "input" ? "onInput" : "onChange"]: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) },
        tag === "select" ? ["", "res"].map((v) => h("option", { value: v }, v)) : undefined,
      ),
  });
const AppBottomSheet = defineComponent({
  props: ["open", "title", "size", "detents"],
  setup: (p, { slots }) => () => (p.open ? h("section", { "data-title": p.title }, [slots.default?.(), slots.footer?.()]) : null),
});

function mountWizard(props: Record<string, unknown> = {}) {
  return mount(Wizard, {
    props: { open: true, orgId: "org1", ...props },
    global: {
      components: { AppBottomSheet, AppButton, AppInput: model("input"), DateInput: model("input"), FundsFundSelect: model("select"), AppDataTable: pass(), PaymentTestModeBand: pass(), NuxtLink: pass("a"), Icon: pass("i") },
    },
  });
}
type W = ReturnType<typeof mountWizard>;
const step = (w: W) => w.find("[data-testid=dues-step]").text();
const nextButton = (w: W) => w.find("[data-testid=dues-next]");
const enabled = (w: W) => nextButton(w).attributes("disabled") === undefined;
const next = async (w: W) => {
  await w.find("form").trigger("submit");
  await flushPromises();
};
const calls = (url: string) => fetchMock.mock.calls.filter((c) => c[0] === url);

beforeEach(() => fetchMock.mockClear());

describe("the dues wizard", () => {
  it("gates Next on each step and posts one group on Start Dues", async () => {
    const w = mountWizard();
    await flushPromises();
    expect(step(w)).toBe("1 of 5 · Who pays");
    await w.find('input[value="group"]').setValue();
    expect(enabled(w)).toBe(false);
    await w.find('input[value="all"]').setValue();
    await next(w);

    expect(step(w)).toBe("2 of 5 · How much");
    expect(enabled(w)).toBe(false);
    await w.find("[data-testid=dues-amount]").setValue("400");
    await next(w);

    expect(step(w)).toBe("3 of 5 · Where it goes");
    expect(w.find("[data-testid=dues-placed]").text()).toBe("$400.00 a home, all placed");
    await w.find("[data-testid=dues-add-fund]").trigger("click");
    await w.find('input[aria-label="Amount to fund 1"]').setValue("320");
    await w.find('input[aria-label="Amount to fund 2"]').setValue("60");
    expect(w.find("[data-testid=dues-placed]").text()).toBe("$20.00 not placed");
    expect(enabled(w)).toBe(false);
    await w.find('input[aria-label="Amount to fund 2"]').setValue("80");
    await next(w);

    expect(step(w)).toBe("4 of 5 · When");
    expect(w.text()).toContain("Your books here start Jan 1, 2027.");
    expect(w.text()).toContain("A $25 fee is added");
    await next(w);

    expect(step(w)).toBe("5 of 5 · Check and start");
    expect(w.find("[data-testid=dues-facts]").text()).toBe("1 home · $400.00 a month · Operating $400.00");
    expect(nextButton(w).text()).toBe("Start Dues");
    expect(calls("/api/org/money/schedules")).toHaveLength(0);
    await next(w);

    const posted = calls("/api/org/money/schedules");
    expect(posted).toHaveLength(1);
    expect(posted[0]![1].body.group).toEqual({
      title: "Monthly dues",
      who: { all: true },
      split_method: "equal",
      co_owner_split: "primary",
      cadence: "monthly",
      start_date: "2027-01-01",
      end_date: null,
      generate_days_ahead: 14,
      funds: [{ fundId: null, amount: 320 }, { fundId: "res", amount: 80 }],
    });
    expect(w.emitted("saved")).toHaveLength(1);
  });

  it("blocks percentage interest while a home has none, and names it", async () => {
    const w = mountWizard();
    await flushPromises();
    await next(w);
    await w.find('input[value="percent_interest"]').setValue();
    await w.find("[data-testid=dues-total]").setValue("1000");
    expect(w.find("[data-testid=dues-no-weight]").text()).toContain("Unit 202");
    expect(enabled(w)).toBe(false);
  });

  it("saves the typed rates before leaving step 2", async () => {
    const w = mountWizard();
    await flushPromises();
    await next(w);
    await w.find('input[value="unit_rate"]').setValue();
    expect(enabled(w)).toBe(false);
    await w.find('input[aria-label="Monthly dues, unit 201"]').setValue("400");
    await next(w);
    expect(calls("/api/org/money/unit-rates")[0]![1].body).toEqual({ orgId: "org1", rates: [{ unitId: "u1", dues_rate: 400 }] });
    expect(step(w)).toBe("3 of 5 · Where it goes");
  });

  it("opens an existing group on step 3 and patches only what changed", async () => {
    const row = (id: string, fund: unknown, amount: number) => ({ id, title: "Monthly dues", amount, fund, audience: { all: true }, start_date: "2027-01-01", generate_days_ahead: 14, status: "active", date_updated: `2026-12-18T10:00:0${id.slice(1)}Z` });
    const edit = {
      id: "g1",
      title: "Monthly dues",
      who: "Every home",
      method: "equal",
      coOwner: "primary",
      cadence: "monthly",
      rows: [row("s1", { id: "op", name: "Operating" }, 320), row("s2", { id: "res", name: "Reserve savings" }, 80)],
    };
    const w = mountWizard({ edit });
    await flushPromises();
    expect(step(w)).toBe("3 of 5 · Where it goes");
    await w.find('input[aria-label="Amount to fund 2"]').setValue("95");
    await next(w);
    await next(w);
    expect(calls("/api/org/money/schedules/preview")[0]![1].body.scheduleId).toBe("s1");
    expect(nextButton(w).text()).toBe("Save Changes");
    await next(w);
    const patches = fetchMock.mock.calls.filter((c) => c[1]?.method === "PATCH");
    expect(patches).toEqual([["/api/org/money/schedules/s2", { method: "PATCH", body: { orgId: "org1", amount: 95, wholeGroup: false, expect: { date_updated: "2026-12-18T10:00:02Z" } } }]]);
  });
});

describe("the dues wizard, others editing (plan §3.1, §3.2)", () => {
  const row = (id: string, amount: number) => ({ id, title: "Monthly dues", amount, fund: { id: "op", name: "Operating" }, audience: { all: true }, start_date: "2027-01-01", generate_days_ahead: 14, status: "active", date_updated: "2026-12-18T10:00:00Z" });
  const edit = { id: "g1", title: "Monthly dues", who: "Every home", method: "equal", coOwner: "primary", cadence: "monthly", rows: [row("s1", 320)] };

  it("a stale save opens the shared dialog, and Save mine anyway sends it again without the stamp", async () => {
    const { useSaveConflict } = await import("#core/app/composables/useSaveGuard");
    const conflict = Object.assign(new Error("changed"), { statusCode: 409, data: { data: { code: "changed", by: "Dana Lee", at: "2026-12-18T10:30:00Z" } } });
    const w = mountWizard({ edit });
    await flushPromises();
    await w.find('input[aria-label="Amount to fund 1"]').setValue("330");
    await next(w);
    await next(w);
    const real = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (url: any, o: any) => {
      if (o?.method === "PATCH" && o.body.expect) throw conflict;
      return (real as any)(url, o);
    });
    const saved = next(w);
    await flushPromises();
    expect(useSaveConflict().pending.value).toMatchObject({ by: "Dana Lee" });
    useSaveConflict().choose("mine");
    await saved;
    await flushPromises();
    const patches = fetchMock.mock.calls.filter((c) => c[1]?.method === "PATCH");
    expect(patches[0]![1].body.expect).toEqual({ date_updated: "2026-12-18T10:00:00Z" });
    expect(patches.at(-1)![1].body.expect).toBeUndefined();
    expect(patches.at(-1)![1].body.amount).toBe(330);
  });
});
