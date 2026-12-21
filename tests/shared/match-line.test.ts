import { describe, expect, it } from "vitest";
import { suggestPayers, unitsInText, type LineNotice, type LineRow, type MatchLineContext } from "#core/shared/payments/match-line";
import { nameKey } from "#core/shared/bank/payment-names";
import { methodFromRow } from "#core/shared/bank/record-from-row";

const U = { a: "u-4b", b: "u-7", c: "u-12" };
const units = [{ id: U.a, unit_number: "4B" }, { id: U.b, unit_number: "7" }, { id: U.c, unit_number: "12" }];

const row = (id: string, over: Partial<LineRow> = {}): LineRow => ({
  id, account: "chk", date: "2026-12-19", amount: "350.00", name: "DEPOSIT", merchant: null, pending: false, removed_at: null, match_kind: "none", ...over,
});
const nameOf = (id: string, unit: string, name: string) => ({ id, unit, vendor: null, name, key: nameKey(name), start_date: null, end_date: null });
const notice = (id: string, over: Partial<LineNotice> = {}): LineNotice => ({
  id, member: "m-ana", unit: U.a, cents: 35_000, sent_on: "2026-12-18", bankAccount: null, ...over,
});
const ctx = (over: Partial<MatchLineContext> = {}): MatchLineContext => ({ names: [], notices: [], units, confirmed: [], owed: [], ...over });

const ZELLE_ANA = "Zelle payment from ANA LOPEZ BACoowfxtkvg";

describe("suggestPayers: each kind of evidence", () => {
  it("name: a saved name on payments points at its home", () => {
    const [s] = suggestPayers([row("r1", { name: ZELLE_ANA })], ctx({ names: [nameOf("n1", U.a, "Ana Lopez")] }));
    expect(s).toMatchObject({ rowId: "r1", unitId: U.a, reasons: ["name"], strength: "likely", noticeId: null });
  });

  it("notice: an open notice of the same cents in its window, to this account or none", () => {
    const [s] = suggestPayers([row("r1")], ctx({ notices: [notice("x1")] }));
    expect(s).toMatchObject({ unitId: U.a, memberId: "m-ana", noticeId: "x1", reasons: ["notice"], strength: "likely" });
    // Out of the window: 3 days before it was sent, or 15 after.
    expect(suggestPayers([row("r1", { date: "2026-12-15" })], ctx({ notices: [notice("x1")] }))).toEqual([]);
    expect(suggestPayers([row("r1", { date: "2027-01-02" })], ctx({ notices: [notice("x1")] }))).toEqual([]);
    // Another account's pay-to.
    expect(suggestPayers([row("r1")], ctx({ notices: [notice("x1", { bankAccount: "sav" })] }))).toEqual([]);
    expect(suggestPayers([row("r1")], ctx({ notices: [notice("x1", { bankAccount: "chk" })] }))[0]?.noticeId).toBe("x1");
    // Another amount.
    expect(suggestPayers([row("r1", { amount: "350.01" })], ctx({ notices: [notice("x1")] }))).toEqual([]);
  });

  it("unit_in_text: UNIT, APT or # and a known unit number, as a whole token", () => {
    expect(unitsInText("ONLINE TRANSFER UNIT 4B DUES", units)).toEqual([U.a]);
    expect(unitsInText("apt 12", units)).toEqual([U.c]);
    expect(unitsInText("#7 HOA", units)).toEqual([U.b]);
    expect(unitsInText("UNIT 4BX", units)).toEqual([]);
    expect(unitsInText("REMOTE DEPOSIT # 1", units)).toEqual([]);
    expect(unitsInText("UNIT 99", units)).toEqual([]);
    const [s] = suggestPayers([row("r1", { name: "ONLINE TRANSFER UNIT 4B" })], ctx());
    expect(s).toMatchObject({ unitId: U.a, reasons: ["unit_in_text"], strength: "likely" });
  });

  it("memory: past rows of the same payee confirmed as one home, at least twice", () => {
    const past = (id: string, unit: string) => ({ id, name: "ACH CREDIT ORIG CO NAME: J SMITH TRUST", merchant: null, unit });
    const r = row("r1", { name: "ACH CREDIT ORIG CO NAME: J SMITH TRUST" });
    expect(suggestPayers([r], ctx({ confirmed: [past("p1", U.b)] }))).toEqual([]);
    expect(suggestPayers([r], ctx({ confirmed: [past("p1", U.b), past("p2", U.b)] }))[0]).toMatchObject({ unitId: U.b, reasons: ["memory"], strength: "likely" });
    expect(suggestPayers([r], ctx({ confirmed: [past("p1", U.b), past("p2", U.b), past("p3", U.c)] }))).toEqual([]);
  });

  it("amount alone never suggests a home", () => {
    const owed = [{ memberId: "m-ana", unitId: U.a, account: null, cents: 35_000 }];
    const [s] = suggestPayers([row("r1")], ctx({ owed }));
    expect(s).toMatchObject({ unitId: null, memberId: null, strength: "pick", reasons: ["amount"], others: [{ unitId: U.a, memberId: "m-ana" }] });
  });
});

