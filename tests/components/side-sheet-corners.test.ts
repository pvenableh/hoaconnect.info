import { mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/ui/sheet", () => ({ SheetContent: { props: ["side"], template: "<div><slot /></div>" } }));

describe("AppSheetContent", () => {
  it.each(["top", "right", "bottom", "left"] as const)("has square corners on the %s", async (side) => {
    const Sheet = (await import("../../app/components/App/SheetContent.vue")).default;
    const w = mount(Sheet, { props: { side } });
    expect(w.classes()).toContain("lg--thick");
    expect(w.classes().filter((c) => c.startsWith("rounded"))).toEqual([]);
  });
});
