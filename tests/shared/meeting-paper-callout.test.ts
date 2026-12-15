import { describe, it, expect } from "vitest";
import { addRow, blankCallout, decisionFromParagraph, moveRow, patchCallout, patchRow, removeRow, rowIds, CALLOUT_LABEL } from "#core/shared/meetings/paper/callout";
import { insertBlocks } from "#core/shared/meetings/paper/edit";
import { normalizeBlocks, type CalloutBlock, type PaperBlock } from "#core/shared/meetings/paper/blocks";
import { gatherDecisions } from "#core/shared/meetings/paper/decisions";

let n = 0;
const nid = () => `c${++n}`;
const must = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
  if (!r.ok) throw new Error(`refused: ${(r as any).reason}`);
  return r as any;
};

describe("callout rows", () => {
  it("makes each kind with a row to type into, and survives normalizeBlocks unchanged", () => {
    for (const kind of ["decisions", "actions", "figures", "note"] as const) {
      const c = blankCallout(kind, nid);
      expect(normalizeBlocks([c])[0]).toMatchObject({ type: "callout", kind });
      expect(CALLOUT_LABEL[kind]).toBeTruthy();
    }
    expect((blankCallout("actions", nid) as any).rows).toHaveLength(1);
  });
  it("adds after a row, at the end, and refuses past 50", () => {
    let c = blankCallout("actions", nid);
    const first = rowIds(c)[0]!;
    c = must(addRow(c, first, nid)).callout;
    c = must(addRow(c, first, nid)).callout;
    expect(rowIds(c)).toHaveLength(3);
    expect(rowIds(c)[0]).toBe(first);
    const full = { ...c, rows: Array.from({ length: 50 }, (_, i) => ({ id: `r${i}`, action: "", owner: "", due: "" })) } as CalloutBlock;
    expect(addRow(full, null, nid).ok).toBe(false);
  });
  it("removes, with focus on the neighbour, and moves", () => {
    let c = blankCallout("figures", nid);
    c = must(addRow(c, null, nid)).callout;
    c = must(addRow(c, null, nid)).callout;
    const [a, b, d] = rowIds(c) as [string, string, string];
    expect(rowIds(must(moveRow(c, a, 1)).callout)).toEqual([b, a, d]);
    expect(moveRow(c, a, -1).ok).toBe(false);
    expect(moveRow(c, d, 1).ok).toBe(false);
    const gone = must(removeRow(c, b));
    expect(rowIds(gone.callout)).toEqual([a, d]);
    expect(gone.focus).toBe(a);
    expect(must(removeRow(gone.callout, a)).focus).toBe(d);
  });
  it("patches rows, dropping a cleared result or tally, and the title or note text", () => {
    let c = blankCallout("decisions", nid);
    const id = rowIds(c)[0]!;
    c = patchRow(c, id, { decision: "Approve X", result: "passed", tally: "4 to 1" });
    expect((c as any).rows[0]).toMatchObject({ decision: "Approve X", result: "passed", tally: "4 to 1" });
    c = patchRow(c, id, { result: "", tally: "" });
    expect((c as any).rows[0].result).toBeNull();
    expect((c as any).rows[0]).not.toHaveProperty("tally");
    expect(patchCallout(c, { title: "Motions" }).title).toBe("Motions");
    expect(patchCallout(patchCallout(c, { title: "Motions" }), { title: "" })).not.toHaveProperty("title");
    expect((patchCallout(blankCallout("note", nid), { text: "Executive session" }) as any).text).toBe("Executive session");
  });
});

describe("decisionFromParagraph", () => {
  const para = (id: string, text: string): PaperBlock => ({ id, type: "paragraph", text });
  const made = (r: ReturnType<typeof decisionFromParagraph>) => {
    if ("reason" in r) throw new Error(r.reason);
    return r;
  };
  it("turns a typed motion into a filled Decisions row in place of the paragraph", () => {
    const r = made(decisionFromParagraph([para("p", "Motion to approve the 2027 budget, moved by Lee, seconded by Park, passed 4-1")], "p", nid));
    expect(r.replaced).toBe(true);
    expect(r.fromMotion).toBe(true);
    expect(gatherDecisions(r.blocks)).toMatchObject([{ decision: "Approve the 2027 budget", movedBy: "Lee", seconded: "Park", result: "passed", tally: "4 to 1" }]);
    expect(r.blocks).toHaveLength(1);
  });
  it("makes a plain sentence a decision with that text, and keeps a long passage beside a blank row", () => {
    const a = made(decisionFromParagraph([para("p", "Replace the lobby carpet")], "p", nid));
    expect(gatherDecisions(a.blocks)[0]!.decision).toBe("Replace the lobby carpet");
    const long = made(decisionFromParagraph([para("p", `${"Long. ".repeat(100)}`)], "p", nid));
    expect(long.replaced).toBe(false);
    expect(long.blocks.map((b) => b.type)).toEqual(["paragraph", "callout"]);
  });
  it("joins a neighbouring Decisions callout instead of starting another", () => {
    const first = made(decisionFromParagraph([para("p", "Motion to adjourn, moved by Lee, seconded by Park, passed unanimously"), para("q", "Motion to table the lot, moved by Park")], "p", nid));
    const second = made(decisionFromParagraph(first.blocks, "q", nid));
    expect(second.blocks.filter((b) => b.type === "callout")).toHaveLength(1);
    expect(gatherDecisions(second.blocks).map((d) => d.decision)).toEqual(["Adjourn", "Table the lot"]);
  });
  it("refuses anything but a paragraph", () => {
    expect(decisionFromParagraph([{ id: "s", type: "section", title: "x" }], "s", nid)).toHaveProperty("reason");
  });
});

describe("insertBlocks", () => {
  const p = (id: string, text = "x"): PaperBlock => ({ id, type: "paragraph", text });
  const it_ = (id: string, text: string, children: any[] = []): PaperBlock => ({ id, type: "item", text, children });
  it("goes after the top-level block that holds the caret, and replaces a blank line", () => {
    const base = [it_("a", "A", [it_("a1", "A1")]), p("b")];
    expect(must(insertBlocks(base, "a1", [p("n1"), p("n2")])).blocks.map((b) => b.id)).toEqual(["a", "n1", "n2", "b"]);
    expect(must(insertBlocks([p("a", ""), p("b")], "a", [p("n")])).blocks.map((b) => b.id)).toEqual(["n", "b"]);
    expect(must(insertBlocks(base, null, [p("n")])).blocks.map((b) => b.id)).toEqual(["a", "b", "n"]);
    expect(must(insertBlocks(base, "b", [p("n")])).focus).toBe("n");
  });
  it("refuses past 400 blocks and says the counts", () => {
    const base = Array.from({ length: 399 }, (_, i) => p(`p${i}`));
    const r = insertBlocks(base, null, [p("a"), p("b")]);
    expect(r.ok).toBe(false);
    expect((r as any).reason).toMatch(/399 and the paste adds 2/);
  });
});
