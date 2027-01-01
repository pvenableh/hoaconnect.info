/** The project's vendors (app/components/projects/VendorChips.vue): contact, and what each was paid. Made-up data. */
import { describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { computed, ref } from "vue";
import VendorChips from "../../app/components/projects/VendorChips.vue";

vi.mock("#core/app/composables/useProjects", async (real) => ({ ...(await real<object>()), useProjects: () => ({ setVendors: vi.fn() }) }));
vi.stubGlobal("computed", computed);
vi.stubGlobal("ref", ref);
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => p }));
vi.stubGlobal("useDirectusItems", () => ({ list: vi.fn(async () => []) }));
vi.stubGlobal("useScreenOrgId", () => ref("o1"));
vi.stubGlobal("useSaving", () => ({ root: ref(null), is: () => false, run: (_: string, f: () => unknown) => f() }));

const vendors = [
  { id: "1", role: null, hoa_vendors_id: { id: "small", company: "Drain Co", category: "other", category_other: "Drain clearing" } },
  { id: "2", role: "Roofer", hoa_vendors_id: { id: "big", company: "Acme Roofing", name: "Sam Lee", category: "general_contractor", phone: "(555) 010-0000", email: "sam@acme.example.com", website: "javascript:alert(1)" } },
];
const open = (paid: [string, number][]) =>
  mount(VendorChips, { props: { projectId: "p1", vendors, canWrite: false, paid: new Map(paid) }, global: { stubs: { Icon: true, ActionButton: true, AppButton: true, NuxtLink: true } } });

describe("project vendors", () => {
  it("lists the one paid most first, with what it did and how to reach it", () => {
    const cards = open([["small", 100], ["big", 900]]).findAll('[data-testid="project-vendor"]');
    expect(cards[0]!.text()).toContain("Acme Roofing");
    expect(cards[0]!.text()).toContain("Roofer · Sam Lee");
    expect(cards[0]!.text()).toContain("$900");
    expect(cards[0]!.findAll("a").map((a) => a.attributes("href"))).toEqual(["tel:5550100000", "mailto:sam@acme.example.com"]);
    expect(cards[1]!.text()).toContain("Drain clearing");
  });

  it("says what was paid to nobody on the list, so the amounts add up", () => {
    expect(open([["big", 900], ["", 20], ["gone", 5]]).text()).toContain("$25 was paid to someone not listed here.");
    expect(open([["big", 900]]).text()).not.toContain("not listed here");
  });
});
