/**
 * Editing a decision (docs/spec-decisions.md, "Rich options" › Editing):
 * the option list and its limits, the draft fields a ballot refuses or
 * forces, what an open decision still lets change, and that a deadline only
 * ever moves later.
 */
import { describe, expect, it } from "vitest";
import { decisionPatch, deadlineMove, draftFields, normalizeOptions, optionChanged, optionsLocked, optionsMirror } from "#core/shared/decisions/editing";

const NOW = new Date("2026-12-05T12:00:00Z");
const opt = (label: string, extra: Record<string, unknown> = {}) => ({ label, ...extra });

describe("normalizeOptions", () => {
  it("keeps sent keys, gives new options the next free key, and numbers them in order", () => {
    const r = normalizeOptions([opt("A", { key: "o2" }), opt("B"), opt("C", { id: "legacy" }), opt("D")]);
    expect(r.ok && r.value.map((o) => [o.key, o.sort])).toEqual([
      ["o2", 1],
      ["o1", 2],
      ["legacy", 3],
      ["o3", 4],
    ]);
  });

  it("cleans the rich fields: trimmed text, deduplicated tags, a cost as a number", () => {
    const r = normalizeOptions([
      opt(" Sage ", { summary: "  Soft ", tags: ["Low VOC", " Low VOC", "", "Matte"], cost: "$1,200.505", cost_note: " per floor " }),
      opt("Slate", { summary: "", cost: "" }),
    ]);
    expect(r.ok && r.value).toEqual([
      { key: "o1", sort: 1, label: "Sage", summary: "Soft", tags: ["Low VOC", "Matte"], cost: 1200.51, cost_note: "per floor" },
      { key: "o2", sort: 2, label: "Slate", summary: null, tags: [], cost: null, cost_note: null },
    ]);
  });

  it("refuses fewer than 2 or more than 12 options, a blank label, a duplicate or bad key, and every limit", () => {
    const reason = (raw: unknown) => {
      const r = normalizeOptions(raw);
      return r.ok ? null : r.reason;
    };
    expect(reason("nope")).toBe("options");
    expect(reason([opt("A")])).toBe("options");
    expect(reason(Array.from({ length: 13 }, (_, i) => opt(`O${i}`)))).toBe("options");
    expect(reason([opt("A"), opt("  ")])).toBe("option_label");
    expect(reason([opt("A"), opt("x".repeat(201))])).toBe("option_label");
    expect(reason([opt("A", { key: "k" }), opt("B", { key: "k" })])).toBe("option_key");
    expect(reason([opt("A", { key: "has space" }), opt("B")])).toBe("option_key");
    expect(reason([opt("A", { summary: "x".repeat(501) }), opt("B")])).toBe("option_summary");
    expect(reason([opt("A", { tags: ["1", "2", "3", "4", "5", "6", "7"] }), opt("B")])).toBe("option_tags");
    expect(reason([opt("A", { tags: ["x".repeat(41)] }), opt("B")])).toBe("option_tags");
    expect(reason([opt("A", { tags: "one" }), opt("B")])).toBe("option_tags");
    expect(reason([opt("A", { cost: -1 }), opt("B")])).toBe("option_cost");
    expect(reason([opt("A", { cost: "lots" }), opt("B")])).toBe("option_cost");
    expect(reason([opt("A", { cost_note: "x".repeat(121) }), opt("B")])).toBe("option_cost_note");
    expect(reason(Array.from({ length: 12 }, (_, i) => opt(`O${i}`)))).toBeNull();
  });

  it("mirrors keys and labels for the JSON column, and sees what changed", () => {
    const r = normalizeOptions([opt("A", { key: "a" }), opt("B", { key: "b" })]);
    if (!r.ok) throw new Error(r.sentence);
    expect(optionsMirror(r.value)).toEqual([{ id: "a", label: "A" }, { id: "b", label: "B" }]);
    const row = { label: "A", summary: null, tags: [], cost: null, cost_note: null, sort: 1 };
    expect(optionChanged(row, r.value[0]!)).toBe(false);
    expect(optionChanged({ ...row, sort: 2 }, r.value[0]!)).toBe(true);
    expect(optionChanged({ ...row, cost: "0.00" }, r.value[0]!)).toBe(true);
  });
});

