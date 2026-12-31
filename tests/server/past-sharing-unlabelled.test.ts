/**
 * A month shared before every row is labelled
 * (docs/plan-past-years-shared-unlabelled.md, "Done when"): owners see totals
 * that add up to the bank with the unlabelled part named, no "Not paid" while
 * money is unmatched; such a row is labelled once, on the record; a labelled
 * row and a closed year stay as they are. Made-up data.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, PERSONAS, ev, stubGlobals, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { addRows, pay, sharedMonthsDb, TODAY } from "./__fixtures__/shared-months-db";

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
  owners: `${PB}/years/[year]/owners.get`,
  preview: `${PB}/years/[year]/owner-view.get`,
  year: `${PB}/years/[year]/index.get`,
  set: `${PB}/rows/[id]/lines.put`,
  clear: `${PB}/rows/[id]/lines.delete`,
  mine: "#core/server/api/org/my-account/earlier-history/index.get",
};
const y27 = { year: "2027" };
const share = (through = "2027-02", was: string | null = null) => {
  state.who = ANN;
  return h.share!(ev({ params: y27, body: { orgId: ORG, through, was } }));
};
const mine = async () => {
  state.who = BOB;
  return (await h.mine!(ev({ query: { orgId: ORG } }))).years.find((y: any) => y.year === 2027);
};
const label = (id: string, lines: Array<Record<string, unknown>>) => {
  state.who = ANN;
  return h.set!(ev({ params: { id }, body: { orgId: ORG, lines } }));
};
const rowOf = async (id: string) => {
  state.who = ANN;
  return (await h.year!(ev({ params: y27, query: { orgId: ORG } }))).rows.find((r: any) => r.id === id);
};
const refused = (p: Promise<any>) => p.then((v) => ({ ok: v }), (e) => ({ status: e.statusCode, reason: e.data?.reason, message: e.message }));
const linesOf = (row: string) => state.db.bank_row_lines!.filter((l) => l.row === row);
const dues = (amount: number, unit: string | null = "u1", month = "2027-02", category = "dues") => ({ amount, kind: "owner_payment", unit, category, fund: "f-op", forMonths: [{ month, amount }] });
const insurance = (amount: number) => ({ amount, kind: "expense", category: "insurance", fund: "f-op" });
/** Bob's February payment and February's utilities lose their labels. */
const unlabel = () => void (state.db.bank_row_lines = state.db.bank_row_lines!.filter((l) => !["feb1", "feb-out"].includes(String(l.row))));
const later = () => vi.setSystemTime(new Date("2027-05-04T15:00:00Z"));

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  for (const [k, v] of Object.entries(await import("#core/server/utils/funds"))) vi.stubGlobal(k, v);
  for (const [k, v] of Object.entries(await import("#core/server/utils/addons"))) vi.stubGlobal(k, v);
  (await import("#core/server/utils/directus-graphql")).LAYOUT_TIMING.firstReadMs = 1e9;
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("requireModule", async () => undefined);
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

describe("what owners see", () => {
  it("totals that add up to the bank, the unlabelled part named, and money in unmatched", async () => {
    unlabel();
    expect(await share()).toMatchObject({ shared: true });
    const bank = (sign: number) => Math.round(state.db.bank_transactions!.filter((r) => /^2027-0[12]/.test(String(r.date)) && Math.sign(Number(r.amount)) === sign).reduce((s, r) => s + Math.abs(Number(r.amount)) * 100, 0));
    const y = await mine();
    expect(y.community).toEqual({ span: "January to February 2027", inCents: bank(1), outCents: bank(-1), unlabelledInCents: 46_111, unlabelledOutCents: 80_202 });
    expect(y.unmatched).toBe(true);
    expect(y.footWords).toBe("Through February: $480.00 with no payment matched yet");
    // Totals only: nothing of the bank's wording, the payer or the account.
    expect(JSON.stringify(y)).not.toMatch(/PAYER|ZELLE FROM|5129|Checking/);
  });

  it("everything labelled: the totals and nothing flagged", async () => {
    await share();
    const y = await mine();
    expect(y).toMatchObject({ unmatched: false, community: { unlabelledInCents: 0, unlabelledOutCents: 0 } });
    expect(y.footWords).not.toContain("matched");
  });

  it("an assessment with no home is money in not matched", async () => {
    addRows(state.db, { id: "roof", date: "2027-02-10", amount: 100, line: { kind: "owner_payment", category: "assessment", unit: null } });
    state.db.bank_statement_imports!.find((s) => s.id === "imp-2027-02")!.closing_balance += 100;
    state.db.bank_statement_imports!.find((s) => s.id === "imp-2027-03")!.opening_balance += 100;
    state.db.bank_statement_imports!.find((s) => s.id === "imp-2027-03")!.closing_balance += 100;
    await share();
    expect(await mine()).toMatchObject({ unmatched: true, community: { unlabelledInCents: 0 } });
  });

  it("money out alone unlabelled flags the total, not the homes", async () => {
    state.db.bank_row_lines = state.db.bank_row_lines!.filter((l) => l.row !== "feb-out");
    await share();
    expect(await mine()).toMatchObject({ unmatched: false, community: { unlabelledOutCents: 80_202 } });
  });

  it("where Finances is hidden from owners there are no community totals, and still no 'Not paid'", async () => {
    unlabel();
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.owners_see_finances = false;
    await share();
    expect(await mine()).toMatchObject({ community: null, unmatched: true });
  });

  it("the board's preview as an owner shows the same", async () => {
    unlabel();
    await share();
    const owner = await mine();
    state.who = ANN;
    const { history } = await h.preview!(ev({ params: y27, query: { orgId: ORG, unitId: "u1" } }));
    expect(history).toEqual(owner);
  });
});

