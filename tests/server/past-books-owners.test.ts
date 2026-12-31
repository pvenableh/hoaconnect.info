/**
 * Earlier history for owners (docs/spec-past-books.md §10, §11, §13; plan
 * §2.7; package PB.7a). 2026 was rebuilt from statements: dues $400 a month.
 * Unit 1 was sold on Jun 15, 2026 by Sela to Bea; Cy owns units 2 and 3; Ty
 * rents unit 1. Every home paid each month on the 2nd by Zelle; unit 1's June
 * was paid by the seller on Jun 2.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { booksRowsFrom, checkBooks } from "#core/shared/money/books-check";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});
const stored: Array<{ orgId: string; record: string; filename?: string }> = [];
vi.mock("#core/server/utils/private-uploads", async (orig) => ({
  ...(await orig<any>()),
  storeRecordUpload: async (orgId: string, _user: string, part: any, rules: any) => {
    stored.push({ orgId, record: rules.record, filename: part?.filename });
    return { id: "photo-1", filename: part?.filename ?? "photo.jpg", type: "image/jpeg" };
  },
}));
vi.mock("#core/server/utils/asset-stream", () => ({ streamDirectusFile: async (_e: any, file: any) => ({ streamed: file.id }) }));

const PERSON = (n: number, first: string) => ({ userId: uuid(400 + n), memberId: uuid(500 + n), first });
const P = { sela: PERSON(1, "Sela"), bea: PERSON(2, "Bea"), cy: PERSON(3, "Cy"), ty: PERSON(4, "Ty") };
const WHO = {
  admin: PERSONAS.admin,
  ann: { ...PERSONAS.board, office: "treasurer" } as Who,
  sela: { userId: P.sela.userId, memberId: P.sela.memberId } as Who,
  bea: { userId: P.bea.userId, memberId: P.bea.memberId } as Who,
  cy: { userId: P.cy.userId, memberId: P.cy.memberId } as Who,
  ty: { userId: P.ty.userId, memberId: P.ty.memberId } as Who,
};
const MONTHS = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);

/** One Zelle row per home and month, paid on the 2nd, its line confirmed. */
function paid(unit: string, month: string, cents = 40_000) {
  const id = `${unit}-${month}`;
  return {
    row: { id, organization: ORG, account: "chk", source: "upload", external_id: `upload:${id}`, date: `${month}-02`, amount: cents / 100, name: `ZELLE FROM PAYER ${unit.toUpperCase()} REF 99887766`, pending: false, removed_at: null, match_kind: "none", unit },
    line: { id: `l-${id}`, organization: ORG, row: id, past_year: "py26", position: 0, amount: cents / 100, kind: "owner_payment", unit, fund: "f-op", category: "dues", for_months: [{ month, cents }], months_by: "rule", note: "Spouse paid, internal note", confirmed_by: PERSONAS.admin.userId, confirmed_at: "2026-12-05T10:00:00Z" },
  };
}

