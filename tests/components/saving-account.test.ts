/**
 * Signing up, your account and the email link (docs/spec-saving-state.md).
 *   · Create account gave no sign it was working: the pages never told the form,
 *     so a second press sent a second registration;
 *   · on the account page a sheet could be closed while it saved, and its answer
 *     then closed the next one with what was typed in it;
 *   · saving the switches before they had been read erased the stored ones, and
 *     a switch flipped and cancelled went out with the next save;
 *   · unsubscribing showed a spinner, then "We couldn't load this" when the
 *     reread failed, over a change that had gone through.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { defineComponent, h, onMounted, ref, resolveComponent } from "vue";
import { gate, openScreen } from "../helpers/saving-page";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
const { toast } = await import("vue-sonner");

const register = vi.fn();
const updateProfile = vi.fn();
let stored: any;
let readFails = false;
const patches: any[] = [];
const $fetch = vi.fn(async (url: string, o?: any): Promise<any> => {
  if (url === "/api/user/notification-preferences") {
    if (o?.method === "PATCH") return void patches.push(o.body);
    if (readFails) throw new Error("down");
    return { email_enabled: true, notification_preferences: stored };
  }
  return {};
});
const reread = vi.fn();
const pendingRead = ref(false);

for (const [name, value] of Object.entries({
  onMounted, resolveComponent, $fetch,
  definePageMeta: () => {},
  useHead: () => {},
  useSeoMeta: () => {},
  useRouter: () => ({ push: vi.fn(async () => {}) }),
  useRoute: () => ({ params: { slug: "elm" }, query: { token: "t1" } }),
  useActiveHoa: () => ({ activeHoa: ref(null), isCustomDomain: ref(false) }),
  useAppVersion: () => ({ version: ref("1.0.0"), releaseNote: ref(null), openWhatsNew: () => {} }),
  useDirectusAuth: () => ({ register, user: ref({ id: "u1", firstName: "Pat", lastName: "Lee", email: "p@x.test" }), refreshUser: async () => {} }),
  useDirectusUser: () => ({ updateProfile, requestPasswordReset: vi.fn() }),
  useRuntimeConfig: () => ({ public: { directus: { url: "" } } }),
  usePush: () => ({ serverEnabled: ref(false), unsupportedReason: ref(null), subscribed: ref(false), supported: ref(false), permission: ref("default"), busy: ref(false) }),
  useAccountAppPrefs: () => ({ prefs: ref({}), language: ref(null), load: async () => {} }),
  useFetch: async () => ({
    data: ref({ valid: true, optedOut: false, org: { name: "Elm Court" }, essential: [] }), error: ref(null), pending: pendingRead, refresh: reread,
  }),
  useAsyncData: async () => ({ data: ref({ id: "o1", name: "Elm Court" }), pending: ref(false), error: ref(null), refresh: vi.fn() }),
})) vi.stubGlobal(name, value);

const { default: Signup } = await import("../../app/pages/signup.vue");
const { default: Register } = await import("../../app/pages/auth/register.vue");
const { default: OrgSignup } = await import("../../app/pages/[slug]/signup.vue");
const { default: Account } = await import("../../app/pages/account.vue");
const { default: Unsubscribe } = await import("../../app/pages/unsubscribe.vue");

const AuthRegisterForm = defineComponent({
  props: { saving: Boolean },
  emits: ["submit"],
  setup: (p, { emit }) => () => h("button", { id: "create", onClick: () => emit("submit", { email: "a@x.test" }) }, p.saving ? "Creating account…" : "Create account"),
});

beforeEach(() => {
  document.body.innerHTML = "";
  stored = { digest_enabled: true, meetings: false };
  readFails = false;
  patches.length = 0;
  pendingRead.value = false;
  for (const f of [register, updateProfile, reread]) f.mockReset().mockResolvedValue(undefined);
  vi.mocked(toast.error).mockClear();
});

describe("Create account", () => {
  it.each([["/signup", Signup], ["/auth/register", Register], ["/[slug]/signup", OrgSignup]])("%s registers once and says so", async (_p, Page) => {
    const g = gate(undefined);
    register.mockImplementation(() => g.wait);
    const { w } = await openScreen(Page, {}, { AuthRegisterForm });
    const create = w.get("#create");
    await Promise.all([create.trigger("click"), create.trigger("click")]);
    expect(register).toHaveBeenCalledTimes(1);
    expect(create.text()).toBe("Creating account…");
    g.go();
    await flushPromises();
    expect(create.text()).toBe("Create account");
  });
});

describe("the account's sheets", () => {
  it("a sheet that is saving cannot be cancelled into another one", async () => {
    const { w, state } = await openScreen(Account);
    const g = gate(undefined);
    updateProfile.mockImplementation(() => g.wait);
    state.openProfile();
    await flushPromises();
    await w.get("#account-profile-form").trigger("submit");
    await flushPromises();
    expect(w.findAll(".sheet button").find((b) => b.text() === "Cancel")!.attributes("inert")).toBeDefined();
    expect(w.text()).toContain("Saving…");
    g.go();
    await flushPromises();
    expect(state.sheet).toBeNull();
  });

  const save = async (w: any) => {
    await w.findAll(".sheet button").find((b: any) => b.text() === "Save preferences")!.trigger("click");
    await flushPromises();
  };

  it("sends nothing while the stored switches cannot be read, then all of them", async () => {
    readFails = true;
    const { w, state } = await openScreen(Account);
    state.openSheet("notifications");
    await flushPromises();
    state.setCatBell("requests", false);
    await save(w);
    expect(patches).toEqual([]);
    expect(toast.error).toHaveBeenCalledWith("Your settings didn't load. Try again in a moment.");
    readFails = false;
    await save(w);
    expect(patches).toEqual([{ email_enabled: true, notification_preferences: { digest_enabled: true, meetings: false, requests_bell: false } }]);
  });

  it("Cancel puts the switches back", async () => {
    const { w, state } = await openScreen(Account);
    state.openSheet("notifications");
    await flushPromises();
    state.setCatBell("requests", false);
    state.emailMaster = false;
    await w.findAll(".sheet button").find((b) => b.text() === "Cancel")!.trigger("click");
    await flushPromises();
    state.openSheet("digest");
    await flushPromises();
    await save(w);
    expect(patches).toEqual([{ email_enabled: true, notification_preferences: stored }]);
  });
});

describe("the Email section", () => {
  it("the community switch shows what was saved when the reread would have failed", async () => {
    const sub = ref<any>({ available: true, member: true, communityOptOut: false });
    const refresh = vi.fn(async () => void (sub.value = { available: false }));
    vi.stubGlobal("useNotificationPreferences", () => ({ load: vi.fn(), categories: [], paymentNotices: [], emailMaster: ref(true) }));
    vi.stubGlobal("useAsyncData", () => ({ data: sub, refresh }));
    const { default: EmailPreferences } = await import("../../app/components/Profile/EmailPreferences.vue");
    const { state } = await openScreen(EmailPreferences, { orgId: "o1" });
    await state.setCommunity(false);
    await flushPromises();
    expect([state.community, state.communityReady]).toEqual([false, true]);
  });
});

describe("the email link", () => {
  it("keeps the card and shows what was saved, with no reread", async () => {
    const { w } = await openScreen(Unsubscribe);
    reread.mockImplementation(async () => void (pendingRead.value = true));
    await w.get("[data-action=unsubscribe]").trigger("click");
    await flushPromises();
    expect(w.find("[data-state=loading]").exists()).toBe(false);
    expect(w.get("[data-unsubscribe]").text()).toContain("You're unsubscribed");
    expect(w.get("[data-unsubscribe]").find("[data-state=opted-out]").exists()).toBe(true);
  });
});
