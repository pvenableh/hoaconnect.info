/** How It Was Paid For (app/components/projects/ProjectFunding.vue): the words, the gaps, linking, and who sees nothing. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onMounted, ref, watch, watchEffect } from "vue";
import ProjectFunding from "../../app/components/projects/ProjectFunding.vue";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
const confirm = vi.fn(async () => true);
const fetched = vi.fn();
for (const [k, v] of Object.entries({ computed, ref, watch, watchEffect, onMounted })) vi.stubGlobal(k, v);
vi.stubGlobal("useConfirm", () => ({ confirm }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useSaving", () => ({ root: ref(null), is: () => false, run: (_: string, f: () => unknown) => f() }));
vi.stubGlobal("$fetch", fetched);

const button = defineComponent({ setup: (_, { slots }) => () => h("button", slots.default?.()) });
const funding = { owners: 100000, loan: { borrowed: 90000, repaid: 30000, owed: 60000 }, borrowingCost: 1234, unlabelled: { count: 0, cents: 0 }, elsewhere: 0, left: 4050, leftOn: "2026-05-31" };
const linked = { canLink: true, funds: [{ id: "sa", name: "Gate Assessment", closed: false, own: true }], choices: [], funding };
const open = async (answer: unknown) => {
  fetched.mockImplementation(async () => { if (answer instanceof Error) throw answer; return answer; });
  const w = mount(ProjectFunding, { props: { projectId: "p", orgId: "o", spent: 1500 }, global: { stubs: { ActionButton: button, AppButton: button, AppCombobox: true, Label: true, Icon: true, NuxtLink: { template: "<a><slot /></a>" } } } });
  await flushPromises();
  return w;
};
const text = (w: Awaited<ReturnType<typeof open>>, id: string) => w.get(`[data-testid="funding-${id}"]`).text();

describe("ProjectFunding", () => {
  beforeEach(() => { fetched.mockReset(); confirm.mockClear(); });
  it("shows four figures, with the loan as what is still owed and its cost apart", async () => {
    const w = await open(linked);
    expect(text(w, "owners")).toContain("$1,000");
    expect(text(w, "loan")).toContain("$600");
    expect(text(w, "loan")).toContain("$900 was borrowed and $300 paid back");
    expect(text(w, "spent")).toContain("$1,500");
    expect(text(w, "left")).toContain("$40.50");
    expect(text(w, "borrowing")).toContain("$12.34");
    expect(w.find('[data-testid="funding-gaps"]').exists()).toBe(false);
  });
  it("never gives the labelled part as the total while money waits for a label, and says what is missing", async () => {
    const w = await open({ ...linked, funding: { ...funding, loan: null, unlabelled: { count: 2, cents: 70000 }, elsewhere: 5000 } });
    expect(text(w, "owners")).toContain("Up to $1,750");
    expect(text(w, "owners")).toContain("Not final. Only $1,000 is labelled to this fund so far.");
    expect(text(w, "gaps")).toContain("$700 came into this fund's accounts with no label yet (2 deposits). $50 of assessment payments");
    expect(w.find('[data-testid="funding-loan"]').exists()).toBe(false);
  });
  it("is nothing at all without a fund to show or link, or for someone who may not read the books", async () => {
    for (const a of [{ canLink: false, funds: [], choices: [], funding: null }, Object.assign(new Error("no"), { statusCode: 403 })]) {
      const w = await open(a);
      expect(w.find("section").exists()).toBe(false);
    }
    expect((await open(Object.assign(new Error("x"), { statusCode: 500 }))).find('[role="alert"]').exists()).toBe(true);
  });
  it("unlinks only after asking, and leaves the fund's other facts alone", async () => {
    const w = await open(linked);
    await w.get("button").trigger("click");
    await flushPromises();
    expect(confirm).toHaveBeenCalledOnce();
    expect(fetched).toHaveBeenCalledWith("/api/org/funds/sa", { method: "PATCH", body: { orgId: "o", fund: { project: null } } });
  });
});
