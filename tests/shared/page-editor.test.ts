import { describe, expect, it } from "vitest";
import { normalizePageBlocksWithReport, type PageCompareBlock, type PageOptionCardsBlock } from "../../core/shared/pages/blocks";
import {
  addCompareColumn,
  deadlineFromInput,
  deadlineToInput,
  moveItem,
  linkProblem,
  makeWrittenBlock,
  newOption,
  pageSaveProblem,
  removeCompareColumn,
  voteEmailProblem,
} from "../../core/shared/pages/editor";
import { WRITTEN_BLOCK_TEXT } from "../../core/shared/pages/labels";

const TYPES = ["faq", "banner", "info_cards", "option_cards", "compare"] as const;

describe("new written blocks", () => {
  it("each one survives the normalizer and has words in the palette", () => {
    const blocks = TYPES.map((t) => makeWrittenBlock(t, `b_${t}`));
    const out = normalizePageBlocksWithReport(blocks);
    expect(out.blocks.map((b) => b.type)).toEqual([...TYPES]);
    expect(Object.values(out.dropped).every((n) => n === 0)).toBe(true);
    for (const t of TYPES) expect(WRITTEN_BLOCK_TEXT[t].label).toBeTruthy();
  });

  it("an untouched new block never stops a save", () => {
    expect(pageSaveProblem(TYPES.map((t) => makeWrittenBlock(t, t)))).toBeNull();
  });
});

describe("comparison columns", () => {
  it("adds and removes a column with its cells, within 2 to 4", () => {
    const b = makeWrittenBlock("compare", "c") as PageCompareBlock;
    removeCompareColumn(b, 0);
    expect(b.columns).toHaveLength(2);
    addCompareColumn(b);
    addCompareColumn(b);
    addCompareColumn(b);
    expect(b.columns).toHaveLength(4);
    expect(b.rows[0]!.cells).toHaveLength(4);
    b.rows[0]!.cells[1]!.text = "second";
    removeCompareColumn(b, 0);
    expect(b.rows[0]!.cells.map((c) => c.text)).toEqual(["second", "", ""]);
  });
});

describe("what a save would drop", () => {
  it("links", () => {
    expect(linkProblem({ label: "", url: "" })).toBeNull();
    expect(linkProblem({ label: "City", url: "https://example.com" })).toBeNull();
    expect(linkProblem({ label: "", url: "/x" })).toMatch(/label/);
    expect(linkProblem({ label: "x", url: "" })).toMatch(/address/);
    expect(linkProblem({ label: "x", url: "javascript:alert(1)" })).toMatch(/https/);
  });

  it("vote email", () => {
    expect(voteEmailProblem("board@example.com")).toBeNull();
    expect(voteEmailProblem("a@example.com,b@example.com")).toBeTruthy();
    expect(voteEmailProblem("")).toBeTruthy();
  });

  it("names the section with an untitled option or a bad vote", () => {
    const b = makeWrittenBlock("option_cards", "o") as PageOptionCardsBlock;
    b.title = "Paint";
    b.options = [{ ...newOption(), chips: ["Blue"] }];
    expect(pageSaveProblem([b])).toEqual({ id: "o", message: "Paint: Option 1 needs a title." });
    b.options[0]!.title = "Blue";
    b.vote = { email: "no", subject: "", deadline: null, closed: false, note: "" };
    expect(pageSaveProblem([b])?.message).toMatch(/email/);
  });
});

describe("small helpers", () => {
  it("moves an item, never out of range", () => {
    const list = ["a", "b"];
    moveItem(list, 0, -1);
    moveItem(list, 1, 1);
    expect(list).toEqual(["a", "b"]);
    moveItem(list, 0, 1);
    expect(list).toEqual(["b", "a"]);
  });

  it("a deadline keeps its instant through the field", () => {
    const iso = "2026-09-29T03:59:00.000Z";
    expect(deadlineFromInput(deadlineToInput(iso))).toBe(iso);
    expect(deadlineToInput(null)).toBe("");
    expect(deadlineFromInput("")).toBeNull();
  });
});
