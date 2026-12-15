import { describe, it, expect } from "vitest";
import { normalizeBlocks, plannedMinutes, type ItemBlock, type PaperBlock } from "#core/shared/meetings/paper/blocks";
import { paperRows } from "#core/shared/meetings/paper/numbering";
import { standardAgendaBlocks } from "#core/shared/meetings/paper/from-text";
import {
  addAfter, blankItem, canNest, canUnnest, countBlocks, focusOrder, isPastMinutesItem, moveBlock, nest, neighborOf,
  patchBlock, removeBlock, reorderList, splitItem, unnest, withFreshIds, type EditResult,
} from "#core/shared/meetings/paper/edit";

let n = 0;
const nid = () => `n${++n}`;
const it_ = (id: string, text: string, children: ItemBlock[] = []): ItemBlock => ({ id, type: "item", text, children });
const ok = (r: EditResult) => {
  if (!r.ok) throw new Error(`refused: ${r.reason}`);
  return r;
};
/** "1 Call to order / a Sub" as indented lines, for readable expectations. */
const shape = (blocks: PaperBlock[]) =>
  paperRows(blocks).map((r) => `${"  ".repeat(r.depth)}${r.block.type === "item" ? r.block.text : r.block.type}`);

const agenda = () => [it_("a", "A"), it_("b", "B", [it_("b1", "B1"), it_("b2", "B2")]), it_("c", "C")] as PaperBlock[];

describe("addAfter", () => {
  it("adds an item beside the one given, after its children, and puts the caret in it", () => {
    const r = ok(addAfter(agenda(), "b", blankItem(() => "new")));
    expect(shape(r.blocks)).toEqual(["A", "B", "  B1", "  B2", "", "C"]);
    expect(r.focus).toBe("new");
  });
  it("adds under a parent when given a child, at the same level", () => {
    const r = ok(addAfter(agenda(), "b1", blankItem(() => "new")));
    expect(shape(r.blocks)).toEqual(["A", "B", "  B1", "  ", "  B2", "C"]);
  });
  it("appends with no anchor, and refuses a non-item under an item", () => {
    expect(ok(addAfter(agenda(), null, { id: "p", type: "paragraph", text: "" })).blocks.at(-1)!.id).toBe("p");
    expect(addAfter(agenda(), "b1", { id: "p", type: "paragraph", text: "" }).ok).toBe(false);
  });
  it("refuses past the block limit", () => {
    const many = Array.from({ length: 400 }, (_, i) => it_(`i${i}`, "x")) as PaperBlock[];
    expect(addAfter(many, "i0", blankItem(nid)).ok).toBe(false);
  });
});

describe("splitItem", () => {
  it("moves the text after the caret to a new item", () => {
    const r = ok(splitItem([it_("a", "Reserves study")], "a", 8, () => "z"));
    expect(shape(r.blocks)).toEqual(["Reserves", "study"]);
    expect(r.focus).toBe("z");
  });
  it("at the end the new item is empty", () => {
    const r = ok(splitItem([it_("a", "Reserves")], "a", 99, () => "z"));
    expect(shape(r.blocks)).toEqual(["Reserves", ""]);
  });
  it("on a section starts an item after it", () => {
    const r = ok(splitItem([{ id: "s", type: "section", title: "Old business" }], "s", 99, () => "z"));
    expect(r.blocks.map((b) => b.type)).toEqual(["section", "item"]);
  });
});

