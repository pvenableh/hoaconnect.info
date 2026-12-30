/** The documents tree's Select mode: a file's checkbox shows whether it is picked, and one click picks it once. */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import TreeNode from "../../app/components/TreeNode.vue";
import Checkbox from "../../app/components/ui/checkbox/Checkbox.vue";

const file = { id: "d1", name: "Bylaws", type: "file" as const, parent: null, data: { id: "d1", status: "published" } };
const mountNode = (selectedIds: Set<string>) =>
  mount(TreeNode, {
    props: { node: file, selectionMode: true, selectedIds },
    global: { components: { Checkbox }, stubs: { AppButton: true, Icon: true } },
  });

describe("TreeNode in Select mode", () => {
  it("ticks a picked file and unticks it when it is let go", async () => {
    const w = mountNode(new Set(["d1"]));
    const box = () => w.find("[role=checkbox]").attributes("aria-checked");
    expect(box()).toBe("true");
    await w.setProps({ selectedIds: new Set<string>() });
    expect(box()).toBe("false");
  });

  it("asks the page to toggle once per click, and shows what the page answers", async () => {
    const w = mountNode(new Set());
    await w.find("[role=checkbox]").trigger("click");
    expect(w.emitted("toggleSelect")).toEqual([["d1", file.data]]);
    expect(w.find("[role=checkbox]").attributes("aria-checked")).toBe("false");
    await w.setProps({ selectedIds: new Set(["d1"]) });
    expect(w.find("[role=checkbox]").attributes("aria-checked")).toBe("true");
  });
});
