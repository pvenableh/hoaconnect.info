/**
 * The long editors keep what is typed while they save (docs/spec-saving-state.md).
 * Each writes, then starts again from the server's answer, so anything changed
 * in between vanished or was marked saved when it was not. The editor is now
 * held meanwhile, and what no hold can stop (a picture finishing its upload, a
 * reread after another change) keeps the unsaved work.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { inject, nextTick, onBeforeUnmount, onMounted, provide, ref, resolveComponent, shallowRef } from "vue";
import { gate, openScreen } from "../helpers/saving-page";
import { useSaveGuard } from "#core/app/composables/useSaveGuard";
// Presence and the stale-save check: presence is silent here (editing-surfaces.test.ts covers it).
vi.stubGlobal("useEditingPresence", () => ({ others: ref([]) }));
vi.stubGlobal("useSaveGuard", useSaveGuard);

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
const { toast } = await import("vue-sonner");

const route = { path: "/elm/admin/x", params: { slug: "elm", page: "about", id: "map1", document: "doc1" }, query: {} };
const items: Record<string, any> = {};
const spaces: Record<string, any> = {};
const pages: Record<string, any> = {};
const polls: Record<string, any> = {};
const gov: Record<string, any> = {};
const found: any = null;

for (const [k, v] of Object.entries({ inject, onMounted, onBeforeUnmount, provide, resolveComponent, nextTick })) vi.stubGlobal(k, v);
vi.stubGlobal("toRef", (o: any, k: string) => ({ get value() { return o[k]; } }));
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => true), prompt: vi.fn() }));
vi.stubGlobal("usePhoneLayout", () => ref(false));
vi.stubGlobal("useRoute", () => route);
vi.stubGlobal("useRouter", () => ({ replace: vi.fn(async () => {}) }));
vi.stubGlobal("navigateTo", vi.fn());
vi.stubGlobal("onBeforeRouteLeave", () => {});
vi.stubGlobal("useHead", () => {});
vi.stubGlobal("useSeoMeta", () => {});
vi.stubGlobal("definePageMeta", () => {});
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => p, navigateToOrg: vi.fn() }));
vi.stubGlobal("useRuntimeConfig", () => ({ public: { directus: { url: "" } } }));
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1"), currentOrg: ref({ organization: { id: "org1" } }) }));
vi.stubGlobal("useUnsavedWork", () => ({ guardUnsaved: () => {} }));
vi.stubGlobal("useLeaveWarning", () => {});
vi.stubGlobal("useAiAccess", () => ({ can: () => false }));
vi.stubGlobal("useDirectusItems", (c: string) => (items[c] ??= { create: vi.fn(), update: vi.fn(async () => ({})), remove: vi.fn(), list: vi.fn(async () => []) }));
vi.stubGlobal("useDirectusFiles", () => ({ upload: vi.fn() }));
vi.stubGlobal("useSpaces", () => spaces);
vi.stubGlobal("usePages", () => pages);
vi.stubGlobal("usePolls", () => polls);
vi.stubGlobal("useDecisionsBase", () => ({ list: () => "/d", page: (i: string) => i, editor: (i: string) => i }));
vi.stubGlobal("usePageBlockSources", () => ({ sources: ref({}), loading: ref(false), loaded: ref(true), load: vi.fn() }));
vi.stubGlobal("useGoverningDocs", () => gov);
vi.stubGlobal("useEditingPresence", () => ({ others: ref([]) }));
vi.stubGlobal("useSaveGuard", (await import("#core/app/composables/useSaveGuard")).useSaveGuard);
vi.stubGlobal("pageErrorOf", (_e: unknown, message: string) => ({ message }));
vi.stubGlobal("spaceErrorOf", (_e: unknown, message: string) => ({ message, labels: [] }));
vi.stubGlobal("useAsyncData", async (_k: unknown, fn: () => Promise<unknown>) => {
  const data = shallowRef(await fn());
  return { data, status: ref("success"), error: ref(null), pending: ref(false), refresh: async () => void (data.value = await fn()) };
});
vi.stubGlobal("$fetch", vi.fn(async (url: string) => (url === "/api/hoa/find" ? found : {})));

const { default: LandingBuilderPage } = await import("../../app/components/pages/LandingBuilderPage.vue");
const { default: SpaceMapEditorPage } = await import("../../app/components/pages/SpaceMapEditorPage.vue");
const { default: CommunityPageEditorPage } = await import("../../app/components/pages/CommunityPageEditorPage.vue");
const { default: DecisionEditorPage } = await import("../../app/components/pages/DecisionEditorPage.vue");
const { default: DocumentDetails } = await import("../../app/components/Governing/DocumentDetails.vue");
const { default: GalleryEditor } = await import("../../app/components/LandingBuilder/GalleryEditor.vue");
const { default: GoverningReview } = await import("../../app/pages/[slug]/governing/review/[document].vue");
const { LandingBuilderKey } = await import("#core/app/composables/useLandingBuilder");

beforeEach(() => {
  document.body.innerHTML = "";
  for (const o of [items, spaces, pages, polls, gov]) for (const k of Object.keys(o)) delete o[k];
  vi.mocked(toast.error).mockClear();
});

describe("the site builder", () => {
  async function open() {
    const s = await openScreen(LandingBuilderPage);
    // The page as a confirmed admin's read left it.
    s.state.org = { id: "org1", admin_view: true, hero: { id: "h1" }, settings: { id: "s1" } };
    s.state.loading = false;
    s.state.site.amenities = [];
    s.state.site.removedAmenityIds = [];
    s.state.baseline = s.state.snapshot();
    return s;
  }
  it("what lands in the draft during a save still counts as unsaved", async () => {
    const { state } = await open();
    state.site.description = "Saved words";
    const g = gate({});
    items.hoa_organizations.update.mockReturnValueOnce(g.wait);
    const done = state.save();
    await flushPromises();
    state.site.hero.bgId = "late-picture";
    g.go();
    await done;
    expect(state.dirty).toBe(true);
    await state.save();
    expect(state.dirty).toBe(false);
  });
  it("says so when an amenity couldn't be removed, and tries it again", async () => {
    const { state } = await open();
    state.site.removedAmenityIds = ["a1", "a2"];
    items.hoa_amenities.remove.mockImplementation(async (id: string) => {
      if (id === "a2") throw new Error("down");
    });
    await state.save();
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("couldn't be removed"));
    expect(state.site.removedAmenityIds).toEqual(["a2"]);
    expect(state.dirty).toBe(true);
  });
  it("adds a new amenity once when a later one failed", async () => {
    const { state } = await open();
    state.site.amenities = [{ title: "Pool", icon: "", description: "" }, { title: "Gym", icon: "", description: "" }];
    items.hoa_amenities.create.mockResolvedValueOnce({ id: "a1" }).mockRejectedValueOnce(new Error("down")).mockResolvedValue({ id: "a2" });
    await state.save();
    await state.save();
    expect(items.hoa_amenities.create.mock.calls.map((c: any[]) => c[0].title)).toEqual(["Pool", "Gym", "Gym"]);
    expect(state.dirty).toBe(false);
  });
});

describe("the map editor", () => {
  const space = (id: string, placement: any) => ({ id, kind: "full", label: id, status: "available", type: { label: "Bay" }, unit: null, placement });
  it("keeps places not saved yet when the map is read again", async () => {
    spaces.getMap = vi.fn(async () => ({ canRun: true, map: { id: "map1", title: "Garage", kind: "floor_plan", image: null, spaces: [space("s1", { kind: "none" }), space("s2", { kind: "none" })] } }));
    spaces.list = vi.fn(async () => ({ spaces: [] }));
    const { state } = await openScreen(SpaceMapEditorPage);
    state.select("s1");
    state.onPlace({ kind: "pin", x: 0.2, y: 0.4 });
    await state.onSettingsSaved();
    await flushPromises();
    expect(state.places.s1).toEqual({ kind: "pin", x: 0.2, y: 0.4 });
    expect(state.dirty).toBe(true);
  });
  it("moves nothing while the places are being saved", async () => {
    spaces.getMap = vi.fn(async () => ({ canRun: true, map: { id: "map1", title: "Garage", kind: "floor_plan", image: null, spaces: [space("s1", { kind: "none" })] } }));
    spaces.list = vi.fn(async () => ({ spaces: [] }));
    const g = gate({ changed: 1 });
    spaces.savePins = vi.fn(() => g.wait);
    const { state } = await openScreen(SpaceMapEditorPage);
    const put = { kind: "pin", x: 0.2, y: 0.4 };
    state.select("s1");
    state.onPlace(put);
    const done = state.save();
    state.onMove("s1", { kind: "pin", x: 0.9, y: 0.9 });
    expect(state.places.s1).toEqual(put);
    g.go();
    await done;
  });
});

describe("the page editor", () => {
  const page = (over = {}) => ({ id: "p1", slug: "about", title: "About", intro: null, cover: null, visibility: "members", status: "draft", nav_slot: "pages", nav_icon: null, sort: 1, published_at: null, date_updated: null, ...over });
  it("is held while it saves, and only the pressed button says so", async () => {
    pages.get = vi.fn(async () => ({ canEdit: true, page: page(), body: [], missing: [] }));
    const g = gate({ page: page({ status: "published" }), body: [] });
    pages.update = vi.fn(() => g.wait);
    const { w, state } = await openScreen(CommunityPageEditorPage);
    void state.publish();
    await flushPromises();
    expect(w.get("[data-testid=page-publish]").text()).toBe("Publishing…");
    expect(w.get("[data-testid=page-save]").text()).toBe("Save");
    expect(w.get("[data-testid=page-settings-open]").attributes("inert")).toBe("");
    g.go();
    await flushPromises();
    expect(w.get("[data-testid=page-settings-open]").attributes("inert")).toBeUndefined();
  });
  it("keeps a picture that finished uploading during the save", async () => {
    pages.get = vi.fn(async () => ({ canEdit: true, page: page(), body: [], missing: [] }));
    const g = gate({ page: page({ title: "Our home" }), body: [] });
    pages.update = vi.fn(() => g.wait);
    const { state } = await openScreen(CommunityPageEditorPage);
    state.draft.title = "Our home";
    const done = state.save();
    state.blocks = [{ id: "b1", type: "content", enabled: true, image: "late" }];
    g.go();
    await done;
    expect(state.blocks).toHaveLength(1);
    expect(state.dirty).toBe(true);
  });
});

describe("the decision editor", () => {
  it("is held while the draft saves", async () => {
    polls.getDecision = vi.fn(async () => ({ decision: { id: "d1", kind: "poll", status: "draft", title: "Paint", body: "", options: [{ key: "a", label: "Blue", tags: [], images: [], attachments: [] }, { key: "b", label: "Green", tags: [], images: [], attachments: [] }] } }));
    const g = gate({});
    polls.patchDecision = vi.fn(() => g.wait);
    polls.putOptions = vi.fn(async () => ({}));
    const { w, state } = await openScreen(DecisionEditorPage, { decisionId: "d1" });
    state.form.title = "Paint the hall";
    await nextTick();
    void state.save();
    await flushPromises();
    expect(w.get("[data-testid=decision-save]").text()).toBe("Saving…");
    expect(w.get("[data-testid=decision-cover]").attributes("inert")).toBe("");
    g.go();
    await flushPromises();
    expect(w.get("[data-testid=decision-cover]").attributes("inert")).toBeUndefined();
  });
});

describe("a governing document's details", () => {
  it("keep what is being edited when the document is read again", async () => {
    gov.listDocuments = vi.fn(async () => ({ documents: [] }));
    const doc = { id: "doc1", status: "draft", title: "Bylaws", county: "Duval" };
    const { mount } = await import("@vue/test-utils");
    const w = mount(DocumentDetails, { props: { document: doc, orgId: "org1" }, shallow: true, global: { config: { warnHandler: () => {} } } });
    const state = (w.vm as any).$.setupState;
    state.form.title = "Bylaws, restated";
    await w.setProps({ document: { ...doc, county: "Clay", status: "in_review" } });
    expect(state.form.title).toBe("Bylaws, restated");
    expect(state.form.county).toBe("Clay");
  });
});

describe("the governing review", () => {
  it("holds a provision's text while it saves", async () => {
    const provision = { id: "p1", text: "No pets.", citation: "1", heading: "Pets", original_label: "", review_state: "ocr_draft", markers: {}, page: null };
    gov.getReview = vi.fn(async () => ({ document: { id: "g1", title: "Rules", status: "draft" }, provisions: [provision], pages: [], can_publish: false }));
    const g = gate({});
    gov.editProvision = vi.fn(() => g.wait);
    const { w, state } = await openScreen(GoverningReview, {}, { AppTextarea: { template: "<textarea />" } });
    state.draftOf(provision).text = "No large pets.";
    void state.save(provision);
    await flushPromises();
    const box = w.get("textarea");
    expect(box.attributes("inert")).toBe("");
    g.go();
    await flushPromises();
    expect(w.get("textarea").attributes("inert")).toBeUndefined();
    w.unmount();
  });
});

describe("a gallery picture", () => {
  it("that fails to upload says so", async () => {
    const { mount } = await import("@vue/test-utils");
    const landing = ref({ gallery: { source: "manual", images: [] as string[] } });
    const w = mount(GalleryEditor, {
      shallow: true,
      global: {
        config: { warnHandler: () => {} },
        provide: { [LandingBuilderKey as symbol]: { landing, builder: { ensureGallery: () => landing.value.gallery }, uploadImage: vi.fn(async () => Promise.reject(new Error("down"))), fileUrl: () => "" } },
      },
    });
    const input = w.get("input[type=file]");
    Object.defineProperty(input.element, "files", { value: [new File(["x"], "a.png", { type: "image/png" })] });
    await input.trigger("change");
    await flushPromises();
    expect(toast.error).toHaveBeenCalledWith("a.png couldn't be added. Try it again.");
  });
});
