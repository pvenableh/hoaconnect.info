/**
 * Sharing a past year by month: the write, and what an owner then reads on
 * Finances and My account (docs/spec-finance-year-parts.md §4, §8 tests 7 and 9
 * to 12). The locks (test 8) are in past-sharing-locks.test.ts. Made-up data.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, PERSONAS, ev, stubGlobals, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { addRows, MARCH_ONLY, pay, sharedMonthsDb, shareThrough, TODAY } from "./__fixtures__/shared-months-db";
import { featureOn } from "#core/shared/finance/levels";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const ANN = { ...PERSONAS.board, office: "treasurer" } as Who;
const BOB = PERSONAS.owner;
const state: { who: Who; db: Db } = { who: ANN, db: sharedMonthsDb() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
const h: Record<string, (e: any) => Promise<any>> = {};
const PB = "#core/server/api/org/past-books";
const ROUTES = {
  share: `${PB}/years/[year]/share.post`,
  unshare: `${PB}/years/[year]/unshare.post`,
  owners: `${PB}/years/[year]/owners.get`,
  preview: `${PB}/years/[year]/owner-view.get`,
  reopen: `${PB}/years/[year]/reopen.post`,
  years: `${PB}/years/index.get`,
  label: `${PB}/rows/[id]/ignore.post`,
  mine: "#core/server/api/org/my-account/earlier-history/index.get",
  finances: "#core/server/api/org/money/finances.get",
};
const y27 = { year: "2027" };
const share = (through: string, was: string | null = null, who: Who = ANN) => {
  state.who = who;
  return h.share!(ev({ params: y27, body: { orgId: ORG, through, was } }));
};
const owners = () => {
  state.who = ANN;
  return h.owners!(ev({ params: y27, query: { orgId: ORG } }));
};
const mine = (who: Who = BOB) => {
  state.who = who;
  return h.mine!(ev({ query: { orgId: ORG } }));
};
const finances = (who: Who = BOB, query: Record<string, string> = {}) => {
  state.who = who;
  return h.finances!(ev({ query: { orgId: ORG, year: "2027", ...query } }));
};
const refused = (p: Promise<any>) => p.then((v) => ({ ok: v }), (e) => ({ status: e.statusCode, reason: e.data?.reason, message: e.message }));
const row = (id: string) => state.db.bank_transactions!.find((r) => r.id === id)!;
const py27 = () => state.db.past_years!.find((y) => y.id === "py27")!;
const sources = (a: any) => a.months.slice(0, 4).map((m: any) => m.source);

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  for (const [k, v] of Object.entries(await import("#core/server/utils/funds"))) vi.stubGlobal(k, v);
  for (const [k, v] of Object.entries(await import("#core/server/utils/addons"))) vi.stubGlobal(k, v);
  // These tests move the clock: the saved schema layout is never read again.
  (await import("#core/server/utils/directus-graphql")).LAYOUT_TIMING.firstReadMs = 1e9;
  vi.stubGlobal("isStripeLiveMode", () => false);
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("requireModule", async (_e: unknown, orgId: string, keys: string | string[]) => {
    if ([keys].flat().some((k) => featureOn(state.db.hoa_organizations!.find((o) => o.id === orgId)?.modules, k))) return;
    throw Object.assign(new Error("Not found"), { statusCode: 404 });
  });
  vi.stubGlobal("requireMembership", async () => ({ isMember: true, memberId: state.who.memberId }));
  for (const [name, path] of Object.entries(ROUTES)) h[name] = (await import(/* @vite-ignore */ path)).default;
});
beforeEach(() => {
  state.db = sharedMonthsDb();
  fake.reset();
  cap.ledger.length = 0;
  cap.notices.length = 0;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(TODAY);
});
afterEach(() => vi.useRealTimers());

