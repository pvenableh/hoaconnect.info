/** What It Cost You and Cost by Home (app/components/projects/HomeCosts.vue): the words, and no card with nothing to show. */
import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import HomeCosts from "../../app/components/projects/HomeCosts.vue";
import * as vue from "vue";

const home = (n: number, pct: number | null = 3.4) => ({ unitId: `u${n}`, label: `Unit ${n}`, cents: 4853785, pct });
const base = { view: "own", homes: [home(1)], funds: ["Roof Assessment"], mayBeLow: false, blockers: [] as string[] };
let answer: any;
async function show() {
  const w = mount(HomeCosts, { props: { projectId: "p", orgId: "o" }, global: { stubs: { Icon: true, ProjectsHomeOwedSheet: true, AppButton: { template: "<button><slot /></button>" } } } });
  await flushPromises();
  return w;
}
beforeEach(() => {
  for (const k of ["ref", "computed", "watch", "onMounted"] as const) vi.stubGlobal(k, vue[k]);
  answer = base;
  vi.stubGlobal("$fetch", vi.fn(async () => { if (answer instanceof Error) throw answer; return answer; }));
});

describe("HomeCosts", () => {
  it("tells an owner the amount and the percentage", async () => {
    const t = (await show()).text();
    expect(t).toContain("What It Cost You");
    expect(t).toContain("$48,537.85");
    expect(t).toContain("3.4% of what the project has cost");
  });
  it("shows no card with nothing to show, or to someone who may not see it", async () => {
    answer = { ...base, homes: [] };
    expect((await show()).find("[data-testid=home-costs]").exists()).toBe(false);
    answer = Object.assign(new Error("no"), { statusCode: 403 });
    expect((await show()).find("[data-testid=home-costs]").exists()).toBe(false);
  });
  const standing = (n: number, over = {}) => ({ unitId: `u${n}`, label: `Unit ${n}`, paid: 4853785, owed: 0, total: 4853785, pct: 3.4, sharePct: 3.6, expected: 4853785, offBy: 0, uneven: false, payments: [], charges: [], ...over });
  const books = (homes: any[], canEdit = false) => ({ ...base, view: "all", standing: { homes, on: null, canEdit } });
  it("lists five homes, then all, and says why owners do not see theirs", async () => {
    answer = { ...books([1, 2, 3, 4, 5, 6].map((n) => standing(n))), mayBeLow: true, blockers: ["This project is hidden from residents."] };
    const w = await show();
    expect(w.findAll("[data-testid=home-cost]")).toHaveLength(5);
    expect(w.text()).toContain("Every home is within 10% of it.");
    await w.get("[data-testid=home-costs-all]").trigger("click");
    expect(w.findAll("[data-testid=home-cost]")).toHaveLength(6);
    expect(w.text()).toContain("hidden from residents");
    expect(w.find("[data-testid=home-costs-low]").exists()).toBe(true);
    expect(w.find("[data-testid=home-owed-edit]").exists()).toBe(false);
  });
  it("shows the uneven homes first, what a home owes, and its payments", async () => {
    const low = standing(7, { paid: 100000, owed: 50000, total: 150000, offBy: -4703785, uneven: true, payments: [{ date: "2024-02-15", cents: 100000, note: "Two checks" }] });
    answer = books([1, 2, 3].map((n) => standing(n)).concat(low), true);
    const w = await show();
    expect(w.findAll("[data-testid=home-cost]")).toHaveLength(1);
    for (const t of ["An even share is 3.6%, $48,537.85 a home.", "1 of 4 is more than 10%", "Paid $1,000, still owes $500", "$47,037.85 under its share", "Feb 15, 2024", "Two checks", "None in HOA Connect."]) expect(w.text()).toContain(t);
    expect(w.find("[data-testid=home-owed-edit]").exists()).toBe(true);
  });
});
