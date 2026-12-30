/** useEmailBuilder: add, remove, reorder, field edits and the background all undo and redo. */
import { describe, expect, it, vi } from "vitest";
import { computed, ref, watch } from "vue";

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("watch", watch);
const { useEmailBuilder } = await import("#core/app/composables/useEmailBuilder");

const block = (id: string) =>
  ({ id, name: id, slug: id, category: "hero", mjml_source: "<mj-text>{{{title}}}</mj-text>", variables_schema: null }) as any;

const make = () => useEmailBuilder(ref("org"));
const ids = (b: ReturnType<typeof make>) => b.canvas.value.map((x) => x.blockId);

describe("useEmailBuilder history", () => {
  it("undoes and redoes add, reorder and remove", () => {
    const b = make();
    b.addBlock(block("a"));
    b.addBlock(block("b"));
    b.moveBlock(b.canvas.value[0]!.instanceId, "down");
    expect(ids(b)).toEqual(["b", "a"]);
    b.removeBlock(b.canvas.value[0]!.instanceId);
    expect(ids(b)).toEqual(["a"]);

    expect(b.undo()).toBe(true);
    expect(ids(b)).toEqual(["b", "a"]);
    expect(b.undo()).toBe(true);
    expect(ids(b)).toEqual(["a", "b"]);
    expect(b.undo()).toBe(true);
    expect(ids(b)).toEqual(["a"]);
    expect(b.undo()).toBe(true);
    expect(ids(b)).toEqual([]);
    expect(b.canUndo.value).toBe(false);
    expect(b.canRedo.value).toBe(true);
    b.redo();
    b.redo();
    b.redo();
    b.redo();
    expect(ids(b)).toEqual(["a"]);
    expect(b.canRedo.value).toBe(false);
  });

  it("keeps sort in step with the order it shows", () => {
    const b = make();
    b.addBlock(block("a"));
    b.addBlock(block("b"));
    b.moveBlock(b.canvas.value[0]!.instanceId, "down");
    b.undo();
    expect(b.canvas.value.map((x) => x.sort)).toEqual([0, 1]);
  });

  it("undoes a field edit and the background colour", () => {
    const b = make();
    b.addBlock(block("a"));
    const id = b.canvas.value[0]!.instanceId;
    b.updateVariables(id, { title: "Pool" });
    b.backgroundColor.value = "#112233";
    expect(b.mjml.value).toContain("Pool");
    b.undo();
    expect(b.backgroundColor.value).toBe("#f4f4f4");
    expect(b.canvas.value[0]!.variables.title).toBe("Pool");
    b.undo();
    expect(b.canvas.value[0]!.variables.title).not.toBe("Pool");
    b.redo();
    b.redo();
    expect(b.canvas.value[0]!.variables.title).toBe("Pool");
    expect(b.backgroundColor.value).toBe("#112233");
  });

  it("a new edit after an undo ends the redo branch, and load starts a fresh history", () => {
    const b = make();
    b.addBlock(block("a"));
    b.addBlock(block("b"));
    b.undo();
    b.addBlock(block("c"));
    expect(b.canRedo.value).toBe(false);
    b.load({ version: 1, backgroundColor: "#ffffff", blocks: [{ block: block("z"), variables: {} }] });
    expect(b.canUndo.value).toBe(false);
    expect(ids(b)).toEqual(["z"]);
  });
});
