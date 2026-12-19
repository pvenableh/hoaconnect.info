/**
 * The site builder's page: what it loads, who may save, and what Save writes.
 * Save has no server route (it writes to Directus from the browser), so the
 * shape of those writes is checked here. What a save in flight keeps, and how
 * amenities are retried, is in saving-editors.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { inject, onBeforeUnmount, onMounted, provide, ref, resolveComponent } from "vue";
import { openScreen } from "../helpers/saving-page";
import { defaultLandingConfig } from "#core/shared/utils/landing";
import { useSaveConflict, useSaveGuard } from "#core/app/composables/useSaveGuard";
// Presence and the stale-save check: presence is silent here (editing-surfaces.test.ts covers it).
const presence = { calls: [] as any[] };
vi.stubGlobal("useEditingPresence", (...a: any[]) => (presence.calls.push(a), { others: ref([]) }));
vi.stubGlobal("useSaveGuard", useSaveGuard);

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
const { toast } = await import("vue-sonner");

type Items = Record<"create" | "update" | "remove" | "list" | "get", ReturnType<typeof vi.fn>>;
const items: Record<string, Items> = {};
let found: any;
let agrees = true;
let leaving: () => Promise<unknown> = async () => undefined;

for (const [k, v] of Object.entries({ inject, onMounted, onBeforeUnmount, provide, resolveComponent })) vi.stubGlobal(k, v);
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => agrees) }));
vi.stubGlobal("usePhoneLayout", () => ref(false));
vi.stubGlobal("useRoute", () => ({ path: "/elm/admin/settings/site", params: { slug: "elm" }, query: {} }));
vi.stubGlobal("onBeforeRouteLeave", (fn: () => Promise<unknown>) => (leaving = fn));
vi.stubGlobal("useSeoMeta", () => {});
vi.stubGlobal("useOrgNavigation", () => ({ navigateToOrg: vi.fn() }));
vi.stubGlobal("useRuntimeConfig", () => ({ public: { directus: { url: "" } } }));
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1") }));
vi.stubGlobal("useUnsavedWork", () => ({ guardUnsaved: () => {} }));
vi.stubGlobal("useLeaveWarning", () => {});
vi.stubGlobal("useAiAccess", () => ({ can: () => false }));
vi.stubGlobal("useDirectusFiles", () => ({ upload: vi.fn() }));
vi.stubGlobal("useDirectusItems", (c: string) =>
  (items[c] ??= { create: vi.fn(async () => ({ id: `new-${c}` })), update: vi.fn(async () => ({})), remove: vi.fn(async () => ({})), list: vi.fn(async () => []), get: vi.fn(async () => ({ settings: null, hero: null })) }));
vi.stubGlobal("$fetch", vi.fn(async (url: string) => (url === "/api/hoa/find" ? structuredClone(found) : { boardMembers: [] })));

const { default: LandingBuilderPage } = await import("../../app/components/pages/LandingBuilderPage.vue");

const landing = () => ({ ...defaultLandingConfig(), inquiry: { ...defaultLandingConfig().inquiry, email: "board@elm.example.com" } });

beforeEach(() => {
  document.body.innerHTML = "";
  for (const k of Object.keys(items)) delete items[k];
  vi.mocked(toast).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  agrees = true;
  found = {
    id: "org1",
    admin_view: true,
    type: "residential",
    phone: "555-0100",
    email: "hello@elm.example.com",
    show_board: false,
    hero: { id: "h1", title: "Elm", subtitle: "On the park", background_image: { id: "bg" }, foreground_image: "fg" },
    settings: { id: "s1", date_updated: "2026-12-18T10:00:00Z", theme: "modern", description: "Forty homes", landing: landing() },
    amenities: [{ id: "a1", title: "Pool", icon: "lucide:waves", description: null }],
  };
});

async function open() {
  const s = await openScreen(LandingBuilderPage);
  await flushPromises();
  return s;
}
const written = () => Object.values(items).flatMap((i) => [...i.create.mock.calls, ...i.update.mock.calls, ...i.remove.mock.calls]);

describe("opening the builder", () => {
  it("shows what is saved, and nothing counts as unsaved yet", async () => {
    const { state } = await open();
    expect(state.site).toMatchObject({
      theme: "modern",
      description: "Forty homes",
      show_board: false,
      hero: { title: "Elm", bgId: "bg", fgId: "fg" },
      amenities: [{ id: "a1", title: "Pool", description: "" }],
    });
    expect(state.previewTheme).toBe("modern");
    expect(state.loading).toBe(false);
    expect(state.dirty).toBe(false);
  });
});

describe("saving", () => {
  it("writes nothing when the server did not confirm an admin", async () => {
    // The public answer leaves the inquiry recipient out: saving it would erase it.
    delete found.admin_view;
    const { state } = await open();
    state.site.description = "Changed";
    await state.save();
    expect(written()).toEqual([]);
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Saving is off"));
    expect(state.dirty).toBe(true);
  });

  it("keeps the pictures and the inquiry recipient it did not touch", async () => {
    const { state } = await open();
    state.site.description = "Forty-one homes";
    await state.save();
    expect(items.block_hero!.update).toHaveBeenCalledWith("h1", expect.objectContaining({ title: "Elm", background_image: "bg", foreground_image: "fg" }));
    const [id, settings] = items.block_settings!.update.mock.calls[0]!;
    expect(id).toBe("s1");
    expect(settings).toMatchObject({ theme: "modern", description: "Forty-one homes" });
    expect(settings.landing.inquiry.email).toBe("board@elm.example.com");
    expect(items.hoa_organizations!.update).toHaveBeenCalledWith("org1", { type: "residential", phone: "555-0100", email: "hello@elm.example.com", show_board: false });
    expect(toast.success).toHaveBeenCalled();
    expect(state.dirty).toBe(false);
  });

  it("makes the hero and settings once for a community that has neither", async () => {
    found.hero = null;
    found.settings = null;
    const { state } = await open();
    state.site.hero.title = "Elm";
    await state.save();
    state.site.hero.title = "The Elm";
    await state.save();
    expect(items.block_hero!.create).toHaveBeenCalledTimes(1);
    expect(items.block_settings!.create).toHaveBeenCalledTimes(1);
    expect(items.hoa_organizations!.update).toHaveBeenCalledWith("org1", { hero: "new-block_hero" });
    expect(items.hoa_organizations!.update).toHaveBeenCalledWith("org1", { settings: "new-block_settings" });
    expect(items.block_hero!.update).toHaveBeenCalledWith("new-block_hero", expect.objectContaining({ title: "The Elm" }));
  });

  it("uses the site someone else made since it opened, so the save check can see their change", async () => {
    found.hero = null;
    found.settings = null;
    const { state } = await open();
    items.hoa_organizations!.get.mockResolvedValueOnce({ settings: "s-theirs", hero: "h-theirs" });
    state.site.hero.title = "Elm";
    await state.save();
    expect(items.block_settings!.create).not.toHaveBeenCalled();
    expect(items.block_hero!.create).not.toHaveBeenCalled();
    const call = items.block_settings!.update.mock.calls[0]!;
    expect(call[0]).toBe("s-theirs");
    // Nothing was loaded: the proxy compares that with their stamp and answers 409.
    expect(call[3]).toEqual({ date_updated: null });
    expect(items.block_hero!.update).toHaveBeenCalledWith("h-theirs", expect.objectContaining({ title: "Elm" }));
  });

  it("skips an amenity with no name", async () => {
    const { state } = await open();
    state.site.amenities.push({ title: "  ", icon: "", description: "" });
    await state.save();
    expect(items.hoa_amenities!.create).not.toHaveBeenCalled();
    expect(items.hoa_amenities!.update).toHaveBeenCalledTimes(1);
  });

  it("stays unsaved when a write fails", async () => {
    const { state } = await open();
    state.site.description = "Changed";
    items.block_settings!.update.mockRejectedValueOnce(new Error("down"));
    await state.save();
    expect(toast.error).toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(state.dirty).toBe(true);
  });
});

describe("others editing the site (plan §3.1, §3.2)", () => {
  const conflict = Object.assign(new Error("changed"), { statusCode: 409, data: { data: { code: "changed", by: "Dana Lee", at: "2026-12-18T10:30:00Z" } } });

  it("announces editing only once something has changed", async () => {
    presence.calls.length = 0;
    const { state } = await open();
    const [collection, id, active, org] = presence.calls[0];
    expect([collection, id(), org.value]).toEqual(["hoa_organizations", "org1", "org1"]);
    expect(active.value).toBe(false);
    state.site.description = "Changed";
    expect(active.value).toBe(true);
  });

  it("sends the stamp the site loaded, and a stale save opens the dialog; Save mine anyway goes through", async () => {
    const { state } = await open();
    items.block_settings!.update.mockRejectedValueOnce(conflict).mockResolvedValue({ id: "s1", date_updated: "2026-12-18T11:00:00Z" });
    state.site.description = "Mine";
    const saved = state.save();
    await flushPromises();
    expect(items.block_settings!.update.mock.calls[0]![3]).toEqual({ date_updated: "2026-12-18T10:00:00Z" });
    expect(useSaveConflict().pending.value).toMatchObject({ by: "Dana Lee" });
    useSaveConflict().choose("mine");
    await saved;
    expect(items.block_settings!.update).toHaveBeenCalledTimes(2);
    expect(items.block_settings!.update.mock.calls[1]![3]).toBeUndefined();
    expect(items.hoa_organizations!.update).toHaveBeenCalled();
  });

  it("Review theirs reloads the site and writes nothing more", async () => {
    const { state } = await open();
    items.block_settings!.update.mockRejectedValue(conflict);
    state.site.description = "Mine";
    const saved = state.save();
    await flushPromises();
    useSaveConflict().choose("theirs");
    await saved;
    expect(items.block_settings!.update).toHaveBeenCalledTimes(1);
    expect(items.hoa_organizations!.update).not.toHaveBeenCalled();
    expect(items.hoa_amenities!.update).not.toHaveBeenCalled();
  });
});

describe("changing the page", () => {
  it("Undo puts a removed section back where it was, once, joined as before", async () => {
    const { state } = await open();
    state.landing.blocks = [
      { id: "one", type: "content", enabled: true, title: "One" },
      { id: "two", type: "content", enabled: true, title: "Two", continues: true },
      { id: "three", type: "contact", enabled: true },
    ];
    state.onRemove("one");
    expect(state.landing.blocks.map((b: any) => b.id)).toEqual(["two", "three"]);
    expect(state.landing.blocks[0].continues).toBe(false);
    const undo = (vi.mocked(toast).mock.calls.at(-1)![1] as any).action.onClick;
    undo();
    undo();
    expect(state.landing.blocks.map((b: any) => b.id)).toEqual(["one", "two", "three"]);
    expect(state.landing.blocks[1].continues).toBe(true);
  });

  it("Reset asks first", async () => {
    const { state } = await open();
    state.landing.blocks = [{ id: "one", type: "content", enabled: true }];
    agrees = false;
    await state.onReset();
    expect(state.landing.blocks).toHaveLength(1);
    agrees = true;
    await state.onReset();
    expect(state.landing.blocks).toEqual(defaultLandingConfig().blocks);
  });

  it("an AI draft fills the page and waits for Save", async () => {
    const { state } = await open();
    state.onApplyAi({ hero: { title: "New" }, about: "Drafted", sections: [{ type: "content", title: "Life here", body: "Quiet." }] });
    expect(state.site.hero).toMatchObject({ title: "New", subtitle: "On the park" });
    expect(state.site.description).toBe("Drafted");
    expect(state.landing.blocks.some((b: any) => b.title === "Life here")).toBe(true);
    expect(state.dirty).toBe(true);
    expect(written()).toEqual([]);
  });

  it("opens the section clicked in the preview", async () => {
    const { state } = await open();
    const contact = state.landing.blocks.find((b: any) => b.type === "contact");
    state.onPreviewPick("contact");
    expect(state.expandedId).toBe(contact.id);
    expect(state.previewFocus).toBe("contact");
  });

  it("asks before leaving only with unsaved changes", async () => {
    const { state } = await open();
    agrees = false;
    expect(await leaving()).toBeUndefined();
    state.site.description = "Changed";
    expect(await leaving()).toBe(false);
  });
});
