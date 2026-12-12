/**
 * /account › Language and time zone (plan-ux-rollout W4.6 follow-up): the
 * sheet's Save used to save only the notification preferences, so the chosen
 * language and zone reset on reload. What these pin:
 *
 *   · the page shows what is on file (the shared, per-person app-prefs read:
 *     the zone from app_prefs.timeZone, the language from directus_users.language);
 *   · Save PATCHes /api/user/app-prefs with the language and the zone, and
 *     nothing else; "Your community's time zone" sends null (clears it);
 *   · the shared copy takes the answer, so the rest of the app reads the new zone.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onMounted, ref } from "vue";
import { useAccountAppPrefs } from "#core/app/composables/useHomeTiles";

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
        PageContainer: pass(), AppPageHeader: pass("header"), AppGroupedList: pass(), AppGroupedRow, AppGroupedField: pass(),
        AppBottomSheet, AppButton, AppInput: pass("input"), AppSwitch: pass(), AppAppearanceSettings: pass(), Icon: pass("i"),
      },
    },
  });
  await flushPromises();
  return w;
}

const patches = () => calls.filter((c) => c.opts?.method === "PATCH");
const row = (w: any) => w.get('[data-row="Language and time zone"]');
const openSheet = async (w: any) => {
  await row(w).trigger("click");
  return w.get('[data-sheet="Language and time zone"]');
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
      stored = { prefs, language: opts.body.language ?? null };
      return { ok: true, prefs, language: stored.language };
    }
    if (url === "/api/user/app-prefs") return { available: true, ...stored };
    return { email_enabled: true, notification_preferences: {} };
  });
});

describe("Language and time zone", () => {
  it("shows what is on file: the language and the person's own zone", async () => {
    stored = { prefs: { timeZone: "America/Chicago" }, language: "es" };
    const w = await mountPage();
    expect(row(w).get(".meta").text()).toBe("Spanish · Central (Chicago)");
    const sheet = await openSheet(w);
    expect((sheet.get("#account-locale").element as HTMLSelectElement).value).toBe("es");
    expect((sheet.get("#account-timezone").element as HTMLSelectElement).value).toBe("America/Chicago");
    w.unmount();
  });

  it("with no zone of their own, it reads as the community's", async () => {
    const w = await mountPage();
    expect(row(w).get(".meta").text()).toBe("English · Community time zone");
    const sheet = await openSheet(w);
    expect((sheet.get("#account-timezone").element as HTMLSelectElement).value).toBe("");
    w.unmount();
  });

  it("Save writes the language and the zone to app-prefs, and the shared copy takes the answer", async () => {
    const w = await mountPage();
    const sheet = await openSheet(w);
    await sheet.get("#account-locale").setValue("fr");
    await sheet.get("#account-timezone").setValue("Europe/Paris");
    await w.get("[data-testid=account-locale-save]").trigger("click");
    await flushPromises();
    expect(patches()).toEqual([{ url: "/api/user/app-prefs", opts: { method: "PATCH", body: { language: "fr", timeZone: "Europe/Paris" } } }]);
    // Not the notification route: that Save was the bug.
    expect(calls.some((c) => c.url === "/api/user/notification-preferences" && c.opts?.method === "PATCH")).toBe(false);
    expect(useAccountAppPrefs().prefs.value).toEqual({ home: { hinted: true }, timeZone: "Europe/Paris" });
    expect(w.find('[data-sheet="Language and time zone"]').exists()).toBe(false);
    expect(row(w).get(".meta").text()).toBe("French · Paris");
    w.unmount();
  });

  it("choosing the community's zone again clears the person's own (null)", async () => {
    stored = { prefs: { timeZone: "Asia/Tokyo" }, language: "en" };
    const w = await mountPage();
    const sheet = await openSheet(w);
    await sheet.get("#account-timezone").setValue("");
    await w.get("[data-testid=account-locale-save]").trigger("click");
    await flushPromises();
    expect(patches()[0]!.opts!.body).toEqual({ language: "en", timeZone: null });
    expect(row(w).get(".meta").text()).toBe("English · Community time zone");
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
