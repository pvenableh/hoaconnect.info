import { describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";
import { EmptyStandIn } from "../helpers/stand-ins";

// Why the pack is off must name whoever keeps the books, not always QuickBooks.
let reason: string;
vi.mock("~/components/Payment/BookkeeperPackCard.vue", () => ({
  default: defineComponent({ emits: ["unavailable"], setup: (_, { emit }) => (emit("unavailable", reason), () => h("div")) }),
}));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => p }));
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org-1") }));
vi.stubGlobal("ref", ref);
const Page = (await import("../../app/components/pages/BookkeepingPage.vue")).default;

const Slot = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const shown = async (r: string) => {
  reason = r;
  const w = mount({ components: { Page }, template: "<Suspense><Page /></Suspense>" }, { global: { components: { PageContainer: Slot, AppPageHeader: Slot, GuidePanel: Slot, AppButton: Slot, NuxtLink: Slot, AppEmptyState: EmptyStandIn } } });
  await vi.waitFor(() => expect(w.text()).toContain("Financial reports"));
  return w.text();
};

describe("Bookkeeping with the pack off", () => {
  it("names who keeps the books", async () => {
    expect(await shown("quickbooks")).toContain("QuickBooks keeps these books");
    const other = await shown("other_system");
    expect(other).toContain("Another system keeps these books");
    expect(other).not.toContain("QuickBooks");
    expect(await shown("off")).toContain("The pack is not available");
  });
});
