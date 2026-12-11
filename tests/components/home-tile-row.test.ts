/**
 * The home's tile row in edit mode (docs/plan-home-hybrid.md (b), step 10).
 * Every gesture has a visible twin: Edit tiles is the long press's, the `−`
 * badge (44 × 44) is Delete's, Done is Escape's. Links are off while editing,
 * and the catalog's Add buttons are off at the cap.
 */
/* eslint-disable vue/one-component-per-file -- test doubles for NuxtLink, the sheet and the menu */
import { describe, it, expect, vi, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { readFileSync } from "node:fs";
import { defineComponent, h, nextTick, onBeforeUnmount, onMounted, useId } from "vue";

vi.stubGlobal("nextTick", nextTick);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("useId", useId);
const fire = vi.fn();
vi.stubGlobal("useHaptic", () => ({ fire, tap: vi.fn(), selection: vi.fn() }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/org-1${p}` }));

vi.mock("@/components/ui/dropdown-menu", async () => {
  const { h, defineComponent } = await import("vue");
  const box = (tag: string) => defineComponent({ setup: (_, { slots }) => () => h(tag, slots.default?.()) });
  const Item = defineComponent({
    emits: ["select"],
    setup: (_, { slots, emit }) => () => h("button", { role: "menuitem", onClick: () => emit("select") }, slots.default?.()),
  });
  return { DropdownMenu: box("div"), DropdownMenuTrigger: box("div"), DropdownMenuItem: Item };
});

import TileRow from "../../app/components/Home/TileRow.vue";
import Tile from "../../app/components/Home/Tile.vue";
import TileCatalogSheet from "../../app/components/Home/TileCatalogSheet.vue";
import AppSortable from "../../app/components/App/Sortable.vue";
import AppButton from "../../app/components/App/Button.vue";
import AppHapticTick from "../../app/components/App/HapticTick.vue";
import { tilesFor } from "#core/shared/home/tiles";

const NuxtLink = defineComponent({
  props: { to: { type: String, default: "" } },
  setup: (props, { slots, attrs }) => () => h("a", { ...attrs, href: props.to }, slots.default?.()),
});
const passthrough = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const AppBottomSheet = defineComponent({
  props: { open: Boolean, title: String, description: String },
  setup: (props, { slots }) => () => (props.open ? h("div", { role: "dialog" }, [h("p", props.description), slots.default?.()]) : null),
});

const global = {
  components: { HomeTile: Tile, AppSortable, AppButton, AppHapticTick, NuxtLink, AppBottomSheet, AppDropdownMenuContent: passthrough },
  stubs: { Icon: true },
};

const TILES = [
  { key: "past-due", label: "Past due", value: "$4,180", sub: "6 charges", tone: "bad" as const, route: "/admin/receivables" },
  { key: "open-requests", label: "Open requests", value: "7", route: "/admin/requests" },
  { key: "members", label: "Members", value: "184", route: "/admin/members" },
];

const wrappers: ReturnType<typeof mount>[] = [];
function row(props: Record<string, unknown> = {}) {
  const w = mount(TileRow, { props: { tiles: TILES, editing: false, ...props }, global, attachTo: document.body });
  wrappers.push(w);
  return w;
}
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount());
  fire.mockClear();
  vi.useRealTimers();
});

describe("entering edit mode", () => {
  it("Edit tiles is the visible twin of the long press", async () => {
    const w = row();
    const button = w.get("[data-tile-edit]");
    expect(button.text()).toBe("Edit tiles");
    await button.trigger("click");
    expect(w.emitted("update:editing")).toEqual([[true]]);
  });

  it("a 400 ms press and hold on a tile enters edit mode with a haptic", async () => {
    vi.useFakeTimers();
    const w = row();
    const hold = w.findAll(".tile-row__hold")[1]!;
    await hold.trigger("pointerdown", { clientX: 10, clientY: 10, pointerType: "touch" });
    vi.advanceTimersByTime(399);
    expect(w.emitted("update:editing")).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(w.emitted("update:editing")).toEqual([[true]]);
    expect(fire).toHaveBeenCalledWith("medium");
  });

  it("moving 8 px or more cancels the hold (it was a scroll)", async () => {
    vi.useFakeTimers();
    const w = row();
    const hold = w.findAll(".tile-row__hold")[0]!;
    await hold.trigger("pointerdown", { clientX: 10, clientY: 10, pointerType: "touch" });
    await hold.trigger("pointermove", { clientX: 19, clientY: 10, pointerType: "touch" });
    vi.advanceTimersByTime(500);
    expect(w.emitted("update:editing")).toBeUndefined();
  });
});

describe("in edit mode", () => {
  it("links are on at rest and off while editing", async () => {
    const w = row();
    expect(w.findAll("a[href]").map((a) => a.attributes("href"))).toEqual([
      "/org-1/admin/receivables",
      "/org-1/admin/requests",
      "/org-1/admin/members",
    ]);
    await w.setProps({ editing: true });
    expect(w.findAll("a[href]")).toHaveLength(0);
    expect(w.findAll("[data-home-tile]").every((t) => t.classes().includes("tile-jiggle"))).toBe(true);
  });

  it("each tile has a − remove button with a 44 × 44 hit area", async () => {
    const w = row({ editing: true });
    const removes = w.findAll("[data-tile-remove]");
    expect(removes.map((b) => b.attributes("aria-label"))).toEqual(["Remove Past due", "Remove Open requests", "Remove Members"]);
    expect(removes.every((b) => b.classes().includes("home-tile__remove"))).toBe(true);
    const css = readFileSync("app/components/Home/Tile.vue", "utf8");
    expect(css).toMatch(/\.home-tile__remove \{[^}]*width: 44px;[^}]*height: 44px;/);
    await removes[1]!.trigger("click");
    expect(w.emitted("remove")).toEqual([["open-requests"]]);
  });

  it("Delete on a focused tile removes it", async () => {
    const w = row({ editing: true });
    const tile = w.findAll("[data-home-tile]")[2]!;
    await tile.trigger("keydown", { key: "Delete" });
    expect(w.emitted("remove")).toEqual([["members"]]);
  });

  it("no remove buttons at rest", () => {
    expect(row().findAll("[data-tile-remove]")).toHaveLength(0);
  });

  it("Escape is Done", async () => {
    const w = row({ editing: true });
    expect(w.get("[data-tile-edit]").text()).toBe("Done");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(w.emitted("update:editing")).toEqual([[false]]);
  });

  it("offers + Add tile under the cap and not at it", async () => {
    const w = row({ editing: true });
    await w.get("[data-tile-add]").trigger("click");
    expect(w.emitted("add")).toHaveLength(1);
    await w.setProps({ atCap: true });
    expect(w.find("[data-tile-add]").exists()).toBe(false);
  });
});

describe("the catalog sheet", () => {
  const offer = tilesFor(["admin"], { features: { forms: false } });

  function sheet(tiles: string[]) {
    const w = mount(TileCatalogSheet, { props: { open: true, catalog: offer.catalog, tiles, atCap: tiles.length >= 6 }, global });
    wrappers.push(w);
    return w;
  }

  it("Add is disabled at the cap, with the reason", () => {
    const w = sheet(["past-due", "collected", "open-requests", "members", "owners-tenants", "occupancy"]);
    expect(w.text()).toContain("Remove one to add another");
    const adds = w.findAll("[data-tile-add-key]");
    expect(adds.length).toBeGreaterThan(0);
    expect(adds.every((b) => b.attributes("disabled") !== undefined)).toBe(true);
    expect(w.findAll("[data-tile-added]")).toHaveLength(6);
  });

  it("under the cap Add works, and a locked row links to what unlocks it", async () => {
    const w = sheet(["past-due"]);
    expect(w.text()).not.toContain("Remove one to add another");
    await w.get('[data-tile-key="members"] [data-tile-add-key]').trigger("click");
    expect(w.emitted("add")).toEqual([["members"]]);
    const locked = w.get('[data-tile-key="forms-outstanding"]');
    expect(locked.text()).toContain("On Plus");
    expect(locked.get("[data-tile-unlock]").attributes("href")).toBe("/org-1/admin/settings/organization?tab=subscription");
    expect(locked.find("[data-tile-add-key]").exists()).toBe(false);
  });
});
