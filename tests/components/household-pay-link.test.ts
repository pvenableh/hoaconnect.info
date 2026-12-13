// The household sheet's pay link row (docs/spec-pay-link.md §6.3): Turn Off
// names every unit the link covers, which the desk's own label may not list.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, watch } from "vue";

const confirm = vi.fn(async (_o: { title: string }) => false);
vi.stubGlobal("useConfirm", () => ({ confirm }));
vi.stubGlobal("ref", ref);
vi.stubGlobal("watch", watch);
vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

let answer: Record<string, unknown>;
vi.stubGlobal("$fetch", vi.fn(async () => answer));

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const Item = defineComponent({ inheritAttrs: false, emits: ["click"], setup: (_, { slots, attrs, emit }) => () => h("button", { ...attrs, onClick: () => emit("click") }, slots.default?.()) });

async function open(home = "Unit 201") {
  const { default: HouseholdPayLink } = await import("../../app/components/Payment/HouseholdPayLink.vue");
  const w = mount(HouseholdPayLink, {
    props: { orgId: "o", memberId: "m", home },
    global: {
      components: { AppGroupedList: pass("ul"), DropdownMenu: pass(), DropdownMenuTrigger: pass(), AppDropdownMenuContent: pass(), DropdownMenuItem: Item, AppButton: pass("button") },
      stubs: { Icon: true },
    },
  });
  await flushPromises();
  return w;
}

describe("Turn Off This Home's Links", () => {
  beforeEach(() => confirm.mockClear());

  it("names every unit the link covers", async () => {
    answer = { state: "active", words: "Active", units: ["Unit 201", "Unit 202"] };
    const w = await open();
    await w.get("[data-testid='pay-link-off']").trigger("click");
    expect(confirm.mock.calls[0]![0].title).toBe("Turn off the pay links for Unit 201, Unit 202?");
  });

  it("falls back to the desk's label when the answer has no units", async () => {
    answer = { state: "active", words: "Active" };
    const w = await open("Olive Owner");
    await w.get("[data-testid='pay-link-off']").trigger("click");
    expect(confirm.mock.calls[0]![0].title).toBe("Turn off the pay links for Olive Owner?");
  });
});
