import { describe, expect, it } from "vitest";
import { audienceFrom, fillGuide, guideContext, guidesFor, hintFits, lawFoot } from "../../core/shared/guides/select";
import { hintById } from "../../core/shared/guides/hints";
import type { Guide, GuideAudience, GuideOrgContext, GuideScreen } from "../../core/shared/guides/types";
import { emptyRoleContext } from "../../core/shared/roles/role-context";
import type { PaymentSetup } from "../../core/shared/payments/options";

const org = (over: Partial<GuideOrgContext> = {}): GuideOrgContext => ({
  on: true, setup: "hoa_connect", law: null, recorder: "app", quickbooksPush: true, community: "Palm Court", system: "Coastal", ...over,
});
const ctx = (screen: GuideScreen, audience: GuideAudience[], over: Partial<GuideOrgContext> = {}) => guideContext(screen, org(over), audience);
const ids = (g: Guide[]) => g.map((x) => x.id);
const make = (id: string, over: Partial<Guide> = {}): Guide => ({
  id, title: id, summary: id, screens: ["payments"], audience: ["admin"], setups: "all", steps: [{ text: "a" }, { text: "b" }], ...over,
});

describe("audienceFrom", () => {
  it("adds every hat a person wears", () => {
    const role = emptyRoleContext("o");
    role.hats = { admin: true, board: true, manager: true };
    role.areas.billing.canWork = true;
    role.areas.bookkeeper.canWork = true;
    role.residency = "owner";
    expect(audienceFrom(role, ["money:enter"])).toEqual(["admin", "board", "treasurer", "manager", "bookkeeper", "owner"]);
  });
  it("gives a manager no help for work they were not granted", () => {
    const role = emptyRoleContext("o");
    role.hats.manager = true;
    expect(audienceFrom(role, [])).toEqual([]);
    expect(audienceFrom(null, [])).toEqual([]);
  });
});

describe("guidesFor", () => {
  it("picks by screen and audience, once each", () => {
    expect(ids(guidesFor(ctx("ways-to-pay", ["admin"])))).toEqual(["choose-setup", "pay-to-accounts", "change-setup"]);
    expect(ids(guidesFor(ctx("ways-to-pay", ["board"])))).toEqual([]);
    expect(ids(guidesFor(ctx("communities", ["admin", "manager"])))).toEqual(["several-communities"]);
  });
  it("shows only owner guides on an owner screen", () => {
    const all = [make("staff", { screens: ["owner-pay"] }), make("own", { screens: ["owner-pay"], audience: ["owner"] })];
    expect(ids(guidesFor(ctx("owner-pay", ["admin", "owner"]), all))).toEqual(["own"]);
    expect(guidesFor(ctx("owner-pay", ["admin"]), all)).toEqual([]);
  });
  it("picks by setup", () => {
    const all = [make("a", { setups: ["A"] }), make("c", { setups: ["C"] })];
    const pick = (setup: PaymentSetup) => ids(guidesFor(ctx("payments", ["admin"], { setup }), all));
    expect(pick("hoa_connect")).toEqual(["a"]);
    expect(pick("quickbooks_bookkeeper_bills")).toEqual(["c"]);
    expect(pick("other_system")).toEqual([]);
  });
  it("shows a law guide for its own kind and hides it with none", () => {
    const all = [make("fl", { law: { cite: "718.116(3)", url: "u", checked: "2026-12-20", confirmed: false, laws: ["fl_718"] } })];
    expect(guidesFor(ctx("payments", ["admin"], { law: "fl_718" }), all)).toHaveLength(1);
    expect(guidesFor(ctx("payments", ["admin"], { law: "fl_720" }), all)).toEqual([]);
    expect(guidesFor(ctx("payments", ["admin"]), all)).toEqual([]);
    expect(lawFoot(all[0]!)).toBe("Florida Statutes 718.116(3), read December 20, 2026. Ask your association's attorney before relying on this.");
  });
  it("puts narrower guides first and stops at six", () => {
    const all = [make("wide", { screens: ["payments", "bank"] }), ...Array.from({ length: 7 }, (_, i) => make(`n${i}`))];
    expect(ids(guidesFor(ctx("payments", ["admin"]), all))).toEqual(["n0", "n1", "n2", "n3", "n4", "n5"]);
  });
  it("words the recorder and the other system", () => {
    const g = make("r", { steps: [{ text: "{recorder}" }, { text: "{system} bills {community}." }] });
    expect(fillGuide(g, ctx("payments", ["admin"], { recorder: "bookkeeper" })).steps.map((s) => s.text)).toEqual([
      "Your bookkeeper records Zelle, checks and cash in QuickBooks. They show here by themselves.",
      "Coastal bills Palm Court.",
    ]);
  });
  it("hides QuickBooks hints while writing is off", () => {
    const hint = hintById("qb-start")!;
    const on = { setup: "quickbooks_app_bills" as const };
    expect(hintFits(hint, ctx("quickbooks", ["admin"], on))).toBe(true);
    expect(hintFits(hint, ctx("quickbooks", ["admin"], { ...on, quickbooksPush: false }))).toBe(false);
  });
});

describe("QuickBooks frozen (docs/plan-fund-ledger.md §3.4)", () => {
  it("shows no B or C only guide without the push flag, and shows them with it", () => {
    const base = { screen: "quickbooks" as const, audience: ["admin" as const], setup: "B" as const, law: null, recorder: "app" as const, names: { community: "Palm Court", system: "Coastal" } };
    expect(guidesFor({ ...base, quickbooksPush: false }).length).toBe(0);
    expect(guidesFor({ ...base, quickbooksPush: true }).length).toBeGreaterThan(0);
  });
});