function db(): Db {
  const base = seed();
  const rows = ["u1", "u2", "u3"].flatMap((u) => MONTHS.map((m) => paid(u, m)));
  const member = (p: { userId: string; memberId: string; first: string }, type = "owner") => ({ id: p.memberId, organization: ORG, user: p.userId, first_name: p.first, last_name: "Home", status: "active", member_type: type });
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, name: "Acme", books_start_date: "2027-01-01", fiscal_year_start_month: 1, is_demo: false, modules: { board: true, finance_level: "track", funds: true } } : o),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      member(P.sela), member(P.bea), member(P.cy), member(P.ty, "tenant"),
    ],
    hoa_units: [1, 2, 3].map((n) => ({ id: `u${n}`, organization: ORG, unit_number: String(n), dues_rate: null, voting_weight: null })),
    hoa_member_units: [
      { id: 1, member_id: P.sela.memberId, unit_id: "u1", member_type: "owner", start_date: "2015-03-01", end_date: "2026-06-14", status: "published" },
      { id: 2, member_id: P.bea.memberId, unit_id: "u1", member_type: "owner", start_date: "2026-06-15", end_date: null, status: "published" },
      { id: 3, member_id: P.cy.memberId, unit_id: "u2", member_type: "owner", start_date: "2010-01-01", end_date: null, status: "published" },
      { id: 4, member_id: P.cy.memberId, unit_id: "u3", member_type: "owner", start_date: "2010-01-01", end_date: null, status: "published" },
      { id: 5, member_id: P.ty.memberId, unit_id: "u1", member_type: "tenant", start_date: "2026-07-01", end_date: null, status: "published" },
    ],
    finance_funds: [{ id: "f-op", organization: ORG, name: "Operating", kind: "operating", status: "active", date_created: "2026-01-01" }],
    books_openings: [],
    bank_accounts: [{ id: "chk", organization: ORG, connection: null, external_id: "manual:x", name: "Operating checking", mask: "6789", status: "statements", fund: "f-op" }],
    bank_transactions: rows.map((r) => r.row),
    bank_statement_imports: [],
    bank_row_lines: rows.map((r) => r.line),
    past_years: [{ id: "py26", organization: ORG, year: 2026, scope_key: `${ORG}:2026`, source: "statements", state: "working", shared_at: null, unshared_at: null }],
    past_rates: [{ id: "r1", organization: ORG, from_month: "2026-01", stream: "dues", scope: "all", units: [], method: "equal", amount: 400, frequency: "monthly", title: "Dues", fund_lines: [{ fundId: "f-op", cents: 40_000 }] }],
    past_reference_rows: [],
    past_year_notes: [],
    opening_adjustments: [
      { id: "bf1", organization: ORG, kind: "owner", amount: "400.00", fees_amount: "0.00", member: P.cy.memberId, unit: "u3", year: 2026, status: "posted", posted_at: "2027-01-15T14:00:00Z", past_year: "py26" },
    ],
    money_approvals: [],
    payment_requests: [],
    payment_transactions: [],
    payment_allocations: [],
    quickbooks_links: [],
    directus_files: [{ id: "photo-1", type: "image/jpeg", filename_download: "cheque.jpg" }],
  };
}

/** A row the feed brings after the sharing, its suggestion confirmed by nobody: never shown. */
const suggested = () => {
  const { row, line } = paid("u2", "2026-12", 99_900);
  state.db.bank_transactions!.push({ ...row, id: "u2-2026-12-s", source: "plaid", external_id: "s" });
  state.db.bank_row_lines!.push({ ...line, id: "l-sugg", row: "u2-2026-12-s", confirmed_by: null, suggested_from: "same_payee" });
};

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
const h: Record<string, (e: any) => Promise<any>> = {};
const YEAR = "#core/server/api/org/past-books/years/[year]";
const ROUTES = {
  mine: "#core/server/api/org/my-account/earlier-history/index.get",
  note: "#core/server/api/org/my-account/earlier-history/notes.post",
  share: `${YEAR}/share.post`,
  unshare: `${YEAR}/unshare.post`,
  owners: `${YEAR}/owners.get`,
  preview: `${YEAR}/owner-view.get`,
  close: `${YEAR}/close.post`,
  answer: "#core/server/api/org/past-books/notes/[id]/answer.post",
  file: "#core/server/api/org/past-books/notes/[id]/file.get",
  load: "#core/server/api/org/past-books/reference/index.post",
  unload: "#core/server/api/org/past-books/reference/[key].delete",
  start: "#core/server/api/hoa/member-units/start.post",
  before: `${YEAR}/owned-before.post`,
};

const as = (who: Who) => (state.who = who);
const refused = (p: Promise<any>) => p.then((v) => ({ ok: v }), (e) => ({ status: e.statusCode, reason: e.data?.reason, message: e.message }));
const y26 = { year: "2026" };
const mine = (query: Record<string, string> = {}) => h.mine!(ev({ query: { orgId: ORG, ...query } }));
/** All of 2026, from not shared. */
const share = (was: string | null = null) => h.share!(ev({ params: y26, body: { orgId: ORG, through: "2026-12", was } }));
const unshare = () => h.unshare!(ev({ params: y26, body: { orgId: ORG } }));
const close = () => {
  state.db.past_years![0]!.state = "closed";
  state.db.past_years![0]!.closed_at = "2027-01-10T00:00:00Z";
};
const multipart = (fields: Record<string, string>, file?: { filename: string; data: Buffer }) => {
  const e = ev();
  e.__parts = [
    ...Object.entries(fields).map(([name, v]) => ({ name, data: Buffer.from(v) })),
    ...(file ? [{ name: "file", filename: file.filename, type: "image/jpeg", data: file.data }] : []),
  ];
  return e;
};
const books = () => {
  const d = state.db;
  const read = {
    org: d.hoa_organizations!.filter((o) => o.id === ORG), funds: d.finance_funds, transactions: d.payment_transactions, allocations: d.payment_allocations, charges: d.payment_requests,
    opening: d.books_openings, openingAdjustments: d.opening_adjustments, openingApprovals: d.money_approvals, pastYears: d.past_years, pastRows: d.bank_transactions,
    pastLines: d.bank_row_lines!.map((l) => ({ ...l, row: d.bank_transactions!.find((r) => r.id === l.row) })), pastImports: d.bank_statement_imports,
  } as Record<string, any[]>;
  return checkBooks(booksRowsFrom(read), { mode: "test" }).rules.map((r) => ({ rule: r.rule, failures: r.failures }));
};

