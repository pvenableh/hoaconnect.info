import { describe, it, expect } from "vitest";
import { normalizeBlocks, PaperLimitError, PAPER_LIMITS, paperIsEmpty, plannedMinutes, type PaperBlock } from "#core/shared/meetings/paper/blocks";
import { letterLabel, paperRows, labelOf } from "#core/shared/meetings/paper/numbering";
import { paperToPlainText, MIRROR_MAX } from "#core/shared/meetings/paper/plain-text";
import { gatherDecisions, resultText } from "#core/shared/meetings/paper/decisions";
import { textToBlocks, standardAgendaBlocks, STANDARD_AGENDA_LINES } from "#core/shared/meetings/paper/from-text";

const seq = () => {
  let n = 0;
  return () => `g${++n}`;
};
const norm = (raw: unknown) => normalizeBlocks(raw, { newId: seq() });
const item = (text: string, children: unknown[] = [], extra: Record<string, unknown> = {}) => ({ type: "item", text, children, ...extra });

describe("normalizeBlocks", () => {
  it("is empty for anything that is not an array, and drops unknown block types", () => {
    expect(norm(null)).toEqual([]);
    expect(norm({ type: "item" })).toEqual([]);
    expect(norm([{ type: "script", text: "x" }, "x", 4, { type: "paragraph", text: "ok" }])).toHaveLength(1);
  });

  it("strips unknown fields at every level", () => {
    const [i, c] = norm([
      { ...item("A", [{ ...item("a"), html: "<b>", onclick: "x" }]), html: "<b>x</b>", bogus: 1 },
      { type: "callout", kind: "figures", evil: 1, rows: [{ label: "L", value: "V", extra: 1 }] },
    ]) as any[];
    expect(Object.keys(i).sort()).toEqual(["children", "id", "text", "type"]);
    expect(Object.keys(i.children[0]).sort()).toEqual(["children", "id", "text", "type"]);
    expect(Object.keys(c).sort()).toEqual(["id", "kind", "rows", "type"]);
    expect(Object.keys(c.rows[0]).sort()).toEqual(["id", "label", "value"]);
  });

  it("gives every block and row a unique id, keeping good ones", () => {
    const out = norm([
      { type: "section", id: "keep", title: "S" },
      { type: "section", id: "keep", title: "dup" },
      { type: "section", id: "bad id!", title: "bad" },
      { type: "callout", kind: "actions", rows: [{ id: "keep" }, {}] },
    ]);
    const ids: string[] = [];
    const collect = (b: any) => {
      ids.push(b.id);
      (b.children ?? []).forEach(collect);
      (b.rows ?? []).forEach((r: any) => ids.push(r.id));
    };
    out.forEach(collect);
    expect(ids[0]).toBe("keep");
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((x) => /^[A-Za-z0-9_-]+$/.test(x))).toBe(true);
  });

  it("generates ids by default, stable once saved", () => {
    const first = normalizeBlocks([{ type: "paragraph", text: "x" }]);
    expect(first[0].id).toMatch(/^b_/);
    expect(normalizeBlocks(first)[0].id).toBe(first[0].id);
  });

  it("keeps optional item details only when set", () => {
    const [i] = norm([item("R", [], { presenter: " Dana K. ", minutes: "20", note: "Slides", html: 1 })]) as any[];
    expect(i).toMatchObject({ presenter: "Dana K.", minutes: 20, note: "Slides" });
    const [j] = norm([item("R", [], { presenter: " ", minutes: -3, note: "" })]) as any[];
    expect(j).not.toHaveProperty("presenter");
    expect(j).not.toHaveProperty("minutes");
    expect(j).not.toHaveProperty("note");
  });

  it("keeps an item's link to a meeting's minutes only when it is an id", () => {
    const [i, j, k] = norm([
      item("Review and approval of past minutes", [], { minutesMeeting: "3f2b8c1e-aaaa-4bbb-8ccc-123456789abc" }),
      item("x", [], { minutesMeeting: "https://evil.example/<b>" }),
      item("y", [], { minutesMeeting: 7 }),
    ]) as any[];
    expect(i.minutesMeeting).toBe("3f2b8c1e-aaaa-4bbb-8ccc-123456789abc");
    expect(j).not.toHaveProperty("minutesMeeting");
    expect(k).not.toHaveProperty("minutesMeeting");
  });

  it("folds line breaks in single-line text, keeps them in paragraphs", () => {
    const [i, p] = norm([item("a\nb"), { type: "paragraph", text: "one\r\ntwo" }]) as any[];
    expect(i.text).toBe("a b");
    expect(p.text).toBe("one\ntwo");
  });

  it("cleans a decision row's result and tally", () => {
    const [c] = norm([{ type: "callout", kind: "decisions", rows: [{ decision: "D", result: "approved" }, { decision: "E", result: "passed", tally: "4 to 1" }] }]) as any[];
    expect(c.rows[0].result).toBeNull();
    expect(c.rows[1]).toMatchObject({ result: "passed", tally: "4 to 1" });
  });

  it("drops a callout of an unknown kind", () => {
    expect(norm([{ type: "callout", kind: "poll", rows: [] }])).toEqual([]);
  });

  describe("limits", () => {
    it("allows three levels of nesting and refuses a fourth", () => {
      expect(() => norm([item("1", [item("a", [item("•")])])])).not.toThrow();
      expect(() => norm([item("1", [item("a", [item("•", [item("x")])])])])).toThrow(PaperLimitError);
    });
    it("allows 400 blocks, counting nested items, and refuses 401", () => {
      const many = (n: number) => Array.from({ length: n }, (_, i) => ({ type: "paragraph", text: String(i) }));
      expect(norm(many(PAPER_LIMITS.blocks))).toHaveLength(400);
      expect(() => norm(many(401))).toThrow(/400 blocks/);
      expect(() => norm([item("a", Array.from({ length: 400 }, () => item("c")))])).toThrow(PaperLimitError);
    });
    it("limits a paragraph to 20,000 characters", () => {
      expect(norm([{ type: "paragraph", text: "x".repeat(20000) }])).toHaveLength(1);
      expect(() => norm([{ type: "paragraph", text: "x".repeat(20001) }])).toThrow(/20,000/);
    });
    it("limits a callout to 50 rows", () => {
      const rows = (n: number) => Array.from({ length: n }, () => ({ label: "a", value: "b" }));
      expect(norm([{ type: "callout", kind: "figures", rows: rows(50) }])).toHaveLength(1);
      expect(() => norm([{ type: "callout", kind: "figures", rows: rows(51) }])).toThrow(/50 rows/);
    });
    it("limits an item's text and a note's length", () => {
      expect(() => norm([item("x".repeat(PAPER_LIMITS.itemText + 1))])).toThrow(PaperLimitError);
      expect(() => norm([{ type: "callout", kind: "note", text: "x".repeat(20001) }])).toThrow(PaperLimitError);
    });
  });
});

