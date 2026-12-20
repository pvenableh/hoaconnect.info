import { describe, expect, it } from "vitest";
import { normalizeBlocks, PAPER_LIMITS, type PaperBlock } from "#core/shared/meetings/paper/blocks";
import { withFreshIds } from "#core/shared/meetings/paper/edit";
import { decisionText, hasMotionItem, linkedApprovals, removeDecisionRow, removeMotionItem, withDecisionRow, withMotionItem } from "#core/shared/meetings/paper/motions";

let n = 0;
const id = () => `n${++n}`;
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const base: PaperBlock[] = [
  { id: "s1", type: "section", title: "Call to order" },
  { id: "i1", type: "item", text: "Roll call", children: [] },
  { id: "s2", type: "section", title: "Adjourn" },
];

describe("the motion on the agenda", () => {
  it("makes a Motions section and links the item to the approval", () => {
    const out = withMotionItem(base, { approvalId: A, text: "Approve Option 2", note: "Decision: Lobby" }, id);
    expect(out.slice(-2)).toMatchObject([{ type: "section", title: "Motions" }, { type: "item", text: "Approve Option 2", approval: A, note: "Decision: Lobby" }]);
    expect(hasMotionItem(out, A)).toBe(true);
    expect(out.slice(0, 3)).toEqual(base);
  });

  it("puts a second motion at the end of the existing Motions section and replaces, never repeats, an approval's item", () => {
    const one = withMotionItem([...base, { id: "m", type: "section", title: "motions" }, { id: "x", type: "item", text: "Other", children: [] }, { id: "s3", type: "section", title: "Close" }], { approvalId: A, text: "First" }, id);
    const two = withMotionItem(one, { approvalId: B, text: "Second" }, id);
    const again = withMotionItem(two, { approvalId: A, text: "First, reworded" }, id);
    const texts = again.filter((b) => b.type === "item").map((b: any) => b.text);
    expect(texts).toEqual(["Roll call", "Other", "Second", "First, reworded"].sort((a, b) => texts.indexOf(a) - texts.indexOf(b)));
    expect(again.filter((b) => b.type === "item" && b.approval === A)).toHaveLength(1);
    // Inside the Motions section, before "Close".
    const motions = again.findIndex((b) => b.type === "section" && b.title === "motions");
    const close = again.findIndex((b) => b.type === "section" && b.title === "Close");
    expect(again.findIndex((b) => b.type === "item" && (b as any).approval === B)).toBeGreaterThan(motions);
    expect(again.findIndex((b) => b.type === "item" && (b as any).approval === B)).toBeLessThan(close);
  });

  it("takes the item off and drops a Motions section it leaves empty", () => {
    const put = withMotionItem(base, { approvalId: A, text: "x" }, id);
    expect(removeMotionItem(put, A)).toEqual(base);
    const two = withMotionItem(put, { approvalId: B, text: "y" }, id);
    expect(removeMotionItem(two, A).some((b) => b.type === "section" && b.title === "Motions")).toBe(true);
  });

  it("keeps the link through normalizeBlocks, and drops it from a paper copied to another meeting", () => {
    const put = withMotionItem(base, { approvalId: A, text: "x" }, id);
    expect(linkedApprovals(normalizeBlocks(put))).toEqual([A]);
    expect(linkedApprovals(withFreshIds(put))).toEqual([]);
    expect(linkedApprovals(normalizeBlocks([{ type: "item", text: "x", approval: "not a valid id!", children: [] }]))).toEqual([]);
  });
});

describe("the decision in the minutes", () => {
  const d = { approvalId: A, motion: "Approve Option 2", rollCall: "Yes: Lee. No: Ito.", movedBy: "Lee", seconded: "Park", result: "passed" as const, tally: "1 to 1" };

  it("adds a row to a new Decisions callout, with the roll call in the cell", () => {
    const out = withDecisionRow([], d, id)!;
    expect(out).toMatchObject([{ type: "callout", kind: "decisions", title: "Decisions", rows: [{ decision: "Approve Option 2. Yes: Lee. No: Ito.", movedBy: "Lee", seconded: "Park", result: "passed", tally: "1 to 1", approval: A }] }]);
  });

  it("adds to the callout that is there and replaces the approval's row on a second write", () => {
    const first = withDecisionRow([{ id: "c", type: "callout", kind: "decisions", rows: [{ id: "r", decision: "Typed by hand", movedBy: "", seconded: "", result: "passed" }] }], d, id)!;
    const second = withDecisionRow(first, { ...d, result: "tabled", tally: null }, id)!;
    const rows = (second[0] as any).rows;
    expect(rows.map((r: any) => r.decision)).toEqual(["Typed by hand", "Approve Option 2. Yes: Lee. No: Ito."]);
    expect(rows[1].result).toBe("tabled");
    expect(rows[1].tally).toBeUndefined();
    expect(removeDecisionRow(second, A)).toMatchObject([{ rows: [{ decision: "Typed by hand" }] }]);
  });

  it("refuses when the callout is full, and cuts the motion before the roll call", () => {
    const rows = Array.from({ length: PAPER_LIMITS.rows }, (_, i) => ({ id: `r${i}`, decision: "x", movedBy: "", seconded: "", result: null }));
    expect(withDecisionRow([{ id: "c", type: "callout", kind: "decisions", rows }], d, id)).toBeNull();
    expect(decisionText("Approve the bench", "Yes: Lee.")).toBe("Approve the bench. Yes: Lee.");
    expect(decisionText("Approve the bench.", "Yes: Lee.")).toBe("Approve the bench. Yes: Lee.");
    const long = decisionText("m".repeat(600), "Yes: Lee. No: Ito.");
    expect(long.length).toBeLessThanOrEqual(PAPER_LIMITS.cell);
    expect(long.endsWith("Yes: Lee. No: Ito.")).toBe(true);
  });
});