beforeAll(async () => {
  vi.stubGlobal("useRuntimeConfig", () => ({ public: {} }));
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("requireMembership", async () => {
    if (!state.who.memberId) throw Object.assign(new Error("You must be a member of this organization"), { statusCode: 403 });
    return { isMember: true, memberId: state.who.memberId };
  });
  vi.stubGlobal("readMultipartFormData", async (e: any) => e?.__parts ?? []);
  vi.stubGlobal("addOrgStorageUsage", async () => undefined);
  vi.stubGlobal("enforceStorageLimit", async () => undefined);
  const addons = await import("#core/server/utils/addons");
  vi.stubGlobal("orgGateSpecs", addons.orgGateSpecs);
  vi.stubGlobal("rememberOrgGate", () => null);
  for (const [name, path] of Object.entries(ROUTES)) h[name] = (await import(/* @vite-ignore */ path)).default;
});

afterEach(() => vi.useRealTimers());

// 2026 is over: a month is shared once it has ended.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-05T15:00:00Z"));
  state.db = db();
  as(WHO.admin);
  fake.reset();
  cap.notices.length = 0;
  cap.ledger.length = 0;
  stored.length = 0;
});

describe("an unshared year", () => {
  it("returns nothing to any owner", async () => {
    for (const who of [WHO.bea, WHO.sela, WHO.cy, WHO.ty]) {
      as(who);
      expect(await mine()).toEqual({ years: [], notes: [] });
    }
  });

  it("needs no closing; admins and the Treasurer share it, sending nothing", async () => {
    as(WHO.cy);
    expect((await refused(share())).status).toBe(403);
    as(WHO.ann);
    expect(await share()).toMatchObject({ shared: true, already: false });
    expect(state.db.past_years![0]).toMatchObject({ state: "working", shared_by: WHO.ann.userId, unshared_at: null, shared_through: "2026-12" });
    expect(cap.notices).toEqual([]);
    expect(cap.ledger.map((e) => e.event_type)).toEqual(["past_year_shared"]);
    expect(await share("2026-12")).toMatchObject({ already: true });
  });
});

describe("months the board typed (docs/spec-finance-dashboard.md §6.2)", () => {
  it("a year with typed months can be shared: they refuse nothing (spec-finance-year-parts §2.3)", async () => {
    state.db.past_years![0]!.state = "closed";
    state.db.month_totals = [{ id: "mt", organization: ORG, month: "2026-03", set_aside_at: null }];
    expect(await share()).toMatchObject({ shared: true });
  });
});

describe("the Secretary shares and sets Owned Since (PB.9c)", () => {
  /** Ann's seat, holding another office. */
  const seat = (office: string) => {
    state.db.hoa_board_members![0]!.title = office;
    as({ ...PERSONAS.board, office });
  };
  const start = () => h.start!(ev({ body: { orgId: ORG, assignmentId: 4, startDate: "2012-05-01" } }));
  const before = () => h.before!(ev({ params: y26, body: { orgId: ORG, unitId: "u3" } }));
  const unstarted = () => (state.db.hoa_member_units!.find((l) => l.id === 4)!.start_date = null);

  it("the Secretary confirms a home, sets a start date and shares", async () => {
    close();
    unstarted();
    seat("secretary");
    expect(await before()).toMatchObject({ unitId: "u3", count: 1 });
    await start();
    expect(state.db.hoa_member_units!.find((l) => l.id === 4)!.start_date).toBe("2012-05-01");
    expect(await share()).toMatchObject({ shared: true });
  });

  it("a director does none of it", async () => {
    close();
    unstarted();
    seat("director");
    for (const go of [before, start, share]) expect((await refused(go())).status).toBe(403);
    expect(state.db.hoa_member_units!.find((l) => l.id === 4)!.start_date).toBeNull();
  });
});