describe("paperIsEmpty and plannedMinutes", () => {
  it("is empty for no blocks or blank ones", () => {
    expect(paperIsEmpty([])).toBe(true);
    expect(paperIsEmpty(norm([{ type: "section", title: "" }, { type: "paragraph", text: "" }]))).toBe(true);
    expect(paperIsEmpty(norm([item("")]))).toBe(false);
  });
  it("adds allotted minutes across nesting", () => {
    expect(plannedMinutes(norm([item("a", [item("b", [], { minutes: 15 })], { minutes: 20 }), { type: "paragraph", text: "x" }, item("c", [], { minutes: 20 })]))).toBe(55);
  });
});

describe("numbering", () => {
  it("letters run past z", () => {
    expect([1, 2, 26, 27, 28, 52, 53].map(letterLabel)).toEqual(["a", "b", "z", "aa", "ab", "az", "ba"]);
  });
  it("numbers items 1, 2, a, b, bullet; sections, paragraphs and callouts take none; numbering runs on across sections", () => {
    const blocks = norm([
      item("one", [item("x"), item("y", [item("deep")])]),
      { type: "section", title: "Old business" },
      item("two"),
      { type: "paragraph", text: "p" },
      item("three"),
    ]);
    expect(paperRows(blocks).map((r) => [r.label, r.depth])).toEqual([
      ["1.", 0],
      ["a.", 1],
      ["b.", 1],
      ["•", 2],
      ["", 0],
      ["2.", 0],
      ["", 0],
      ["3.", 0],
    ]);
    expect(labelOf(blocks, blocks[2].id)).toBe("2.");
    expect(labelOf(blocks, "nope")).toBeUndefined();
  });
});

