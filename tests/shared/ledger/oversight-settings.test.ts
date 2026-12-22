/**
 * The settings screen's logic (docs/spec-month-close.md §7; package Y.3). Made-up ids only.
 */
import { describe, it, expect } from "vitest";
import { grantsOf, type GrantRow, type OversightPerson } from "#core/shared/ledger/close/grants";
import { diffHolder, materializeDefaults, NAMED_SETS, privateDetailsHidden, setKeyOf, withBooksView } from "#core/shared/ledger/close/oversight-settings";

const person = (memberId: string, boardTitles: string[] = [], managerWithBilling = false): OversightPerson => ({ memberId, userId: `u-${memberId}`, boardTitles, managerWithBilling });
const sorted = (s: Iterable<string>) => [...s].sort();

describe("grants imply seeing the books", () => {
  it("adds see-the-books to any other grant, and drops unknown names", () => {
    expect(withBooksView(["month_check"])).toEqual(["books_view", "month_check"]);
    expect(withBooksView(["nonsense"])).toEqual([]);
    expect(withBooksView([])).toEqual([]);
  });
});

describe("diffHolder", () => {
  it("adds what is new and ends what is no longer wanted", () => {
    expect(diffHolder(["books_view", "month_signoff"], ["books_view", "month_check"])).toEqual({ add: ["month_check"], end: ["month_signoff"] });
  });
  it("wanting none ends everything", () => {
    expect(diffHolder(["books_view", "month_check"], [])).toEqual({ add: [], end: ["books_view", "month_check"] });
  });
  it("wanting only check also keeps see-the-books", () => {
    expect(diffHolder([], ["month_check"])).toEqual({ add: ["books_view", "month_check"], end: [] });
  });
});

describe("the first change writes the defaults out", () => {
  const people = [person("p", ["president"]), person("t", ["treasurer"]), person("m", [], true), person("o")];
  it("rows give back the same grants the defaults did, person by person", () => {
    const rows: GrantRow[] = materializeDefaults(people).map((r) => ({ holder_member: r.memberId, grant: r.grant }));
    for (const p of people) expect(sorted(grantsOf(p, { grants: rows }))).toEqual(sorted(grantsOf(p, { grants: [] })));
  });
  it("then one person's change leaves the others as they were", () => {
    const rows: GrantRow[] = materializeDefaults(people).map((r) => ({ holder_member: r.memberId, grant: r.grant }));
    const after = rows.map((r) => (r.holder_member === "p" && r.grant === "month_signoff" ? { ...r, ended_at: "2026-12-22" } : r));
    expect(sorted(grantsOf(people[0]!, { grants: after }))).toEqual(["books_view"]);
    expect(sorted(grantsOf(people[1]!, { grants: after }))).toEqual(["adjust_approve", "books_view", "month_check", "month_signoff"]);
  });
  it("an owner holds nothing by default, and a plain owner is not written", () => {
    expect(materializeDefaults(people).some((r) => r.memberId === "o")).toBe(false);
  });
});

describe("named sets", () => {
  it("each set is recognised by its grants", () => {
    for (const s of NAMED_SETS) if (s.key !== "committee") expect(setKeyOf(s.grants)).toBeTruthy();
    expect(setKeyOf(["books_view", "month_check", "month_signoff"])).toBeNull();
  });
  it("the accountant and adviser sets hold no check or sign-off by themselves", () => {
    const acc = NAMED_SETS.find((s) => s.key === "accountant")!;
    const adv = NAMED_SETS.find((s) => s.key === "adviser")!;
    expect(acc.grants).toEqual(["books_view", "adjust_approve"]);
    expect(adv.grants).toEqual(["books_view"]);
  });
});

describe("members' private details", () => {
  it("hidden from an accountant or an owner adviser; kept for a seat, an admin, a manager", () => {
    expect(privateDetailsHidden({ officerOrBoard: false })).toBe(true);
    expect(privateDetailsHidden({ officerOrBoard: true })).toBe(false);
    expect(privateDetailsHidden({ officerOrBoard: false, isAdmin: true })).toBe(false);
    expect(privateDetailsHidden({ officerOrBoard: false, isManager: true })).toBe(false);
  });
});
