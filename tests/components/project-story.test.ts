/** What Happened (app/components/projects/ProjectStory.vue): its order and its two layouts. Made-up data. */
import { describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { computed, defineComponent, h, nextTick, ref, watch } from "vue";
import ProjectStory from "../../app/components/projects/ProjectStory.vue";

for (const [k, v] of Object.entries({ computed, ref, watch, nextTick })) vi.stubGlobal(k, v);
vi.stubGlobal("useCookie", (_: string, o: { default: () => unknown }) => ref(o.default()));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => p }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollTo = vi.fn() as never;

const button = defineComponent({ props: ["title"], setup: (p, { slots }) => () => h("button", { type: "button", title: p.title }, slots.default?.()) });
const events = [
  { id: "b", title: "Deposit paid", status: "completed", event_date: "2022-02-01" },
  { id: "c", title: "Sometime", status: "completed" },
  { id: "a", title: "Board votes", status: "completed", event_date: "2022-01-01" },
  { id: "d", title: "Finished", status: "completed", event_date: "2022-03-01" },
];
const open = (layout: "list" | "across") =>
  mount(ProjectStory, { props: { layout, project: { id: "p", title: "Roof", status: "completed", events } as never }, global: { stubs: { ActionButton: button, AppButton: button, AppSegmentedControl: true, Icon: true, NuxtLink: true } } });
const titles = (w: ReturnType<typeof open>) => w.findAll('[data-testid="story-step"] button').map((b) => b.text());

describe("ProjectStory", () => {
  it("lists the newest first, with an undated step last, and turns round", async () => {
    const w = open("list");
    expect(titles(w)).toEqual(["Finished", "Deposit paid", "Board votes", "Sometime"]);
    await w.get('[data-testid="story-order"]').trigger("click");
    expect(titles(w)).toEqual(["Board votes", "Deposit paid", "Finished", "Sometime"]);
  });

  it("starts at the beginning across, in a row the keyboard can scroll", () => {
    const w = open("across");
    expect(titles(w)[0]).toBe("Board votes");
    expect(w.get("ol").attributes("tabindex")).toBe("0");
    expect(w.find('[title="Further along the row"]').exists()).toBe(true);
  });
});
