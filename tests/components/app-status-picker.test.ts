/**
 * AppStatusPicker: the dot says its status in words to a screen reader, asks for
 * a new one, and never changes itself.
 */
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import StatusPicker from "../../app/components/App/StatusPicker.vue";

const options = [
  { value: "active", label: "Active", tone: "good" as const },
  { value: "on_hold", label: "On Hold", tone: "warn" as const },
];
const Pass = { template: "<div><slot /></div>" };
const Item = { emits: ["select"], template: `<button data-item @click="$emit('select')"><slot /></button>` };
const view = (props = {}) =>
  mount(StatusPicker, {
    props: { modelValue: "active", options, noun: "project", ...props },
    global: {
      stubs: {
        Icon: true, AppDropdownMenuContent: Pass, AppTooltipContent: Pass, DropdownMenu: Pass, DropdownMenuTrigger: Pass,
        DropdownMenuLabel: Pass, DropdownMenuItem: Item, Tooltip: Pass, TooltipProvider: Pass, TooltipTrigger: Pass,
      },
    },
  });

describe("AppStatusPicker", () => {
  it("names the status and wears its colour", () => {
    const w = view();
    expect(w.get("[data-status-picker]").attributes("aria-label")).toBe("Project status: Active. Change");
    expect(w.get("[data-status-picker] .status-picker__dot").attributes("data-tone")).toBe("good");
  });

  it("asks for another status once, keeps its own until told, and ignores the one it has", async () => {
    const w = view();
    await w.get('[data-status-option="active"]').trigger("click");
    expect(w.emitted("update:modelValue")).toBeUndefined();
    await w.get('[data-status-option="on_hold"]').trigger("click");
    expect(w.emitted("update:modelValue")).toEqual([["on_hold"]]);
    expect(w.get("[data-status-picker] .status-picker__dot").attributes("data-tone")).toBe("good");
  });

  it("writes what a choice does beside where it leads, and says when there is none", () => {
    const moves = view({ options: [options[0], { ...options[1], action: "Put on hold" }] });
    expect(moves.get('[data-status-option="on_hold"]').text()).toMatch(/^Put on hold\s*On Hold$/);
    expect(moves.text()).not.toContain("No moves from here");
    expect(view({ options: [options[0]] }).text()).toContain("No moves from here");
  });

  it("cannot be pressed while it saves", () => {
    expect(view({ saving: true }).get("[data-status-picker]").attributes("disabled")).toBeDefined();
  });
});
