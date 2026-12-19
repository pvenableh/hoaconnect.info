/**
 * /account › Time zone (plan-ux-rollout W4.6 follow-up). The language is
 * hidden until the app is translated (LANGUAGE_SETTING_SHOWN in
 * core/shared/user-locale.ts). What these pin:
 *
 *   · the row and sheet are "Time zone", with no language picker;
 *   · the page shows the zone on file (the shared, per-person app-prefs read);
 *   · Save PATCHes /api/user/app-prefs with the zone alone, so a language on
 *     file stays; "Your community's time zone" sends null (clears it);
 *   · the shared copy takes the answer, so the rest of the app reads the new zone.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onMounted, ref } from "vue";
import { useAccountAppPrefs } from "#core/app/composables/useHomeTiles";
import { GroupedFieldStandIn, PageHeaderStandIn } from "../helpers/stand-ins";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
vi.mock("@/components/ui/avatar", () => ({ Avatar: pass(), AvatarFallback: pass(), AvatarImage: pass("img") }));
vi.mock("@/components/ui/label", () => ({ Label: pass("label") }));
vi.mock("@/components/ui/alert", () => ({ Alert: pass() }));

const ME = "user-me";
let calls: Array<{ url: string; opts?: { method?: string; body?: any } }>;
let stored: { prefs: Record<string, unknown>; language: string | null };

vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("definePageMeta", () => {});
vi.stubGlobal("useAppVersion", () => ({ version: ref("1.0.0"), releaseNote: ref(null), openWhatsNew: () => {} }));
vi.stubGlobal("useDirectusAuth", () => ({ user: ref({ id: ME, firstName: "Pat", lastName: "Lee", email: "pat@x.test" }), refreshUser: async () => {} }));
vi.stubGlobal("useDirectusUser", () => ({ updateProfile: async () => {}, requestPasswordReset: async () => {} }));
vi.stubGlobal("useRuntimeConfig", () => ({ public: { directus: { url: "http://d.test" } } }));
vi.stubGlobal("usePush", () => ({
  serverEnabled: ref(false), unsupportedReason: ref(null), subscribed: ref(false), supported: ref(false),
  permission: ref("default"), busy: ref(false), enable: async () => true, disable: async () => {}, sendTest: async () => true,
}));
vi.stubGlobal("useAccountAppPrefs", useAccountAppPrefs);

const { default: AccountPage } = await import("../../app/pages/account.vue");

const AppBottomSheet = defineComponent({
  props: ["open", "title"],
  setup: (p, { slots }) => () => (p.open ? h("section", { "data-sheet": p.title }, [slots.default?.(), h("footer", slots.footer?.())]) : null),
});
const AppGroupedRow = defineComponent({
  props: ["title", "meta"],
  emits: ["click"],
  setup: (p, { emit }) => () => h("button", { "data-row": p.title, onClick: () => emit("click") }, [p.title, h("span", { class: "meta" }, p.meta)]),
});
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });

async function mountPage() {
  const w = mount(AccountPage, {
    global: {
      components: {
        PageContainer: pass(), AppPageHeader: PageHeaderStandIn, AppGroupedList: pass(), AppGroupedRow, AppGroupedField: GroupedFieldStandIn,
        AppBottomSheet, AppButton, AppInput: pass("input"), AppSwitch: pass(), AppAppearanceSettings: pass(), Icon: pass("i"),
      },
    },
  });
  await flushPromises();
  return w;
}

const patches = () => calls.filter((c) => c.opts?.method === "PATCH");
const row = (w: any) => w.get('[data-row="Time zone"]');
const openSheet = async (w: any) => {
  await row(w).trigger("click");
  return w.get('[data-sheet="Time zone"]');
};

beforeEach(() => {
  calls = [];
  stored = { prefs: { home: { hinted: true } }, language: null };
  vi.stubGlobal("$fetch", async (url: string, opts?: { method?: string; body?: any }) => {
    calls.push({ url, opts });
    if (url === "/api/user/app-prefs" && opts?.method === "PATCH") {
      const tz = opts.body.timeZone;
      const prefs = { ...stored.prefs } as Record<string, unknown>;
      if (tz) prefs.timeZone = tz;
      else delete prefs.timeZone;
      stored = { prefs, language: "language" in opts.body ? opts.body.language ?? null : stored.language };
      return { ok: true, prefs, language: stored.language };
    }
    if (url === "/api/user/app-prefs") return { available: true, ...stored };
    return { email_enabled: true, notification_preferences: {} };
  });
});

describe("Time zone (the language hidden until the app is translated)", () => {
  it("shows the zone on file, and no language", async () => {
    stored = { prefs: { timeZone: "America/Chicago" }, language: "es" };
    const w = await mountPage();
    expect(w.find('[data-row="Language and time zone"]').exists()).toBe(false);
    expect(row(w).get(".meta").text()).toBe("Central (Chicago)");
    const sheet = await openSheet(w);
    expect(sheet.find("#account-locale").exists()).toBe(false);
    expect((sheet.get("#account-timezone").element as HTMLSelectElement).value).toBe("America/Chicago");
    w.unmount();
  });

  it("with no zone of their own, it reads as the community's", async () => {
    const w = await mountPage();
    expect(row(w).get(".meta").text()).toBe("Community time zone");
    const sheet = await openSheet(w);
    expect((sheet.get("#account-timezone").element as HTMLSelectElement).value).toBe("");
    w.unmount();
  });

  it("Save writes the zone alone, the language on file stays, and the shared copy takes the answer", async () => {
    stored = { prefs: { home: { hinted: true } }, language: "fr" };
    const w = await mountPage();
    const sheet = await openSheet(w);
    await sheet.get("#account-timezone").setValue("Europe/Paris");
    await w.get("[data-testid=account-locale-save]").trigger("click");
    await flushPromises();
    expect(patches()).toEqual([{ url: "/api/user/app-prefs", opts: { method: "PATCH", body: { timeZone: "Europe/Paris" } } }]);
    // Not the notification route: that Save was the bug.
    expect(calls.some((c) => c.url === "/api/user/notification-preferences" && c.opts?.method === "PATCH")).toBe(false);
    expect(stored.language).toBe("fr");
    expect(useAccountAppPrefs().prefs.value).toEqual({ home: { hinted: true }, timeZone: "Europe/Paris" });
    expect(w.find('[data-sheet="Time zone"]').exists()).toBe(false);
    expect(row(w).get(".meta").text()).toBe("Paris");
    w.unmount();
  });

  it("choosing the community's zone again clears the person's own (null)", async () => {
    stored = { prefs: { timeZone: "Asia/Tokyo" }, language: "en" };
    const w = await mountPage();
    const sheet = await openSheet(w);
    await sheet.get("#account-timezone").setValue("");
    await w.get("[data-testid=account-locale-save]").trigger("click");
    await flushPromises();
    expect(patches()[0]!.opts!.body).toEqual({ timeZone: null });
    expect(row(w).get(".meta").text()).toBe("Community time zone");
    w.unmount();
  });

  it("Cancel keeps what is on file: the next open starts from it", async () => {
    stored = { prefs: { timeZone: "America/Denver" }, language: "de" };
    const w = await mountPage();
    let sheet = await openSheet(w);
    await sheet.get("#account-timezone").setValue("Asia/Tokyo");
    const cancel = sheet.findAll("footer button").find((b: any) => b.text() === "Cancel")!;
    await cancel.trigger("click");
    sheet = await openSheet(w);
    expect((sheet.get("#account-timezone").element as HTMLSelectElement).value).toBe("America/Denver");
    expect(patches()).toEqual([]);
    w.unmount();
  });
});
