/**
 * Oversight grants, read (docs/spec-month-close.md §7). Made-up ids only.
 */
import { describe, it, expect } from "vitest";
import { canDo, defaultGrants, grantsOf, holdersOf, isOfficerOrBoard, type OversightPerson } from "#core/shared/ledger/close/grants";

const person = (memberId: string, boardTitles: string[] = [], managerWithBilling = false): OversightPerson => ({ memberId, userId: `u-${memberId}`, boardTitles, managerWithBilling });
const sorted = (s: Set<string>) => [...s].sort();

describe("§7.3 defaults, when the community has no grant rows", () => {
  it("every board member, the president included, sees the books and signs off", () => {
    expect(sorted(grantsOf(person("p", ["president"]), { grants: [] }))).toEqual(["books_view", "month_signoff"]);
    expect(sorted(grantsOf(person("d", ["director"]), { grants: [] }))).toEqual(["books_view", "month_signoff"]);
  });
  it("the treasurer adds check a month and approve adjusting entries", () => {
    expect(sorted(defaultGrants(person("t", ["treasurer"])))).toEqual(["adjust_approve", "books_view", "month_check", "month_signoff"]);
  });
  it("a manager with the billing grant sees the books and checks; a plain owner gets nothing", () => {
    expect(sorted(grantsOf(person("m", [], true), { grants: [] }))).toEqual(["books_view", "month_check"]);
    expect(grantsOf(person("o"), { grants: [] }).size).toBe(0);
  });
});

describe("grant rows", () => {
  const rows = {
    grants: [
      { holder_member: "acct", grant: "books_view" },
      { holder_member: "acct", grant: "month_check" },
      { holder_member: "acct", grant: "adjust_approve", ended_at: "2026-10-01T00:00:00Z" },
      { holder_group: "fc", grant: "month_check" },
      { holder_group: "old", grant: "month_signoff" },
      { holder_member: "x", grant: "not_a_grant" },
    ],
    groupMembers: [
      { group: "fc", member: "c1" },
      { group: "fc", member: "c2", ended_at: "2026-09-01T00:00:00Z" },
      { group: "old", member: "c1" },
    ],
    groups: [{ id: "fc" }, { id: "old", ended_at: "2026-01-01T00:00:00Z" }],
  };

  it("a person holds their own rows; ended rows count for nothing", () => {
    expect(sorted(grantsOf(person("acct"), rows))).toEqual(["books_view", "month_check"]);
  });
  it("a group's current members hold its grants; ended memberships and ended groups do not", () => {
    expect(sorted(grantsOf(person("c1"), rows))).toEqual(["month_check"]);
    expect(grantsOf(person("c2"), rows).size).toBe(0);
  });
  it("once any row exists the defaults stop: a board member without rows holds nothing", () => {
    expect(grantsOf(person("p", ["president"]), rows).size).toBe(0);
  });
  it("every grant includes seeing the books", () => {
    expect(canDo(grantsOf(person("c1"), rows), "books_view")).toBe(true);
    expect(canDo(new Set(), "books_view")).toBe(false);
    expect(canDo(new Set(["month_check"] as const), "month_signoff")).toBe(false);
  });
  it("holders are counted per person, never per group", () => {
    const people = [person("acct"), person("c1"), person("c2"), person("p", ["president"])];
    expect(holdersOf(people, rows, ["month_check", "month_signoff"]).map((p) => p.memberId)).toEqual(["acct", "c1"]);
  });
});

describe("isOfficerOrBoard", () => {
  it("reads hoa_board_members titles through boardTitleToActor; a director is a board member", () => {
    for (const t of ["president", "vice_president", "treasurer", "secretary", "director"]) expect(isOfficerOrBoard(person("a", [t]))).toBe(true);
    expect(isOfficerOrBoard(person("a", []))).toBe(false);
    expect(isOfficerOrBoard(person("a", [null as never]))).toBe(false);
  });
});

describe("a year-end change waiting for approval (walk #10, plan call 50)", () => {
  it("the president does not hold the right by default, and the screen says who does", async () => {
    const { waitingForApprovalWords } = await import("#core/shared/ledger/close/oversight-settings");
    expect(defaultGrants(person("p", ["president"])).has("adjust_approve")).toBe(false);
    const words = waitingForApprovalWords("adjust");
    expect(words).toContain("Treasurer or an accountant");
    expect(words).toContain("Who Can See the Books");
    expect(waitingForApprovalWords("unpaid_bills")).toContain("Every board member");
  });
});

describe("a holder who may not decide the entry is told whom to ask (S14)", () => {
  it("says the refusal and where the board changes it", async () => {
    const { holdsRightButRefusedWords } = await import("#core/shared/ledger/close/oversight-settings");
    const w = holdsRightButRefusedWords("With only two people able to approve adjustments, the second must be an officer or board member.");
    expect(w).toContain("the second must be an officer or board member");
    expect(w).toContain("Who Can See the Books");
    expect(holdsRightButRefusedWords(null)).toContain("Who Can See the Books");
  });
  it("the waiting words no longer tell a board member 'not the president'", async () => {
    const { waitingForApprovalWords } = await import("#core/shared/ledger/close/oversight-settings");
    expect(waitingForApprovalWords("adjust")).not.toContain("not the president");
  });
});
