/**
 * HomeApproveSheet: only the button that was pressed says "Saving…" (7.3's
 * walk saw Approve say it while a Decline was being written).
 */
import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, ref, watch } from "vue";

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("watch", watch);
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));

const busy = ref<string | null>(null);
let finish: (ok: boolean) => void = () => {};
vi.stubGlobal("useApprovalDecide", () => ({
  busy,
  decide: (id: string) => {
    busy.value = id;
    return new Promise<boolean>((resolve) => {
      finish = (ok) => {
        busy.value = null;
        resolve(ok);
      };
    });
  },
}));

const AppButton = defineComponent({
  inheritAttrs: false,
  setup(_, { slots, attrs }) {
    return () => h("button", { type: "button", ...attrs }, slots.default?.());
  },
});
const AppBottomSheet = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const AppTextarea = defineComponent({ setup: () => () => h("textarea") });
const NuxtLink = defineComponent({ setup: (_, { slots }) => () => h("a", slots.default?.()) });

const approval = {
  id: "a1",
  kind: "plan",
  state: "pending",
  canDecide: true,
  progress: "0 of 2 approvals",
  waiting_on: [],
  subject: { type: "payment_plan", id: "p1", title: "Payment plan", amount: 300 },
  date_created: new Date().toISOString(),
};

async function mountSheet() {
  const Sheet = (await import("~/components/Home/ApproveSheet.vue")).default;
  return mount(Sheet as any, {
    props: { open: true, approval, organizationId: "org-1", recordLink: false },
    global: { components: { AppButton, AppBottomSheet, AppTextarea, NuxtLink } },
  });
}

describe("HomeApproveSheet saving label", () => {
  it("a Decline shows Saving on Decline, never on Approve", async () => {
    const w = await mountSheet();
    await w.get('[data-testid="home-approve-decline"]').trigger("click");
    await flushPromises();
    expect(w.get('[data-testid="home-approve-decline"]').text()).toBe("Saving…");
    expect(w.get('[data-testid="home-approve-submit"]').text()).toBe("Approve");
    finish(false);
    await flushPromises();
    expect(w.get('[data-testid="home-approve-decline"]').text()).toBe("Decline");
  });

  it("an Approve shows Saving on Approve, never on Decline", async () => {
    const w = await mountSheet();
    await w.get('[data-testid="home-approve-sheet"]').trigger("submit");
    await flushPromises();
    expect(w.get('[data-testid="home-approve-submit"]').text()).toBe("Saving…");
    expect(w.get('[data-testid="home-approve-decline"]').text()).toBe("Decline");
    finish(true);
    await flushPromises();
  });
});