describe("an owner link with no start date (PB.9)", () => {
  const noStart = (unit: string, over: Record<string, unknown> = {}) => {
    const l = state.db.hoa_member_units!.find((x) => x.unit_id === unit && x.member_id === P.cy.memberId)!;
    Object.assign(l, { start_date: null, ...over });
  };

  it("refuses Share with Owners, naming the homes, and the Owners tab says why", async () => {
    close();
    noStart("u3");
    noStart("u2");
    as(WHO.ann);
    const r = await refused(share());
    expect(r).toMatchObject({ status: 409, reason: "no_start_date" });
    expect(r.message).toBe("Add the day each owner took over first: Unit 2 and Unit 3 have owners with no start date, who would see nothing.");
    expect(state.db.past_years![0]!.shared_at).toBeNull();
    expect((await h.owners!(ev({ params: y26, query: { orgId: ORG } }))).shareProblem).toBe(r.message);
  });

  it("a link that ended before the year, a tenant's, or an archived one does not stop sharing", async () => {
    close();
    noStart("u2", { end_date: "2025-12-31" });
    noStart("u3", { status: "archived" });
    state.db.hoa_member_units!.find((x) => x.id === 5)!.start_date = null;
    as(WHO.ann);
    expect(await share()).toMatchObject({ shared: true });
  });

  it("is not shown: the owner sees nothing for that home, and the preview says so", async () => {
    close();
    as(WHO.ann);
    await share();
    noStart("u3");
    as(WHO.cy);
    expect((await mine()).years.map((y: any) => y.unitId)).toEqual(["u2"]);
    as(WHO.ann);
    const p = await h.preview!(ev({ params: y26, query: { orgId: ORG, unitId: "u3" } }));
    expect(p).toMatchObject({ owner: null, history: null, ownerWords: "Cy Home has no start date on this home, so they see nothing until the day they took over is added." });
  });
});

describe("Owned Since (PB.9b)", () => {
  const link = (id: number) => state.db.hoa_member_units!.find((x) => x.id === id)!;
  const since = (assignmentId: number, startDate: string) => h.start!(ev({ body: { orgId: ORG, assignmentId, startDate } }));
  const before = (unitId: string) => h.before!(ev({ params: y26, body: { orgId: ORG, unitId } }));
  const owners = () => h.owners!(ev({ params: y26, query: { orgId: ORG } }));

  it("setting each start date on the unit record lets the share through, and is logged with who set it", async () => {
    close();
    link(3).start_date = null;
    as(WHO.ann);
    expect((await refused(share())).reason).toBe("no_start_date");
    expect((await owners()).noStart).toMatchObject({ oldestYear: 2026, homes: [{ unitId: "u2", label: "Unit 2", owners: [{ linkId: "3", name: "Cy Home" }] }] });

    expect(await since(3, "2019-05-04")).toEqual({ success: true, startDate: "2019-05-04" });
    expect(link(3).start_date).toBe("2019-05-04");
    expect(cap.ledger.at(-1)).toMatchObject({ event_type: "owner_start_set", actor_user: WHO.ann.userId, visibility: "board", summary: expect.stringContaining("set Cy Home's start date on Unit 2 to May 4, 2019 (was not set).") });
    expect((await owners()).noStart).toBeNull();
    expect(await share()).toMatchObject({ shared: true });
  });

  it("the date guards: not in the future, not after the ownership ended, owners only, admins and the Treasurer only", async () => {
    expect(await refused(since(3, "2999-01-01"))).toMatchObject({ status: 422, message: "The start date can't be in the future." });
    expect(await refused(since(1, "2026-07-01"))).toMatchObject({ status: 422, message: "The start date can't be after the day the ownership ended." });
    expect((await refused(since(5, "2026-01-01"))).status).toBe(400);
    expect((await refused(since(999, "2026-01-01"))).status).toBe(404);
    as(WHO.cy);
    expect((await refused(since(3, "2020-01-01"))).status).toBe(403);
    expect([link(3).start_date, link(1).start_date, link(5).start_date]).toEqual(["2010-01-01", "2015-03-01", "2026-07-01"]);
    expect(cap.ledger).toEqual([]);
  });

  it("confirms one home at a time, from the oldest past year's first day; a home not confirmed stays refused", async () => {
    close();
    state.db.past_years!.push({ id: "py24", organization: ORG, year: 2024, scope_key: `${ORG}:2024`, source: "reference_ledger", state: "working" });
    link(3).start_date = null;
    link(4).start_date = null;
    as(WHO.ann);
    expect((await owners()).noStart).toMatchObject({ oldestYear: 2024, oldestDay: "2024-01-01" });

    expect(await before("u2")).toEqual({ unitId: "u2", startDate: "2024-01-01", count: 1 });
    expect([link(3).start_date, link(4).start_date]).toEqual(["2024-01-01", null]);
    expect(cap.ledger.at(-1)).toMatchObject({ event_type: "owner_start_set", actor_user: WHO.ann.userId, summary: expect.stringContaining("confirmed Cy Home owned Unit 2 before 2024: start date set to Jan 1, 2024.") });
    expect((await refused(share())).message).toBe("Add the day each owner took over first: Unit 3 has an owner with no start date, who would see nothing.");
    expect((await refused(before("u2"))).reason).toBe("nothing_to_confirm");

    await before("u3");
    expect(await share()).toMatchObject({ shared: true });
  });

  it("names an ownership recorded as ended since the oldest year, and only admins and the Treasurer confirm", async () => {
    link(2).start_date = null;
    as(WHO.ann);
    expect((await owners()).noStart.homes[0]).toMatchObject({ unitId: "u1", ended: [{ name: "Sela Home", endDate: "2026-06-14" }] });
    as(WHO.cy);
    expect((await refused(before("u1"))).status).toBe(403);
    expect(link(2).start_date).toBeNull();
  });
});

