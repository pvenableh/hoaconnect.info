/**
 * Money read on a phone (docs/plan-ux-rollout.md W10.5): the admin ledger, the
 * financial reports and AI spend read well at 375 px.
 * - Reports: below 768 px the reports are read-only (every report still opens),
 *   and setting them up is a desk tool behind one line "Set up reports on a
 *   computer" with Copy link (§2.8). The desk keeps Post a report and each row's ⋯.
 * - AI spend: the per-person table is on the AppDataTable `phone` contract (no
 *   `hideOnMobile` left), with "Show more" paging; the stat cards fold.
 * - Ledger: a grouped list per month (W3.3), no table.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, resolveComponent, Suspense } from "vue";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import AppDeskOnly from "../../app/components/App/DeskOnly.vue";
import { useDeskLink } from "../../core/app/composables/useDeskLink";
import { SegmentedStandIn, EmptyStandIn, StatusDotStandIn } from "../helpers/stand-ins";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("vue-sonner", () => ({ toast: toastMock }));
vi.mock("~/components/Finance/ReportUploadSheet.vue", async () => {
  const { defineComponent: dc, h: hh } = await import("vue");
  return { default: dc({ props: ["open"], setup: (p) => () => (p.open ? hh("div", { "data-testid": "upload-sheet" }) : null) }) };
});

const src = (f: string) => readFileSync(resolve(__dirname, "../..", f), "utf8");

const books = {
  shape: "books",
  fiscalYears: [2026],
  groups: [
    {
      fiscalYear: 2026,
      reports: [
        { id: "r1", title: "2026 Budget", report_type: "budget", period_start: "2026-01-01", period_end: "2026-12-31", file: "f1", status: "published", audience: "members" },
        { id: "r2", title: "Reserve study", report_type: "reserve_study", period_start: null, period_end: "2026-06-30", file: "f2", status: "draft", audience: "board" },
      ],
    },
  ],
  checklist: null,
  records: null,
  viewer: { canWrite: true },
};

const phone = ref(true);
const writeText = vi.fn(async (_t: string) => {});
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useDeskLink", useDeskLink);
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1") }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(), prompt: vi.fn() }));
vi.stubGlobal("useDirectusFiles", () => ({ getAuthUrl: (id: string) => `/assets/${id}` }));
vi.stubGlobal("useAsyncData", async () => ({ data: ref(books), status: ref("success"), error: ref(null), refresh: vi.fn() }));

const { default: FinancialReportsPage } = await import("../../app/components/pages/FinancialReportsPage.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppPageHeader = defineComponent({ props: ["title"], setup: (p, { slots }) => () => h("header", [p.title, slots.actions?.()]) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });

async function mountReports() {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(FinancialReportsPage) }) }), {
    attachTo: document.body,
    global: {
      components: { AppDeskOnly,
        PageContainer: pass(), AppPageHeader, AppButton, AppEmptyState: EmptyStandIn, AppSegmentedControl: SegmentedStandIn, AppStatusDot: StatusDotStandIn,
        Icon: pass("i"), DropdownMenu: pass(), DropdownMenuTrigger: pass(), AppDropdownMenuContent: pass(), DropdownMenuItem: pass(),
      },
    },
  });
  await flushPromises();
  return w;
}

beforeEach(() => {
  phone.value = true;
  writeText.mockClear();
  toastMock.success.mockClear();
  vi.stubGlobal("navigator", { ...globalThis.navigator, clipboard: { writeText } });
});

describe("financial reports on a phone", () => {
  it("reads every report (Open stays) with no setup controls, and one desk-only line", async () => {
    const w = await mountReports();
    expect(w.findAll("[data-report]")).toHaveLength(2);
    expect(w.findAll("[data-open]")).toHaveLength(2);
    expect(w.find("[data-testid=new-report]").exists()).toBe(false);
    expect(w.find("[data-more]").exists()).toBe(false);
    const line = w.get("[data-testid=reports-desk-only]");
    expect(line.text()).toContain("Set up reports on a computer");
    expect(line.text()).toContain("Copy link");
    w.unmount();
  });

  it("Copy link copies the current URL", async () => {
    const w = await mountReports();
    await w.get("[data-testid=desk-only-copy]").trigger("click");
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(window.location.href);
    expect(toastMock.success).toHaveBeenCalledWith("Link copied", expect.anything());
    w.unmount();
  });
});

describe("financial reports at the desk", () => {
  it("keeps Post a report and each row's ⋯, no desk-only line", async () => {
    phone.value = false;
    const w = await mountReports();
    expect(w.find("[data-testid=new-report]").exists()).toBe(true);
    expect(w.findAll("[data-more]")).toHaveLength(2);
    expect(w.find("[data-testid=reports-desk-only]").exists()).toBe(false);
    w.unmount();
  });
});

describe("the money read pages' tables", () => {
  it("AI spend gives its table the phone contract and Show more, with no stack or hideOnMobile", () => {
    const s = src("app/components/pages/AdminAiSpendPage.vue");
    expect(s).toMatch(/:phone="userPhone"/);
    expect(s).toMatch(/:phone-page-size=/);
    expect(s).toMatch(/userPhone = \{ primary: "person", trailing: "cost", meta: \["credits", "calls"\] \}/);
    expect(s).not.toMatch(/hideOnMobile|:stack=/);
    expect(s).toMatch(/<AppPhoneFold/);
    expect(s).toMatch(/usePhoneLayout\(\)/);
  });

  it("no page here uses the old stack or hideOnMobile; every AppDataTable passes phone", () => {
    for (const f of ["app/components/pages/CommunityLedgerPage.vue", "app/components/pages/FinancialReportsPage.vue", "app/components/pages/AdminAiSpendPage.vue"]) {
      const s = src(f);
      expect(s).not.toMatch(/hideOnMobile|:stack=/);
      const tables = s.match(/<AppDataTable[\s\S]*?\n\s*>/g) ?? [];
      for (const t of tables) expect(t).toMatch(/:phone=/);
    }
  });

  it("the ledger stays a grouped list by month", () => {
    const s = src("app/components/pages/CommunityLedgerPage.vue");
    expect(s).toMatch(/<AppGroupedList/);
    expect(s).not.toMatch(/<AppDataTable/);
  });
});