describe("7. share, extend and shorten", () => {
  it("shares January in an open year, extends by two, shortens, and logs each; nothing is sent", async () => {
    expect(await share("2027-01")).toMatchObject({ shared: true, already: false, sharedThrough: "2027-01", warnings: [] });
    expect(py27()).toMatchObject({ state: "working", shared_through: "2027-01", shared_by: ANN.userId, shared_at: TODAY.toISOString(), unshared_at: null });
    vi.setSystemTime(new Date("2027-04-30T16:00:00Z"));
    await share("2027-03", "2027-01");
    expect(py27()).toMatchObject({ shared_through: "2027-03", shared_at: "2027-04-30T16:00:00.000Z" });
    await share("2027-02", "2027-03");
    expect(py27().shared_through).toBe("2027-02");
    expect(await share("2027-02", "2027-02")).toMatchObject({ already: true });
    state.who = ANN;
    await h.unshare!(ev({ params: y27, body: { orgId: ORG } }));
    expect(py27()).toMatchObject({ shared_through: "2027-02", unshared_at: expect.any(String) });
    expect(cap.ledger.map((e) => [e.event_type, e.visibility, e.summary.replace(" by Ann Lee.", ""), e.payload.through, e.payload.was])).toEqual([
      ["past_year_shared", "board", "January 2027 in Past Years shared with owners", "2027-01", null],
      ["past_year_shared", "board", "February to March 2027 in Past Years added for owners", "2027-03", "2027-01"],
      ["past_year_unshared", "board", "March 2027 in Past Years taken back from owners", "2027-02", "2027-03"],
      ["past_year_unshared", "board", "2027 in Past Years taken back from owners", null, "2027-02"],
    ]);
    expect(cap.notices).toEqual([]);
    // Shared again after being taken back, it is a first sharing.
    expect(await share("2027-01")).toMatchObject({ already: false, sharedThrough: "2027-01" });
  });

  it.each<[string, () => void, Record<string, unknown>]>([
    ["a statement that does not add up", () => void (state.db.bank_statement_imports!.find((s) => s.id === "imp-2027-02")!.closing_balance = 1), { reason: "does_not_add_up", message: "February 2027: the statement for Checking ••5129 does not add up." }],
    ["a month not ended", () => vi.setSystemTime(new Date("2027-02-20T15:00:00Z")), { reason: "month_not_ended", message: "February 2027 has not ended." }],
    ["an owner with no start date", () => void (state.db.hoa_member_units![0]!.start_date = null), { reason: "no_start_date" }],
  ])("refuses %s, and shares nothing", async (_n, spoil, want) => {
    spoil();
    expect(await refused(share("2027-02"))).toMatchObject(want);
    expect(py27().shared_at).toBeNull();
    expect(cap.ledger).toEqual([]);
  });

  it("a month that is not ready stops the ones after it, not the ones before", async () => {
    state.db.bank_statement_imports!.find((x) => x.id === "imp-2027-02")!.closing_balance = 1;
    expect(await refused(share("2027-03"))).toMatchObject({ reason: "does_not_add_up" });
    expect(await share("2027-01")).toMatchObject({ shared: true });
    expect(await refused(share("2027-02", "2027-01"))).toMatchObject({ reason: "does_not_add_up" });
    expect((await owners()).months.slice(0, 2).map((m: any) => [m.month, m.canPick])).toEqual([["2027-01", true], ["2027-02", false]]);
  });

  it.each<[string, () => void]>([
    ["a row not labelled", () => void state.db.bank_row_lines!.splice(state.db.bank_row_lines!.findIndex((l) => l.row === "feb1"), 1)],
    ["a suggestion nobody confirmed", () => void (state.db.bank_row_lines!.find((l) => l.row === "feb1")!.confirmed_by = null)],
  ])("shares a month with %s, saying so first", async (_n, spoil) => {
    spoil();
    const said = "February has 1 row not labelled yet. Owners see it as Not yet labelled.";
    expect((await owners()).months[1]).toMatchObject({ canPick: true, problem: null, openRows: 1, warnings: [said] });
    expect(await share("2027-02")).toMatchObject({ shared: true, warnings: [said] });
    // A row shared as it was is not one the bank changed.
    expect((await owners()).changed).toEqual([]);
  });

  it("one file over January to March that does not add up makes all three not ready", async () => {
    state.db.bank_statement_imports = [{ id: "q1", organization: ORG, account: "chk", state: "imported", period_start: "2027-01-01", period_end: "2027-03-31", opening_balance: 1, closing_balance: 2 }];
    expect(await refused(share("2027-01"))).toMatchObject({ reason: "does_not_add_up", message: "January 2027: the statement for Checking ••5129 does not add up." });
  });

  it("the end of the month is the community's day, not the server's", async () => {
    // 11 pm on February 28 in New York.
    vi.setSystemTime(new Date("2027-03-01T04:00:00Z"));
    expect(await refused(share("2027-02"))).toMatchObject({ reason: "month_not_ended" });
    vi.setSystemTime(new Date("2027-03-01T06:00:00Z"));
    expect(await share("2027-02")).toMatchObject({ shared: true });
  });

  it("refuses a month on or after the start, one of another year, no month, and an old view", async () => {
    expect(await refused(share("2027-04"))).toMatchObject({ status: 409, reason: "after_start" });
    expect(await refused(share("2026-12"))).toMatchObject({ status: 400, reason: "bad_month" });
    state.who = ANN;
    expect(await refused(h.share!(ev({ params: y27, body: { orgId: ORG } })))).toMatchObject({ status: 400, reason: "through_required" });
    expect(await refused(h.share!(ev({ params: y27, body: { orgId: ORG, through: "2027-01" } })))).toMatchObject({ status: 400, reason: "was_required" });
    await share("2027-01");
    for (const was of [null, "2027-02"]) expect(await refused(share("2027-03", was))).toMatchObject({ status: 409, reason: "sharing_changed", message: "Someone just changed what owners see. Look again." });
    expect(py27().shared_through).toBe("2027-01");
  });

  it("starts at the first month with a bank row, and is not shortened past it", async () => {
    state.db.bank_transactions = state.db.bank_transactions!.filter((r) => !r.date.startsWith("2027-01"));
    state.db.bank_statement_imports = state.db.bank_statement_imports!.filter((s) => s.id !== "imp-2027-01").map((s) => (s.id === "imp-2026-12" ? { ...s, closing_balance: 1480 } : s));
    for (const s of state.db.bank_statement_imports!) if (s.id === "imp-2027-02") s.closing_balance = Number(s.opening_balance) + 461.11 - 802.02;
    await share("2027-02");
    expect(cap.ledger.at(-1)!.summary).toContain("February 2027 in Past Years shared");
    expect(await refused(share("2027-01", "2027-02"))).toMatchObject({ status: 409, reason: "before_first", message: "February 2027 is the first month owners see. To take it back, unshare 2027." });
    expect((await mine()).years[0].months.map((m: any) => m.month)).toEqual(["2027-02"]);
    expect((await owners()).stateWords).toBe("Owners see February 2027.");
  });

  it("a month with no statement can be shared, with a warning", async () => {
    addRows(state.db, { ...pay("s1", "2027-01-20", 5, "2027-01"), account: "sav" });
    expect((await share("2027-02")).warnings).toEqual(["No statement covers January for Savings ••5872.", "No statement covers February for Savings ••5872."]);
  });

  it("the Owners part: the state, the months, a feed row that changed; owners may not share", async () => {
    expect(await refused(share("2027-01", null, BOB))).toMatchObject({ status: 403 });
    expect(await owners()).toMatchObject({ shared: false, sharedThrough: null, stateWords: "Not shared. Owners do not see any of 2027.", shareProblem: null, ownersSeeFinances: true, changed: [] });
    await share("2027-02");
    expect(await owners()).toMatchObject({ shared: true, sharedThrough: "2027-02", stateWords: "Owners see January to February 2027." });
    addRows(state.db, { id: "feed", date: "2027-01-14", amount: 7, extra: { source: "plaid", date_created: "2027-05-01T00:00:00Z" } });
    const part = await owners();
    expect(part.changed).toEqual([{ rowId: "feed", date: "2027-01-14", text: "A bank row dated Jan 14 changed after January was shared." }]);
    // January is not ready now, yet the board can still shorten to it.
    expect(part.months.map((m: any) => [m.month, m.canPick])).toEqual([["2027-01", true], ["2027-02", false]]);
    expect(await share("2027-01", "2027-02")).toMatchObject({ sharedThrough: "2027-01" });
    state.db.bank_transactions = state.db.bank_transactions!.filter((r) => r.id !== "feed");
    await share("2027-03", "2027-01");
    expect((await owners()).stateWords).toBe("Owners see January to March 2027, every month before your books start.");
    state.who = ANN;
    const { years } = await h.years!(ev({ query: { orgId: ORG } }));
    expect(years.map((y: any) => [y.year, y.sharedThrough, y.lockedMonths])).toEqual([[2027, "2027-03", ["2027-01", "2027-02", "2027-03"]], [2026, null, []]]);
  });
});

