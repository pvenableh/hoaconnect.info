import { describe, expect, it } from "vitest";
import { replyBlocks, replyInline } from "#core/shared/ai/reply-format";

describe("replyInline", () => {
  it("reads bold, italics and citations, and leaves the rest as text", () => {
    expect(replyInline("The **reserve fund** holds *about* $180k [Bylaws §4.2].")).toEqual([
      { type: "text", value: "The " },
      { type: "bold", value: "reserve fund" },
      { type: "text", value: " holds " },
      { type: "em", value: "about" },
      { type: "text", value: " $180k " },
      { type: "cite", value: "Bylaws §4.2" },
      { type: "text", value: "." },
    ]);
  });

  it("leaves an unclosed or stray asterisk alone (a reply still streaming, or 2 * 3)", () => {
    expect(replyInline("Half **done")).toEqual([{ type: "text", value: "Half **done" }]);
    expect(replyInline("2 * 3 = 6")).toEqual([{ type: "text", value: "2 * 3 = 6" }]);
    expect(replyInline("snake_case_name")).toEqual([{ type: "text", value: "snake_case_name" }]);
  });

  it("never treats a bracket with no letter as a citation", () => {
    expect(replyInline("Units [12] and [3]")).toEqual([{ type: "text", value: "Units [12] and [3]" }]);
  });

  it("keeps markup-looking text as text (it is never HTML)", () => {
    expect(replyInline("<b>hi</b>")).toEqual([{ type: "text", value: "<b>hi</b>" }]);
  });
});

describe("replyBlocks", () => {
  it("groups a run of bullets into one list, and paragraphs around it", () => {
    const blocks = replyBlocks("Three things need you:\n- **Payouts** are not set up\n- 7 open requests\n* One vote\n\nThat's all.");
    expect(blocks.map((b) => b.type)).toEqual(["p", "ul", "p"]);
    const list = blocks[1] as { type: "ul"; items: unknown[][] };
    expect(list.items).toHaveLength(3);
    expect(list.items[0]).toEqual([
      { type: "bold", value: "Payouts" },
      { type: "text", value: " are not set up" },
    ]);
  });

  it("reads numbered lists with their start", () => {
    const blocks = replyBlocks("3. Third\n4) Fourth");
    expect(blocks).toEqual([
      { type: "ol", start: 3, items: [[{ type: "text", value: "Third" }], [{ type: "text", value: "Fourth" }]] },
    ]);
  });

  it("turns a heading into a bold line", () => {
    expect(replyBlocks("## Reserve fund\nIt holds $180k.")).toEqual([
      { type: "p", parts: [{ type: "bold", value: "Reserve fund" }] },
      { type: "p", parts: [{ type: "text", value: "It holds $180k." }] },
    ]);
  });

  it("keeps a paragraph's own line breaks", () => {
    expect(replyBlocks("Line one\nLine two")).toEqual([{ type: "p", parts: [{ type: "text", value: "Line one\nLine two" }] }]);
  });

  it("gives nothing for an empty reply", () => {
    expect(replyBlocks("")).toEqual([]);
    expect(replyBlocks("\n\n")).toEqual([]);
  });
});
