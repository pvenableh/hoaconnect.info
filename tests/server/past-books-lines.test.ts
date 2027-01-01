/**
 * Past Years: labelling rows (docs/spec-past-books.md §4, §8.4, §11, §13, PB.4).
 *
 * The books start on 2026-01-01 (calendar fiscal year). "old" is an account
 * kept from statements (fund Operating) with twelve uploaded 2025 rows; "chk"
 * is linked, with one feed row before the start and one after.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, PERSONAS, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const KEEPER = { userId: uuid(306), memberId: uuid(316), grants: { bookkeeper: true } } as Who;
const WHO = { admin: PERSONAS.admin, treasurer: PERSONAS.board, owner: PERSONAS.owner, keeper: KEEPER };

const up = (n: number, amount: number, name = `ZELLE FROM PAYER ${n}`, extra: Record<string, unknown> = {}) => ({
  id: `up${n}`, organization: ORG, account: "old", source: "upload", external_id: `upload:imp:${n}`, date: `2025-03-${String(n).padStart(2, "0")}`,
  amount, name, merchant: null, pending: false, removed_at: null, match_kind: "none", unit: null, vendor: null, ...extra,
});

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track" }, books_start_date: "2026-01-01", fiscal_year_start_month: 1 } : o),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === (PERSONAS.admin.memberId as string) ? { ...m, role: ROLE.admin } : m)),
      { id: KEEPER.memberId, organization: ORG, user: KEEPER.userId, first_name: "Kay", last_name: "Books", status: "active", role: ROLE.pm, manager_permissions: { bookkeeper: true } },
    ],
    hoa_units: [
      { id: "u4b", organization: ORG, unit_number: "4B" },
      { id: "u5a", organization: ORG, unit_number: "5A" },
    ],
    finance_funds: [
      { id: "f-op", organization: ORG, kind: "operating", name: "Operating", status: "active" },
      { id: "f-sa", organization: ORG, kind: "special_assessment", name: "Special assessment", status: "active" },
    ],
    bank_accounts: [
      { id: "chk", organization: ORG, connection: "c1", external_id: "plaid-acct", name: "Operating checking", mask: "6789", status: "active", fund: "f-op" },
      { id: "old", organization: ORG, connection: null, external_id: "manual:x", name: "Old checking", mask: "1111", status: "statements", fund: "f-op" },
    ],
    bank_transactions: [
      up(1, 500, "ZELLE FROM JANE DOE"),
      up(2, 1000, "ZELLE FROM JOINT ACCOUNT"),
      ...Array.from({ length: 10 }, (_, i) => up(i + 3, -120, "GREEN LAWNS LLC")),
      { id: "feed-before", organization: ORG, account: "chk", source: "plaid", external_id: "p-b", date: "2025-12-30", amount: 380, name: "ZELLE FROM SAM LEE", pending: false, removed_at: null, unit: null },
      { id: "feed-after", organization: ORG, account: "chk", source: "plaid", external_id: "p-a", date: "2026-01-05", amount: 380, name: "ZELLE FROM SAM LEE", pending: false, removed_at: null, unit: null },
    ],
    bank_row_lines: [],
    past_years: [],
    payment_names: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
const h: Record<string, (e: any) => Promise<any>> = {};
const ev = (o: { query?: any; body?: any; params?: any }) => ({ __query: o.query, __body: o.body, __params: o.params }) as any;
const refused = (p: Promise<any>) => p.then((v) => ({ ok: v }), (e) => ({ status: e.statusCode, reason: e.data?.reason, data: e.data, message: e.statusMessage }));

const setLines = (rowId: string, lines: any[], extra: Record<string, unknown> = {}) => h.set!(ev({ params: { id: rowId }, body: { orgId: ORG, lines, ...extra } }));
const clear = (rowId: string) => h.clear!(ev({ params: { id: rowId }, query: { orgId: ORG } }));
const bulk = (body: Record<string, unknown>) => h.bulk!(ev({ body: { orgId: ORG, ...body } }));
const makeYear = (year: number) => h.yearPost!(ev({ body: { orgId: ORG, year } }));
const lines = () => state.db.bank_row_lines!;
const row = (id: string) => state.db.bank_transactions!.find((r) => r.id === id)!;

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  h.set = (await import("#core/server/api/org/past-books/rows/[id]/lines.put")).default;
  h.clear = (await import("#core/server/api/org/past-books/rows/[id]/lines.delete")).default;
  h.ignore = (await import("#core/server/api/org/past-books/rows/[id]/ignore.post")).default;
  h.bulk = (await import("#core/server/api/org/past-books/lines/bulk.post")).default;
  h.yearPost = (await import("#core/server/api/org/past-books/years/index.post")).default;
  h.yearsGet = (await import("#core/server/api/org/past-books/years/index.get")).default;
  h.yearRows = (await import("#core/server/api/org/past-books/years/[year]/index.get")).default;
  h.account = (await import("#core/server/api/org/past-books/accounts.post")).default;
});

beforeEach(() => {
  state.db = db();
  state.who = WHO.admin;
  fake.reset();
});

describe("setting and splitting a row", () => {
  it("one line labels a row, confirmed by the person, in its fiscal year (made on first use)", async () => {
    const res = await setLines("up3", [{ amount: -120, kind: "expense", category: "landscaping", fund: "f-op", vendor: (seed().hoa_vendors![0] as any).id }]);
    expect(res.row).toMatchObject({ id: "up3", state: "labelled", lines: [{ amount: -120, kind: "expense", category: "landscaping", confirmed: true }] });
    expect(state.db.past_years).toEqual([expect.objectContaining({ organization: ORG, year: 2025, scope_key: `${ORG}:2025`, source: "statements", state: "working", user_created: PERSONAS.admin.userId })]);
    expect(lines()[0]).toMatchObject({ row: "up3", past_year: state.db.past_years![0]!.id, position: 0, confirmed_by: PERSONAS.admin.userId, user_created: PERSONAS.admin.userId });
  });

  it("a split replaces the lines the row had", async () => {
    await setLines("up1", [{ amount: 500, kind: "owner_payment", unit: "u4b" }]);
    const res = await setLines("up1", [
      { amount: 380, kind: "owner_payment", unit: "u4b", fund: "f-op", category: "dues", forMonths: [{ month: "2025-03", amount: 380 }] },
      { amount: 120, kind: "owner_payment", unit: "u4b", fund: "f-sa", category: "assessment", forMonths: [{ month: "2025-03", amount: 120 }] },
    ]);
    expect(res.row.lines.map((l: any) => [l.amount, l.fund, l.forMonths])).toEqual([
      [380, "f-op", [{ month: "2025-03", amount: 380 }]],
      [120, "f-sa", [{ month: "2025-03", amount: 120 }]],
    ]);
    expect(lines()).toHaveLength(2);
    expect(lines()[0]).toMatchObject({ months_by: "person", for_months: [{ month: "2025-03", cents: 38000 }] });
  });

  it("a split that does not add up is refused with the difference, and nothing is written", async () => {
    const r = await refused(setLines("up1", [{ amount: 380, kind: "owner_payment", unit: "u4b" }, { amount: 100, kind: "owner_payment", unit: "u4b" }]));
    expect(r).toMatchObject({ status: 422, reason: "lines_do_not_add_up", data: { rows: [{ rowId: "up1", reason: "lines_do_not_add_up", gap: 20 }] } });
    expect(lines()).toHaveLength(0);
    expect(state.db.past_years).toHaveLength(0);
  });

  it("a wrong sign is refused", async () => {
    expect(await refused(setLines("up3", [{ amount: -120, kind: "owner_payment", unit: "u4b" }]))).toMatchObject({ status: 422, reason: "sign", data: { rows: [{ lineIndex: 0 }] } });
    expect(await refused(setLines("up1", [{ amount: 500, kind: "bank_fee" }]))).toMatchObject({ status: 422, reason: "sign" });
    expect(lines()).toHaveLength(0);
  });

  it("interest and fees take the account's fund and their fixed category", async () => {
    state.db.bank_transactions!.push(up(20, 1.25, "INTEREST PAID"));
    const res = await setLines("up20", [{ amount: 1.25, kind: "bank_interest" }]);
    expect(res.row.lines[0]).toMatchObject({ fund: "f-op", category: "bank_interest" });
  });

  it("Not ours is a line with a note, not the feed's ignore", async () => {
    const res = await h.ignore!(ev({ params: { id: "up2" }, body: { orgId: ORG, note: "Owner's personal deposit, wrong account" } }));
    expect(res.row).toMatchObject({ state: "labelled", lines: [{ kind: "not_ours", amount: 1000, note: "Owner's personal deposit, wrong account" }] });
    expect(row("up2").match_kind).toBe("none");
    expect((await refused(h.ignore!(ev({ params: { id: "up2" }, body: { orgId: ORG } })))).reason).toBe("needs_note");
  });

  it("clearing takes the lines off, and an uploaded row's home with them", async () => {
    await setLines("up1", [{ amount: 500, kind: "owner_payment", unit: "u4b" }]);
    expect(await clear("up1")).toMatchObject({ cleared: 1, row: { state: "unlabelled" } });
    expect(lines()).toHaveLength(0);
    expect(row("up1").unit).toBeNull();
  });
});

describe("only past rows", () => {
  it("a feed row before the start takes lines; one on or after it is refused", async () => {
    expect((await setLines("feed-before", [{ amount: 380, kind: "owner_payment", unit: "u5a" }])).row.state).toBe("labelled");
    expect(await refused(setLines("feed-after", [{ amount: 380, kind: "owner_payment", unit: "u5a" }]))).toMatchObject({ status: 409, reason: "after_start" });
    expect(await refused(clear("feed-after"))).toMatchObject({ status: 409, reason: "after_start" });
  });

  it("another community's row is not found", async () => {
    state.db.bank_transactions!.push({ ...up(30, 5), organization: "org-other" });
    expect(await refused(setLines("up30", [{ amount: 5, kind: "not_ours", note: "x" }]))).toMatchObject({ status: 404, reason: "not_found" });
  });
});

describe("a closed year refuses", () => {
  beforeEach(() => {
    state.db.past_years = [{ id: "y25", organization: ORG, year: 2025, scope_key: `${ORG}:2025`, source: "statements", state: "closed" }];
    state.db.bank_row_lines = [{ id: "l-old", organization: ORG, row: "up1", amount: 500, kind: "owner_payment", unit: "u4b", confirmed_by: PERSONAS.admin.userId }];
  });

  it("set, clear and bulk", async () => {
    expect(await refused(setLines("up1", [{ amount: 500, kind: "owner_payment", unit: "u5a" }]))).toMatchObject({ status: 409, reason: "year_closed" });
    expect(await refused(clear("up1"))).toMatchObject({ status: 409, reason: "year_closed" });
    expect(await refused(bulk({ rowIds: ["up3", "up4"], label: { kind: "expense", category: "landscaping", fund: "f-op" } }))).toMatchObject({ status: 409, reason: "year_closed" });
    expect(lines()).toEqual([expect.objectContaining({ id: "l-old", unit: "u4b" })]);
  });

  it("a reference-ledger year takes no statement lines", async () => {
    state.db.past_years![0]!.source = "reference_ledger";
    state.db.past_years![0]!.state = "working";
    expect(await refused(setLines("up1", [{ amount: 500, kind: "owner_payment", unit: "u5a" }]))).toMatchObject({ status: 409, reason: "other_source" });
  });
});

describe("bulk", () => {
  const ELEVEN = ["up2", ...Array.from({ length: 10 }, (_, i) => `up${i + 3}`)];

  it("a bulk label of 11 rows is one request, with the same Directus calls as one row", async () => {
    const one = await bulk({ rowIds: ["up3"], label: { kind: "expense", category: "landscaping", fund: "f-op" } });
    expect(one.rows).toHaveLength(1);
    const callsForOne = fake.calls.length;
    state.db = db();
    fake.reset();

    const items = ELEVEN.map((rowId) => {
      const r = row(rowId);
      return r.amount > 0
        ? { rowId, lines: [{ amount: 600, kind: "owner_payment", unit: "u4b" }, { amount: 400, kind: "owner_payment", unit: "u5a" }] }
        : { rowId, lines: [{ amount: -120, kind: "expense", category: "landscaping", fund: "f-op" }] };
    });
    const res = await bulk({ rows: items });
    expect(res.rows.map((r: any) => r.state)).toEqual(Array(11).fill("labelled"));
    expect(lines()).toHaveLength(12);
    const writes = fake.calls.filter((c: any) => c.op !== "readItems" && c.op !== "readItem" && c.op !== "aggregate");
    expect(writes.filter((c: any) => c.collection === "bank_row_lines").map((c: any) => c.op)).toEqual(["createItems", "updateItems"]);
    expect(fake.calls.length).toBeLessThanOrEqual(callsForOne + 1);
  });

  it("one bad row refuses them all, naming it", async () => {
    const r = await refused(bulk({ rows: [
      { rowId: "up3", lines: [{ amount: -120, kind: "expense", category: "landscaping", fund: "f-op" }] },
      { rowId: "up4", lines: [{ amount: -100, kind: "expense", category: "landscaping", fund: "f-op" }] },
    ] }));
    expect(r).toMatchObject({ status: 422, reason: "lines_do_not_add_up", data: { rows: [{ rowId: "up4", gap: -20 }] } });
    expect(lines()).toHaveLength(0);
  });

  it("at most 500 rows", async () => {
    expect((await refused(bulk({ rowIds: Array.from({ length: 501 }, (_, i) => `r${i}`), label: { kind: "not_ours", note: "x" } }))).reason).toBe("too_many_rows");
  });
});

describe("the payer's name (§4.1)", () => {
  it("a single-home label puts the home on the row and remembers the payer's name through the party writer", async () => {
    const res = await setLines("up1", [
      { amount: 380, kind: "owner_payment", unit: "u4b", category: "dues" },
      { amount: 120, kind: "owner_payment", unit: "u4b", category: "late_fee" },
    ]);
    expect(res.remembered).toEqual(["JANE DOE"]);
    expect(row("up1")).toMatchObject({ unit: "u4b", vendor: null, party_by: PERSONAS.admin.userId });
    expect(state.db.payment_names).toEqual([expect.objectContaining({ organization: ORG, unit: "u4b", name: "JANE DOE", added_by: PERSONAS.admin.userId })]);
    // Labelling it again remembers nothing new.
    expect((await setLines("up1", [{ amount: 500, kind: "owner_payment", unit: "u4b" }])).remembered).toEqual([]);
    expect(state.db.payment_names).toHaveLength(1);
  });

  it("a multi-home split remembers none and leaves the row's home empty", async () => {
    row("up2").unit = "u4b";
    const res = await setLines("up2", [{ amount: 600, kind: "owner_payment", unit: "u4b" }, { amount: 400, kind: "owner_payment", unit: "u5a" }]);
    expect(res.remembered).toEqual([]);
    expect(state.db.payment_names).toHaveLength(0);
    expect(row("up2").unit).toBeNull();
  });

  it("a different home already on the row asks first", async () => {
    row("up1").unit = "u5a";
    expect(await refused(setLines("up1", [{ amount: 500, kind: "owner_payment", unit: "u4b" }]))).toMatchObject({ status: 409, reason: "party_differs", data: { rows: [{ rowId: "up1" }] } });
    expect(lines()).toHaveLength(0);
    await setLines("up1", [{ amount: 500, kind: "owner_payment", unit: "u4b" }], { replaceParty: true });
    expect(row("up1").unit).toBe("u4b");
  });

  it("a bulk of several rows from one payer remembers the name once", async () => {
    state.db.bank_transactions!.push(up(21, 500, "ZELLE FROM JANE DOE"));
    const res = await bulk({ rowIds: ["up1", "up21"], label: { kind: "owner_payment", unit: "u4b" } });
    expect(res.remembered).toEqual(["JANE DOE"]);
    expect(state.db.payment_names).toHaveLength(1);
    expect([row("up1").unit, row("up21").unit]).toEqual(["u4b", "u4b"]);
  });
});

describe("who (§11)", () => {
  it("a bookkeeper labels and cannot upload", async () => {
    state.who = WHO.keeper;
    expect((await setLines("up3", [{ amount: -120, kind: "expense", category: "landscaping", fund: "f-op" }])).row.state).toBe("labelled");
    expect(lines()[0]!.confirmed_by).toBe(KEEPER.userId);
    expect(await refused(h.account!(ev({ body: { orgId: ORG, name: "Old savings" } })))).toMatchObject({ status: 403 });
    expect(await refused(makeYear(2024))).toMatchObject({ status: 403 });
  });

  it("an owner cannot label; the demo is read only", async () => {
    state.who = WHO.owner;
    expect(await refused(setLines("up3", [{ amount: -120, kind: "expense", category: "landscaping", fund: "f-op" }]))).toMatchObject({ status: 403 });
    state.who = WHO.admin;
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.is_demo = true;
    expect(await refused(setLines("up3", [{ amount: -120, kind: "expense", category: "landscaping", fund: "f-op" }]))).toMatchObject({ reason: "demo_read_only" });
  });
});

describe("years (§8.4)", () => {
  it("makes a fiscal year once; a year not before the start is refused", async () => {
    state.who = WHO.treasurer;
    expect(await makeYear(2025)).toMatchObject({ already: false, year: { year: 2025, source: "statements", state: "working" } });
    expect(await makeYear(2025)).toMatchObject({ already: true });
    expect(state.db.past_years).toHaveLength(1);
    expect(await refused(makeYear(2026))).toMatchObject({ status: 409, reason: "after_start" });
  });

  it("a fiscal year from July: 2026 holds Jul 2025 – Jun 2026, cut at the start", async () => {
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.fiscal_year_start_month = 7;
    expect((await makeYear(2026)).year.year).toBe(2026);
    expect(await refused(makeYear(2027))).toMatchObject({ reason: "after_start" });
    await setLines("feed-before", [{ amount: 380, kind: "owner_payment", unit: "u5a" }]);
    expect(lines()[0]!.past_year).toBe(state.db.past_years!.find((y) => y.year === 2026)!.id);
  });

  it("progress per year: labelled, not yet, and the dollars not labelled", async () => {
    await setLines("up1", [{ amount: 500, kind: "owner_payment", unit: "u4b" }]);
    state.db.bank_row_lines!.push({ id: "sugg", organization: ORG, row: "up2", amount: 1000, kind: "owner_payment", unit: "u5a", suggested_from: "dues_amount", confirmed_by: null });
    const res = await h.yearsGet!(ev({ query: { orgId: ORG } }));
    expect(res).toMatchObject({ startDate: "2026-01-01", canLabel: true });
    expect(res.years).toEqual([expect.objectContaining({ year: 2025, rows: 13, labelled: 1, unlabelled: 12, partly: 0, notLabelled: 1000 + 1200 + 380, state: "working", ownerNotes: 0 })]);
  });

  it("counts owners' messages with no answer on their year, for the count on Setup", async () => {
    await makeYear(2025);
    state.db.past_year_notes = [
      { id: "n1", organization: ORG, year: 2025, state: "open" },
      { id: "n2", organization: ORG, year: 2025, state: "answered" },
      { id: "n3", organization: "another-org", year: 2025, state: "open" },
    ];
    const res = await h.yearsGet!(ev({ query: { orgId: ORG } }));
    expect(res.years[0]).toMatchObject({ year: 2025, ownerNotes: 1 });
  });
});

describe("months the board typed (spec-finance-year-parts §2.3)", () => {
  it("refuse no worksheet year, by hand or on first label", async () => {
    state.db.month_totals = [{ id: "t1", organization: ORG, month: "2025-03", set_aside_at: null }];
    expect((await makeYear(2025)).year.year).toBe(2025);
    await setLines("up1", [{ amount: 500, kind: "owner_payment", unit: "u4b" }]);
    expect(lines()).toHaveLength(1);
  });
});

describe("one year's rows, for the labelling screen", () => {
  const year = (y: number | string) => h.yearRows!(ev({ params: { year: String(y) }, query: { orgId: ORG } }));

  it("answers the past rows of that year with their lines and the pick lists", async () => {
    await setLines("up3", [{ amount: -120, kind: "expense", category: "landscaping", fund: "f-op" }]);
    const res = await year(2025);
    expect(res.rows).toHaveLength(13);
    expect(res.rows.map((r: any) => r.id)).not.toContain("feed-after");
    expect(res.rows.find((r: any) => r.id === "up3").lines).toEqual([expect.objectContaining({ amount: -120, category: "landscaping", confirmed: true })]);
    expect(res).toMatchObject({ year: 2025, state: "working", startDate: "2026-01-01", canLabel: true, canUpload: true });
    expect(res.units).toEqual([{ id: "u4b", label: "Unit 4B" }, { id: "u5a", label: "Unit 5A" }]);
    expect(res.accounts.map((a: any) => [a.id, a.fund])).toEqual([["chk", "f-op"], ["old", "f-op"]]);
    expect((await year(2024)).rows).toEqual([]);
  });

  it("a bookkeeper reads and labels but cannot upload; an owner reads nothing", async () => {
    state.who = WHO.keeper;
    expect(await year(2025)).toMatchObject({ canLabel: true, canUpload: false });
    state.who = WHO.owner;
    expect(await refused(year(2025))).toMatchObject({ status: 403 });
    state.who = WHO.admin;
    expect(await refused(year("abc"))).toMatchObject({ status: 400, reason: "bad_year" });
  });
});

describe("an account with no fund counts as Operating (docs/spec-bank-history-import.md F4, F12)", () => {
  const rowsOf = async () => (await h.yearRows!(ev({ params: { year: "2025" }, query: { orgId: ORG } }))) as any;
  beforeEach(() => {
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.modules = { board: true, finance_level: "track", funds: true };
    delete (state.db.bank_accounts!.find((a) => a.id === "old") as any).fund;
  });

  it("answers the fund, and a group confirms with nothing labelled before", async () => {
    expect((await rowsOf()).accounts.find((a: any) => a.id === "old").fund).toBe("f-op");
    await bulk({ rowIds: ["up3", "up4"], label: { kind: "expense", category: "landscaping" } });
    expect(lines().map((l) => l.fund)).toEqual(["f-op", "f-op"]);
  });

  it("an owner payment with no fund stays not split", async () => {
    await setLines("up1", [{ amount: 500, kind: "owner_payment", unit: "u4b" }]);
    expect(lines()[0]!.fund).toBeNull();
  });
});

describe("clearing a label takes an uploaded row's home with it (F5)", () => {
  it("clearing and relabelling leave no home; a bank feed row keeps its own", async () => {
    await setLines("up1", [{ amount: 500, kind: "owner_payment", unit: "u4b" }]);
    expect(row("up1").unit).toBe("u4b");
    await setLines("up1", [{ amount: 500, kind: "other_income", note: "Refund", fund: "f-op" }]);
    expect(row("up1").unit).toBeNull();
    await setLines("up1", [{ amount: 500, kind: "owner_payment", unit: "u4b" }]);
    await clear("up1");
    expect(row("up1").unit).toBeNull();
    await setLines("feed-before", [{ amount: 380, kind: "owner_payment", unit: "u4b" }]);
    await clear("feed-before");
    expect(row("feed-before").unit).toBe("u4b");
  });

  it("the year answers what the bank said about an uploaded row", async () => {
    Object.assign(row("up1"), { note: "Slip 1042 · Check deposit" });
    const rows = ((await h.yearRows!(ev({ params: { year: "2025" }, query: { orgId: ORG } }))) as any).rows;
    expect(rows.find((r: any) => r.id === "up1")).toMatchObject({ uploaded: true, bankNote: "Slip 1042 · Check deposit" });
    expect(rows.find((r: any) => r.id === "feed-before")).toMatchObject({ uploaded: false, bankNote: null });
  });
});

describe("whose home a sender is (docs/spec-bank-history-import.md F7)", () => {
  const yearRows = async () => ((await h.yearRows!(ev({ params: { year: "2025" }, query: { orgId: ORG } }))) as any).rows as any[];

  it("is read from the person on the home, and from a label once there is one", async () => {
    state.db.hoa_members = [...(state.db.hoa_members ?? []), { id: "m-jane", organization: ORG, first_name: "Jane", last_name: "Doe" }];
    state.db.hoa_member_units = [{ id: "mu1", unit_id: "u4b", member_id: "m-jane", member_type: "owner", start_date: null, end_date: null, status: "published" }];
    state.db.bank_transactions!.push(up(21, 500, "ZELLE FROM JANE DOE"), up(22, 77, "ZELLE FROM PAT NOBODY"), up(23, 77, "ZELLE FROM PAT NOBODY"));
    let rows = await yearRows();
    expect(rows.find((r) => r.id === "up21").suggestion).toMatchObject({ kind: "owner_payment", unit: "u4b", suggestedReason: "Jane Doe owned Unit 4B then" });
    expect(rows.find((r) => r.id === "up22").suggestion).toBeNull();
    await setLines("up22", [{ amount: 77, kind: "owner_payment", unit: "u5a" }]);
    rows = await yearRows();
    expect(rows.find((r) => r.id === "up23").suggestion).toMatchObject({ unit: "u5a", suggestedReason: "Labelled Unit 5A before" });
  });
});

describe("a transfer's two sides (docs/spec-bank-history-import.md F10)", () => {
  const sides = () => {
    state.db.bank_accounts!.push({ id: "sav", organization: ORG, connection: null, external_id: "manual:y", name: "Savings", mask: "2222", status: "statements", fund: "f-sa" });
    state.db.bank_transactions!.push(
      up(21, -700, "Online Transfer to MMA ...2222 transaction#: 5 03/05"),
      up(22, 700, "Online Transfer from CHK ...1111 transaction#: 5", { account: "sav", date: "2025-03-21" }),
    );
  };

  it("labelling one labels the other, and clearing one clears both", async () => {
    sides();
    const years = ((await h.yearRows!(ev({ params: { year: "2025" }, query: { orgId: ORG } }))) as any).rows;
    expect(years.find((r: any) => r.id === "up21").suggestion).toMatchObject({ kind: "transfer", otherRow: "up22" });
    const res = await setLines("up21", [{ amount: -700, kind: "transfer", otherRow: "up22" }]);
    expect(res.row.id).toBe("up21");
    expect(res.rows.map((r: any) => r.id)).toEqual(["up21", "up22"]);
    expect(lines().map((l) => [l.row, l.other_row, l.amount])).toEqual([["up21", "up22", -700], ["up22", "up21", 700]]);
    expect((await clear("up22")).rows.map((r: any) => r.id).sort()).toEqual(["up21", "up22"]);
    expect(lines()).toHaveLength(0);
  });

  it("a side that is already labelled is left alone", async () => {
    sides();
    await setLines("up22", [{ amount: 700, kind: "other_income", note: "Gift", fund: "f-op" }]);
    await setLines("up21", [{ amount: -700, kind: "transfer", otherRow: "up22" }]);
    expect(lines().filter((l) => l.row === "up22")).toEqual([expect.objectContaining({ kind: "other_income" })]);
    await clear("up21");
    expect(lines()).toHaveLength(1);
  });

  it("a transfer with no other side is still offered as a partner", async () => {
    sides();
    await setLines("up22", [{ amount: 700, kind: "transfer" }]);
    const rows = ((await h.yearRows!(ev({ params: { year: "2025" }, query: { orgId: ORG } }))) as any).rows;
    expect(rows.find((r: any) => r.id === "up21").suggestion).toMatchObject({ kind: "transfer", otherRow: "up22" });
  });
});

describe("a refund is an expense that is money in, on an uploaded row (F18)", () => {
  it("saves on an uploaded row and not on a bank feed row", async () => {
    const res = await setLines("up1", [{ amount: 500, kind: "expense", category: "utilities", fund: "f-op" }]);
    expect(res.row.lines[0]).toMatchObject({ kind: "expense", amount: 500 });
    expect(await refused(setLines("feed-before", [{ amount: 380, kind: "expense", category: "utilities", fund: "f-op" }]))).toMatchObject({ status: 422, reason: "sign" });
  });

  it("a returned payment is suggested with what the payee's payments are", async () => {
    state.db.bank_transactions!.push(up(21, -80, "Online Payment 1 To Sample Locksmith 03/01"), up(22, 80, "Credit Return: Online Payment 1 To Sample Locksmith"));
    await setLines("up21", [{ amount: -80, kind: "expense", category: "maintenance", fund: "f-op" }]);
    const rows = ((await h.yearRows!(ev({ params: { year: "2025" }, query: { orgId: ORG } }))) as any).rows;
    expect(rows.find((r: any) => r.id === "up22").suggestion).toMatchObject({ kind: "expense", category: "maintenance", suggestedReason: "A returned payment" });
  });
});

describe("loan lines (docs/plan-loan-tracking.md §4.1)", () => {
  beforeEach(() => {
    state.db.hoa_loans = [
      { id: "loan", organization: ORG, title: "Roof loan", fund: "f-sa", status: "active", start_date: "2025-01-01" },
      { id: "gone", organization: ORG, title: "Removed", fund: null, status: "removed", start_date: "2025-01-01" },
      { id: "theirs", organization: "other-org", title: "Theirs", fund: null, status: "active", start_date: "2025-01-01" },
    ];
  });

  it("a payment splits into interest and principal, both in the loan's fund", async () => {
    const res = await setLines("up3", [
      { amount: -20, kind: "expense", category: "loan_interest", loan: "loan" },
      { amount: -100, kind: "loan_principal", loan: "loan", fund: "f-op" },
    ]);
    expect(res.row.lines.map((l: any) => [l.kind, l.loan, l.category])).toEqual([["expense", "loan", "loan_interest"], ["loan_principal", "loan", null]]);
    expect(lines().map((l) => l.loan)).toEqual(["loan", "loan"]);
  });

  it("a draw needs money in and a loan of this community that is not removed", async () => {
    expect((await setLines("up1", [{ amount: 500, kind: "loan_draw", loan: "loan" }])).row.state).toBe("labelled");
    for (const loan of [undefined, "gone", "theirs"]) {
      expect(await refused(setLines("up2", [{ amount: 1000, kind: "loan_draw", loan }]))).toMatchObject({ data: { rows: [{ reason: "needs_loan" }] } });
    }
    expect(await refused(setLines("up3", [{ amount: -120, kind: "loan_draw", loan: "loan" }]))).toMatchObject({ data: { rows: [{ reason: "sign" }] } });
  });

  it("the split preview writes nothing, its lines label as they are, and a closed year is left and named", async () => {
    const split = (await import("#core/server/utils/loan-split")).previewLoanSplit;
    const ask = () => split(ev({}), "loan", { orgId: ORG, rowIds: ["up3"], interest: { up3: "20" } });
    // The route checks the loan's id is one.
    state.db.hoa_loans![0]!.id = "11111111-1111-4111-8111-111111111111";
    const run = (body: Record<string, unknown> = {}) => split(ev({}), "11111111-1111-4111-8111-111111111111", { orgId: ORG, rowIds: ["up3"], ...body });
    await expect(ask()).rejects.toMatchObject({ statusCode: 404 });
    const got = await run({ interest: { up3: "20" } });
    expect(lines()).toHaveLength(0);
    expect(got.rows.map((r) => [r.rowId, r.interest, r.principal])).toEqual([["up3", 2000, 10000]]);
    const res = await setLines("up3", got.rows[0]!.lines);
    expect(res.row.lines.map((l: any) => [l.kind, l.amount])).toEqual([["expense", -20], ["loan_principal", -100]]);

    state.db.past_years![0]!.state = "closed";
    await setLines("up3", [{ amount: -120, kind: "expense", category: "other" }]).catch(() => {});
    state.db.bank_row_lines = [{ id: "old", organization: ORG, row: "up3", amount: -120, kind: "expense", category: "other", note: "Loan payment", confirmed_by: "u" }];
    expect(await run()).toMatchObject({ rows: [], closedYears: [2025], kept: 1 });
  });

  it("the year lists the loans a line may name, and none where there are none", async () => {
    const year = () => h.yearRows!(ev({ params: { year: "2025" }, query: { orgId: ORG } }));
    expect((await year()).loans).toEqual([{ id: "loan", name: "Roof loan", fund: "f-sa" }]);
    state.db.hoa_loans = [];
    expect(await year()).not.toHaveProperty("loans");
  });
});