describe("9. a partly shared year shows an owner nothing of an unshared month", () => {
  const clean = (answer: unknown, words: readonly string[] = MARCH_ONLY) => {
    const json = JSON.stringify(answer);
    // Money may be written "$1,234.56"; compare without the commas inside numbers.
    const plain = json.replace(/(\d),(\d{3})/g, "$1$2");
    for (const w of words) expect(plain, w).not.toContain(w);
  };

  it("My account: months, owed, payments, foot and words end at February", async () => {
    await share("2027-02");
    const { years } = await mine();
    expect(years).toHaveLength(1);
    const [y] = years;
    expect(y).toMatchObject({
      title: "2027, through February", owedCents: 96_000, paidCents: 94_111, differenceCents: 1_889, footWords: "Through February: short by $18.89",
      laterWords: "Payments that reached the bank after February 28, 2027 are not shown yet.", broughtForwardWords: null, updatedWords: null,
    });
    expect(y.months.map((m: any) => [m.month, m.payments.map((p: any) => p.date)])).toEqual([["2027-01", ["2026-12-28"]], ["2027-02", ["2027-02-03"]]]);
    // The $18.89 short is February's own; the $18.89 paid in March is nowhere.
    clean(years, MARCH_ONLY.filter((w) => !["18.89", "1889"].includes(w)));
    // Ann's home, the same.
    clean((await mine(ANN)).years);
  });

  it("Finances: March has no records, and no figure, category, gap or total of it is there", async () => {
    await share("2027-02");
    for (const query of [{}, { month: "2027-03" }, { category: "landscaping" }, { fund: "f-op" }] as Record<string, string>[]) {
      const a = await finances(BOB, query);
      expect(sources(a)).toEqual(["statements", "statements", "none", "recorded"]);
      expect([a.months[2].income, a.months[2].expense]).toEqual([0, 0]);
      expect(a.gaps).toEqual([]);
      const { months, ...rest } = a;
      clean([months.map(({ month: _m, ...m }: any) => m), rest], MARCH_ONLY.filter((w) => w !== "2027-03-"));
    }
    const a = await finances();
    expect(a).toMatchObject({ moneyIn: 1941.11, moneyOut: 1703.03 });
    // The board reads March too, tagged.
    const board = await finances(ANN);
    expect(sources(board)).toEqual(["statements", "statements", "statements", "recorded"]);
    expect(board.months.slice(0, 4).map((m: any) => m.ownersSee)).toEqual([true, true, false, true]);
    expect(board.moneyOut).toBeCloseTo(901.01 + 802.02 + 644.44, 2);
  });

  it("shortened, February is gone from both; unshared, everything is", async () => {
    await share("2027-02");
    await share("2027-01", "2027-02");
    expect((await mine()).years[0].months.map((m: any) => m.month)).toEqual(["2027-01"]);
    expect(sources(await finances())).toEqual(["statements", "none", "none", "recorded"]);
    clean([(await mine()).years], ["461.11", "46111", "2027-02-"]);
    clean([await finances()], ["461.11", "802.02"]);
    state.who = ANN;
    await h.unshare!(ev({ params: y27, body: { orgId: ORG } }));
    expect((await mine()).years).toEqual([]);
    expect(sources(await finances())).toEqual(["none", "none", "none", "recorded"]);
  });

  it("a payment made in a month for one not shared yet is not shown under it", async () => {
    addRows(state.db, pay("ahead", "2027-01-25", 77.77, "2027-03"));
    shareThrough(state.db, "2027-02");
    clean((await mine()).years, ["77.77", "7777"]);
  });

  it("a wholly shared year holds back a payment that came in an unshared month of the next", async () => {
    state.db.bank_transactions!.push({ ...row("dec"), id: "nov", date: "2026-11-02" }, { ...row("dec"), id: "nov-late", date: "2027-02-20", amount: 55.55 });
    for (const [id, amount] of [["nov", 480], ["nov-late", 55.55]] as const) state.db.bank_row_lines!.push({ ...state.db.bank_row_lines!.find((l) => l.row === "dec")!, id: `l-${id}`, row: id, amount, for_months: [{ month: "2026-11", cents: Math.round(amount * 100) }] });
    Object.assign(state.db.past_years![0]!, { shared_at: "2027-04-10T00:00:00Z", shared_through: "2026-12" });
    const [y] = (await mine()).years;
    expect(y).toMatchObject({ title: "2026", laterWords: "Payments that reached the bank after December 31, 2026 are not shown yet." });
    clean(y, ["55.55", "5555"]);
    // Once February 2027 is shared, so is what arrived in it.
    shareThrough(state.db, "2027-02");
    const y26 = (await mine()).years.find((x: any) => x.year === 2026);
    expect(y26.months.find((m: any) => m.month === "2026-11").paidCents).toBe(53_555);
    expect(y26.laterWords).toBeNull();
  });

  it("the board's preview of a range is the owner's answer once it is shared", async () => {
    const preview = (through?: string) => {
      state.who = ANN;
      return h.preview!(ev({ params: y27, query: { orgId: ORG, unitId: "u1", ...(through ? { through } : {}) } }));
    };
    const before = await preview("2027-02");
    expect(before.shared).toBe(false);
    await share("2027-02");
    expect((await mine()).years[0]).toEqual(before.history);
    expect((await preview()).history).toEqual(before.history);
    expect((await preview("2027-01")).history.months).toHaveLength(1);
    expect(await refused(preview("2026-12"))).toMatchObject({ status: 400, reason: "bad_month" });
    // A last month left by an unshared year means nothing.
    state.who = ANN;
    await h.unshare!(ev({ params: y27, body: { orgId: ORG } }));
    expect((await preview()).history.months).toHaveLength(3);
  });
});