describe("labelling after sharing", () => {
  beforeEach(async () => {
    unlabel();
    await share();
    cap.ledger.length = 0;
    later();
  });

  it("labels an unlabelled row once: on the record, marked, and counted as an update", async () => {
    expect((await mine()).updatedWords).toBeNull();
    const res = await label("feb1", [dues(461.11)]);
    expect(res.row).toMatchObject({ state: "labelled", afterSharing: { by: "Ann Lee" } });
    expect(cap.ledger).toEqual([
      expect.objectContaining({
        event_type: "past_row_labelled_after_sharing", visibility: "board", actor_user: ANN.userId, occurred_at: "2027-05-04T15:00:00.000Z",
        summary: "Ann Lee labelled a $461.11 row dated Feb 3, 2027 after February was shared with owners: Dues, Unit 1.",
        payload: expect.objectContaining({ date: "2027-02-03", amount: 461.11, became: "Dues, Unit 1" }),
      }),
    ]);
    expect(await rowOf("feb1")).toMatchObject({ afterSharing: { at: "2027-05-04T15:00:00.000Z", by: "Ann Lee" } });
    // Labelled before it was shared: no mark.
    expect((await rowOf("jan2")).afterSharing).toBeNull();
    const y = await mine();
    expect(y).toMatchObject({ unmatched: false, updatedWords: "Updated May 4", community: { unlabelledInCents: 0 } });

    expect(await refused(label("feb1", [dues(461.11, "u2")]))).toMatchObject({ status: 409, reason: "month_shared" });
    state.who = ANN;
    expect(await refused(h.clear!(ev({ params: { id: "feb1" }, query: { orgId: ORG }, body: { orgId: ORG } })))).toMatchObject({ status: 409, reason: "month_shared" });
    expect(linesOf("feb1")).toMatchObject([{ unit: "u1" }]);
  });

  it("a label on money out alone moves the Updated line with the totals", async () => {
    await label("feb-out", [insurance(-802.02)]);
    expect(await mine()).toMatchObject({ updatedWords: "Updated May 4", community: { unlabelledOutCents: 0 } });
  });

  it("refuses Not explained yet: it would use up the one label and match nothing", async () => {
    expect(await refused(label("feb1", [{ amount: 461.11, kind: "unexplained" }]))).toMatchObject({ status: 422, reason: "shared_unexplained" });
    expect(linesOf("feb1")).toEqual([]);
    expect(cap.ledger).toEqual([]);
  });

  it("a labelled row in a shared month is still refused, with nothing recorded", async () => {
    expect(await refused(label("jan2", [dues(480, "u1", "2027-01")]))).toMatchObject({ status: 409, reason: "month_shared" });
    expect(cap.ledger).toEqual([]);
  });

  it("a closed year takes no label", async () => {
    state.db.past_years!.find((y) => y.id === "py27")!.state = "closed";
    expect(await refused(label("feb1", [dues(461.11)]))).toMatchObject({ status: 409, reason: "year_closed" });
    expect(linesOf("feb1")).toEqual([]);
    expect(cap.ledger).toEqual([]);
  });

  it("a row in a month not shared is not recorded as after sharing", async () => {
    addRows(state.db, { id: "mar-new", date: "2027-03-20", amount: -20 });
    expect((await label("mar-new", [insurance(-20)])).row.afterSharing).toBeNull();
    expect(cap.ledger).toEqual([]);
  });

  it("a row the bank added later to a shared month takes its one label too", async () => {
    addRows(state.db, pay("new", "2027-02-27", 50, "2027-02"));
    state.db.bank_row_lines = state.db.bank_row_lines!.filter((l) => l.row !== "new");
    await label("new", [dues(50)]);
    expect(cap.ledger.map((e) => e.event_type)).toEqual(["past_row_labelled_after_sharing"]);
  });
});
