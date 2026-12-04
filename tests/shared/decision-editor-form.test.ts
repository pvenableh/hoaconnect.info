/**
 * The decision editor's form (core/shared/decisions/editor-form.ts): a
 * decision as the fields the page edits, and back as create, PATCH and PUT
 * options take them.
 */
import { describe, expect, it } from "vitest";
import {
  blankOption,
  draftProblem,
  editorSnapshot,
  fieldsPayload,
  formFromDecision,
  openPayload,
  optionsFromDecision,
  optionsPayload,
} from "#core/shared/decisions/editor-form";

const img = { id: "f1", type: "image/png", title: null, filename: "a.png", width: 1, height: 1, sort: 1, url: "/api/directus/assets/f1" };
const decision = {
  kind: "ballot",
  title: "Elevator interiors",
  description: "Pick one",
  body: "<p>Why</p>",
  closes_at: "2026-12-10T22:30:00.000Z",
  target_audience: "owners",
  allow_multiple: false,
  is_anonymous: false,
  results_visibility: "after_close",
  quorum_percent: 50,
  threshold_percent: null,
  threshold_base: "votes_cast",
  options: [
    { id: "o1", key: "o1", label: "Hotel Chic", summary: null, tags: ["Dark", "Wood"], cost: 12500, cost_note: "total", images: [img], attachments: [] },
    { id: "o2", key: "o2", label: "Classic", summary: "Light", tags: [], cost: null, cost_note: null, images: [], attachments: [] },
  ],
} as any;

describe("from a decision and back", () => {
  it("fills the form and the option rows, keeping each option's key and files", () => {
    const form = formFromDecision(decision);
    expect(form).toMatchObject({ kind: "ballot", quorum: "50", threshold: "", results_visibility: "after_close" });
    const options = optionsFromDecision(decision);
    expect(options[0]).toMatchObject({ key: "o1", tags: "Dark, Wood", cost: "12500", images: [img] });
    expect(optionsPayload(options)).toEqual([
      { key: "o1", label: "Hotel Chic", summary: null, tags: ["Dark", "Wood"], cost: "12500", cost_note: "total" },
      { key: "o2", label: "Classic", summary: "Light", tags: [], cost: null, cost_note: null },
    ]);
  });

  it("starts a new decision with two blank options", () => {
    const options = optionsFromDecision(null);
    expect(options).toHaveLength(2);
    expect(options[0]!.key).toBeNull();
    expect(options[0]!.uid).not.toBe(options[1]!.uid);
    expect(optionsPayload([{ ...blankOption(), label: " New " }])).toEqual([{ label: "New", summary: null, tags: [], cost: null, cost_note: null }]);
  });

  it("forces a ballot's audience, results and single choice, and clears a poll's rules", () => {
    const ballot = fieldsPayload({ ...formFromDecision(decision), target_audience: "all", allow_multiple: true, results_visibility: "after_vote" });
    expect(ballot).toMatchObject({ target_audience: "owners", allow_multiple: false, results_visibility: "after_close", quorum_percent: "50" });
    const poll = fieldsPayload({ ...formFromDecision(decision), kind: "poll", target_audience: "tenants" });
    expect(poll).toMatchObject({ target_audience: "tenants", quorum_percent: null, threshold_percent: null });
  });

  it("sends an empty write-up as nothing", () => {
    expect(fieldsPayload({ ...formFromDecision(null), body: "<p></p>" }).body).toBe("");
  });
});

describe("an open decision's PATCH", () => {
  it("sends only the summary, write-up and deadline, and only what changed", () => {
    const saved = formFromDecision(decision);
    expect(openPayload(saved, saved)).toEqual({});
    const later = { ...saved, closes: "2026-12-20T17:30", title: "ignored", description: "New summary" };
    const sent = openPayload(later, saved);
    expect(Object.keys(sent).sort()).toEqual(["closes_at", "description"]);
    expect(sent.description).toBe("New summary");
  });
});

describe("dirty and ready", () => {
  it("changes the snapshot with any saved field, not with files", () => {
    const form = formFromDecision(decision);
    const options = optionsFromDecision(decision);
    const before = editorSnapshot(form, options);
    expect(editorSnapshot(form, options.map((o) => ({ ...o, images: [] })))).toBe(before);
    expect(editorSnapshot({ ...form, title: "Other" }, options)).not.toBe(before);
    expect(editorSnapshot(form, [...options].reverse())).not.toBe(before);
  });

  it("says why a draft cannot be saved", () => {
    const form = formFromDecision(null);
    expect(draftProblem(form, optionsFromDecision(null))).toBe("Write the question first.");
    expect(draftProblem({ ...form, title: "Q" }, [{ ...blankOption(), label: "A" }, blankOption()])).toBe("Option 2 needs a label.");
    expect(draftProblem({ ...form, title: "Q" }, [{ ...blankOption(), label: "A" }, { ...blankOption(), label: "B" }])).toBeNull();
  });
});