describe("suggestPayers: strength", () => {
  const owed = [{ memberId: "m-ana", unitId: U.a, account: null, cents: 35_000 }];

  it("name and notice agreeing is strong, and carries the notice", () => {
    const [s] = suggestPayers([row("r1", { name: ZELLE_ANA })], ctx({ names: [nameOf("n1", U.a, "Ana Lopez")], notices: [notice("x1")] }));
    expect(s).toMatchObject({ unitId: U.a, memberId: "m-ana", noticeId: "x1", reasons: ["name", "notice"], strength: "strong" });
  });

  it("name beats amount: the amount pointing elsewhere makes it a pick, never the amount's home", () => {
    const elsewhere = [{ memberId: "m-bo", unitId: U.b, account: null, cents: 35_000 }];
    const [s] = suggestPayers([row("r1", { name: ZELLE_ANA })], ctx({ names: [nameOf("n1", U.a, "Ana Lopez")], owed: elsewhere }));
    expect(s!.unitId).toBeNull();
    expect(s!.strength).toBe("pick");
    // Agreeing, the amount adds to the name.
    expect(suggestPayers([row("r1", { name: ZELLE_ANA })], ctx({ names: [nameOf("n1", U.a, "Ana Lopez")], owed }))[0]).toMatchObject({ unitId: U.a, strength: "strong", reasons: ["name", "amount"] });
  });

  it("the amount counts only for charges payable to the row's account", () => {
    const [s] = suggestPayers([row("r1")], ctx({ owed: [{ memberId: "m-ana", unitId: U.a, account: "sav", cents: 35_000 }] }));
    expect(s).toBeUndefined();
  });

  it("conflicting homes are a pick listing each, with no default", () => {
    const [s] = suggestPayers([row("r1", { name: ZELLE_ANA, merchant: "UNIT 7" })], ctx({ names: [nameOf("n1", U.a, "Ana Lopez")] }));
    expect(s).toMatchObject({ unitId: null, strength: "pick", reasons: ["name", "unit_in_text"] });
    expect(s!.others.map((o) => o.unitId).sort()).toEqual([U.a, U.b].sort());
  });

  it("a name shared by two homes is settled by the unit in the text", () => {
    const names = [nameOf("n1", U.a, "Ana Lopez"), nameOf("n2", U.c, "Ana Lopez")];
    expect(suggestPayers([row("r1", { name: ZELLE_ANA })], ctx({ names }))[0]).toMatchObject({ strength: "pick", unitId: null });
    expect(suggestPayers([row("r1", { name: ZELLE_ANA, merchant: "UNIT 12" })], ctx({ names }))[0]).toMatchObject({ unitId: U.c, reasons: ["name", "unit_in_text"], strength: "strong" });
  });
});

describe("suggestPayers: notices and rows used once", () => {
  it("two notices of the same amount settle nothing", () => {
    const notices = [notice("x1"), notice("x2", { member: "m-bo", unit: U.b })];
    expect(suggestPayers([row("r1")], ctx({ notices }))).toEqual([]);
  });

  it("…unless the name picks one", () => {
    const notices = [notice("x1"), notice("x2", { member: "m-bo", unit: U.b })];
    const [s] = suggestPayers([row("r1", { name: ZELLE_ANA })], ctx({ notices, names: [nameOf("n1", U.a, "Ana Lopez")] }));
    expect(s).toMatchObject({ unitId: U.a, noticeId: "x1", strength: "strong" });
  });

  it("one notice and two rows: the nearer row takes it; equally near, neither", () => {
    const got = suggestPayers([row("r1", { date: "2026-12-19" }), row("r2", { date: "2026-12-25" })], ctx({ notices: [notice("x1")] }));
    expect(got).toEqual([expect.objectContaining({ rowId: "r1", noticeId: "x1" })]);
    expect(suggestPayers([row("r1", { date: "2026-12-19" }), row("r2", { date: "2026-12-19" })], ctx({ notices: [notice("x1")] }))).toEqual([]);
  });

  it("each row gets at most one suggestion; matched, pending, outgoing, payout and proposed rows get none", () => {
    const n = { names: [nameOf("n1", U.a, "Ana Lopez")] };
    const rows = [
      row("ok", { name: ZELLE_ANA }),
      row("matched", { name: ZELLE_ANA, match_kind: "deposit" }),
      row("pending", { name: ZELLE_ANA, pending: true }),
      row("out", { name: ZELLE_ANA, amount: "-350.00" }),
      row("payout", { name: "STRIPE TRANSFER UNIT 4B" }),
      row("proposed", { name: ZELLE_ANA }),
    ];
    const got = suggestPayers(rows, ctx({ ...n, taken: new Set(["proposed"]) }));
    expect(got.map((s) => s.rowId)).toEqual(["ok"]);
  });
});

describe("methodFromRow", () => {
  it("reads Zelle from the bank's words, before a check's", () => {
    expect(methodFromRow({ name: ZELLE_ANA })).toBe("zelle");
    expect(methodFromRow({ name: "CHECK 1042" })).toBe("check");
    expect(methodFromRow({ name: "ACH CREDIT" })).toBe("ach");
  });
});
