import { describe, expect, it } from "vitest";
import { PERSONAS, demoPollOptionRows, ownerDues, personaEmail, scenarioDates } from "#core/shared/demo/scenario";

const now = new Date("2026-11-21T12:00:00Z");

describe("demo scenario", () => {
  it("has one login per non-admin role, all on the demo domain", () => {
    expect(PERSONAS.map(personaEmail)).toEqual([
      "demo-tenant@hoaconnect.info",
      "demo-owner@hoaconnect.info",
      "demo-board@hoaconnect.info",
      "demo-team@hoaconnect.info",
      "demo-manager@hoaconnect.info",
    ]);
  });

  it("bills the owner ten paid months, this month overdue and next month due", () => {
    const dues = ownerDues(now);
    expect(dues).toHaveLength(12);
    expect(dues.filter((d) => d.status === "paid")).toHaveLength(10);
    expect(dues.find((d) => d.status === "overdue")?.due_date).toBe("2026-11-01");
    expect(dues.at(-1)).toMatchObject({ status: "active", due_date: "2026-12-01" });
    expect(dues.filter((d) => d.status === "paid").every((d) => d.paid_at)).toBe(true);
  });

  it("writes a demo poll's options as rows keyed o1, o2 …, only the missing ones", () => {
    expect(demoPollOptionRows("p", "org", ["Yes", "No"])).toEqual([
      { key: "o1", label: "Yes", sort: 1, poll: "p", organization: "org", tags: [] },
      { key: "o2", label: "No", sort: 2, poll: "p", organization: "org", tags: [] },
    ]);
    expect(demoPollOptionRows("p", "org", ["Yes", "No"], ["o1"]).map((o) => o.key)).toEqual(["o2"]);
    expect(demoPollOptionRows("p", "org", ["Yes", "No"], ["o1", "o2"])).toEqual([]);
  });

  it("builds dates relative to now", () => {
    const { at, day } = scenarioDates(now);
    expect(day(2)).toBe("2026-11-23");
    expect(at(-1, 9)).toBe("2026-11-20T09:00:00.000Z");
  });
});

import { demoPdf } from "#core/shared/demo/scenario";
describe("demo pdf", () => {
  it("is a well-formed one-page pdf with the title in it and a correct xref offset", () => {
    const pdf = demoPdf("Bylaws (draft)", "Body");
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toContain("(Bylaws \\(draft\\)) Tj");
    const offset = Number(pdf.match(/startxref\n(\d+)/)![1]);
    expect(pdf.slice(offset, offset + 4)).toBe("xref");
  });
});

import { SECOND_COMMUNITY_REQUESTS } from "#core/shared/demo/scenario";
describe("manager with several communities", () => {
  it("gives the second community open items of more than one type", () => {
    expect(SECOND_COMMUNITY_REQUESTS.length).toBeGreaterThanOrEqual(3);
    expect(new Set(SECOND_COMMUNITY_REQUESTS.map((r) => r.type)).size).toBeGreaterThan(1);
    expect(SECOND_COMMUNITY_REQUESTS.every((r) => requestState(r.type, r.state).status !== "resolved")).toBe(true);
  });
});

import { requestState } from "#core/shared/demo/scenario";
describe("a demo request's state", () => {
  it("writes the workflow state with the status that state maps to", () => {
    expect(requestState("maintenance", "in_progress")).toEqual({ status: "in_progress", metadata: { workflow_state: "in_progress" } });
    expect(requestState("violation", "cure_period")).toEqual({ status: "waiting", metadata: { workflow_state: "cure_period" } });
    expect(requestState("question", "answered")).toEqual({ status: "resolved", metadata: { workflow_state: "answered" } });
  });
  it("refuses a state the workflow does not have", () => {
    expect(() => requestState("question", "resolved")).toThrow(/no state/);
  });
});

import { ledgerRowsWithoutVotes } from "#core/shared/demo/scenario";
describe("reopening a demo vote", () => {
  it("drops the decisions and outcomes of votes with no decisions left, and nothing else", () => {
    const rows = [
      { id: "d1", event_type: "money_decision", payload: { approval_id: "a1" } },
      { id: "o1", event_type: "expense_approved", payload: { approval_id: "a1" } },
      { id: "d2", event_type: "money_decision", payload: { approval_id: "a2" } },
      { id: "x1", event_type: "expense_recorded", payload: { approval_id: "a1" } },
      { id: "n1", event_type: "money_decision", payload: null },
    ];
    // a1 was reopened (no decisions left); a2 still has its vote.
    expect(ledgerRowsWithoutVotes(rows, new Set(["a2"]))).toEqual(["d1", "o1"]);
    // A vote the purge deleted with its expense has no decisions either.
    expect(ledgerRowsWithoutVotes(rows, new Set())).toEqual(["d1", "o1", "d2"]);
  });
});