describe("draftFields", () => {
  it("gives every field its default on create", () => {
    const r = draftFields({ title: " Paint? " }, "poll", "create");
    expect(r.ok && r.value).toEqual({
      title: "Paint?",
      description: null,
      body: null,
      allow_multiple: false,
      is_anonymous: false,
      closes_at: null,
      target_audience: "all",
      results_visibility: "after_vote",
      quorum_percent: null,
      threshold_percent: null,
      threshold_base: "votes_cast",
    });
  });

  it("a ballot is owners and after close, refuses multiple choice, and keeps its rules", () => {
    const r = draftFields(
      { title: "Lobby", target_audience: "tenants", results_visibility: "after_vote", quorum_percent: "50", threshold_percent: 66.666, threshold_base: "eligible" },
      "ballot",
      "create"
    );
    expect(r.ok && r.value).toMatchObject({ target_audience: "owners", results_visibility: "after_close", quorum_percent: 50, threshold_percent: 66.67, threshold_base: "eligible" });
    const multi = draftFields({ title: "Lobby", allow_multiple: true }, "ballot", "create");
    expect(!multi.ok && multi.reason).toBe("multiple");
  });

  it("a poll's rules are cleared, not refused", () => {
    const r = draftFields({ title: "Paint", quorum_percent: 50, threshold_percent: 60 }, "poll", "create");
    expect(r.ok && r.value).toMatchObject({ quorum_percent: null, threshold_percent: null });
  });

  it("refuses a missing or long title, a bad audience, visibility, rules out of range, a bad deadline, and a cover", () => {
    const reason = (body: Record<string, unknown>, mode: "create" | "patch" = "create") => {
      const r = draftFields({ title: "T", ...body }, "ballot", mode);
      return r.ok ? null : r.reason;
    };
    expect(reason({ title: " " })).toBe("title");
    expect(reason({ title: "x".repeat(201) })).toBe("title");
    expect(reason({ target_audience: "everyone" })).toBe("audience");
    expect(reason({ results_visibility: "never" })).toBe("results_visibility");
    expect(reason({ quorum_percent: 101 })).toBe("quorum");
    expect(reason({ threshold_percent: 49 })).toBe("threshold");
    expect(reason({ threshold_base: "units" })).toBe("threshold_base");
    expect(reason({ closes_at: "soon" })).toBe("closes_at");
    expect(reason({ cover_image: null }, "patch")).toBe("cover_image");
    expect(reason({ description: "x".repeat(501) })).toBe("description");
  });

  it("a patch carries only what was sent, and sanitizes the body", () => {
    const r = draftFields({ body: '<p onclick="x()">Hi<script>alert(1)</script></p>' }, "poll", "patch");
    expect(r.ok && r.value).toEqual({ body: "<p>Hi</p>" });
  });
});

describe("deadlineMove", () => {
  const prev = "2026-12-10T17:00:00.000Z";
  it("moves only later, and only to a time still ahead", () => {
    expect(deadlineMove(prev, "2026-12-17T17:00:00.000Z", NOW)).toEqual({ ok: true, value: { from: prev, to: "2026-12-17T17:00:00.000Z" } });
    expect(deadlineMove(prev, prev, NOW)).toEqual({ ok: true, value: null });
    expect(deadlineMove(prev, "2026-12-09T17:00:00.000Z", NOW)).toMatchObject({ ok: false, reason: "deadline_earlier" });
    expect(deadlineMove("2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z", NOW)).toMatchObject({ ok: false, reason: "deadline_passed" });
  });

  it("a deadline is never removed, and none is added to an open decision that had none", () => {
    expect(deadlineMove(prev, null, NOW)).toMatchObject({ ok: false, reason: "deadline_earlier" });
    expect(deadlineMove(null, "2026-12-17T17:00:00Z", NOW)).toMatchObject({ ok: false, reason: "deadline_earlier" });
    expect(deadlineMove(null, null, NOW)).toEqual({ ok: true, value: null });
  });
});

describe("decisionPatch", () => {
  const open = { kind: "ballot" as const, status: "open", closes_at: "2026-12-10T17:00:00.000Z" };

  it("a draft takes the draft fields; nobody changes the kind", () => {
    const r = decisionPatch({ kind: "poll", status: "draft", closes_at: null }, { title: "New", orgId: "o" }, NOW);
    expect(r.ok && r.value).toEqual({ patch: { title: "New" }, extended: null });
    expect(decisionPatch({ kind: "poll", status: "draft", closes_at: null }, { kind: "ballot" }, NOW)).toMatchObject({ ok: false, reason: "kind", status: 400 });
  });

  it("an open decision takes the body, the summary and a later deadline", () => {
    const r = decisionPatch(open, { orgId: "o", body: "<p>More</p>", description: "Short", closes_at: "2026-12-17T17:00:00Z" }, NOW);
    expect(r.ok && r.value).toEqual({
      patch: { body: "<p>More</p>", description: "Short", closes_at: "2026-12-17T17:00:00.000Z" },
      extended: { from: "2026-12-10T17:00:00.000Z", to: "2026-12-17T17:00:00.000Z" },
    });
  });

  it("an open decision refuses anything else by name, and an earlier deadline", () => {
    expect(decisionPatch(open, { title: "New", quorum_percent: 10 }, NOW)).toMatchObject({ ok: false, reason: "locked", status: 409 });
    expect(decisionPatch(open, { closes_at: "2026-12-09T17:00:00Z" }, NOW)).toMatchObject({ ok: false, reason: "deadline_earlier", status: 409 });
  });

  it("a closed decision refuses everything", () => {
    expect(decisionPatch({ ...open, status: "closed" }, { description: "x" }, NOW)).toMatchObject({ ok: false, reason: "closed", status: 409 });
  });
});

describe("optionsLocked", () => {
  it("only a draft's options change", () => {
    expect(optionsLocked({ status: "draft" })).toBeNull();
    expect(optionsLocked({ status: "open" })).toMatchObject({ reason: "locked" });
    expect(optionsLocked({ status: "closed" })).toMatchObject({ reason: "locked" });
  });
});
