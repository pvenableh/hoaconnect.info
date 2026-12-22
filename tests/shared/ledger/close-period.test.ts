/**
 * A month's state, open → checked → signed off (docs/spec-month-close.md §3.1–§3.3), and the
 * form's lock notice (§3.2). Made-up ids only.
 */
import { describe, it, expect } from "vitest";
import {
  ACCOUNTING_WORDS,
  backToOpen,
  backToOpenNote,
  canAgreeReopen,
  canAskReopen,
  canCheck,
  canSignOff,
  monthsToReopen,
  type Answer,
  type CloseActor,
  type PeriodRow,
} from "#core/shared/ledger/close/period";
import { lockNotice } from "#core/shared/ledger/close/lock-notice";
import type { OversightGrantName } from "#core/shared/ledger/close/grants";

const actor = (userId: string, grants: OversightGrantName[], officerOrBoard = false): CloseActor => ({ userId, grants: new Set(grants), officerOrBoard });
const treasurer = actor("tre", ["books_view", "month_check", "month_signoff", "adjust_approve"], true);
const president = actor("pres", ["books_view", "month_signoff"], true);
const accountant = actor("acct", ["books_view", "month_check"]);
const adviser = actor("adv", ["books_view", "month_signoff"]);
const passing = ["R-L1", "R-L2", "R-L3", "R-L4", "R-L5", "R-L6", "R-L7", "R-L8", "R-L9", "R-L10"].map((rule) => ({ rule, ok: true }));
const messages: string[] = [];
const refused = (a: Answer): string => {
  expect(a.ok).toBe(false);
  const m = (a as { message: string }).message;
  messages.push(m);
  return m;
};

const baseCheck = {
  period: "2026-11",
  periods: [{ period: "2026-10", state: "signed_off" }] as PeriodRow[],
  booksStart: "2026-06",
  today: "2026-12-05",
  bankAgrees: true,
  toLookAtCount: 0,
  booksCheck: passing,
  actor: treasurer,
};