describe("a shared year, read by owners", () => {
  beforeEach(async () => {
    close();
    await share();
    suggested();
  });

  it("a buyer from Jun 15 sees June onward, and not the seller's June payment", async () => {
    as(WHO.bea);
    const a = await mine();
    expect(a.years).toHaveLength(1);
    const y = a.years[0];
    expect([y.unitLabel, y.months[0].month, y.months.length]).toEqual(["Unit 1", "2026-06", 7]);
    expect(y.months[0]).toMatchObject({ partOwned: true, paidCents: 0, payments: [] });
    expect(y.months[1]).toMatchObject({ paidCents: 40_000, payments: [{ date: "2026-07-02", method: "Zelle" }] });
    expect(y.ownedWords).toBe("Shown from Jun 15, 2026, when the home became yours.");
  });

  it("the seller sees January to June 14 only", async () => {
    as(WHO.sela);
    const y = (await mine()).years[0];
    expect(y.months.map((m: any) => m.month)).toEqual(MONTHS.slice(0, 6));
    expect(y.paidCents).toBe(6 * 40_000);
  });

  it("a two-home owner sees each home apart; a suggestion is not counted; a carried balance is linked", async () => {
    as(WHO.cy);
    const a = await mine();
    expect(a.years.map((y: any) => [y.unitLabel, y.paidCents, y.owedCents])).toEqual([
      ["Unit 2", 12 * 40_000, 12 * 40_000],
      ["Unit 3", 12 * 40_000, 12 * 40_000],
    ]);
    expect(a.years[0].broughtForwardWords).toBe("No balance was carried into your account from this year.");
    expect(a.years[1].broughtForwardWords).toBe("$400.00 was added to your account on Jan 15, 2027 as Balance brought forward.");
    expect((await mine({ unit: "u3" })).years.map((y: any) => y.unitId)).toEqual(["u3"]);
  });

  it("no bank wording, payer, note or fund in the answer", async () => {
    as(WHO.cy);
    const text = JSON.stringify(await mine());
    for (const word of ["ZELLE FROM", "PAYER", "99887766", "Spouse", "internal note", "f-op", "Operating", "chk", "6789"]) expect(text).not.toContain(word);
  });

  it("a tenant and someone owning nothing see nothing; another home is never asked for", async () => {
    as(WHO.ty);
    expect(await mine()).toEqual({ years: [], notes: [] });
    as(WHO.bea);
    expect((await mine({ unit: "u2" })).years).toEqual([]);
  });

  it("taken back, it is gone again", async () => {
    await unshare();
    as(WHO.bea);
    expect((await mine()).years).toEqual([]);
    expect(cap.ledger.at(-1)).toMatchObject({ event_type: "past_year_unshared" });
  });

  it("sharing leaves the books check and every live row as they were", async () => {
    state.db.bank_row_lines!.pop();
    const before = { books: books(), charges: structuredClone(state.db.payment_requests), allocations: structuredClone(state.db.payment_allocations), adjustments: structuredClone(state.db.opening_adjustments) };
    await unshare();
    state.db.bank_transactions!.pop();
    await share();
    expect({ books: books(), charges: state.db.payment_requests, allocations: state.db.payment_allocations, adjustments: state.db.opening_adjustments }).toEqual(before);
  });
});