describe("nest", () => {
  it("makes the item the last child of the one above, carrying its children", () => {
    const r = ok(nest([it_("a", "A", [it_("a1", "A1")]), it_("b", "B", [it_("b1", "B1")])], "b"));
    expect(shape(r.blocks)).toEqual(["A", "  A1", "  B", "    B1"]);
    expect(r.focus).toBe("b");
  });
  it("refuses the first item, and an item under a section", () => {
    expect(nest(agenda(), "a").ok).toBe(false);
    expect(nest([{ id: "s", type: "section", title: "S" }, it_("a", "A")], "a").ok).toBe(false);
  });
  it("refuses what would pass three levels, counting the children it carries", () => {
    const deep = [it_("a", "A", [it_("a1", "A1")]), it_("b", "B", [it_("b1", "B1")])] as PaperBlock[];
    expect(nest(deep, "b").ok).toBe(true);
    // B1 would end up four levels down.
    const r = nest([it_("a", "A", [it_("a1", "A1")]), it_("b", "B", [it_("b1", "B1", [it_("b2", "B2")])])], "b");
    expect(r.ok).toBe(false);
    const third = nest([it_("a", "A", [it_("a1", "A1"), it_("a2", "A2")])], "a2");
    expect(third.ok).toBe(true);
    // A third-level item cannot go lower.
    expect(nest([it_("a", "A", [it_("a1", "A1", [it_("a11", "A11"), it_("a12", "A12")])])], "a12").ok).toBe(false);
  });
  it("does not change the input", () => {
    const before = agenda();
    const copy = JSON.stringify(before);
    nest(before, "c");
    expect(JSON.stringify(before)).toBe(copy);
  });
});

describe("unnest", () => {
  it("moves the item out to sit after its parent", () => {
    const r = ok(unnest([it_("a", "A", [it_("a1", "A1")]), it_("c", "C")], "a1"));
    expect(shape(r.blocks)).toEqual(["A", "A1", "C"]);
  });
  it("takes the items that followed it along as its children, so the order holds", () => {
    const r = ok(unnest(agenda(), "b1"));
    expect(shape(r.blocks)).toEqual(["A", "B", "B1", "  B2", "C"]);
  });
  it("leaves followers behind when they would not fit", () => {
    const blocks = [it_("a", "A", [it_("a1", "A1", [it_("x", "X"), it_("y", "Y", [it_("z", "Z")])])])] as PaperBlock[];
    // Un-nesting X (depth 3) would make Y its child at depth 3 with Z at depth 4.
    const r = ok(unnest(blocks, "x"));
    expect(shape(r.blocks)).toEqual(["A", "  A1", "    Y", "      Z", "  X"]);
  });
  it("refuses at the left edge", () => {
    expect(unnest(agenda(), "a").ok).toBe(false);
  });
  it("is the reverse of nest for a lone item", () => {
    const start = [it_("a", "A"), it_("b", "B")] as PaperBlock[];
    const back = ok(unnest(ok(nest(start, "b")).blocks, "b"));
    expect(back.blocks).toEqual(start);
  });
});

describe("removeBlock", () => {
  it("removes an item, focus to the one before", () => {
    const r = ok(removeBlock(agenda(), "c"));
    expect(shape(r.blocks)).toEqual(["A", "B", "  B1", "  B2"]);
    expect(r.focus).toBe("b2");
  });
  it("focus goes to the next when it was first", () => {
    expect(ok(removeBlock(agenda(), "a")).focus).toBe("b");
  });
  it("keeps the children of a removed item in its place", () => {
    const r = ok(removeBlock(agenda(), "b"));
    expect(shape(r.blocks)).toEqual(["A", "  B1", "  B2", "C"].map((s) => s.trim()).map((s) => s));
    expect(r.focus).toBe("a");
  });
  it("leaves an empty paper with nothing to focus", () => {
    const r = ok(removeBlock([it_("a", "A")], "a"));
    expect(r.blocks).toEqual([]);
    expect(r.focus).toBeNull();
  });
});

describe("moveBlock and reorderList", () => {
  it("swaps with the sibling, children along, and refuses at the ends", () => {
    const r = ok(moveBlock(agenda(), "b", 1));
    expect(shape(r.blocks)).toEqual(["A", "C", "B", "  B1", "  B2"]);
    expect(moveBlock(agenda(), "a", -1).ok).toBe(false);
    expect(moveBlock(agenda(), "c", 1).ok).toBe(false);
    expect(ok(moveBlock(agenda(), "b2", -1)).blocks).toBeTruthy();
  });
  it("reorders a list from a drag, top level or children, and refuses a different set", () => {
    expect(shape(ok(reorderList(agenda(), null, ["c", "a", "b"])).blocks)).toEqual(["C", "A", "B", "  B1", "  B2"]);
    expect(shape(ok(reorderList(agenda(), "b", ["b2", "b1"])).blocks)).toEqual(["A", "B", "  B2", "  B1", "C"]);
    expect(reorderList(agenda(), null, ["a", "b"]).ok).toBe(false);
    expect(reorderList(agenda(), null, ["a", "b", "x"]).ok).toBe(false);
  });
});

