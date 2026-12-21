/** Florida's fund rules (docs/plan-payment-options.md §3.7), each one for a 718 and a 720 community, and one with neither. */
import { describe, expect, it } from "vitest";
import { floridaLawOf, needsCloseOut, needsVote, noticeRefusal, sharedShortfall, transferRefusal } from "#core/shared/funds/florida";

const reserve = { kind: "reserve" };
const sirs = { kind: "reserve", sirs: true };
const operating = { kind: "operating" };
const vote = { held_on: "2026-12-01", result: "31 of 40 in favor" };
const today = "2026-12-20";
const move = (law: "fl_718" | "fl_720" | null, over: Record<string, unknown> = {}) =>
  transferRefusal({ law, from: reserve, to: operating, kind: "fund_move", today, ...over });

describe("which law", () => {
  it("reads the community's own choice only", () => {
    expect(floridaLawOf({ governing_law: "fl_718" })).toBe("fl_718");
    expect(floridaLawOf({ governing_law: "fl_720" })).toBe("fl_720");
    expect(floridaLawOf({ governing_law: "other" })).toBeNull();
    expect(floridaLawOf({ state: "FL", regime: "condominium" })).toBeNull();
  });
});

describe.each(["fl_718", "fl_720"] as const)("a %s community", (law) => {
  it("moves reserve money only with a vote already held", () => {
    expect(move(law)).toMatchObject({ statusCode: 422, reason: "vote_required" });
    expect(move(law)!.message).toContain(law === "fl_718" ? "718.112" : "720.303");
    expect(move(law, { vote: { ...vote, held_on: "2027-01-01" } })).toMatchObject({ reason: "vote_date" });
    expect(move(law, { vote })).toBeNull();
    expect(move(law, { kind: "bank_move" })).toBeNull();
    expect(move(law, { from: operating, to: reserve })).toBeNull();
    expect(needsVote(law, reserve, "fund_move")).toBe(true);
  });

  it("warns when a shared account holds less than its reserves", () => {
    expect(sharedShortfall(10_000, [8_000, 4_000])).toEqual({ accountCents: 10_000, reserveCents: 12_000 });
    expect(sharedShortfall(12_000, [12_000])).toBeNull();
    expect(sharedShortfall(null, [12_000])).toBeNull();
    expect(law).toBeTruthy();
  });

  it("asks when and how the notice went out", () => {
    const sent = { sent_on: "2026-12-01", how: "Mailed", meeting_on: "2026-12-15" };
    expect(noticeRefusal(law, null, today)).toContain(law === "fl_718" ? "718.116(10)" : "720.303(2)(c)");
    expect(noticeRefusal(law, sent, today)).toBeNull();
    expect(noticeRefusal(law, { ...sent, sent_on: "2027-01-01" }, today)).toContain("not happened");
  });
});

it("718 only: SIRS money goes to no other use, vote or not; another SIRS fund is allowed", () => {
  expect(move("fl_718", { from: sirs, vote })).toMatchObject({ reason: "sirs_reserve" });
  expect(move("fl_718", { from: sirs, to: sirs, vote })).toBeNull();
  expect(move("fl_720", { from: sirs, vote })).toBeNull();
});

it("720 only: 14 days before the meeting", () => {
  const short = { sent_on: "2026-12-01", how: "Mailed", meeting_on: "2026-12-14" };
  expect(noticeRefusal("fl_720", short, today)).toContain("14 days");
  expect(noticeRefusal("fl_720", { ...short, meeting_on: null }, today)).toContain("meeting");
  expect(noticeRefusal("fl_718", short, today)).toBeNull();
});

it("718 only: a special assessment with money left needs a close-out before it closes", () => {
  const fund = { kind: "special_assessment" };
  expect(needsCloseOut("fl_718", fund, 100)).toBe(true);
  expect(needsCloseOut("fl_718", { ...fund, close_out: { kind: "return" } }, 100)).toBe(false);
  expect(needsCloseOut("fl_718", fund, 0)).toBe(false);
  expect(needsCloseOut("fl_720", fund, 100)).toBe(false);
});

it("a community with neither law has no rule", () => {
  expect(move(null)).toBeNull();
  expect(noticeRefusal(null, null, today)).toBeNull();
  expect(needsCloseOut(null, { kind: "special_assessment" }, 100)).toBe(false);
});
