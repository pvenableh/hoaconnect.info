import { describe, it, expect } from "vitest";
import { pasteToBlocks, pasteFitsReason, pasteSummary, headingOf, parseHtml } from "#core/shared/meetings/paper/paste";
import { paperRows } from "#core/shared/meetings/paper/numbering";
import type { PaperBlock } from "#core/shared/meetings/paper/blocks";

let n = 0;
const run = (input: { html?: string; text?: string }) => pasteToBlocks(input, { newId: () => `t${++n}` });
/** Blocks as readable lines: "# Section", "1 Item" indented by depth, "¶ Paragraph", "▭ kind". */
const shape = (blocks: PaperBlock[]) =>
  blocks.flatMap((b) => {
    if (b.type === "item") return paperRows([b]).map((r) => `${"  ".repeat(r.depth)}- ${r.block.type === "item" ? r.block.text : ""}`);
    if (b.type === "section") return [`# ${b.title}`];
    if (b.type === "paragraph") return [`¶ ${b.text.replace(/\n/g, "⏎")}`];
    return [`▭ ${b.kind}${b.kind === "note" ? `: ${b.text}` : ` ×${b.rows.length}`}`];
  });

describe("plain text", () => {
  it("splits on blank lines into paragraphs and keeps line breaks inside one", () => {
    const r = run({ text: "First para\nsecond line\n\nSecond para" });
    expect(shape(r.blocks)).toEqual(["¶ First para⏎second line", "¶ Second para"]);
    expect(r.error).toBeNull();
    expect(r.count).toBe(2);
  });
  it("reads headings: capitals and a trailing colon, but not a sentence", () => {
    const r = run({ text: "OLD BUSINESS\n\nFinancial report:\n\nThe board met at seven." });
    expect(shape(r.blocks)).toEqual(["# OLD BUSINESS", "# Financial report", "¶ The board met at seven."]);
  });
  it("turns numbered, lettered and bulleted lines into items, nesting by mark and by indent", () => {
    const r = run({ text: "1. Call to order\n2. Reserves\n   a. Study findings\n   b. Funding\n      - roof\n3. Adjournment" });
    expect(shape(r.blocks)).toEqual(["- Call to order", "- Reserves", "  - Study findings", "  - Funding", "    - roof", "- Adjournment"]);
  });
  it("nests by the kind of mark when nothing is indented", () => {
    const r = run({ text: "1. One\na. Sub\nb. Sub two\n2. Two\n- bullet" });
    expect(shape(r.blocks)).toEqual(["- One", "  - Sub", "  - Sub two", "- Two", "  - bullet"]);
  });
  it("folds an indented wrapped line into its item", () => {
    const r = run({ text: "- A long point that\n    carries on\n- Next" });
    expect(shape(r.blocks)).toEqual(["- A long point that carries on", "- Next"]);
  });
  it("brings lists deeper than three levels up to three and says so", () => {
    const r = run({ text: "- a\n  - b\n    - c\n      - d" });
    expect(shape(r.blocks)).toEqual(["- a", "  - b", "    - c", "    - d"]);
    expect(r.notes.join(" ")).toMatch(/3 levels/);
  });
  it("leaves empty input as no blocks", () => {
    expect(run({ text: "  \n " }).blocks).toEqual([]);
  });
});

