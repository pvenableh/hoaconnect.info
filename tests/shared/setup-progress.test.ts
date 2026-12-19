import { describe, expect, it } from "vitest";
import { missingRequired, moduleOn, setupProgress, type SetupCounts, type SetupProgressOrg } from "#core/shared/home/setup-progress";

const none: SetupCounts = { units: 0, members: 1, invitations: 0, boardSeats: 0, duesSchedules: 0 };
const full: SetupCounts = { units: 40, members: 12, invitations: 3, boardSeats: 3, duesSchedules: 1 };
const readyOrg: SetupProgressOrg = {
  declared_units: 40,
  modules: { payments: true },
  connect_onboarding_status: "active",
  settings: { logo: "file-1", description: "A building on the river" },
};

const byKey = (p: ReturnType<typeof setupProgress>) => Object.fromEntries(p.steps.map((s) => [s.key, s]));

describe("setupProgress — the four communities", () => {
  const cases: {
    name: string;
    org: SetupProgressOrg;
    counts: SetupCounts;
    done: string[];
    required: [number, number];
    canGoLive: boolean;
    state: "setting_up" | "running";
  }[] = [
    {
      name: "empty: just signed up",
      org: { declared_units: 40 },
      counts: none,
      done: [],
      required: [0, 4],
      canGoLive: false,
      state: "setting_up",
    },
    {
      name: "partial: units and members in, no payouts or dues",
      org: { declared_units: 40, modules: { payments: true }, connect_onboarding_status: "pending", settings: { logo: "f" } },
      counts: { ...full, duesSchedules: 0, boardSeats: 0 },
      done: ["units", "members", "features"],
      required: [2, 4],
      canGoLive: false,
      state: "setting_up",
    },
    {
      name: "ready: every step done, not launched",
      org: readyOrg,
      counts: full,
      done: ["units", "members", "board", "features", "payouts", "dues", "site"],
      required: [4, 4],
      canGoLive: true,
      state: "setting_up",
    },
    {
      name: "launched: running, Go live no longer offered",
      org: { ...readyOrg, launched_at: "2026-12-01T10:00:00Z" },
      counts: full,
      done: ["units", "members", "board", "features", "payouts", "dues", "site"],
      required: [4, 4],
      canGoLive: false,
      state: "running",
    },
  ];

  it.each(cases)("$name", ({ org, counts, done, required, canGoLive, state }) => {
    const p = setupProgress(org, counts);
    expect(p.steps.filter((s) => s.done).map((s) => s.key)).toEqual(done);
    expect([p.required.done, p.required.of]).toEqual(required);
    expect(p.canGoLive).toBe(canGoLive);
    expect(p.state).toBe(state);
    expect(p.launched).toBe(state === "running");
  });

  it("lists the steps in checklist order, each with a path", () => {
    const p = setupProgress(readyOrg, full);
    expect(p.steps.map((s) => s.key)).toEqual(["units", "members", "board", "features", "payouts", "dues", "site"]);
    expect(p.steps.every((s) => s.path.startsWith("/"))).toBe(true);
    expect(p.optional).toEqual({ done: 3, of: 3 });
  });

  it.each([
    ["open", none, "/admin/settings/building", "/admin/settings/members"],
    ["done", full, "/admin/settings/building", "/admin/settings/members"],
  ])("units and members open their Setup step pages (%s)", (_, counts, units, members) => {
    const p = byKey(setupProgress(readyOrg, counts));
    expect([p.units!.path, p.members!.path]).toEqual([units, members]);
  });
});

