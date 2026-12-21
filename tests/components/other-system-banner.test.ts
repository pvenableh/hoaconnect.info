import { describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { computed, ref, watch } from "vue";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Under "Another system bills this community" no button may charge or record: the server refuses them.
let setup: string | null;
vi.stubGlobal("computed", computed);
vi.stubGlobal("watch", watch);
vi.stubGlobal("useAsyncData", async () => ({ data: ref(setup ? { setup } : null) }));
const Banner = (await import("../../app/components/WaysToPay/OtherSystemBanner.vue")).default;

const told = async (s: string | null) => {
  setup = s;
  const seen: boolean[] = [];
  const w = mount({ components: { Banner }, setup: () => ({ on: (v: boolean) => seen.push(v) }), template: '<Suspense><Banner org-id="o" @other="on" /></Suspense>' });
  await vi.waitFor(() => expect(seen.length).toBe(1));
  return { shown: w.text().includes("Another system bills"), other: seen[0] };
};

describe("the other-system banner", () => {
  it("tells the page when, and only when, another system bills", async () => {
    expect(await told("other_system")).toEqual({ shown: true, other: true });
    expect(await told("hoa_connect")).toEqual({ shown: false, other: false });
    expect(await told(null)).toEqual({ shown: false, other: false });
  });

  it("both pages with the banner take their buttons away", () => {
    for (const f of ["app/pages/[slug]/admin/payments/index.vue", "app/components/pages/ReceivablesPage.vue"]) {
      const src = readFileSync(resolve(__dirname, "../..", f), "utf8");
      expect(src, f).toContain('@other="elsewhere = $event"');
      expect(src, f).toMatch(/const can(Write|Record) = computed\(.*!elsewhere\.value/);
    }
  });
});
