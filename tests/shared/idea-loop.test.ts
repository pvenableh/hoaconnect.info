/**
 * The pure half of the loop (core/shared/ideas/loop.ts): what a draft
 * decision and a project take from an idea, and who sees the idea a decision
 * or a project came from.
 */
import { describe, expect, it } from "vitest";
import { ideaBodyHtml, ideaDecisionDraft, ideaProjectDraft, linkedIdeaOut } from "#core/shared/ideas/loop";
import { MAX_DESCRIPTION_LENGTH, MAX_TITLE_LENGTH } from "#core/shared/decisions/editing";

describe("ideaBodyHtml", () => {
  it("escapes everything and makes paragraphs and line breaks", () => {
    expect(ideaBodyHtml(`<script>alert("x")</script> & 'y'`)).toBe("<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;</p>");
    expect(ideaBodyHtml("one\r\ntwo\n\n\n  three  \n")).toBe("<p>one<br>two</p><p>three</p>");
    expect(ideaBodyHtml("   ")).toBe("");
    expect(ideaBodyHtml(null)).toBe("");
  });
});

describe("ideaDecisionDraft", () => {
  it("title, the first non-empty line as the summary, else the title", () => {
    expect(ideaDecisionDraft({ title: " Bike racks ", body: "\n\n  By the gate.\nMore." })).toEqual({
      title: "Bike racks",
      description: "By the gate.",
      body: "<p>By the gate.<br>More.</p>",
    });
    expect(ideaDecisionDraft({ title: "Bike racks", body: "" }).description).toBe("Bike racks");
  });

  it("clips to the decision's limits", () => {
    const d = ideaDecisionDraft({ title: "t".repeat(300), body: "word ".repeat(400) });
    expect(d.title.length).toBeLessThanOrEqual(MAX_TITLE_LENGTH);
    expect(d.description.length).toBeLessThanOrEqual(MAX_DESCRIPTION_LENGTH);
    expect(d.description.endsWith("…")).toBe(true);
  });
});

describe("ideaProjectDraft", () => {
  it("planning, shown to members, the body as its description", () => {
    expect(ideaProjectDraft({ title: "Garden", body: " Raised beds. " })).toEqual({ title: "Garden", description: "Raised beds.", status: "planning", member_visible: true });
    expect(ideaProjectDraft({ title: "Garden", body: "" }).description).toBeNull();
  });
});

describe("linkedIdeaOut", () => {
  const rows = [
    { id: "late", title: "Later", is_hidden: false, user_created: "u1", date_created: "2026-11-02" },
    { id: "hid", title: "Hidden", is_hidden: true, user_created: "u2", date_created: "2026-11-01" },
  ];
  it("the oldest the caller may see; a hidden one only for runners and its author; never the author", () => {
    expect(linkedIdeaOut(rows, { runs: false, userId: "u9" })).toEqual({ id: "late", title: "Later" });
    expect(linkedIdeaOut(rows, { runs: false, userId: "u2" })).toEqual({ id: "hid", title: "Hidden" });
    expect(linkedIdeaOut(rows, { runs: true, userId: null })).toEqual({ id: "hid", title: "Hidden" });
    expect(linkedIdeaOut([rows[1]!], { runs: false, userId: null })).toBeNull();
    expect(linkedIdeaOut(undefined, { runs: true, userId: "u1" })).toBeNull();
  });
});