describe("setupProgress — one step at a time", () => {
  it("units: measured against declared_units, at least one when nothing was declared", () => {
    const u = (declared: number | null, units: number) => byKey(setupProgress({ declared_units: declared }, { ...none, units })).units;
    expect(u(40, 12)).toMatchObject({ done: false, detail: "12 of 40 entered", count: 12, target: 40 });
    expect(u(40, 40).done).toBe(true);
    expect(u(40, 41).done).toBe(true);
    expect(u(null, 0)).toMatchObject({ done: false, detail: "No units yet" });
    expect(u(null, 1).done).toBe(true);
  });

  it("members: anyone besides the first admin, or an invitation", () => {
    const m = (members: number, invitations: number) => byKey(setupProgress({}, { ...none, members, invitations })).members;
    expect(m(1, 0)).toMatchObject({ done: false, detail: "Only you so far" });
    expect(m(0, 0).done).toBe(false);
    expect(m(2, 0)).toMatchObject({ done: true, detail: "2 members, 0 invited" });
    expect(m(1, 2)).toMatchObject({ done: true, detail: "1 member, 2 invited" });
  });

  it("board, features and site are optional and never block Go live", () => {
    const p = setupProgress({ ...readyOrg, modules: null, settings: null }, { ...full, boardSeats: 0 });
    const k = byKey(p);
    expect([k.board.done, k.features.done, k.site.done]).toEqual([false, false, false]);
    expect([k.board.required, k.features.required, k.site.required]).toEqual([false, false, false]);
    expect(p.canGoLive).toBe(true);
  });

  it("site: needs a logo and a hero or a description", () => {
    const s = (settings: SetupProgressOrg["settings"], hero?: unknown) => byKey(setupProgress({ settings, hero }, none)).site;
    expect(s({ logo: "f" }).detail).toBe("Add a description");
    expect(s({ description: "x" }).detail).toBe("Add a logo");
    expect(s({ description: "  " }).detail).toBe("Add a logo and a description");
    expect(s({ logo: "f" }, "hero-1").done).toBe(true);
    expect(s("settings-id-only").done).toBe(false);
  });

  it("payments off: payouts and dues leave the list, and Go live needs only units and members", () => {
    const p = setupProgress({ declared_units: 2, modules: { payments: false } }, { ...none, units: 2, members: 2 });
    expect(p.steps.map((s) => s.key)).not.toContain("payouts");
    expect(p.steps.map((s) => s.key)).not.toContain("dues");
    expect(p.required).toEqual({ done: 2, of: 2 });
    expect(p.canGoLive).toBe(true);
  });

  it("finance level Records: no payouts or dues step, though the stored payments toggle is on", () => {
    const p = setupProgress({ declared_units: 2, modules: { payments: true, finance_level: "records" } }, { ...none, units: 2, members: 2 });
    expect(p.steps.map((s) => s.key)).not.toContain("payouts");
    expect(p.steps.map((s) => s.key)).not.toContain("dues");
    expect(p.canGoLive).toBe(true);
  });

  it("payouts: only an active Connect account counts", () => {
    const d = (status: string | null) => byKey(setupProgress({ connect_onboarding_status: status }, none)).payouts;
    expect(d("active").done).toBe(true);
    expect(d("pending")).toMatchObject({ done: false, detail: "Stripe still needs details" });
    expect(d("restricted").detail).toBe("Stripe needs more information");
    expect(d(null).detail).toBe("Not connected");
  });

  it("a launched community stays running when a step comes undone", () => {
    const p = setupProgress({ ...readyOrg, launched_at: "2026-12-01T10:00:00Z" }, { ...full, duesSchedules: 0 });
    expect(p.state).toBe("running");
    expect(missingRequired(p).map((s) => s.key)).toEqual(["dues"]);
  });

  it("reads modules as useModules does", () => {
    expect(moduleOn(null, "payments")).toBe(true);
    expect(moduleOn({ payments: null }, "payments")).toBe(true);
    expect(moduleOn({ payments: false }, "payments")).toBe(false);
  });

  it("no org reads as an empty community", () => {
    const p = setupProgress(null, none);
    expect(p.state).toBe("setting_up");
    expect(p.canGoLive).toBe(false);
  });
});
