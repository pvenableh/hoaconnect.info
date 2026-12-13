/**
 * The bank feed and a row from before the books' start
 * (docs/spec-past-books.md §3): it says "Before your start date" and offers no
 * record or match action; the phone's Ready to Record leaves it out and says so.
 */
import { describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, Suspense } from "vue";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("~/components/Bank/payouts", () => ({ usePayoutsVersion: () => ref(0) }));
vi.stubGlobal("formatCalendarDay", (d: string | null) => d ?? "");
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org-1") }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/acme${p}` }));
vi.stubGlobal("useCurrentDomainAccess", () => ({ isAdminOfCurrentDomain: ref(true) }));
vi.stubGlobal("useCapabilities", () => ({ can: () => true }));
vi.stubGlobal("useAppSlideOver", () => ({ open: vi.fn() }));
const phone = ref(false);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useAsyncData", (_key: unknown, fn: () => Promise<unknown>) => {
  const data = ref<unknown>(null);
  const status = ref("pending");
  const done = fn().then((v) => {
    data.value = v;
    status.value = "success";
  });
  const out = { data, status, error: ref(null), refresh: async () => {} };
  return Object.assign(done.then(() => out), out);
});

const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id, account: "chk", accountName: "Operating", date: "2027-02-01", amount: 400, name: id, pending: false, removed_at: null, match_kind: "none",
  party: { kind: "unit", id: "u1", label: "Unit 4B" }, beforeStart: false, ...extra,
});
const ROWS = [row("after"), row("before", { date: "2026-11-01", beforeStart: true }), row("before-unnamed", { date: "2026-11-02", beforeStart: true, party: null })];
vi.stubGlobal("$fetch", async (url: string) => {
  if (url === "/api/org/bank/transactions") return { transactions: ROWS, hasMore: false };
  if (url === "/api/org/bank/accounts") return { accounts: [], fundVsBank: [] };
  return {};
});

const { default: BankFeed } = await import("../../app/components/Bank/BankFeed.vue");
const { default: ReadyToRecord } = await import("../../app/components/Bank/ReadyToRecord.vue");

const pass = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const item = defineComponent({ setup: (_, { slots }) => () => h("div", { "data-item": "" }, slots.default?.()) });
const stubs = {
  PageContainer: pass, AppPageHeader: pass, AppButton: pass, AppEmptyState: pass, AppDeskOnly: pass, AppGroupedList: pass, AppGroupedField: pass,
  DropdownMenu: pass, DropdownMenuTrigger: pass, AppDropdownMenuContent: pass, DropdownMenuItem: item, Label: pass, DateInput: pass, Icon: pass,
  NuxtLink: pass, BankMatches: pass, BankPaymentNames: pass, BankPartySheet: pass, ReceivablesRecordPaymentSheet: pass, BankReadyToRecord: pass, BankPayoutsToConfirm: pass,
};

describe("BankFeed", () => {
  it("labels rows before the start and offers no record or ignore action on them", async () => {
    const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(BankFeed) }) }), { global: { components: stubs, stubs: { teleport: true } } });
    await flushPromises();
    await flushPromises();
    const li = (id: string) => w.get(`[data-row="${id}"]`);
    const items = (id: string) => li(id).findAll("[data-item]").map((i) => i.text());

    expect(li("after").find('[data-testid="bank-row-before-start"]').exists()).toBe(false);
    expect(items("after")).toEqual(expect.arrayContaining(["Record as Payment", "Ignore"]));
    for (const id of ["before", "before-unnamed"]) {
      expect(li(id).get('[data-testid="bank-row-before-start"]').text()).toBe("Before your start date");
      expect(items(id).join(" ")).not.toMatch(/Record|Ignore|Put back|Undo/);
    }
    // Whose payment it is can still be said: Past Years uses the name.
    expect(items("before")).toContain("Change Unit or Vendor");
  });
});

describe("ReadyToRecord (phone)", () => {
  it("lists only rows that can be recorded and says how many are before the start", async () => {
    const w = mount(ReadyToRecord, { props: { orgId: "org-1", version: 0, canAct: true }, global: { components: stubs } });
    await flushPromises();
    expect(w.find('[data-row="after"]').exists()).toBe(true);
    expect(w.find('[data-row="before"]').exists()).toBe(false);
    expect(w.get('[data-testid="bank-ready-before-start"]').text().replace(/\s+/g, " ")).toBe("Before your start date: 1 row, not recorded here.");
  });
});
