/**
 * Users & roles (docs/plan-ux-rollout.md W8.5): join requests are a queue,
 * oldest first, each row who and how long; on phones a row opens the request
 * in a sheet, Approve opens the approve sheet and writes only on its confirm
 * (it grants access), Decline is a sheet too. Linking a login to a member is a
 * sheet with a search. Accounts on phones are the A–Z lookup list with its
 * search; the desk keeps its list and search.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, resolveComponent, Suspense } from "vue";
import { TabLineStandIn, StatusDotStandIn } from "../helpers/stand-ins";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const day = 86_400_000;
const ago = (d: number) => new Date(Date.now() - d * day - 3_600_000).toISOString();

const accounts = [
  { id: "m1", first_name: "Bo", last_name: "Zane", email: "bo@x.test", role: "r-member", status: "active", user: { id: "u1", email: "bo@x.test" }, units: [] },
  { id: "m2", first_name: "Ava", last_name: "Bennett", email: "ava@x.test", role: "r-admin", status: "active", user: { id: "u2", email: "ava@x.test" }, units: [{ is_primary_unit: true, unit_id: { id: "un1", unit_number: "101" } }] },
  { id: "m3", first_name: "Al", last_name: "Adams", email: "al@x.test", role: "r-member", status: "inactive", user: { id: "u3", email: "al@x.test" }, units: [] },
];
// The route answers newest first.
const joinRequests = [
  { id: "j-new", user: { first_name: "Nia", last_name: "New", email: "nia@x.test" }, unit_number: "4B", member_type: "owner", date_created: ago(0) },
  { id: "j-mid", user: { first_name: "Max", last_name: "Mid", email: "max@x.test" }, member_type: "tenant", date_created: ago(3) },
  { id: "j-old", user: { first_name: "Ola", last_name: "Old", email: "ola@x.test" }, unit_number: "2A", date_created: ago(9) },
];
const unlinked = [{ id: "m9", first_name: "Cy", last_name: "Cole", email: "cy@x.test", status: "active" }];

const tab = ref("users");
const phone = ref(true);
const fetchMock = vi.fn(async (..._a: unknown[]): Promise<any> => ({ success: true }));
vi.stubGlobal("$fetch", fetchMock);
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("useTabQuery", () => tab);
vi.stubGlobal("useMediaQuery", () => phone);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useSelectedOrg", async () => ({ currentOrg: ref({ organization: { name: "Elm Court" } }), selectedOrgId: ref("org1"), isLoading: ref(false) }));
vi.stubGlobal("useRuntimeConfig", () => ({ public: { directusRoleHoaAdmin: "r-admin", directusRoleMember: "r-member" } }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}`, navigateToOrg: vi.fn() }));
vi.stubGlobal("useSeoMeta", () => {});
vi.stubGlobal("useDirectusItems", () => ({ list: vi.fn(async () => []), update: vi.fn() }));
vi.stubGlobal("useAsyncData", async (key: string) => {
  const data = key.startsWith("hoa-members-with-accounts")
    ? accounts
    : key.startsWith("hoa-members-without-accounts")
      ? unlinked
      : key.startsWith("hoa-join-requests")
        ? joinRequests
        : key.startsWith("hoa-accounts-last-access")
          ? {}
          : [{ id: "un1", unit_number: "101" }];
  return { data: ref(data), status: ref("success"), refresh: vi.fn(async () => {}) };
});

const { default: UsersPage } = await import("../../app/components/pages/UsersPage.vue");
const { default: AppAzList } = await import("../../app/components/App/AzList.vue");
const { default: AppGroupedRow } = await import("../../app/components/App/GroupedRow.vue");
const { default: AppGroupedField } = await import("../../app/components/App/GroupedField.vue");
const { default: UsersLinkAccountSheet } = await import("../../app/components/Users/LinkAccountSheet.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppPageHeader = defineComponent({
  props: ["title", "more"],
  setup: (p) => () => h("header", { "data-more": (p.more ?? []).map((m: any) => m.label).join(",") }, p.title),
});
const AppGroupedList = defineComponent({
  inheritAttrs: false,
  props: ["as", "empty", "emptyTitle"],
  setup: (p, { slots, attrs }) => () => (p.empty ? h("p", { ...attrs, class: "empty" }, p.emptyTitle) : h(p.as ?? "div", attrs, slots.default?.())),
});
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });
const field = (tag: "input" | "textarea") =>
  defineComponent({
    inheritAttrs: false,
    props: ["modelValue"],
    emits: ["update:modelValue"],
    setup: (p, { attrs, emit }) => () =>
      h(tag, { ...attrs, value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
  });
const AppBottomSheet = defineComponent({
  props: ["open", "title", "description"],
  emits: ["update:open"],
  setup: (p, { slots }) => () =>
    p.open ? h("section", { class: "sheet", "data-title": p.title, "data-description": p.description }, [slots.default?.(), slots.footer?.()]) : null,
});

async function mountPage() {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(UsersPage) }) }), {
    attachTo: document.body,
    global: {
      components: {
        PageContainer: pass(), AppPageHeader, AppGroupedList, AppButton, AppBottomSheet, AppAzList, AppGroupedRow, AppGroupedField,
        UsersLinkAccountSheet, AppInput: field("input"), AppTextarea: field("textarea"), AppCard: pass(), CardTitle: pass(), CardDescription: pass(),
        AppTabLine: TabLineStandIn, AppTabPanels: pass(), AppStatusDot: StatusDotStandIn, Icon: pass("i"), Label: pass("label"), NuxtLink: pass("a"),
        DropdownMenu: pass(), DropdownMenuTrigger: pass(), AppDropdownMenuContent: pass(), DropdownMenuItem: pass(), DropdownMenuSeparator: pass(),
        Alert: pass(), AlertTitle: pass(), AlertDescription: pass(),
      },
    },
  });
  await flushPromises();
  return w;
}

beforeEach(() => {
  fetchMock.mockClear();
  phone.value = true;
  tab.value = "users";
});

describe("join requests", () => {
  it("lead with what waited longest, each row who and how long", async () => {
    tab.value = "requests";
    const w = await mountPage();
    const rows = w.findAll("[data-testid=join-request-row]");
    expect(rows.map((r) => r.find(".type-card").text())).toEqual(["Ola Old", "Max Mid", "Nia New"]);
    expect(rows.map((r) => r.find(".grouped-row__trailing").text())).toEqual(["9 d", "3 d", "today"]);
    expect(rows[0]!.text()).toContain("Unit 2A");
    // The desk lists them in the same order.
    phone.value = false;
    await flushPromises();
    const desk = w.findAll("[data-testid=join-request-desk-row]");
    expect(desk.map((r) => ["Ola Old", "Max Mid", "Nia New"].find((n) => r.text().includes(n)))).toEqual(["Ola Old", "Max Mid", "Nia New"]);
    w.unmount();
  });

  it("a row opens the request in a sheet; Approve opens the approve sheet and writes only on its confirm", async () => {
    tab.value = "requests";
    const w = await mountPage();
    await w.findAll("[data-testid=join-request-row]")[0]!.trigger("click");
    const sheet = w.get("[data-testid=join-request-sheet]");
    expect(sheet.text()).toContain("ola@x.test");
    expect(w.get(".sheet").attributes("data-description")).toBe("Asked to join 9 d ago");
    await w.get("[data-testid=join-request-approve]").trigger("click");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(w.find("[data-testid=join-request-sheet]").exists()).toBe(false);
    const approve = w.get("[data-testid=approve-sheet]");
    expect(approve.get("[data-testid=approve-grants]").text()).toBe("Approving gives Ola Old access to Elm Court.");
    expect(fetchMock).not.toHaveBeenCalled();
    await approve.trigger("submit");
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith("/api/hoa/approve-join-request", {
      method: "POST",
      body: { requestId: "j-old", roleId: "r-member", unitId: null },
    });
    w.unmount();
  });

  it("Decline is a sheet with an optional reason, written on its confirm", async () => {
    tab.value = "requests";
    const w = await mountPage();
    await w.findAll("[data-testid=join-request-row]")[1]!.trigger("click");
    await w.get("[data-testid=join-request-decline]").trigger("click");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(w.get(".sheet").attributes("data-title")).toBe("Decline Max Mid's request?");
    await w.get("[data-testid=decline-reason]").setValue("  Not a resident  ");
    await w.get("[data-testid=decline-sheet]").trigger("submit");
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith("/api/hoa/reject-join-request", {
      method: "POST",
      body: { requestId: "j-mid", reason: "Not a resident" },
    });
    expect(w.find("[data-testid=decline-sheet]").exists()).toBe(false);
    w.unmount();
  });

  it("the desk's Decline opens the same sheet, the default reason kept when none is given", async () => {
    tab.value = "requests";
    phone.value = false;
    const w = await mountPage();
    const desk = w.findAll("[data-testid=join-request-desk-row]")[2]!;
    await desk.findAll("button").find((b) => b.text() === "Decline")!.trigger("click");
    expect(fetchMock).not.toHaveBeenCalled();
    await w.get("[data-testid=decline-sheet]").trigger("submit");
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith("/api/hoa/reject-join-request", {
      method: "POST",
      body: { requestId: "j-new", reason: "Request rejected by administrator" },
    });
    w.unmount();
  });
});

describe("link an account", () => {
  it("is a sheet: search by email, pick a person, the existing link call", async () => {
    tab.value = "connect";
    const w = await mountPage();
    await w.get("[data-testid=connect-row]").trigger("click");
    const sheet = w.get("[data-testid=link-account-sheet]");
    expect((sheet.get("[data-testid=link-account-search]").element as HTMLInputElement).value).toBe("cy@x.test");
    fetchMock.mockResolvedValueOnce([{ id: "u7", first_name: "Cy", last_name: "Cole", email: "cy@x.test" }]);
    await sheet.get("form").trigger("submit");
    await flushPromises();
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/directus/items");
    expect((fetchMock.mock.calls[0]![1] as any).body.query.filter.email).toEqual({ _contains: "cy@x.test" });
    await w.get("[data-testid=link-account-pick]").trigger("click");
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith("/api/hoa/connect-user-to-member", { method: "POST", body: { memberId: "m9", userId: "u7" } });
    w.unmount();
  });

  it("says when no account matches", async () => {
    tab.value = "connect";
    phone.value = false;
    const w = await mountPage();
    await w.get("[data-testid=connect-open]").trigger("click");
    fetchMock.mockResolvedValueOnce([]);
    await w.get("[data-testid=link-account-sheet] form").trigger("submit");
    await flushPromises();
    expect(w.get("[data-testid=link-account-none]").text()).toContain("cy@x.test");
    w.unmount();
  });
});

describe("accounts", () => {
  it("on phones: A–Z by last name with the sticky search", async () => {
    const w = await mountPage();
    expect(w.find("[data-testid=accounts-desk]").exists()).toBe(false);
    expect(w.findAll(".az-list__letter").map((x) => x.text())).toEqual(["A", "B", "Z"]);
    expect(w.findAll("[data-testid=account-row] .type-card").map((x) => x.text())).toEqual(["Al Adams", "Ava Bennett", "Bo Zane"]);
    expect(w.findAll("[data-testid=account-row]")[1]!.text()).toContain("101 · HOA Admin · Active");
    expect(w.get("header").attributes("data-more")).toBe("Manage members");
    await w.get("[data-testid=az-list-search]").setValue("101");
    expect(w.findAll("[data-testid=account-row] .type-card").map((x) => x.text())).toEqual(["Ava Bennett"]);
    await w.get("[data-testid=az-list-search]").setValue("nobody");
    expect(w.get(".empty").text()).toBe("No matches");
    w.unmount();
  });

  it("at the desk: the list and search as before, no A–Z", async () => {
    phone.value = false;
    const w = await mountPage();
    expect(w.find("[data-testid=accounts-phone]").exists()).toBe(false);
    expect(w.find("[data-testid=az-list]").exists()).toBe(false);
    const desk = w.get("[data-testid=accounts-desk]");
    expect(desk.findAll("[data-record-row]").map((r) => r.find(".type-card").text())).toEqual(["Bo Zane", "Ava Bennett", "Al Adams"]);
    expect(desk.text()).toContain("Manage Members");
    expect(w.get("header").attributes("data-more")).toBe("");
    w.unmount();
  });
});