describe("10. reopening", () => {
  it("changes nothing owners read, and a shared month still takes no label", async () => {
    await share("2027-02");
    Object.assign(py27(), { state: "closed", closed_at: "2027-04-20T00:00:00Z" });
    const before = [await mine(), await finances()];
    state.who = PERSONAS.admin;
    await h.reopen!(ev({ params: y27, body: { orgId: ORG, reason: "A March bill" } }));
    expect(py27()).toMatchObject({ state: "working", shared_through: "2027-02", unshared_at: null });
    expect([await mine(), await finances()]).toEqual(before);
    state.who = ANN;
    const label = (id: string) => h.label!(ev({ params: { id }, body: { orgId: ORG, note: "Not ours" } }));
    expect(await refused(label("feb-out"))).toMatchObject({ status: 409, reason: "month_shared" });
    expect(await label("mar-out")).toMatchObject({ row: { state: "labelled" } });
  });
});

describe("11. a year shared before sharing went by month", () => {
  it("shows owners every month before the start, as it did, and can be shortened", async () => {
    shareThrough(state.db, null);
    const [y] = (await mine()).years;
    expect(y.months.map((m: any) => m.month)).toEqual(["2027-01", "2027-02", "2027-03"]);
    expect(y).toMatchObject({ title: "2027", laterWords: null, broughtForwardWords: "No balance was carried into your account from this year.", paidCents: 48_000 + 46_111 + 1_889 + 33_333 });
    expect(sources(await finances())).toEqual(["statements", "statements", "statements", "recorded"]);
    expect(await owners()).toMatchObject({ sharedThrough: "2027-03", stateWords: "Owners see January to March 2027, every month before your books start." });
    expect(await share("2027-02", "2027-03")).toMatchObject({ sharedThrough: "2027-02" });
    expect((await mine()).years[0].months).toHaveLength(2);
  });

  it("a last month stored on or after the start reads as the one before it", async () => {
    shareThrough(state.db, "2027-06");
    expect((await owners()).sharedThrough).toBe("2027-03");
    expect((await mine()).years[0]).toMatchObject({ title: "2027", laterWords: null });
    expect(sources(await finances())).toEqual(["statements", "statements", "statements", "recorded"]);
  });
});

describe("12. Owners can see Finances is off", () => {
  it("Finances is 403 and the shared months still show in home history", async () => {
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.owners_see_finances = false;
    await share("2027-02");
    expect(await refused(finances())).toMatchObject({ status: 403 });
    expect((await mine()).years[0].months).toHaveLength(2);
    expect((await owners()).ownersSeeFinances).toBe(false);
  });
});
