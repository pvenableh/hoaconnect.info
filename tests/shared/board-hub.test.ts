/**
 * Package 2.4: the Board hub. Old Responsibilities and Ledger paths redirect to their tab with the query kept,
 * the tabs follow role and feature switches, a seat gets the working register and an owner the published one,
 * and /board opens while any of its tabs can.
 */
import { describe, it, expect } from "vitest";
import { FINANCE_FEATURES } from "#core/shared/finance/levels";
import { boardTarget } from "#core/shared/nav/board-redirect";
import { boardHandlesWorking, boardLedgerAdmin, boardRouteOpen } from "#core/shared/board/hub";
import { hubHome, tabsOf, type NavContext } from "#core/shared/nav/registry";
import { capabilitiesFor } from "#core/shared/permissions";
import type { AreaKey } from "#core/shared/transition/grants";

function ctx(o: { admin?: boolean; actors?: any[]; areas?: AreaKey[]; off?: string[]; showBoard?: boolean } = {}): NavContext {
  const areas = new Set(o.areas ?? []);
  return {
    admin: !!o.admin,
    capabilities: capabilitiesFor(o.actors ?? ["member"]),
    canWork: (k) => !!o.admin || areas.has(k),
    residency: "owner",
    isEnabled: (m) => !(o.off ?? []).includes(m),
    orgFlag: (f) => (f === "show_board" ? o.showBoard !== false : true),
  };
}
const keys = (c: NavContext) => tabsOf("board", c).map((t) => t.key);

describe("old Board paths redirect", () => {
  it("lands on /board with the tab, in the community's slug", () => {
    expect(boardTarget("harborview", "handles")).toEqual({ path: "/harborview/board", query: { tab: "handles" } });
    expect(boardTarget("harborview", "ledger")).toEqual({ path: "/harborview/board", query: { tab: "ledger" } });
  });
  it("keeps the query and overrides a stale tab", () => {
    expect(boardTarget("c", "ledger", { category: "dues", tab: "x" })).toEqual({ path: "/c/board", query: { category: "dues", tab: "ledger" } });
  });
});

describe("tabs per role", () => {
  it("an admin sees all three, working register and admin ledger", () => {
    const a = ctx({ admin: true, actors: ["admin"] });
    expect(keys(a)).toEqual(["roster", "handles", "ledger"]);
    expect(boardHandlesWorking(a)).toBe(true);
    expect(boardLedgerAdmin(a)).toBe(true);
  });
  it("a board seat sees all three; the working register, the owner's ledger", () => {
    const s = ctx({ actors: ["board_member"] });
    expect(keys(s)).toEqual(["roster", "handles", "ledger"]);
    expect(boardHandlesWorking(s)).toBe(true);
    expect(boardLedgerAdmin(s)).toBe(false);
  });
  it("a resident sees the roster when the board is shown, the published register and the ledger", () => {
    const r = ctx();
    expect(keys(r)).toEqual(["roster", "handles", "ledger"]);
    expect(boardHandlesWorking(r)).toBe(false);
    expect(boardLedgerAdmin(r)).toBe(false);
  });
  it("a resident loses the roster when the community hides its board, keeps the rest", () => {
    expect(keys(ctx({ showBoard: false }))).toEqual(["handles", "ledger"]);
  });
  it("a manager with the responsibilities area gets the working register", () => {
    const m = ctx({ areas: ["responsibilities"] });
    expect(boardHandlesWorking(m)).toBe(true);
  });
  it("feature switches hide their tabs", () => {
    expect(keys(ctx({ admin: true, actors: ["admin"], off: ["responsibilities"] }))).toEqual(["roster", "ledger"]);
    expect(keys(ctx({ off: ["board"] }))).toEqual(["handles", "ledger"]);
  });
});

describe("the hub's home and gate", () => {
  it("the admin Board hub opens at /board", () => {
    expect(hubHome("board-hub", ctx({ admin: true, actors: ["admin"] }))).toBe("/board");
  });
  it("/board opens while any tab's switch is on, and only /board", () => {
    const on = (off: string[]) => (m: string) => !off.includes(m);
    expect(boardRouteOpen("/board", on(["board"]))).toBe(true);
    expect(boardRouteOpen("/board", on(["board", "responsibilities", ...FINANCE_FEATURES]))).toBe(false);
    expect(boardRouteOpen("/rules", on([]))).toBe(false);
  });
});