describe("reading order, patching, helpers", () => {
  it("walks sections, items at every depth and paragraphs; callouts take no caret", () => {
    const blocks = normalizeBlocks([
      { type: "section", title: "S" }, { type: "item", text: "A", children: [{ type: "item", text: "A1" }] },
      { type: "callout", kind: "note", text: "n" }, { type: "paragraph", text: "P" },
    ]);
    expect(focusOrder(blocks)).toHaveLength(4);
    expect(neighborOf(blocks, blocks[1]!.id, -1)).toBe(blocks[0]!.id);
    expect(neighborOf(blocks, blocks[0]!.id, -1)).toBeNull();
  });
  it("patches one block's details and drops emptied ones, keeping blank text", () => {
    let b = patchBlock(agenda(), "b", { presenter: "Dana K.", minutes: 20, note: "Slides" });
    expect(plannedMinutes(b)).toBe(20);
    b = patchBlock(b, "b", { presenter: "", minutes: undefined });
    expect((b[1] as ItemBlock).presenter).toBeUndefined();
    expect(plannedMinutes(b)).toBe(0);
    b = patchBlock(b, "a", { text: "" });
    expect((b[0] as ItemBlock).text).toBe("");
  });
  it("counts blocks and says whether nest and un-nest are open", () => {
    expect(countBlocks(agenda())).toBe(5);
    expect(canNest(agenda(), "a")).toBe(false);
    expect(canNest(agenda(), "c")).toBe(true);
    expect(canUnnest(agenda(), "b1")).toBe(true);
  });
  it("copies a paper under fresh ids, keeping details and dropping the minutes link", () => {
    const src = normalizeBlocks([{ id: "k1", type: "item", text: "Past minutes", presenter: "Lee", minutesMeeting: "abc", children: [{ id: "k2", type: "item", text: "x" }] }]);
    let m = 0;
    const out = withFreshIds(src, () => `f${++m}`) as ItemBlock[];
    expect(out[0]!.id).toBe("f1");
    expect(out[0]!.children[0]!.id).toBe("f2");
    expect(out[0]!.presenter).toBe("Lee");
    expect(out[0]).not.toHaveProperty("minutesMeeting");
  });
  it("spots the past-minutes line of the standard agenda, and not the others", () => {
    const std = standardAgendaBlocks() as ItemBlock[];
    expect(std.map((i) => isPastMinutesItem(i.text))).toEqual([false, true, false, false, false]);
    expect(isPastMinutesItem("Approve the minutes of the last meeting")).toBe(true);
    expect(isPastMinutesItem("Minutes of silence")).toBe(false);
  });
});

describe("the sample agenda, by operations alone", () => {
  it("builds §0's agenda: five items, two nested under the reserves presentation", () => {
    let blocks: PaperBlock[] = [];
    let focus: string | null = null;
    for (const text of ["Call to order", "Review and approval of past minutes", "Election of officers", "Reserves presentation", "Study findings", "Funding options", "Adjournment"]) {
      const r: EditResult = ok(addAfter(blocks, focus, blankItem(nid, text)));
      blocks = r.blocks;
      focus = r.focus;
    }
    // Study findings and Funding options go under item 4.
    const study = (blocks[4] as ItemBlock).id;
    const funding = (blocks[5] as ItemBlock).id;
    blocks = ok(nest(blocks, study)).blocks;
    blocks = ok(nest(blocks, funding)).blocks;
    // Funding options nests under Reserves, beside Study findings, not under it.
    expect(shape(blocks)).toEqual(["Call to order", "Review and approval of past minutes", "Election of officers", "Reserves presentation", "  Study findings", "  Funding options", "Adjournment"]);
    expect(paperRows(blocks).map((r) => `${r.label} ${(r.block as ItemBlock).text}`)).toEqual([
      "1. Call to order", "2. Review and approval of past minutes", "3. Election of officers", "4. Reserves presentation",
      "a. Study findings", "b. Funding options", "5. Adjournment",
    ]);
  });
});
