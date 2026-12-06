import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  PAGE_CUT,
  appFor,
  floorFor,
  pickPageTransition,
  shouldCutPageTransition,
  type NavOrder,
} from "#core/shared/nav/page-transition";
import { transitionOrder } from "#core/shared/nav/registry";

// The real registry, so a rail reorder that changes a direction shows up here.
const ORDER: NavOrder = { admin: transitionOrder("admin"), member: transitionOrder("member") };
const { apps: ADMIN_APPS, sections: ADMIN_SECTIONS } = ORDER.admin;
const pick = (from: string, to: string, stack: "forward" | "back" = "forward") =>
  pickPageTransition(from, to, ORDER, stack);

describe("pickPageTransition", () => {
  it("fades on the same path (a tab or query change)", () => {
    expect(pick("/admin/members", "/admin/members")).toBe("page");
  });

  it("slides across apps in RAIL order, whatever the history says", () => {
    // Money (2) → Homes (4): later on the rail, in from the right.
    expect(pick("/admin/payments", "/admin/members", "back")).toBe("page-forward");
    // Homes → Money: earlier, in from the left — even as a history push.
    expect(pick("/admin/members", "/admin/payments", "forward")).toBe("page-back");
    // Home is first.
    expect(pick("/admin/requests", "/")).toBe("page-back");
  });

  it("plays the floor strip between an app's pages, in list order", () => {
    expect(pick("/admin/members", "/admin/units")).toBe("floor-forward");
    expect(pick("/admin/units", "/admin/members")).toBe("floor-back");
    expect(pick("/admin/communications", "/polls")).toBe("floor-forward");
  });

  it("leaves a drill-down to the history stack", () => {
    expect(pick("/admin/projects", "/admin/projects/42", "forward")).toBe("page-forward");
    expect(pick("/admin/projects/42", "/admin/projects", "back")).toBe("page-back");
  });

  it("uses the member order off /admin", () => {
    // Both are Community: Meetings (Decide) comes before Documents (Publish).
    expect(pick("/meetings", "/documents")).toBe("floor-forward");
    // Requests is Work, which comes before Money.
    expect(pick("/payments", "/requests")).toBe("page-back");
    expect(pick("/documents", "/")).toBe("page-back");
  });

  it("falls back to the stack for routes outside the apps", () => {
    expect(pick("/account-thing", "/elsewhere", "back")).toBe("page-back");
  });
});

describe("appFor / floorFor", () => {
  it("longest prefix wins, root only exactly", () => {
    expect(appFor("/admin/channels/general", ADMIN_APPS)?.key).toBe("community");
    expect(appFor("/", ADMIN_APPS)?.key).toBe("today");
    expect(appFor("/admin/leads", ADMIN_APPS)?.key).toBe("work");
  });

  it("finds the floor under a record and ignores a link's query", () => {
    expect(floorFor("/admin/projects/42", ADMIN_SECTIONS.work!)).toBe(1);
    expect(floorFor("/admin/settings/organization", ADMIN_SECTIONS.setup!)).toBe(0);
    expect(floorFor("/nowhere", ADMIN_SECTIONS.homes!)).toBe(-1);
  });
});

describe("shouldCutPageTransition", () => {
  it("cuts when the page being left is still loading", () => {
    expect(shouldCutPageTransition({ leavingPending: true, fromOptsOut: false, toOptsOut: false })).toBe(true);
  });

  it("cuts between two routes that opt out of page transitions", () => {
    expect(shouldCutPageTransition({ leavingPending: false, fromOptsOut: true, toOptsOut: true })).toBe(true);
  });

  it("still animates into or out of an opted-out route from elsewhere", () => {
    expect(shouldCutPageTransition({ leavingPending: false, fromOptsOut: false, toOptsOut: true })).toBe(false);
    expect(shouldCutPageTransition({ leavingPending: false, fromOptsOut: true, toOptsOut: false })).toBe(false);
    expect(shouldCutPageTransition({ leavingPending: false, fromOptsOut: false, toOptsOut: false })).toBe(false);
  });
});

describe("page-transition.global middleware", () => {
  type Mw = (to: unknown, from: unknown) => void;
  let mw: Mw;
  const route = (path: string, meta: Record<string, unknown> = {}) => ({ path, params: { slug: "demo" }, meta });
  const name = () => useState<string>("page-transition-name").value;
  const setPending = (v: boolean) => {
    useState<boolean>("page-transition-pending", () => false).value = v;
  };

  beforeEach(async () => {
    vi.stubGlobal("defineNuxtRouteMiddleware", (fn: Mw) => fn);
    vi.resetModules(); // the history stack is module state
    mw = (await import("#core/app/middleware/page-transition.global")).default as Mw;
  });

  it("names the move it would animate when nothing is loading", () => {
    mw(route("/demo/admin/members"), route("/demo/admin/payments"));
    expect(name()).toBe("page-forward");
  });

  it("cuts when the user navigates away from a page still loading", () => {
    setPending(true);
    mw(route("/demo/admin/channels"), route("/demo/admin/payments"));
    expect(name()).toBe(PAGE_CUT);
  });

  it("cuts channel → channel (both opt out) but slides into Channels", () => {
    const off = { pageTransition: false };
    mw(route("/demo/admin/channels/general", off), route("/demo/admin/channels", off));
    expect(name()).toBe(PAGE_CUT);
    mw(route("/demo/admin/channels", off), route("/demo/admin/members"));
    expect(name()).not.toBe(PAGE_CUT);
  });

  it("keeps the history stack through a cut, so the next Back still pops", () => {
    mw(route("/demo/admin/members/1"), route("/demo/admin/members"));
    expect(name()).toBe("page-forward");
    setPending(true);
    mw(route("/demo/admin/members/2"), route("/demo/admin/members/1"));
    expect(name()).toBe(PAGE_CUT);
    setPending(false);
    mw(route("/demo/admin/members/1"), route("/demo/admin/members/2"));
    expect(name()).toBe("page-back");
  });

  it("fades on a same-path change even while loading (no re-key, nothing to strand)", () => {
    setPending(true);
    mw(route("/demo/admin/members"), route("/demo/admin/members"));
    expect(name()).toBe("page");
  });
});
