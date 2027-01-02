/**
 * The project overview (app/components/projects/ProjectOverview.vue): the cost in
 * words, where the money went, and who is offered Connect and Take Off.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, ref } from "vue";
import ProjectOverview from "../../app/components/projects/ProjectOverview.vue";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
const confirm = vi.fn(async () => true);
const fetched = vi.fn(async () => ({}));
vi.stubGlobal("computed", computed);
vi.stubGlobal("ref", ref);
vi.stubGlobal("useCookie", (_: string, o: { default: () => unknown }) => ref(o.default()));
vi.stubGlobal("useConfirm", () => ({ confirm }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useSaving", () => ({ root: ref(null), is: () => false, run: (_: string, f: () => unknown) => f() }));
vi.stubGlobal("$fetch", fetched);

const button = defineComponent({
  props: ["title"],
  setup: (p, { slots }) => () => h("button", { type: "button", title: p.title }, slots.default?.()),
});
const pay = (id: string, amount: number, label: string) => ({ id, date: "2023-01-26", amount, label, stepId: null });
const open = (project: object, canConnect = true) =>
  mount(ProjectOverview, {
    props: { orgId: "o1", canConnect, project: { id: "p1", title: "Roof", budget_amount: 100, payments_ready: true, payments: [], ...project } as any },
    global: { stubs: { ActionButton: button, AppButton: button, Icon: true, NuxtLink: true, ProjectsProjectStory: true, ProjectsVendorChips: true, ProjectsConnectPaymentSheet: true, ProjectsProjectFigures: true, ProjectsProjectFunding: true, ProjectsHomeCosts: true, ProjectsSpendChart: true } },
  });
const cost = (w: ReturnType<typeof open>) => w.get('[data-testid="project-cost"]').text();

describe("ProjectOverview", () => {
  beforeEach(() => { confirm.mockClear(); fetched.mockClear(); });

  it("says how far over the budget it went, and adds payments of one label together", () => {
    const w = open({ payments: [pay("a", 60, "Roof contract"), pay("b", 50, "roof contract"), pay("c", 10, "Permit fees")] });
    expect(cost(w)).toContain("$120");
    expect(cost(w)).toContain("$20 over the $100 budget");
    expect(w.findAll('[aria-label="Where the money went"] li').map((l) => l.text())).toEqual([expect.stringContaining("$110"), expect.stringContaining("$10")]);
  });

  it("says so when the payments did not load, rather than showing a low cost as fact", () => {
    expect(cost(open({ payments: null }))).toContain("didn't load");
  });

  it("offers Connect and Take Off only to someone who may, and only once the collection exists", () => {
    const payments = [pay("a", 60, "Roof contract")];
    expect(open({ payments }).find('[data-testid="payment-connect"]').exists()).toBe(true);
    for (const w of [open({ payments }, false), open({ payments, payments_ready: false })]) {
      expect(w.find('[data-testid="payment-connect"]').exists()).toBe(false);
      expect(w.find('[title^="Take "]').exists()).toBe(false);
      expect(w.text()).toContain("Roof contract");
    }
  });

  it("marks the payments with no invoice or receipt, and says nothing when that was not read", () => {
    const w = open({ payments: [{ ...pay("a", 60, "Roof contract"), hasPaper: true }, { ...pay("b", 5, "Lien fee"), hasPaper: false }] });
    expect(w.get('[data-testid="payments-bare"]').text()).toBe("1 of 2 has no invoice or receipt.");
    expect(w.findAll('[data-testid="project-payment"]').map((p) => p.find('[data-testid="payment-bare"]').exists())).toEqual([false, true]);
    const unread = open({ payments: [{ ...pay("a", 60, "Roof contract"), hasPaper: null }] });
    expect(unread.find('[data-testid="payments-bare"]').exists()).toBe(false);
    expect(unread.find('[data-testid="payment-bare"]').exists()).toBe(false);
  });

  it("draws what went past the budget as its own part, and the line only from two payment days", () => {
    const w = open({ payments: [pay("a", 150, "Roof contract"), { ...pay("b", 50, "Permits"), date: "2023-02-01" }] });
    expect(w.findAll('[data-testid="cost-bar"] span').map((s) => s.attributes("style"))).toEqual(["width: 50%;", "width: 50%;"]);
    expect(w.find('[data-testid="project-spend"]').exists()).toBe(true);
    const one = open({ payments: [pay("a", 50, "Roof contract")] });
    expect(one.findAll('[data-testid="cost-bar"] span')).toHaveLength(1);
    expect(one.find('[data-testid="project-spend"]').exists()).toBe(false);
  });

  it("with phases, adds them up and takes a phase's payment off the phase", async () => {
    const phase = { id: "f1", title: "Windows", status: "active", budget_amount: 50, payments: [{ ...pay("x", 70, "Frames"), date: "2023-02-01" }] };
    const w = open({ payments: [pay("a", 60, "Permits")], children: [{ id: "f1", title: "Windows", status: "active" }], phases: [phase] });
    expect(cost(w)).toContain("$130");
    expect(cost(w)).toContain("$20 left of the $150 budget");
    expect(w.get('[data-testid="project-payments"]').text()).toContain("Windows");
    await w.get('[title="Take Frames, $70, off Windows"]').trigger("click");
    await flushPromises();
    expect(fetched).toHaveBeenCalledWith("/api/org/projects/f1/payments/x", { method: "DELETE", query: { orgId: "o1" } });
  });

  it("takes a payment off only after a yes", async () => {
    const w = open({ payments: [pay("a", 60, "Roof contract")] });
    confirm.mockResolvedValueOnce(false);
    await w.get('[title^="Take "]').trigger("click");
    await flushPromises();
    expect(fetched).not.toHaveBeenCalled();
    await w.get('[title^="Take "]').trigger("click");
    await flushPromises();
    expect(fetched).toHaveBeenCalledWith("/api/org/projects/p1/payments/a", { method: "DELETE", query: { orgId: "o1" } });
    expect(w.emitted("changed")).toHaveLength(1);
  });
});
