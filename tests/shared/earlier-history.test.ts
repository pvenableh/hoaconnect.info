/**
 * Earlier history for owners (docs/spec-past-books.md §10, plan §2.7, PB.7a):
 * the ownership-date cut, no bank wording in the answer, suggestions read as
 * nothing, a two-home owner's homes apart, the reference ledger's rows.
 */
import { describe, expect, it } from "vitest";
import {
  earlierHistory, homesWithoutStart, methodWord, monthOwned, NOTHING_CARRIED, ownedOn, ownershipOf, REFERENCE_HEADING, STATEMENTS_HEADING, type EarlierHistoryInput, type HistoryLine,
} from "#core/shared/money/earlier-history";

const MONTHS = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);
const owed = MONTHS.map((month) => ({ month, lines: [{ title: "Dues", cents: 40_000 }] }));

/** A $400.00 payment for `month`, paid on `date`, by a named payer through Zelle. */
const pay = (month: string, date: string, extra: Partial<HistoryLine> = {}): HistoryLine => ({
  kind: "owner_payment",
  unitId: "u4b",
  cents: 40_000,
  forMonths: [{ month, cents: 40_000 }],
  confirmed: true,
  confirmedAt: "2026-12-01T10:00:00Z",
  rowDate: date,
  rowName: "ZELLE FROM JANE Q SELLER REF 88812345",
  rowMerchant: null,
  ...extra,
});

const base = (over: Partial<EarlierHistoryInput> = {}): EarlierHistoryInput => ({
  year: 2026,
  source: "statements",
  unitId: "u4b",
  unitLabel: "Unit 4B",
  months: MONTHS,
  ownership: [{ start: null, end: null }],
  lines: MONTHS.map((m) => pay(m, `${m}-02`)),
  owed,
  broughtForward: [],
  sharedAt: "2027-02-01T00:00:00Z",
  ...over,
});

describe("the ownership-date cut", () => {
  it("a home bought on Jun 15 shows June onward, and no payment dated before the sale", () => {
    const y = earlierHistory(base({ ownership: [{ start: "2026-06-15", end: null }], lines: [...MONTHS.map((m) => pay(m, `${m}-02`)), pay("2026-06", "2026-06-20")] }))!;
    expect(y.months.map((m) => m.month)).toEqual(MONTHS.slice(5));
    const june = y.months[0]!;
    // The seller paid June on Jun 2: not shown. The buyer's own Jun 20 payment is.
    expect(june).toMatchObject({ partOwned: true, owedCents: 40_000, paidCents: 40_000, payments: [{ date: "2026-06-20", cents: 40_000, method: "Zelle" }] });
    expect(y.months.every((m) => m.payments.every((p) => p.date >= "2026-06-15"))).toBe(true);
    expect(y.ownedWords).toBe("Shown from Jun 15, 2026, when the home became yours.");
  });

  it("a seller sees up to the sale only", () => {
    const y = earlierHistory(base({ ownership: [{ start: null, end: "2026-03-31" }] }))!;
    expect(y.months.map((m) => m.month)).toEqual(MONTHS.slice(0, 3));
    expect(y.owedCents).toBe(120_000);
    expect(y.paidCents).toBe(120_000);
    expect(y.ownedWords).toBe("Shown up to Mar 31, 2026, while the home was yours.");
  });

  it("an owner who held the home on no day of the year gets nothing", () => {
    expect(earlierHistory(base({ ownership: [{ start: "2027-01-01", end: null }] }))).toBeNull();
    expect(earlierHistory(base({ ownership: [{ start: null, end: "2025-12-31" }] }))).toBeNull();
    expect(earlierHistory(base({ ownership: [] }))).toBeNull();
  });

  it("a January paid on Dec 28 the year before counts in January, dated as paid", () => {
    const y = earlierHistory(base({ lines: [pay("2026-01", "2025-12-28")] }))!;
    expect(y.months[0]).toMatchObject({ month: "2026-01", paidCents: 40_000, payments: [{ date: "2025-12-28" }] });
    expect(y.differenceCents).toBe(40_000 * 11);
    expect(y.footWords).toBe("Short by $4,400.00");
  });

  it("helpers: ownedOn and monthOwned keep both ends", () => {
    const own = [{ start: "2026-06-15", end: "2026-09-30" }];
    expect([ownedOn("2026-06-14", own), ownedOn("2026-06-15", own), ownedOn("2026-09-30", own), ownedOn("2026-10-01", own)]).toEqual([false, true, true, false]);
    expect([monthOwned("2026-05", own), monthOwned("2026-06", own), monthOwned("2026-07", own), monthOwned("2026-09", own)]).toEqual(["none", "part", "all", "all"]);
  });
});

