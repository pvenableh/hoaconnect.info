/** Which feed rows a payout could be (docs/spec-payments-desk.md §7.3). */
import { describe, expect, it } from "vitest";
import { addBusinessDays, payoutCandidates } from "#core/shared/bank/payout-match";
import { checkNumberFromRow, methodFromRow } from "#core/shared/bank/record-from-row";

// 2026-12-04 is a Friday.
const payout = { amount: "1284.50", status: "paid", arrival_date: "2026-12-04", bank_account: "chk" };
const row = (id: string, date: string, extra: Record<string, unknown> = {}) => ({ id, account: "chk", date, amount: "1284.50", match_kind: "none", ...extra });
const ids = (rows: ReturnType<typeof row>[], p: Record<string, unknown> = payout, receiving = ["chk", "sav"]) =>
  payoutCandidates(p as typeof payout, rows, receiving).map((r) => r.id);

describe("payoutCandidates", () => {
  it("gives the one row that fits, several when several do, none otherwise", () => {
    expect(ids([row("a", "2026-12-04")])).toEqual(["a"]);
    expect(ids([row("b", "2026-12-07"), row("a", "2026-12-04")])).toEqual(["a", "b"]);
    expect(ids([row("a", "2026-12-04", { amount: "1284.49" })])).toEqual([]);
  });

  it("runs from one business day before arrival to four after", () => {
    expect(addBusinessDays("2026-12-04", -1)).toBe("2026-12-03");
    expect(addBusinessDays("2026-12-04", 4)).toBe("2026-12-10");
    expect(ids([row("early", "2026-12-02"), row("first", "2026-12-03"), row("last", "2026-12-10"), row("late", "2026-12-11")])).toEqual(["first", "last"]);
  });

  it("keeps to the payout's account, or any account that receives payments when it is unknown", () => {
    const rows = [row("chk", "2026-12-04"), row("sav", "2026-12-04", { account: "sav" }), row("petty", "2026-12-04", { account: "petty" })];
    expect(ids(rows)).toEqual(["chk"]);
    expect(ids(rows, { ...payout, bank_account: null })).toEqual(["chk", "sav"]);
  });

  it("takes only open inflows, and nothing for a failed payout", () => {
    const rows = [row("p", "2026-12-04", { pending: true }), row("m", "2026-12-04", { match_kind: "deposit" }), row("g", "2026-12-04", { removed_at: "x" })];
    expect(ids(rows)).toEqual([]);
    expect(ids([row("a", "2026-12-04")], { ...payout, status: "failed" })).toEqual([]);
  });
});

describe("what a row says about its payment", () => {
  it("reads Check from the bank's wording and the number after it", () => {
    expect(methodFromRow({ name: "CHECK 1042" })).toBe("check");
    expect(methodFromRow({ name: "DEPOSIT ITEM" })).toBe("check");
    // Zelle is its own method since W.4 (spec-payment-options §6.4).
    expect(methodFromRow({ name: "Zelle payment from JANE SMITH" })).toBe("zelle");
    expect(checkNumberFromRow({ name: "CHK #1042" })).toBe("1042");
    expect(checkNumberFromRow({ name: "REMOTE ONLINE DEPOSIT #  1" })).toBe("");
  });
});