describe("preview as an owner", () => {
  it("shows a home as its owner today will see it, shared or not, for admins and the Treasurer only", async () => {
    as(WHO.ann);
    const p = await h.preview!(ev({ params: y26, query: { orgId: ORG, unitId: "u1" } }));
    expect(p).toMatchObject({ shared: false, owner: "Bea Home", ownerWords: null });
    expect(p.history.months[0].month).toBe("2026-06");
    as(WHO.bea);
    expect((await refused(h.preview!(ev({ params: y26, query: { orgId: ORG, unitId: "u1" } })))).status).toBe(403);
  });
});

describe("Something Looks Wrong", () => {
  beforeEach(async () => {
    close();
    await share();
  });

  it("a note with a photo reaches the Treasurer, who answers it; the owner reads the answer; nothing is emailed", async () => {
    as(WHO.bea);
    const made = await h.note!(multipart({ orgId: ORG, year: "2026", unit: "u1", note: "I paid July twice: cheque 220 too." }, { filename: "cheque.jpg", data: Buffer.from([0xff, 0xd8, 0xff, 0x00]) }));
    expect(made.note).toMatchObject({ year: 2026, unitId: "u1", hasPhoto: true, state: "open" });
    expect(stored).toEqual([{ orgId: ORG, record: "opening", filename: "cheque.jpg" }]);
    expect(state.db.past_year_notes![0]).toMatchObject({ member: P.bea.memberId, unit: "u1", file: "photo-1" });

    as(WHO.ann);
    const part = await h.owners!(ev({ params: y26, query: { orgId: ORG } }));
    expect(part).toMatchObject({ shared: true, source: "statements", shareProblem: null });
    expect(part.notes).toEqual([expect.objectContaining({ home: "Unit 1", from: "Bea Home", note: "I paid July twice: cheque 220 too.", hasPhoto: true, state: "open" })]);
    expect(await h.file!(ev({ params: { id: made.note.id }, query: { orgId: ORG } }))).toEqual({ streamed: "photo-1" });
    await h.answer!(ev({ params: { id: made.note.id }, body: { orgId: ORG, answer: "Found it: the second cheque was labelled to Unit 2. Fixed." } }));

    as(WHO.bea);
    expect((await mine()).notes).toEqual([expect.objectContaining({ state: "answered", answer: "Found it: the second cheque was labelled to Unit 2. Fixed." })]);
    expect(cap.notices).toEqual([]);
  });

  it("only on a shared year of one's own home", async () => {
    as(WHO.bea);
    expect(await refused(h.note!(multipart({ orgId: ORG, year: "2026", unit: "u2", note: "Not mine" })))).toMatchObject({ status: 404, reason: "not_shared" });
    as(WHO.ty);
    expect(await refused(h.note!(multipart({ orgId: ORG, year: "2026", unit: "u1", note: "Tenant" })))).toMatchObject({ status: 404 });
    as(WHO.ann);
    await unshare();
    as(WHO.bea);
    expect(await refused(h.note!(multipart({ orgId: ORG, year: "2026", unit: "u1", note: "Gone" })))).toMatchObject({ status: 404 });
  });
});