describe("what the answer never carries", () => {
  it("no bank wording, payer, reference number, account or note", () => {
    const lines = [
      pay("2026-03", "2026-03-03", { rowName: "ZELLE FROM PAT TENANT 4B ACCT 123456789", rowMerchant: "Chase ••6789" }),
      pay("2026-04", "2026-04-03", { rowName: "CHECK 1042 MOTHER IN LAW", rowMerchant: null }),
    ];
    const text = JSON.stringify(earlierHistory(base({ lines })));
    for (const word of ["ZELLE FROM", "PAT", "TENANT", "123456789", "Chase", "6789", "1042", "MOTHER", "SELLER", "88812345"]) expect(text).not.toContain(word);
    expect(text).toContain('"method":"Zelle"');
    expect(text).toContain('"method":"Check"');
  });

  it("a line no person confirmed reads as nothing", () => {
    const y = earlierHistory(base({ lines: [pay("2026-02", "2026-02-02", { confirmed: false })] }))!;
    expect(y.paidCents).toBe(0);
    expect(y.months[1]!.payments).toEqual([]);
  });

  it("another home's lines are left out: a two-home owner sees each home apart", () => {
    const lines = [pay("2026-01", "2026-01-02"), pay("2026-01", "2026-01-02", { unitId: "u7", cents: 90_000, forMonths: [{ month: "2026-01", cents: 90_000 }] })];
    const a = earlierHistory(base({ lines }))!;
    const b = earlierHistory(base({ lines, unitId: "u7", unitLabel: "Unit 7" }))!;
    expect([a.unitLabel, a.paidCents]).toEqual(["Unit 4B", 40_000]);
    expect([b.unitLabel, b.paidCents]).toEqual(["Unit 7", 90_000]);
  });

  it("method words: check, Zelle, else a bank transfer", () => {
    expect(methodWord({ rowName: "CHECK 1042" })).toBe("Check");
    expect(methodWord({ rowName: "Zelle payment from J" })).toBe("Zelle");
    expect(methodWord({ rowName: "ACH CREDIT" })).toBe("Bank transfer");
  });
});

describe("the foot", () => {
  it("links to a balance brought forward, or says none was", () => {
    expect(earlierHistory(base())!.broughtForwardWords).toBe(NOTHING_CARRIED);
    const y = earlierHistory(base({ broughtForward: [{ cents: 40_000, postedAt: "2027-01-15T14:00:00Z" }] }))!;
    expect(y.broughtForwardWords).toBe("$400.00 was added to your account on Jan 15, 2027 as Balance brought forward.");
    expect(y.heading).toBe(STATEMENTS_HEADING);
  });

  it("a month with two charges names them; paid ahead and a refund show on their own", () => {
    const two = owed.map((m) => (m.month === "2026-03" ? { month: m.month, lines: [{ title: "Dues", cents: 40_000 }, { title: "Roof", cents: 120_000 }] } : m));
    const lines = [
      pay("2026-03", "2026-03-14", { cents: 160_000, forMonths: [{ month: "2026-03", cents: 160_000 }] }),
      { ...pay("2027-01", "2026-12-20"), kind: "paid_ahead", forMonths: [{ month: "2027-01", cents: 40_000 }] },
      { ...pay("2026-05", "2026-05-09"), kind: "owner_refund", cents: -5_000, forMonths: null },
    ];
    const y = earlierHistory(base({ owed: two, lines }))!;
    expect(y.months[2]).toMatchObject({ owedCents: 160_000, paidCents: 160_000, owedParts: [{ title: "Dues", cents: 40_000 }, { title: "Roof", cents: 120_000 }] });
    expect(y.extras).toEqual([
      { date: "2026-05-09", label: "Refunded to you", cents: -5_000 },
      { date: "2026-12-20", label: "Paid ahead, for after this year", cents: 40_000 },
    ]);
  });

  it("says Updated when a line was confirmed after the year was shared", () => {
    expect(earlierHistory(base())!.updatedWords).toBeNull();
    const y = earlierHistory(base({ lines: [pay("2026-03", "2026-03-03", { confirmedAt: "2027-03-04T09:00:00Z" })] }))!;
    expect(y.updatedWords).toBe("Updated Mar 4");
  });
});