describe("marking a month checked (§3.1)", () => {
  it("is allowed when the bank agrees, the books check passes, the month is over and the month before is signed off", () => {
    expect(canCheck(baseCheck)).toEqual({ ok: true });
  });
  it("needs the check-a-month grant", () => {
    expect(refused(canCheck({ ...baseCheck, actor: president }))).toMatch(/Check a month/);
    expect(canCheck({ ...baseCheck, actor: president }).ok === false && (canCheck({ ...baseCheck, actor: president }) as any).forbidden).toBe(true);
  });
  it("months close in order: the month before must be signed off", () => {
    expect(refused(canCheck({ ...baseCheck, periods: [{ period: "2026-10", state: "checked" }] }))).toBe("October has to be signed off first. Months are closed in order.");
    expect(refused(canCheck({ ...baseCheck, periods: [] }))).toMatch(/October/);
  });
  it("the first month is the books start month: nothing before it needs signing", () => {
    expect(canCheck({ ...baseCheck, period: "2026-06", periods: [] }).ok).toBe(true);
    expect(refused(canCheck({ ...baseCheck, period: "2026-05", periods: [] }))).toMatch(/before the books start/);
  });
  it("refuses while something does not agree with the bank, saying how many", () => {
    expect(refused(canCheck({ ...baseCheck, bankAgrees: false, toLookAtCount: 3 }))).toBe("November doesn't agree with the bank yet: 3 things to look at.");
  });
  it("refuses when any of R-L1 to R-L9 fails; R-L10 is not part of it", () => {
    expect(refused(canCheck({ ...baseCheck, booksCheck: passing.map((r) => (r.rule === "R-L4" ? { ...r, ok: false } : r)) }))).toMatch(/R-L4/);
    expect(canCheck({ ...baseCheck, booksCheck: passing.map((r) => (r.rule === "R-L10" ? { ...r, ok: false } : r)) }).ok).toBe(true);
  });
  it("refuses a month not over, one already checked or signed off, and a closed year", () => {
    expect(refused(canCheck({ ...baseCheck, today: "2026-11-30" }))).toMatch(/isn't over yet/);
    expect(refused(canCheck({ ...baseCheck, periods: [...baseCheck.periods, { period: "2026-11", state: "checked" }] }))).toMatch(/already checked/);
    expect(refused(canCheck({ ...baseCheck, periods: [...baseCheck.periods, { period: "2026-11", state: "signed_off" }] }))).toMatch(/already signed off/);
    expect(refused(canCheck({ ...baseCheck, yearClosed: true }))).toMatch(/closed/);
  });
});

const checkedNov: PeriodRow[] = [
  { period: "2026-10", state: "signed_off" },
  { period: "2026-11", state: "checked", checked_by: "tre" },
];
const baseSign = { period: "2026-11", periods: checkedNov, booksStart: "2026-06", actor: president, holdersOfCheckOrSignOff: 5 };

describe("signing a month off (§3.1, separation of duties §7.1)", () => {
  it("a second person who holds sign-off may sign a checked month", () => {
    expect(canSignOff(baseSign)).toEqual({ ok: true });
  });
  it("the checker never signs, even holding both grants", () => {
    expect(refused(canSignOff({ ...baseSign, actor: treasurer }))).toBe("You checked November, so a second person has to sign it off.");
  });
  it("two members of the same committee may check and sign: judged per person", () => {
    const c2 = actor("c2", ["books_view", "month_signoff"], true);
    expect(canSignOff({ ...baseSign, periods: [checkedNov[0]!, { period: "2026-11", state: "checked", checked_by: "c1" }], actor: c2 }).ok).toBe(true);
  });
  it("when only two people hold the grants between them, the signer must be on the board", () => {
    const acctChecked: PeriodRow[] = [checkedNov[0]!, { period: "2026-11", state: "checked", checked_by: "acct" }];
    expect(refused(canSignOff({ ...baseSign, periods: acctChecked, actor: adviser, holdersOfCheckOrSignOff: 2 }))).toMatch(/must be signed off by a board member/);
    expect(canSignOff({ ...baseSign, periods: acctChecked, actor: adviser, holdersOfCheckOrSignOff: 3 }).ok).toBe(true);
    expect(canSignOff({ ...baseSign, periods: acctChecked, actor: president, holdersOfCheckOrSignOff: 2 }).ok).toBe(true);
  });
  it("a signer who recorded or paid an expense that month is warned, not stopped", () => {
    const a = canSignOff({ ...baseSign, signerSpentThisMonth: true });
    expect(a.ok).toBe(true);
    expect((a as { warning?: string }).warning).toMatch(/recorded or paid an expense in November/);
  });
  it("needs the sign-off grant, a checked month, the month before signed off, and an open year", () => {
    expect(refused(canSignOff({ ...baseSign, actor: accountant }))).toMatch(/Sign off a month/);
    expect(refused(canSignOff({ ...baseSign, periods: [checkedNov[0]!] }))).toMatch(/has to be checked/);
    expect(refused(canSignOff({ ...baseSign, periods: [{ period: "2026-10", state: "open" }, checkedNov[1]!] }))).toMatch(/October has to be signed off first/);
    expect(refused(canSignOff({ ...baseSign, periods: [checkedNov[0]!, { ...checkedNov[1]!, state: "signed_off" }] }))).toMatch(/already signed off/);
    expect(refused(canSignOff({ ...baseSign, yearClosed: true }))).toMatch(/closed/);
  });
});

describe("a checked month that takes a new entry goes back to open (§3.1)", () => {
  it("only checked months the new entries landed in", () => {
    const periods: PeriodRow[] = [{ period: "2026-10", state: "signed_off" }, { period: "2026-11", state: "checked" }, { period: "2026-12", state: "checked" }];
    expect(backToOpen(periods, ["2026-11", "2026-11", "2027-01"])).toEqual(["2026-11"]);
    expect(backToOpenNote("2026-11")).toBe("Something new was recorded in November after it was checked, so it needs checking again.");
  });
});

describe("reopening a month (§3.3)", () => {
  const signed: PeriodRow[] = [
    { period: "2026-09", state: "signed_off" },
    { period: "2026-10", state: "signed_off" },
    { period: "2026-11", state: "checked", checked_by: "tre" },
  ];
  const asked: PeriodRow[] = [signed[0]!, { ...signed[1]!, reopened: [{ asked_by: "pres", asked_at: "2026-12-02T00:00:00Z", reason: "A check was recorded twice" }] }, signed[2]!];

  it("one sign-off holder asks with a reason; a different one agrees", () => {
    expect(canAskReopen({ period: "2026-10", periods: signed, actor: president, reason: "A check was recorded twice", yearClosed: false }).ok).toBe(true);
    expect(canAgreeReopen({ period: "2026-10", periods: asked, actor: treasurer, askerOfficerOrBoard: true, yearClosed: false }).ok).toBe(true);
  });
  it("the asker cannot also agree", () => {
    expect(refused(canAgreeReopen({ period: "2026-10", periods: asked, actor: president, askerOfficerOrBoard: true, yearClosed: false }))).toMatch(/a second person has to agree/);
  });
  it("at least one of the two sits on the board", () => {
    expect(refused(canAgreeReopen({ period: "2026-10", periods: asked, actor: adviser, askerOfficerOrBoard: false, yearClosed: false }))).toMatch(/board member/);
    expect(canAgreeReopen({ period: "2026-10", periods: asked, actor: adviser, askerOfficerOrBoard: true, yearClosed: false }).ok).toBe(true);
  });
  it("needs a reason, the sign-off grant, a signed-off month, and no ask already waiting", () => {
    expect(refused(canAskReopen({ period: "2026-10", periods: signed, actor: president, reason: "  ", yearClosed: false }))).toMatch(/Say why/);
    expect(refused(canAskReopen({ period: "2026-10", periods: signed, actor: accountant, reason: "x", yearClosed: false }))).toMatch(/sign off months/);
    expect(refused(canAskReopen({ period: "2026-11", periods: signed, actor: president, reason: "x", yearClosed: false }))).toMatch(/isn't signed off/);
    expect(refused(canAskReopen({ period: "2026-10", periods: asked, actor: treasurer, reason: "x", yearClosed: false }))).toMatch(/already asked/);
    expect(refused(canAgreeReopen({ period: "2026-10", periods: signed, actor: treasurer, askerOfficerOrBoard: true, yearClosed: false }))).toMatch(/Nobody has asked/);
  });
  it("never after the fiscal year closes: a correction names the month instead", () => {
    expect(refused(canAskReopen({ period: "2026-10", periods: signed, actor: president, reason: "x", yearClosed: true }))).toMatch(/year is closed.*name October as the month it corrects/);
    expect(refused(canAgreeReopen({ period: "2026-10", periods: asked, actor: treasurer, askerOfficerOrBoard: true, yearClosed: true }))).toMatch(/year is closed/);
  });
  it("reopening a month reopens every later signed-off (or checked) month", () => {
    expect(monthsToReopen(signed, "2026-09")).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(monthsToReopen(signed, "2026-10")).toEqual(["2026-10", "2026-11"]);
  });
});

describe("the lock notice a form shows before saving (§3.2)", () => {
  it("names the locked month and the day it will be booked", () => {
    expect(lockNotice("2026-11-28", new Set(["2026-11"]))).toBe("November is signed off. This will be booked on December 1 as a November correction.");
    expect(lockNotice("2026-11-28", ["2026-11", "2026-12"])).toBe("November is signed off. This will be booked on January 1 as a November correction.");
  });
  it("says nothing for an open month or no date", () => {
    expect(lockNotice("2026-12-03", new Set(["2026-11"]))).toBeNull();
    expect(lockNotice(null, new Set(["2026-11"]))).toBeNull();
  });
});

describe("plain words", () => {
  it("no refusal, warning or notice uses an accounting word", () => {
    const extra = [
      (canSignOff({ ...baseSign, signerSpentThisMonth: true }) as { warning: string }).warning,
      backToOpenNote("2026-11"),
      lockNotice("2026-11-28", new Set(["2026-11"]))!,
    ];
    expect(messages.length).toBeGreaterThan(20);
    for (const m of [...messages, ...extra]) expect(m).not.toMatch(ACCOUNTING_WORDS);
  });
});
