import { describe, it, expect } from "vitest";
import { INTENTS, matchIntents, resolveAnswers, type SearchFacts } from "#core/shared/search/intents";
import { searchViewerFrom } from "#core/shared/search/viewer";

const now = new Date("2026-12-12T12:00:00Z");
const owner = searchViewerFrom({ userId: "u1", actors: ["member"], residency: "owner" });
const answer = (q: string, facts: SearchFacts, v = owner) => resolveAnswers(q, facts, v, now);

describe("quick answers", () => {
  it("every intent answers its own example", () => {
    for (const i of INTENTS) expect(matchIntents(i.example).map((m) => m.id), i.example).toContain(i.id);
  });

  it("a name or a section is not a question", () => {
    for (const q of ["Payments", "Meetings", "board", "Dana", "documents", "4B"]) expect(matchIntents(q)).toEqual([]);
  });

  it("when is the next meeting? resolves with no model", () => {
    const meetings = [
      { title: "Later", meeting_date: "2027-03-01T18:00:00", is_published: true, target_audience: "all", status: "scheduled" },
      { title: "Board meeting", meeting_date: "2027-01-05T18:30:00", location: "Lounge", is_published: true, target_audience: "all", status: "scheduled" },
    ];
    expect(answer("when is the next meeting?", { org: {}, meetings })).toEqual([
      { intent: "next_meeting", title: "Board meeting", text: "Tue, Jan 5, 2027, 6:30 PM · Lounge", to: "/meetings", date: "2027-01-05T18:30:00" },
    ]);
  });

  it("says what is owed, less unapplied credit, from the caller's own rows", () => {
    const facts: SearchFacts = {
      org: {},
      charges: [{ title: "December dues", status: "overdue", amount_remaining: "450.00", due_date: "2026-12-01" }],
      allocations: [{ member: "m1", payment_request: null, amount: "50.00" }],
    };
    expect(answer("what do I owe?", facts)[0]?.text).toBe("You owe $400.00 now. Oldest: December dues $450.00, past due since 1 Dec 2026.");
    const ahead = { ...facts, charges: [...facts.charges!, { title: "January dues", status: "active", amount_remaining: "450.00", due_date: "2027-01-01" }] };
    expect(answer("what do I owe?", ahead)[0]?.text).toBe("You owe $400.00 now. $450.00 more is billed and due later. Oldest: December dues $450.00, past due since 1 Dec 2026.");
    expect(answer("what do I owe?", { org: {}, charges: [], allocations: [] })[0]?.text).toBe("Nothing is owed on your account.");
  });

  it("names a date still ahead as due, and a gone one as past due", () => {
    const later = { org: {}, charges: [{ title: "January dues", status: "active", amount_remaining: "450.00", due_date: "2027-01-01" }], allocations: [] };
    expect(answer("what do I owe?", later)[0]?.text).toBe("Nothing is due now. $450.00 more is billed and due later. Next: January dues $450.00, due 1 Jan 2027.");
    expect(answer("when are my dues due?", later)[0]?.text).toBe("January dues $450.00, due 1 Jan 2027.");
    const gone = { org: {}, charges: [{ title: "November dues", status: "overdue", amount_remaining: "250.00", due_date: "2026-11-01" }], allocations: [] };
    expect(answer("when are my dues due?", gone)[0]?.text).toBe("November dues $250.00, past due since 1 Nov 2026.");
  });

  it("says nothing when the read did not come back", () => {
    expect(answer("what do I owe?", { org: {} })).toEqual([]);
  });

  it("a fact the community has not stored is not invented", () => {
    expect(answer("what is the late fee?", { org: {} })).toEqual([]);
    expect(answer("how much are the monthly dues?", { org: {} })).toEqual([]);
    expect(answer("what is the late fee?", { org: { late_fee_enabled: true, late_fee_amount: "25", late_fee_kind: "flat", payment_grace_period_days: 10 } })[0]?.text).toBe(
      "The late fee is $25.00, after a 10-day grace period.",
    );
  });

  it("names the office asked for", () => {
    const terms = [
      { title: "vice_president", holder_name: "Vic Pratt" },
      { title: "president", hoa_member: { first_name: "Pat", last_name: "Lee" } },
    ];
    expect(answer("who is the president?", { org: {}, terms })[0]?.text).toBe("Pat Lee");
    expect(answer("who is the vice president?", { org: {}, terms })[0]?.text).toBe("Vic Pratt");
    expect(answer("who is the board president?", { org: {}, terms }).map((a) => a.intent)).toEqual(["office_holder"]);
  });

  it("respects the module switch and needs a seat", () => {
    expect(answer("where do I pay?", { org: { modules: { payments: false } } })).toEqual([]);
    const stranger = searchViewerFrom({ userId: "u2", actors: [] });
    expect(answer("where do I pay?", { org: {} }, stranger)).toEqual([]);
  });
});