describe("one payment split into lines (PB.9)", () => {
  it("dues and an assessment from one bank row read as one payment; two rows on one day stay two", () => {
    const lines = [
      pay("2026-01", "2026-01-10", { rowId: "r1", cents: 20_000, forMonths: [{ month: "2026-01", cents: 20_000 }] }),
      pay("2026-01", "2026-01-10", { rowId: "r1", cents: 10_000, forMonths: [{ month: "2026-01", cents: 10_000 }] }),
      pay("2026-02", "2026-02-10", { rowId: "r2", cents: 15_000, forMonths: [{ month: "2026-02", cents: 15_000 }] }),
      pay("2026-02", "2026-02-10", { rowId: "r3", cents: 15_000, forMonths: [{ month: "2026-02", cents: 15_000 }] }),
    ];
    const y = earlierHistory(base({ lines }))!;
    expect(y.months[0]!.payments).toEqual([{ date: "2026-01-10", cents: 30_000, method: "Zelle" }]);
    expect(y.months[0]!.paidCents).toBe(30_000);
    expect(y.months[1]!.payments).toHaveLength(2);
  });
});

describe("the reference ledger", () => {
  it("dated rows inside the ownership, charged and paid, headed as earlier records", () => {
    const y = earlierHistory(base({
      source: "reference_ledger",
      lines: [],
      owed: null,
      ownership: [{ start: "2026-02-01", end: null }],
      reference: [
        { date: "2026-01-01", description: "Dues (seller)", chargedCents: 40_000, paidCents: 40_000 },
        { date: "2026-02-01", description: "Dues", chargedCents: 40_000, paidCents: 0 },
        { date: "2026-02-10", description: "Payment", chargedCents: 0, paidCents: 30_000 },
      ],
    }))!;
    expect(y.heading).toBe(REFERENCE_HEADING);
    expect(y.entries.map((e) => e.date)).toEqual(["2026-02-01", "2026-02-10"]);
    expect([y.owedCents, y.paidCents, y.differenceCents]).toEqual([40_000, 30_000, 10_000]);
    expect(y.footWords).toBe("Charged $400.00, paid $300.00. Short by $100.00.");
    expect(y.broughtForwardWords).toBeNull();
  });
});

describe("whose links count", () => {
  it("owners only: a tenant, a representative and an archived link count for nothing", () => {
    const own = ownershipOf([
      { unitId: "u1", memberType: "owner", start: "2020-01-01", end: null },
      { unitId: "u2", memberType: "tenant" },
      { unitId: "u3", memberType: "representative" },
      { unitId: "u4", memberType: null, memberDefault: "owner", start: null, end: "2026-05-31" },
      { unitId: "u5", memberType: null, memberDefault: "tenant" },
      { unitId: "u6", memberType: "owner", archived: true },
    ]);
    expect([...own.keys()]).toEqual(["u1"]);
  });

  it("an owner link with no start date is not shown, and names its home for the share check (PB.9)", () => {
    const links = [
      { unitId: "u1", memberType: "owner", start: "2020-01-01", end: null },
      { unitId: "u4", memberType: null, memberDefault: "owner", start: null, end: "2026-05-31" },
      { unitId: "u5", memberType: "owner", start: null, end: "2025-12-31" },
      { unitId: "u6", memberType: "owner", start: null, end: null, archived: true },
      { unitId: "u7", memberType: "tenant", start: null, end: null },
      { unitId: "u8", memberType: "owner", start: null, end: null },
    ];
    expect([...ownershipOf(links).keys()]).toEqual(["u1"]);
    expect(homesWithoutStart(links, "2026-01-01")).toEqual(["u4", "u8"]);
    expect(homesWithoutStart(links, "2025-01-01")).toEqual(["u4", "u5", "u8"]);
  });
});