describe("HTML from Word", () => {
  const word = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><style>p.MsoNormal{margin:0}</style>
<!--[if gte mso 9]><xml><w:WordDocument>x</w:WordDocument></xml><![endif]--></head><body lang=EN-US>
<!--StartFragment-->
<h1 style='mso-line-height-rule:exactly'><span style='font-size:16.0pt'>Board of Directors Minutes</span></h1>
<p class=MsoNormal>The meeting was called to order at 7:02&nbsp;PM by President Lee.<o:p></o:p></p>
<p class=MsoListParagraphCxSpFirst style='text-indent:-.25in;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>1.<span>&nbsp;&nbsp;&nbsp; </span></span><![endif]>Approval of the November minutes<o:p></o:p></p>
<p class=MsoListParagraphCxSpMiddle style='margin-left:.75in;text-indent:-.25in;mso-list:l0 level2 lfo1'><![if !supportLists]><span style='font-family:"Courier New"'>o<span>&nbsp;&nbsp; </span></span><![endif]>Corrected the spelling of Park<o:p></o:p></p>
<p class=MsoListParagraphCxSpMiddle style='margin-left:.75in;text-indent:-.25in;mso-list:l0 level2 lfo1'><![if !supportLists]><span style='font-family:Symbol'>·<span>&nbsp;&nbsp; </span></span><![endif]>Added the attendance sheet<o:p></o:p></p>
<p class=MsoListParagraphCxSpLast style='text-indent:-.25in;mso-list:l0 level1 lfo1'><![if !supportLists]>2.<span>&nbsp;</span><![endif]>Reserve study<o:p></o:p></p>
<p class=MsoNormal><b>Financial Report</b></p>
<p class=MsoNormal>Treasurer Park reported a balance of $212,400.</p>
<table class=MsoTableGrid border=1><tr><td><p class=MsoNormal>Reserve balance</p></td><td><p class=MsoNormal>$212,400</p></td></tr><tr><td>Operating</td><td>$41,950</td></tr></table>
<!--EndFragment--></body></html>`;
  it("reads headings, Mso list paragraphs with their levels, bold lines and a two-column table", () => {
    const r = run({ html: word, text: "ignored" });
    expect(r.from).toBe("html");
    expect(shape(r.blocks)).toEqual([
      "# Board of Directors Minutes",
      "¶ The meeting was called to order at 7:02 PM by President Lee.",
      "- Approval of the November minutes",
      "  - Corrected the spelling of Park",
      "  - Added the attendance sheet",
      "- Reserve study",
      "# Financial Report",
      "¶ Treasurer Park reported a balance of $212,400.",
      "▭ figures ×2",
    ]);
    expect(r.flagged).toBe(0);
  });
  it("drops scripts, styles, handlers, links and images, and never keeps markup", () => {
    const r = run({ html: `<p onclick="alert(1)">Hello <a href="javascript:alert(1)">there</a><img src=x onerror=alert(2)></p><script>alert(3)</script><style>p{}</style><p>&lt;b&gt;not bold&lt;/b&gt;</p>` });
    expect(shape(r.blocks)).toEqual(["¶ Hello there", "¶ <b>not bold</b>"]);
    expect(JSON.stringify(r.blocks)).not.toMatch(/alert|onclick|javascript/);
  });
});

describe("HTML from Google Docs", () => {
  it("nests lists whose inner ul sits beside the li, reads headings and a wrapping b", () => {
    const html = `<meta charset='utf-8'><meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1234">
<h2 dir="ltr"><span style="font-size:17pt;font-weight:400;">Old business</span></h2>
<ul style="margin-top:0;"><li dir="ltr" aria-level="1"><p dir="ltr" role="presentation"><span style="font-weight:700;">Roof repair</span></p></li>
<ul><li dir="ltr" aria-level="2"><p dir="ltr"><span>Two bids received</span></p></li><li dir="ltr" aria-level="2"><p dir="ltr"><span>Third bid due Friday</span></p></li></ul>
<li dir="ltr" aria-level="1"><p dir="ltr"><span>Paving</span></p></li></ul>
<p dir="ltr"><span style="font-weight:400;">Discussion followed on the schedule.</span></p></b>`;
    const r = run({ html });
    expect(shape(r.blocks)).toEqual(["# Old business", "- Roof repair", "  - Two bids received", "  - Third bid due Friday", "- Paving", "¶ Discussion followed on the schedule."]);
  });
  it("does not make a heading of a paragraph only because Google wraps it in a b", () => {
    const r = run({ html: `<b style="font-weight:normal" id="docs-internal-guid-9"><p><span>Plain sentence here.</span></p></b>` });
    expect(shape(r.blocks)).toEqual(["¶ Plain sentence here."]);
  });
});

describe("HTML from an email client", () => {
  it("takes divs as lines, ignores blank divs, and reads typed numbering", () => {
    const html = `<div dir="ltr"><div>Hi all, notes from Tuesday:</div><div><br></div><div>1. Budget approved</div><div>2. Lot repaving tabled</div><div><br></div><div>Thanks,<br>Dana</div></div>`;
    const r = run({ html });
    expect(shape(r.blocks)).toEqual(["# Hi all, notes from Tuesday", "- Budget approved", "- Lot repaving tabled", "¶ Thanks,⏎Dana"]);
  });
  it("unwraps a layout table and turns a data table with other than two columns into flagged notes", () => {
    const html = `<table><tr><td><p>Intro line.</p><table><tr><th>Unit</th><th>Owner</th><th>Balance</th></tr><tr><td>1A</td><td>Lee</td><td>$100</td></tr><tr><td>2B</td><td>Park</td><td>$0</td></tr></table></td></tr></table>`;
    const r = run({ html });
    expect(shape(r.blocks)).toEqual(["¶ Intro line.", "▭ note: Unit: 1A; Owner: Lee; Balance: $100", "▭ note: Unit: 2B; Owner: Park; Balance: $0"]);
    expect(r.flagged).toBe(2);
    expect(r.notes.join(" ")).toMatch(/2 table rows/);
  });
  it("uses the plain text when the html has no structure, keeping its blank lines", () => {
    const r = run({ html: `<div><span>one</span></div>`, text: "one\n\ntwo" });
    expect(r.from).toBe("text");
    expect(shape(r.blocks)).toEqual(["¶ one", "¶ two"]);
  });
});

describe("limits", () => {
  it("says which limit a long item, paragraph or table broke", () => {
    expect(run({ text: `- ${"x".repeat(501)}` }).error).toMatch(/item is over 500 characters/i);
    expect(run({ text: "y".repeat(20001) }).error).toMatch(/paragraph is over 20,000/i);
    const rows = Array.from({ length: 51 }, (_, i) => `<tr><td>a${i}</td><td>b</td></tr>`).join("");
    expect(run({ html: `<table>${rows}</table>` }).error).toMatch(/at most 50 rows/);
    const many = Array.from({ length: 401 }, (_, i) => `para ${i}`).join("\n\n");
    expect(run({ text: many }).error).toMatch(/at most 400 blocks/);
  });
  it("checks a paste against the paper it joins", () => {
    const have = Array.from({ length: 390 }, (_, i) => ({ id: `p${i}`, type: "paragraph" as const, text: "x" }));
    const add = run({ text: Array.from({ length: 11 }, (_, i) => `p ${i}`).join("\n\n") }).blocks;
    expect(pasteFitsReason(have, add)).toMatch(/390 and the paste adds 11/);
    expect(pasteFitsReason(have.slice(0, 5), add)).toBeNull();
  });
});

describe("helpers", () => {
  it("summarises counts", () => {
    const r = run({ text: "HEADING\n\n- a\n- b\n\nText" });
    expect(pasteSummary(r.counts)).toBe("1 section · 2 items · 1 paragraph");
    expect(r.count).toBe(4);
  });
  it("headingOf", () => {
    expect(headingOf("New Business:")).toBe("New Business");
    expect(headingOf("ADJOURNMENT")).toBe("ADJOURNMENT");
    expect(headingOf("Call to order", true)).toBe("Call to order");
    expect(headingOf("Call to order")).toBeNull();
    expect(headingOf("A line that ends in a period.", true)).toBeNull();
    expect(headingOf("OK")).toBeNull();
  });
  it("parseHtml tolerates broken markup", () => {
    const root = parseHtml("<p>one<p>two<ul><li>a<li>b</ul><b>unclosed");
    expect(JSON.stringify(root)).toContain("unclosed");
  });
});
