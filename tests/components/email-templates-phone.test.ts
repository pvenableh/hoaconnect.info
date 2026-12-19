/**
 * Email templates (docs/plan-ux-rollout.md W9.5, §2.8): on phones the templates
 * are grouped rows (name, type, last updated); a row opens a sheet whose one
 * verb is "Use this template", which goes to the composer with `?template=`.
 * Editing (delete included) is desk-only: one line "Edit templates on a
 * computer" with Copy link, no edit buttons. The desk keeps its cards.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, resolveComponent, Suspense } from "vue";
import AppDeskOnly from "../../app/components/App/DeskOnly.vue";
import { useDeskLink } from "../../core/app/composables/useDeskLink";
import { EmptyStandIn } from "../helpers/stand-ins";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const templates = [
  { id: "t1", name: "Pool closing", email_type: "notice", subject: "The pool closes Friday", organization: "org1", date_updated: "2026-03-04T12:00:00Z" },
  { id: "t2", name: "Monthly news", email_type: "newsletter", organization: null, date_updated: null },
];

const phone = ref(true);
const navigateToOrg = vi.fn();
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useDeskLink", useDeskLink);
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1") }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}`, navigateToOrg }));
vi.stubGlobal("useCommsBase", () => ({ path: (sub = "") => `/admin/communications${sub}` }));
vi.stubGlobal("useSeoMeta", () => {});
vi.stubGlobal("useEmailTemplates", () => ({
  listForOrg: vi.fn(async () => templates),
  isOwnedBy: (t: any, org: string) => t.organization === org,
  remove: vi.fn(),
}));

const { default: EmailTemplatesPage } = await import("../../app/components/pages/EmailTemplatesPage.vue");
const { default: AppGroupedRow } = await import("../../app/components/App/GroupedRow.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppPageHeader = defineComponent({ props: ["title"], setup: (p, { slots }) => () => h("header", [p.title, slots.actions?.()]) });
const AppGroupedList = defineComponent({ inheritAttrs: false, props: ["as"], setup: (p, { slots, attrs }) => () => h(p.as ?? "div", attrs, slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });
const AppBottomSheet = defineComponent({
  props: ["open", "title", "description"],
  setup: (p, { slots }) => () =>
    p.open ? h("section", { class: "sheet", "data-title": p.title, "data-description": p.description }, [slots.default?.(), slots.footer?.()]) : null,
});

async function mountPage() {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(EmailTemplatesPage) }) }), {
    attachTo: document.body,
    global: {
      components: { AppDeskOnly,
        PageContainer: pass(), CommunicationsTabs: pass(), AppPageHeader, AppGroupedList, AppGroupedRow, AppButton, AppBottomSheet,
        AppEmptyState: EmptyStandIn, Icon: pass("i"), NuxtLink: pass("a"), AppDialogContent: pass(),
        Dialog: pass(), DialogHeader: pass(), DialogTitle: pass(), DialogDescription: pass(), DialogFooter: pass(),
      },
    },
  });
  await flushPromises();
  return w;
}

beforeEach(() => {
  phone.value = true;
  navigateToOrg.mockClear();
});

describe("email templates on a phone", () => {
  it("lists templates as rows: name, then type and last updated", async () => {
    const w = await mountPage();
    const rows = w.findAll("[data-testid=template-row]");
    expect(rows.map((r) => r.find(".type-card").text())).toEqual(["Pool closing", "Monthly news"]);
    expect(rows[0]!.find(".type-meta").text()).toMatch(/^Notice · Updated Mar 4/);
    expect(rows[1]!.find(".type-meta").text()).toBe("Newsletter · Global");
    w.unmount();
  });

  it("a row opens a sheet whose Use this template goes to the composer with ?template=", async () => {
    const w = await mountPage();
    expect(w.find(".sheet").exists()).toBe(false);
    await w.findAll("[data-testid=template-row]")[0]!.trigger("click");
    const sheet = w.get(".sheet");
    expect(sheet.attributes("data-title")).toBe("Pool closing");
    expect(sheet.text()).toContain("The pool closes Friday");
    const use = w.get("[data-testid=template-sheet-use]");
    expect(use.text()).toBe("Use this template");
    await use.trigger("click");
    expect(navigateToOrg).toHaveBeenCalledWith("/admin/communications/compose?template=t1");
    w.unmount();
  });

  it("editing is desk-only: one line with Copy link, no delete or edit buttons", async () => {
    const w = await mountPage();
    const line = w.get("[data-testid=templates-desk-only]");
    expect(line.text()).toContain("Edit templates on a computer");
    expect(line.text()).toContain("Copy link");
    expect(w.find("[data-testid=template-delete]").exists()).toBe(false);
    expect(w.find("[data-testid=template-use]").exists()).toBe(false);
    w.unmount();
  });
});

describe("email templates at the desk", () => {
  it("keeps its cards with Use and Delete (on the org's own template), no phone line", async () => {
    phone.value = false;
    const w = await mountPage();
    expect(w.findAll("[data-testid=template-row]")).toHaveLength(0);
    expect(w.find("[data-testid=templates-desk-only]").exists()).toBe(false);
    expect(w.findAll("[data-testid=template-use]")).toHaveLength(2);
    expect(w.findAll("[data-testid=template-delete]")).toHaveLength(1);
    await w.findAll("[data-testid=template-use]")[1]!.trigger("click");
    expect(navigateToOrg).toHaveBeenCalledWith("/admin/communications/compose?template=t2");
    w.unmount();
  });
});