describe("plain-text mirror", () => {
  it("writes items numbered and nested with details, blocks apart by a blank line", () => {
    const text = paperToPlainText(
      norm([
        { type: "section", title: "Business" },
        item("Reserves presentation", [item("Study findings"), item("Funding", [item("Option A")])], { presenter: "Dana K.", minutes: 20, note: "Bring slides" }),
        item("Adjournment"),
        { type: "paragraph", text: "Line one\nLine two" },
      ])
    );
    expect(text).toBe(
      ["Business", "", "1. Reserves presentation (Dana K., 20 min)", "   Bring slides", "   a. Study findings", "   b. Funding", "      • Option A", "2. Adjournment", "", "Line one\nLine two"].join("\n")
    );
  });
  it("writes each callout kind as lines", () => {
    const text = paperToPlainText(
      norm([
        { type: "callout", kind: "decisions", title: "Decisions", rows: [{ decision: "Approve 2027 budget", movedBy: "Lee", seconded: "Park", result: "passed", tally: "4 to 1" }] },
        { type: "callout", kind: "actions", rows: [{ action: "Send notice", owner: "Ann", due: "Jan 20" }] },
        { type: "callout", kind: "figures", rows: [{ label: "Reserve balance", value: "$212,400" }] },
        { type: "callout", kind: "note", text: "Executive session held; no votes taken" },
      ])
    );
    expect(text).toBe(
      [
        "Decisions",
        "- Approve 2027 budget (moved by Lee, seconded by Park) — Passed · 4 to 1",
        "",
        "- Send notice (Ann) due Jan 20",
        "",
        "- Reserve balance: $212,400",
        "",
        "Executive session held; no votes taken",
      ].join("\n")
    );
  });
  it("is empty for an empty paper and stays under the meeting field's limit", () => {
    expect(paperToPlainText([])).toBe("");
    const big = norm(Array.from({ length: 300 }, (_, i) => ({ type: "paragraph", text: `${i} ${"word ".repeat(18)}`.trim() })));
    const text = paperToPlainText(big);
    expect(text.length).toBeLessThanOrEqual(MIRROR_MAX);
    expect(text.length).toBeGreaterThan(MIRROR_MAX - 400);
  });
});

describe("decisions at a glance", () => {
  const minutes = norm([
    { type: "section", title: "Old business" },
    { type: "callout", kind: "decisions", rows: [{ decision: "Approve minutes", movedBy: "Lee", seconded: "Park", result: "passed" }, { decision: "", movedBy: "", seconded: "" }] },
    { type: "paragraph", text: "Discussion" },
    { type: "section", title: "New business" },
    { type: "callout", kind: "actions", rows: [{ action: "not a decision" }] },
    { type: "callout", kind: "decisions", rows: [{ decision: "Reserve study", movedBy: "Ann", seconded: "Bob", result: "tabled", tally: "3 to 2" }] },
  ]);
  it("gathers every Decisions row in order, with its section, skipping blank rows and other callouts", () => {
    const d = gatherDecisions(minutes);
    expect(d.map((x) => [x.decision, x.section, x.result])).toEqual([
      ["Approve minutes", "Old business", "passed"],
      ["Reserve study", "New business", "tabled"],
    ]);
  });
  it("words a result, never colour alone", () => {
    const d = gatherDecisions(minutes);
    expect(resultText(d[0])).toBe("Passed");
    expect(resultText(d[1])).toBe("Tabled · 3 to 2");
    expect(resultText({ result: null })).toBe("");
  });
  it("is empty for an agenda", () => {
    expect(gatherDecisions(standardAgendaBlocks())).toEqual([]);
  });
});

describe("converting the old text fields", () => {
  it("turns the five-line sample agenda into five numbered items, and back into the same lines", () => {
    const old = STANDARD_AGENDA_LINES.join("\n");
    const blocks = textToBlocks("agenda", old, { newId: seq() });
    expect(blocks.map((b) => b.type)).toEqual(Array(5).fill("item"));
    expect(paperRows(blocks).map((r) => r.label)).toEqual(["1.", "2.", "3.", "4.", "5."]);
    expect(paperToPlainText(blocks)).toBe(["1. Call to order", "2. Review and approval of past minutes", "3. Election of officers", "4. Reserves presentation", "5. Adjournment"].join("\n"));
    expect(standardAgendaBlocks().map((b: PaperBlock) => (b as any).text)).toEqual([...STANDARD_AGENDA_LINES]);
  });
  it("strips old numbering and bullet marks, and blank lines", () => {
    const blocks = textToBlocks("agenda", "1. Call to order\n\n2) Budget\n- Adjourn\n• Other\nMotion 5 passes");
    expect(blocks.map((b: any) => b.text)).toEqual(["Call to order", "Budget", "Adjourn", "Other", "Motion 5 passes"]);
  });
  it("turns minutes into paragraphs, keeping line breaks inside one", () => {
    const blocks = textToBlocks("minutes", "Called to order at 7.\n\nPresent: Ann,\nBob\r\n\r\n\r\nAdjourned.");
    expect(blocks.map((b: any) => b.text)).toEqual(["Called to order at 7.", "Present: Ann,\nBob", "Adjourned."]);
    expect(blocks.every((b) => b.type === "paragraph")).toBe(true);
  });
  it("never keeps markup", () => {
    const blocks = textToBlocks("minutes", "<p>Hello <b>there</b> &amp; all</p><p>Second<br>line</p><script>x</script>");
    const all = blocks.map((b: any) => b.text).join("|");
    expect(all).not.toMatch(/<|>/);
    expect(all).toContain("Hello there & all");
  });
  it("is empty for empty text", () => {
    expect(textToBlocks("agenda", null)).toEqual([]);
    expect(textToBlocks("minutes", "  \n ")).toEqual([]);
  });
});
