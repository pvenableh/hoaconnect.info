/** The motion, the project draft and the decide rule (docs/spec-decision-track.md, slice 1). */
import { describe, expect, it } from "vitest";
import { approvalMotion, CHOSEN_BY, decisionProjectDraft } from "#core/shared/track/handoff";
import { checkDecide } from "#core/shared/track/approval";

describe("approvalMotion", () => {
  it("names the option, its cost and who chose it", () => {
    expect(approvalMotion({ kind: "ballot", position: 2, label: "Hotel Chic Dark", cost: "18400.00" })).toBe(
      "Approve Option 2, Hotel Chic Dark, at $18,400, as chosen by the owners"
    );
    expect(approvalMotion({ kind: "poll", position: 1, label: "Bench" })).toBe("Approve Option 1, Bench, as chosen by the members");
    const long = approvalMotion({ position: 1, label: "x".repeat(400) });
    expect(long.length).toBe(300);
    expect(long.endsWith("…, as chosen by the members")).toBe(true);
  });

  it("says who a poll was put to; a ballot is always the owners'", () => {
    const by = (kind: string, audience: string | null) => approvalMotion({ kind, audience, position: 1, label: "Bench" }).replace(/^.*as chosen /, "");
    expect(by("poll", "all")).toBe("by the members");
    expect(by("poll", "owners")).toBe("by the owners");
    expect(by("poll", "tenants")).toBe("by the tenants");
    expect(by("poll", "board_members")).toBe("by the board");
    expect(by("poll", null)).toBe("by the members");
    expect(by("ballot", "all")).toBe("by the owners");
  });

  it("a hand-picked option drops who chose it", () => {
    for (const audience of ["all", "owners", "tenants", "board_members"]) {
      expect(approvalMotion({ kind: "poll", audience, position: 2, label: "Bench", cost: 100 }).replace(CHOSEN_BY, "")).toBe("Approve Option 2, Bench, at $100");
    }
  });
});

describe("decisionProjectDraft", () => {
  const option = { label: "Hotel Chic Dark", summary: "Dark wood.", cost: "650.50", cost_note: "per unit" };

  it("takes the option's cost, and keeps the cost note in the description", () => {
    expect(decisionProjectDraft({ title: "Lobby", description: "Refresh the lobby.", optionCount: 3, option })).toEqual({
      title: "Lobby: Hotel Chic Dark",
      description: "Dark wood.\n\nRefresh the lobby.\n\nCost: $650.50 per unit",
      budget_amount: 650.5,
      status: "planning",
      member_visible: true,
    });
  });

  it("leaves the label off a two-option title, and survives no option", () => {
    expect(decisionProjectDraft({ title: "Lobby", optionCount: 2, option }).title).toBe("Lobby");
    expect(decisionProjectDraft({ title: "Lobby", optionCount: 0, option: null })).toMatchObject({ description: null, budget_amount: null });
  });
});

describe("checkDecide", () => {
  it("decides a pending or tabled approval once, with a note unless it passes", () => {
    expect(checkDecide("pending", "passed", undefined)).toEqual({ ok: true, to: "passed", note: null });
    expect(checkDecide("tabled", "failed", " No funds ")).toEqual({ ok: true, to: "failed", note: "No funds" });
    expect(checkDecide("pending", "tabled", " ")).toEqual({ ok: false, reason: "note_required" });
    expect(checkDecide("passed", "failed", "x")).toEqual({ ok: false, reason: "already_decided" });
    expect(checkDecide("pending", "pending", "x")).toEqual({ ok: false, reason: "unknown_status" });
    expect(checkDecide("pending", "passed", "x".repeat(1001))).toEqual({ ok: false, reason: "note_too_long" });
  });
});
