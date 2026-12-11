/**
 * useHomeTiles (docs/plan-home-hybrid.md (d), step 10): the device cache paints
 * first and the account wins once it arrives; edits save once, 800 ms after
 * the last; six is the cap; remove hands back an undo.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { effectScope, nextTick, ref } from "vue";
import { flushPromises } from "@vue/test-utils";
import { HOME_TILES_SAVE_DELAY, homeTilesCacheKey, useHomeTiles } from "#core/app/composables/useHomeTiles";
import type { HomeRole } from "#core/shared/home/roles";

const ORG = "org-1";
let calls: Array<{ url: string; opts?: { method?: string; body?: any } }>;
let accountPrefs: Record<string, unknown> | null;
let releaseGet: (() => void) | null;

beforeEach(() => {
  localStorage.clear();
  calls = [];
  accountPrefs = null;
  releaseGet = null;
  vi.stubGlobal("$fetch", async (url: string, opts?: { method?: string; body?: any }) => {
    calls.push({ url, opts });
    if (opts?.method === "PATCH") return { ok: true, prefs: {} };
    // Hold the GET until the test lets it go, so the cache's paint is observable.
    await new Promise<void>((r) => (releaseGet = r));
    return accountPrefs ? { available: true, prefs: accountPrefs } : { available: false, prefs: {} };
  });
});
afterEach(() => {
  vi.useRealTimers();
});

const admin: HomeRole[] = ["admin"];
const patches = () => calls.filter((c) => c.opts?.method === "PATCH");
const gets = () => calls.filter((c) => !c.opts?.method);

function mount(roles: HomeRole[] = admin) {
  const scope = effectScope();
  const api = scope.run(() => useHomeTiles(ORG, roles, {}, ME))!;
  return { ...api, stop: () => scope.stop() };
}

const ME = "user-me";

describe("where the layout comes from", () => {
  it("signing in as someone else without a reload never applies the last person's layout", async () => {
    const who = ref<string | null>("user-admin");
    accountPrefs = { home: { orgs: { [ORG]: { tiles: ["members", "collected"], roles: admin, at: "2026-12-01T00:00:00Z" } } } };
    const scope = effectScope();
    const t = scope.run(() => useHomeTiles(ORG, admin, {}, who))!;
    releaseGet!();
    await flushPromises();
    expect(t.tiles.value).toEqual(["members", "collected"]);

    accountPrefs = null;
    const before = gets().length;
    who.value = "user-owner";
    await nextTick();
    expect(t.tiles.value).toEqual(["past-due", "open-requests", "members"]);
    expect(localStorage.getItem(homeTilesCacheKey(ORG, "user-owner"))).toBeNull();
    expect(gets().length).toBe(before + 1);
    releaseGet!();
    await flushPromises();
    expect(localStorage.getItem(homeTilesCacheKey(ORG, "user-owner"))).toBeNull();
    scope.stop();
  });

  it("another person's cache on this device is never painted", () => {
    localStorage.setItem(homeTilesCacheKey(ORG, "user-admin"), JSON.stringify({ tiles: ["members", "my-requests"], roles: admin }));
    const t = mount();
    expect(t.tiles.value).toEqual(["past-due", "open-requests", "members"]);
    t.stop();
  });

  it("no cache and no account entry: the hats' defaults", () => {
    const t = mount();
    expect(t.tiles.value).toEqual(["past-due", "open-requests", "members"]);
    t.stop();
  });

  it("paints from the device cache first, then the account wins", async () => {
    localStorage.setItem(homeTilesCacheKey(ORG, ME), JSON.stringify({ tiles: ["members", "collected"], roles: admin }));
    accountPrefs = { home: { orgs: { [ORG]: { tiles: ["unread", "past-due"], roles: admin, at: "2026-12-01T00:00:00Z" } } } };
    const t = mount();
    expect(t.tiles.value).toEqual(["members", "collected"]);
    expect(t.ready.value).toBe(false);

    releaseGet!();
    await flushPromises();
    expect(t.tiles.value).toEqual(["unread", "past-due"]);
    expect(t.ready.value).toBe(true);
    // The account's copy is now this device's cache for the next first paint.
    expect(JSON.parse(localStorage.getItem(homeTilesCacheKey(ORG, ME))!).tiles).toEqual(["unread", "past-due"]);
    t.stop();
  });

  it("a change made while the account is loading is not overwritten by it", async () => {
    accountPrefs = { home: { orgs: { [ORG]: { tiles: ["unread"], roles: admin, at: "2026-12-01T00:00:00Z" } } } };
    const t = mount();
    t.add("collected");
    releaseGet!();
    await flushPromises();
    expect(t.tiles.value).toEqual(["past-due", "open-requests", "members", "collected"]);
    t.stop();
  });

  it("reads the account once per session, however many callers", async () => {
    const a = mount();
    const b = mount();
    expect(gets()).toHaveLength(1);
    a.stop();
    b.stop();
  });
});

describe("saving", () => {
  it("several quick changes make one PATCH, with the last order, 800 ms after the last", async () => {
    vi.useFakeTimers();
    const t = mount();
    t.add("collected");
    t.move(3, 0);
    t.remove("members");
    // The cache is written at once.
    expect(JSON.parse(localStorage.getItem(homeTilesCacheKey(ORG, ME))!).tiles).toEqual(["collected", "past-due", "open-requests"]);
    vi.advanceTimersByTime(HOME_TILES_SAVE_DELAY - 1);
    expect(patches()).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(patches()).toHaveLength(1);
    expect(patches()[0]!.opts!.body).toEqual({ home: { orgId: ORG, tiles: ["collected", "past-due", "open-requests"] } });
    t.stop();
  });

  it("flushes a pending save when the page hides, and on unmount", async () => {
    vi.useFakeTimers();
    const t = mount();
    t.setOrder(["members", "past-due"]);
    window.dispatchEvent(new Event("pagehide"));
    expect(patches()).toHaveLength(1);
    t.add("collected");
    t.stop();
    expect(patches()).toHaveLength(2);
    expect(patches()[1]!.opts!.body.home.tiles).toEqual(["members", "past-due", "collected"]);
    vi.advanceTimersByTime(HOME_TILES_SAVE_DELAY * 2);
    expect(patches()).toHaveLength(2);
  });
});

describe("the cap and the edits", () => {
  it("holds at six: a seventh is refused", () => {
    const t = mount();
    for (const k of ["collected", "owners-tenants", "occupancy"] as const) expect(t.add(k)).toBe(true);
    expect(t.tiles.value).toHaveLength(6);
    expect(t.atCap.value).toBe(true);
    expect(t.add("unread")).toBe(false);
    expect(t.tiles.value).toHaveLength(6);
    t.stop();
  });

  it("refuses a tile already there or not in the hats' catalog", () => {
    const t = mount(["owner"]);
    expect(t.add("balance")).toBe(false);
    expect(t.add("past-due")).toBe(false);
    expect(t.tiles.value).toEqual(["balance", "my-requests"]);
    t.stop();
  });

  it("remove returns an undo that puts the old order back", async () => {
    const t = mount();
    const undo = t.remove("open-requests");
    expect(t.tiles.value).toEqual(["past-due", "members"]);
    undo();
    await nextTick();
    expect(t.tiles.value).toEqual(["past-due", "open-requests", "members"]);
    t.stop();
  });
});