describe("questions about past finances never reach an owner (docs/plan-finance-open-questions.md §2)", () => {
  it("Earlier History, the Owners tab and the owner preview read the same with and without them, the person asked included", async () => {
    close();
    await share();
    const answers = async () => {
      const out: unknown[] = [];
      for (const who of [WHO.bea, WHO.cy, WHO.sela]) {
        as(who);
        out.push(await mine());
      }
      as(WHO.ann);
      out.push(await h.owners!(ev({ params: y26, query: { orgId: ORG } })));
      out.push(await h.preview!(ev({ params: y26, query: { orgId: ORG, unitId: "u1" } })));
      return structuredClone(out);
    };
    const before = await answers();
    // Put to Bea, an owner who helps with the old books, about her own home's row: one of each state.
    state.db.past_questions = ["open", "answered", "closed"].map((s) => ({
      id: `q-${s}`, organization: ORG, question: "QWORDS", asked_member: P.bea.memberId, asked_user: P.bea.userId, asked_by: PERSONAS.board.userId,
      state: s, year: 2026, account: "chk", answer: s === "open" ? null : "AWORDS", answered_by: s === "open" ? null : P.bea.userId, date_created: "2026-12-30T10:00:00Z",
    }));
    state.db.past_question_rows = state.db.past_questions.map((q) => ({ id: `l-${q.id}`, organization: ORG, question: q.id, row: "u1-2026-07", row_text: "Jul 2, 2026 · ZELLE · +$400.00" }));
    fake.reset();
    const after = await answers();
    expect(after).toEqual(before);
    expect(JSON.stringify(after)).not.toMatch(/QWORDS|AWORDS/);
    expect(fake.calls.filter((c: any) => String(c.collection).startsWith("past_question"))).toEqual([]);
  });
});

describe("the reference ledger", () => {
  const CSV = ["Unit,Date,Description,Charged,Paid", "1,2025-01-01,Dues,350.00,", "1,2025-01-04,Payment,,350.00", "2,2025-02-01,Dues,350.00,", "1,2025-08-01,Dues,350.00,"].join("\n");
  const load = (text: string, dryRun = false) => h.load!(ev({ body: { orgId: ORG, text, dryRun } }));

  it("checks first, loads all or nothing, shows to owners once shared, and is taken out whole", async () => {
    as(WHO.ann);
    expect(await load(CSV, true)).toMatchObject({ ready: true, rows: 4, homes: 2, years: [2025], unmatched: [] });
    expect(state.db.past_reference_rows).toEqual([]);
    const done = await load(CSV);
    expect(state.db.past_reference_rows).toHaveLength(4);
    expect(state.db.past_years!.find((y) => y.year === 2025)).toMatchObject({ source: "reference_ledger", scope_key: `${ORG}:2025` });

    await h.share!(ev({ params: { year: "2025" }, body: { orgId: ORG } }));
    as(WHO.sela);
    const y = (await mine()).years.find((x: any) => x.year === 2025);
    expect(y).toMatchObject({ source: "reference_ledger", owedCents: 70_000, paidCents: 35_000, heading: "From the association's earlier records. For reference; not part of your balance." });
    as(WHO.bea);
    expect((await mine()).years.find((x: any) => x.year === 2025)).toBeUndefined();

    as(WHO.ann);
    expect(await refused(h.unload!(ev({ params: { key: done.importKey }, query: { orgId: ORG } })))).toMatchObject({ status: 409, reason: "shared" });
    await h.unshare!(ev({ params: { year: "2025" }, body: { orgId: ORG } }));
    expect(await h.unload!(ev({ params: { key: done.importKey }, query: { orgId: ORG } }))).toEqual({ removed: 4, yearsRemoved: 1 });
    expect(state.db.past_years!.find((y2) => y2.year === 2025)).toBeUndefined();
  });

  it("refuses a missing home, a row after the start, and a statements year", async () => {
    as(WHO.ann);
    expect(await refused(load("Unit,Date,Charged\nLot 9,2025-01-01,350"))).toMatchObject({ status: 422, reason: "not_ready" });
    expect((await load("Unit,Date,Charged\n1,2027-02-01,350", true)).problems[0].problem).toContain("on or after your books start");
    expect(await load("Unit,Date,Charged\n1,2026-02-01,350", true)).toMatchObject({ ready: false, yearProblems: ["2026 is in Past Years from bank statements."] });
    as(WHO.cy);
    expect((await refused(load(CSV))).status).toBe(403);
    expect(state.db.past_reference_rows).toEqual([]);
  });
});
