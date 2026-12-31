/**
 * Questions about past finances, the routes (docs/plan-finance-open-questions.md
 * §9, OQ.2). The books start on 2027-01-01, so 2026 is past and `r9` is live.
 * Ann is the Treasurer, Ada an admin, Bob the old treasurer (a helper once
 * granted), Cy another helper, Max a property manager, Di a director.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";
import { buildLedgerBlock, embeddableLedgerText } from "#core/shared/ai/ask";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest, liveFieldsOf: (c: string, fields: readonly string[]) => (state.notReady && c.startsWith("past_question") ? [] : [...fields]) };
});

const MAX = { userId: uuid(6), memberId: uuid(16) };
const CY = { userId: uuid(8), memberId: uuid(18) };
const DI = { userId: uuid(452), memberId: uuid(553) };
const WHO = {
  admin: PERSONAS.admin,
  ann: { ...PERSONAS.board, office: "treasurer" } as Who,
  bob: PERSONAS.owner,
  cy: { userId: CY.userId, memberId: CY.memberId } as Who,
  max: { userId: MAX.userId, memberId: MAX.memberId } as Who,
  di: { userId: DI.userId, memberId: DI.memberId, office: "director" } as Who,
};

const row = (id: string, date: string, amount: number, name: string, over: Record<string, unknown> = {}) => ({
  id, organization: ORG, account: "chk", source: "upload", external_id: `upload:${id}`, date, amount, name, pending: false, removed_at: null, match_kind: "none", unit: null, ...over,
});

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, books_start_date: "2027-01-01", fiscal_year_start_month: 1, is_demo: false, modules: { board: true, finance_level: "track", funds: true } } : o),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: MAX.memberId, organization: ORG, user: MAX.userId, first_name: "Max", last_name: "Manager", status: "active", role: ROLE.pm, manager_permissions: {} },
      { id: CY.memberId, organization: ORG, user: CY.userId, first_name: "Cy", last_name: "Cole", status: "active" },
      { id: DI.memberId, organization: ORG, user: DI.userId, first_name: "Di", last_name: "Dean", status: "active" },
    ],
    hoa_board_members: [
      ...base.hoa_board_members!,
      { id: uuid(49), hoa_member: DI.memberId, title: "director", status: "published", term_start: "2026-01-01", term_end: null },
    ],
    hoa_units: [],
    hoa_member_units: [],
    finance_funds: [],
    books_openings: [],
    bank_accounts: [
      { id: "chk", organization: ORG, name: "Operating checking", mask: "6789" },
      { id: "sav", organization: ORG, name: "Savings", mask: "1111" },
      { id: "far", organization: OTHER, name: "Elsewhere checking", mask: "2222" },
    ],
    bank_transactions: [
      row("r1", "2026-03-03", 1280, "ZELLE FROM J SMITH"),
      row("r2", "2026-03-04", -45, "Wire fee"),
      row("r9", "2027-02-01", -900, "LIVE ROOF DEPOSIT", { source: "plaid" }),
      row("far1", "2026-03-03", 5, "Elsewhere row", { organization: OTHER }),
    ],
    bank_statement_imports: [
      { id: "st1", organization: ORG, account: "chk", period_start: "2026-03-01", period_end: "2026-03-31", state: "draft", file: ID.fileOk },
      { id: "stX", organization: OTHER, account: "far", period_start: "2026-03-01", period_end: "2026-03-31", state: "draft" },
    ],
    past_years: [{ id: "py26", organization: ORG, year: 2026, source: "statements", state: "closed", scope_key: `${ORG}:2026` }],
    past_helpers: [],
    past_questions: [{ id: "farq", organization: OTHER, question: "Elsewhere?", asked_user: ID.userBob, asked_member: ID.memberOther, state: "open" }],
    past_question_rows: [],
    quickbooks_links: [],
  };
}

/** Bytes counted against the community's storage, and what was served. */
const used = { bytes: 0 };
vi.mock("#core/server/utils/file-tone", () => ({ writeFileTone: async () => undefined }));
vi.mock("#core/server/utils/asset-stream", () => ({ streamDirectusFile: async (_e: unknown, file: { id: string }) => ({ streamed: file.id }) }));

const state: { who: Who; db: Db; notReady: boolean } = { who: WHO.admin, db: db(), notReady: false };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
const h: Record<string, (e: any) => Promise<any>> = {};
const PB = "#core/server/api/org/past-books";
const ROUTES = {
  grant: `${PB}/helpers/index.post`,
  revoke: `${PB}/helpers/[id]/revoke.post`,
  settings: `${PB}/helpers/settings.patch`,
  list: `${PB}/questions/index.get`,
  people: `${PB}/questions/people.get`,
  ask: `${PB}/questions/index.post`,
  answer: `${PB}/questions/[id]/answer.post`,
  pass: `${PB}/questions/[id]/pass.post`,
  close: `${PB}/questions/[id]/close.post`,
  attach: `${PB}/questions/[id]/file.post`,
  open: `${PB}/questions/[id]/file.get`,
};

const as = (who: Who) => (state.who = who);
const refused = (p: Promise<any>) => p.then((v) => ({ ok: v }), (e) => ({ status: e.statusCode, reason: e.data?.reason, message: e.message, data: e.data }));
const list = (over: Record<string, unknown> = {}) => h.list!(ev({ query: { orgId: ORG, ...over } }));
const people = () => h.people!(ev({ query: { orgId: ORG } }));
const ask = (memberId: string, over: Record<string, unknown> = {}) => h.ask!(ev({ body: { orgId: ORG, question: "What was this fee?", askedMemberId: memberId, ...over } }));
const answer = (q: any, text = "A wire to the roofer", over: Record<string, unknown> = {}) =>
  h.answer!(ev({ params: { id: q.id }, body: { orgId: ORG, answer: text, seen: q.version, ...over } }));
const pass = (q: any, memberId: string) => h.pass!(ev({ params: { id: q.id }, body: { orgId: ORG, askedMemberId: memberId, seen: q.version } }));
const close = (q: any, note?: string) => h.close!(ev({ params: { id: q.id }, body: { orgId: ORG, note, seen: q.version } }));
const stored = (id: string) => state.db.past_questions!.find((q) => q.id === id)!;
const ledger = () => cap.ledger.map((e) => e.event_type);

async function helper(member: string) {
  const before = state.who;
  as(WHO.ann);
  await h.grant!(ev({ body: { orgId: ORG, memberId: member, level: "read_note", acknowledged: true } }));
  as(before);
}
const grantOf = (member: string) => state.db.past_helpers!.find((g) => g.member === member)!;

/** Ann asks Bob (a helper) about two rows, and the Treasurer's own notes to Di. */
async function twoQuestions() {
  await helper(ID.memberBob);
  as(WHO.ann);
  const mine = (await ask(ID.memberBob, { rowIds: ["r2", "r1"], year: 2026, accountId: "chk", statementId: "st1" })).question;
  const other = (await ask(DI.memberId, { question: "Who borrowed from the association?" })).question;
  return { mine, other };
}

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  // setManagersMayGrant takes it as a Nitro auto-import; the gate imports the real one.
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("loadFeatureOrg", async (orgId: string) => state.db.hoa_organizations!.find((o) => o.id === orgId) ?? {});
  vi.stubGlobal("inOrgModulesQueue", async (_orgId: string, run: () => Promise<unknown>) => run());
  vi.stubGlobal("readMultipartFormData", async (e: any) => e?.__parts);
  vi.stubGlobal("enforceStorageLimit", async () => undefined);
  vi.stubGlobal("addOrgStorageUsage", async (_org: string, bytes: number) => void (used.bytes += bytes));
  for (const [name, path] of Object.entries(ROUTES)) h[name] = (await import(/* @vite-ignore */ path)).default;
});

beforeEach(() => {
  state.db = db();
  state.notReady = false;
  as(WHO.admin);
  fake.reset();
  cap.notices.length = 0;
  cap.ledger.length = 0;
  used.bytes = 0;
});

describe("asking", () => {
  it("saves the question, its rows with their words and the author", async () => {
    await helper(ID.memberBob);
    as(WHO.ann);
    const { question: q } = await ask(ID.memberBob, { rowIds: ["r2", "r2", "r1"], year: 2026, accountId: "chk", statementId: "st1" });
    expect(q).toMatchObject({
      state: "open", question: "What was this fee?", askedBy: "Ann Lee", year: 2026, waitsOn: "person",
      askedFor: { memberId: ID.memberBob, name: "Bob Diaz", isMe: false },
      account: { id: "chk", name: "Operating checking", mask: "6789" },
      statement: { id: "st1", accountId: "chk", periodStart: "2026-03-01", periodEnd: "2026-03-31", removed: false },
      access: { open: true, endedAt: null },
      can: { answer: false, writeDown: true, pass: true, close: true },
    });
    expect(q.statement).not.toHaveProperty("file");
    expect(q.rows.map((r: any) => [r.status, r.rowId, r.amount])).toEqual([["here", "r2", -45], ["here", "r1", 1280]]);
    expect(stored(q.id)).toMatchObject({ organization: ORG, asked_user: ID.userBob, asked_by: ID.userAnn, user_created: ID.userAnn, state: "open" });
    expect(state.db.past_question_rows).toEqual([
      expect.objectContaining({ question: q.id, row: "r2", row_text: "Mar 4, 2026 · Wire fee · −$45.00", user_created: ID.userAnn }),
      expect.objectContaining({ question: q.id, row: "r1", row_text: "Mar 3, 2026 · ZELLE FROM J SMITH · +$1,280.00" }),
    ]);
    expect(ledger()).toEqual(["past_helper_granted"]);
  });

  it("refuses a live row, another community's row, year, account, statement or question, and writes nothing", async () => {
    as(WHO.ann);
    const bad: Array<[Record<string, unknown>, number, string]> = [
      [{ rowIds: ["r1", "r9"] }, 409, "after_start"],
      [{ rowIds: ["far1"] }, 404, "not_found"],
      [{ rowIds: ["nope"] }, 404, "not_found"],
      [{ year: 2027 }, 422, "bad_year"],
      [{ year: "soon" }, 400, "bad_year"],
      [{ accountId: "far" }, 404, "not_found"],
      [{ statementId: "stX" }, 404, "not_found"],
      [{ statementId: "st1", accountId: "sav" }, 422, "other_account"],
      [{ follows: "farq" }, 404, "not_found"],
      [{ question: "  " }, 400, "question_required"],
      [{ question: "x".repeat(2001) }, 400, "too_long"],
      [{ rowIds: Array.from({ length: 101 }, (_, i) => `r${i}`) }, 400, "too_many_rows"],
    ];
    for (const [over, status, reason] of bad) expect([over, await refused(ask(DI.memberId, over))]).toEqual([over, expect.objectContaining({ status, reason })]);
    expect(await refused(ask(""))).toMatchObject({ status: 400, reason: "person_required" });
    expect(state.db.past_questions).toHaveLength(1);
    expect(state.db.past_question_rows).toEqual([]);
  });

  it("asks only someone who can open Past Years today, checked on save", async () => {
    as(WHO.ann);
    for (const who of [ID.memberBob, CY.memberId, MAX.memberId, ID.memberOther]) {
      expect(await refused(ask(who))).toMatchObject({ status: 422, reason: "cannot_be_asked" });
    }
    await helper(ID.memberBob);
    expect((await ask(ID.memberBob)).question.state).toBe("open");
    grantOf(ID.memberBob).expires_at = "2026-01-01T00:00:00Z";
    expect(await refused(ask(ID.memberBob))).toMatchObject({ status: 422, reason: "cannot_be_asked" });
  });

  it("only askers ask: not a director, a helper, an owner or a manager the switch admits", async () => {
    await helper(ID.memberBob);
    as(WHO.ann);
    await h.settings!(ev({ body: { orgId: ORG, managersMayGrant: true } }));
    for (const who of [WHO.di, WHO.bob, WHO.cy, WHO.max]) {
      as(who);
      expect((await refused(ask(DI.memberId))).status).toBe(403);
      expect((await refused(people())).status).toBe(403);
    }
    as(WHO.max);
    expect((await list()).canAsk).toBe(false);
    for (const office of ["president", "secretary"]) {
      state.db.hoa_board_members![0]!.title = office;
      as({ ...PERSONAS.board, office });
      expect((await ask(DI.memberId)).question.state).toBe("open");
    }
    as(WHO.admin);
    expect((await ask(ID.memberAdmin)).question.askedFor.isMe).toBe(true);
  });

  it("lists who can be asked in groups, a manager only with the grant or the switch", async () => {
    await helper(ID.memberBob);
    as(WHO.ann);
    const groups = (await people()).groups;
    expect(groups.map((g: any) => [g.label, g.people.map((p: any) => p.name)])).toEqual([["Board and admins", ["Ada Min", "Ann Lee", "Di Dean"]], ["Helpers", ["Bob Diaz"]]]);
    expect(groups[1].people[0]).toMatchObject({ memberId: ID.memberBob, until: grantOf(ID.memberBob).expires_at });
    state.db.hoa_members!.find((m) => m.id === MAX.memberId)!.manager_permissions = { bookkeeper: true };
    expect((await people()).groups[1]).toMatchObject({ label: "Property managers", people: [{ name: "Max Manager" }] });
  });

  it("a follow-up is about the same rows, and the first answer stays", async () => {
    as(WHO.ann);
    const first = (await ask(DI.memberId, { rowIds: ["r1", "r2"] })).question;
    as(WHO.di);
    const answered = (await answer(first, "Dues")).question;
    as(WHO.ann);
    state.db.bank_transactions = state.db.bank_transactions!.filter((r) => r.id !== "r1");
    state.db.past_question_rows![0]!.row = null;
    const { question: next } = await ask(DI.memberId, { question: "Which home?", follows: first.id });
    expect(next.follows).toBe(first.id);
    expect(next.rows.map((r: any) => [r.status, r.text])).toEqual([["removed", "Mar 3, 2026 · ZELLE FROM J SMITH · +$1,280.00"], ["here", "Mar 4, 2026 · Wire fee · −$45.00"]]);
    expect(stored(answered.id)).toMatchObject({ state: "answered", answer: "Dues" });
  });

  it("takes the question out again when its rows cannot be saved", async () => {
    as(WHO.ann);
    (state as any).fail = { failCreate: "past_question_rows" };
    await expect(ask(DI.memberId, { rowIds: ["r1"] })).rejects.toThrow();
    delete (state as any).fail;
    expect(state.db.past_questions).toHaveLength(1);
  });
});

describe("the year of a row on a question (\"See the Row\")", () => {
  it("is the fiscal year it is listed under, by the community's start month", async () => {
    as(WHO.ann);
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.fiscal_year_start_month = 3;
    // r1 is Mar 3, 2026: with a year starting in March it falls in the year ending 2027.
    const { question: q } = await ask(DI.memberId, { rowIds: ["r1"] });
    expect(q.rows[0]).toMatchObject({ status: "here", year: 2027 });
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.fiscal_year_start_month = 1;
    expect((await list()).questions[0].rows[0]).toMatchObject({ year: 2026 });
  });

  it("is not said for a row that is not here, past or removed", async () => {
    const { mine } = await twoQuestions();
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.books_start_date = "2026-03-04";
    state.db.bank_transactions = state.db.bank_transactions!.map((r) => (r.id === "r2" ? { ...r, source: "plaid" } : r));
    state.db.bank_transactions.find((r) => r.id === "r1")!.removed_at = "2026-12-31T00:00:00Z";
    for (const who of [WHO.bob, WHO.ann]) {
      as(who);
      const rows = (await list()).questions.find((x: any) => x.id === mine.id).rows;
      expect(rows.map((r: any) => r.status)).toEqual(["not_past", "removed"]);
      for (const r of rows) expect(r).not.toHaveProperty("year");
      expect(JSON.stringify(rows[0])).not.toContain("2026");
    }
  });
});

describe("what a helper reads", () => {
  it("only the questions put to them, with no count of the others", async () => {
    const { mine, other } = await twoQuestions();
    as(WHO.bob);
    const out = await list({ closed: "1" });
    expect(out.questions.map((q: any) => q.id)).toEqual([mine.id]);
    expect(out.waiting).toEqual([mine.id]);
    expect(out).toEqual({ ready: true, canAsk: false, questions: expect.any(Array), waiting: expect.any(Array) });
    expect(out.questions[0]).toMatchObject({ access: null, can: { answer: true, writeDown: false, pass: false, close: false }, askedFor: { isMe: true } });
    expect(JSON.stringify(out)).not.toContain("Who borrowed");
    expect(JSON.stringify(out)).not.toContain(other.id);
    // Another helper, asked nothing.
    await helper(CY.memberId);
    as(WHO.cy);
    expect(await list({ closed: "1" })).toMatchObject({ questions: [], waiting: [] });
  });

  it("any other id is not found, never refused", async () => {
    const { other } = await twoQuestions();
    as(WHO.bob);
    for (const id of [other.id, "farq", "nope"]) {
      expect(await refused(answer({ id, version: other.version }))).toMatchObject({ status: 404, reason: "not_found" });
    }
    expect(stored(other.id).state).toBe("open");
  });

  it("never names a follow-up's first question when it is not theirs", async () => {
    const { other } = await twoQuestions();
    as(WHO.ann);
    const next = (await ask(ID.memberBob, { follows: other.id })).question;
    expect(next.follows).toBe(other.id);
    as(WHO.bob);
    expect((await list()).questions.find((q: any) => q.id === next.id).follows).toBeNull();
  });

  it("says nothing of a row the start has moved past, to the helper or the board", async () => {
    await twoQuestions();
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.books_start_date = "2026-03-04";
    state.db.bank_transactions = state.db.bank_transactions!.map((r) => (r.id === "r2" ? { ...r, source: "plaid" } : r));
    for (const who of [WHO.bob, WHO.ann]) {
      as(who);
      const out = await list();
      const r2 = out.questions[0].rows[0];
      expect(r2).toMatchObject({ status: "not_past", rowId: null, date: null, amount: null, name: null, text: null });
      expect(JSON.stringify(out)).not.toContain("Wire fee");
    }
  });

  it("keeps a removed row's words, and never another community's row", async () => {
    const { mine } = await twoQuestions();
    state.db.bank_transactions!.find((r) => r.id === "r2")!.removed_at = "2026-12-31T00:00:00Z";
    state.db.past_question_rows!.find((l) => l.row === "r1")!.row = "far1";
    as(WHO.bob);
    const q = (await list()).questions.find((x: any) => x.id === mine.id);
    expect(q.rows.map((r: any) => [r.status, r.rowId, r.text])).toEqual([
      ["removed", null, "Mar 4, 2026 · Wire fee · −$45.00"],
      ["removed", null, "Mar 3, 2026 · ZELLE FROM J SMITH · +$1,280.00"],
    ]);
    expect(JSON.stringify(q)).not.toContain("Elsewhere");
  });

  it("says nothing of a deleted row whose day is now on or after the start, nor of one with no day", async () => {
    await twoQuestions();
    state.db.past_question_rows!.forEach((l) => (l.row = null));
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.books_start_date = "2026-03-04";
    for (const who of [WHO.bob, WHO.ann]) {
      as(who);
      const rows = (await list()).questions[0].rows;
      expect(rows.map((r: any) => [r.status, r.text])).toEqual([["not_past", null], ["removed", "Mar 3, 2026 · ZELLE FROM J SMITH · +$1,280.00"]]);
    }
    state.db.past_question_rows!.forEach((l) => (l.row_text = null));
    expect((await list()).questions[0].rows.map((r: any) => r.status)).toEqual(["not_past", "not_past"]);
  });

  it("an expired, taken-back or inactive helper gets nothing", async () => {
    const ends = [
      () => (grantOf(ID.memberBob).expires_at = "2026-01-01T00:00:00Z"),
      () => (grantOf(ID.memberBob).revoked_at = "2026-12-01T00:00:00Z"),
      () => (state.db.hoa_members!.find((m) => m.id === ID.memberBob)!.status = "inactive"),
    ];
    for (const end of ends) {
      state.db = db();
      const { mine } = await twoQuestions();
      end();
      as(WHO.bob);
      expect((await refused(list())).status).toBe(403);
      expect((await refused(answer(mine))).status).toBe(403);
      expect(stored(mine.id).answer ?? null).toBeNull();
      // The askers see that it still waits, on someone who cannot open it.
      as(WHO.ann);
      expect((await list()).questions[0]).toMatchObject({ state: "open", access: { open: false } });
    }
  });

  it("says when the access ended", async () => {
    await twoQuestions();
    grantOf(ID.memberBob).expires_at = "2026-12-12T00:00:00Z";
    as(WHO.ann);
    expect((await list()).questions[0].access).toEqual({ open: false, endedAt: "2026-12-12T00:00:00Z" });
  });
});

describe("answering", () => {
  it("a helper answers and changes it, logged each time under their name", async () => {
    const { mine } = await twoQuestions();
    as(WHO.bob);
    const { question: q } = await answer(mine, "  A wire to the roofer  ");
    expect(q).toMatchObject({ state: "answered", answer: "A wire to the roofer", answeredBy: "Bob Diaz", writtenDown: false, waitsOn: "askers" });
    expect(stored(mine.id)).toMatchObject({ answered_by: ID.userBob, helper: grantOf(ID.memberBob).id });
    await new Promise((r) => setTimeout(r, 2));
    await answer(q, "A wire to the roofer, March");
    expect(ledger()).toEqual(["past_helper_granted", "past_helper_answered", "past_helper_answered"]);
    expect(cap.ledger[2]).toMatchObject({
      actor_user: ID.userBob, actor_name: "Bob Diaz", visibility: "board",
      summary: "Bob Diaz (past books helper) answered a question about past finances.",
      payload: { question_id: mine.id, answer: "A wire to the roofer, March", grant_id: grantOf(ID.memberBob).id },
    });
    // The answer's words stay on the Ledger line: the Assistant and search never get them.
    const entry = { ...cap.ledger[2], id: "e1" };
    expect(embeddableLedgerText(entry)).not.toContain("roofer");
    expect(buildLedgerBlock([entry])).not.toContain("roofer");
    as(WHO.ann);
    expect((await list()).waiting).toEqual([mine.id]);
  });

  it("the board's own answers are not logged; an asker writes one down, marked", async () => {
    as(WHO.ann);
    const first = (await ask(DI.memberId)).question;
    as(WHO.di);
    const own = (await answer(first)).question;
    expect(own).toMatchObject({ writtenDown: false, answeredBy: "Di Dean" });
    as(WHO.ann);
    expect(await refused(answer(own, "Something else"))).toMatchObject({ status: 403, reason: "their_answer" });
    const second = (await ask(DI.memberId)).question;
    const written = (await answer(second, "Di said dues")).question;
    expect(written).toMatchObject({ writtenDown: true, answeredBy: "Ann Lee" });
    // The person asked may still put it in their own words.
    as(WHO.di);
    expect((await answer(written, "Special assessment")).question).toMatchObject({ writtenDown: false });
    expect(ledger()).toEqual([]);
  });

  it("refuses anyone else who reads it, and an empty or long answer", async () => {
    const { mine, other } = await twoQuestions();
    as(WHO.di);
    expect(await refused(answer(mine))).toMatchObject({ status: 403, reason: "not_yours" });
    expect(await refused(answer(other, " "))).toMatchObject({ status: 400, reason: "answer_required" });
    expect(await refused(answer(other, "x".repeat(4001)))).toMatchObject({ status: 400, reason: "too_long" });
  });
});

describe("passing on and closing", () => {
  it("passes an open question, and the person before stops seeing it", async () => {
    const { mine } = await twoQuestions();
    expect((await refused(pass(mine, CY.memberId))).reason).toBe("cannot_be_asked");
    expect((await refused(pass(mine, ID.memberBob))).reason).toBe("already_theirs");
    const moved = (await pass(mine, DI.memberId)).question;
    expect(moved.askedFor).toMatchObject({ name: "Di Dean" });
    as(WHO.bob);
    expect((await list({ closed: "1" })).questions).toEqual([]);
    expect(await refused(answer(mine))).toMatchObject({ status: 404 });
    as(WHO.ann);
    await answer(moved);
    expect(await refused(pass((await list()).questions[0], ID.memberBob))).toMatchObject({ status: 409, reason: "answered" });
  });

  it("closes with a note when there is no answer, and never reopens", async () => {
    const { mine } = await twoQuestions();
    expect(await refused(close(mine))).toMatchObject({ status: 400, reason: "note_required" });
    const done = (await close(mine, "We found the invoice")).question;
    expect(done).toMatchObject({ state: "closed", closedBy: "Ann Lee", closedNote: "We found the invoice", waitsOn: null, can: { answer: false, writeDown: false, pass: false, close: false } });
    for (const p of [answer(done), pass(done, DI.memberId), close(done, "Again")]) expect(await refused(p)).toMatchObject({ status: 409, reason: "closed" });
    expect((await list()).questions.map((q: any) => q.id)).not.toContain(mine.id);
    // A helper still reads their closed question.
    as(WHO.bob);
    expect((await list({ closed: "1" })).questions.map((q: any) => q.state)).toEqual(["closed"]);
  });

  it("closes an answered question without a note", async () => {
    const { mine } = await twoQuestions();
    as(WHO.bob);
    const q = (await answer(mine)).question;
    as(WHO.ann);
    expect((await close(q)).question).toMatchObject({ state: "closed", closedNote: null });
  });

  it("refuses a change from an old screen with what it is now", async () => {
    const { mine } = await twoQuestions();
    as(WHO.bob);
    const q = (await answer(mine)).question;
    as(WHO.ann);
    const stale = await refused(close(mine, "Never mind"));
    expect(stale).toMatchObject({ status: 409, reason: "changed", data: { question: { state: "answered", version: q.version } } });
    as(WHO.bob);
    expect(await refused(answer(mine, "Again"))).toMatchObject({ status: 409, reason: "changed" });
    expect(await refused(answer(q, "Again", { seen: undefined }))).toMatchObject({ status: 409, reason: "changed" });
    expect(stored(mine.id)).toMatchObject({ state: "answered", answer: "A wire to the roofer" });
  });

  it("two changes at the same moment never both land, though Directus selects before it updates", async () => {
    (state as any).fail = { selectThenUpdate: true };
    try {
      const { mine, other } = await twoQuestions();
      const both = await Promise.all([refused(close(mine, "One")), refused(close(mine, "Two"))]);
      expect(both.filter((r: any) => r.ok)).toHaveLength(1);
      // Ann writes Di's answer down as she passes the question to Bob: it never ends up as Bob's.
      const mixed = await Promise.all([refused(answer(other, "Di said the roofer")), refused(pass(other, ID.memberBob))]);
      expect(mixed.filter((r: any) => r.ok)).toHaveLength(1);
      expect(mixed.find((r: any) => !r.ok)).toMatchObject({ status: 409, reason: "changed" });
      expect(stored(other.id)).toMatchObject({ state: "answered", asked_member: DI.memberId });
    } finally {
      delete (state as any).fail;
    }
  });

  it("an answer names the person it was put to again, so a pass from another server cannot leave it under someone else", async () => {
    const { other } = await twoQuestions();
    await answer(other, "Di said the roofer");
    const write = fake.calls.filter((c: any) => c.op === "updateItems" && c.collection === "past_questions").at(-1);
    expect(write.data).toMatchObject({ state: "answered", asked_member: DI.memberId, asked_user: DI.userId });
  });

  it("an asker writing an answer down from an old screen is told what the question is now", async () => {
    const { mine } = await twoQuestions();
    as(WHO.bob);
    const q = (await answer(mine)).question;
    as(WHO.ann);
    expect(await refused(answer(mine, "Bob said a wire"))).toMatchObject({ status: 409, reason: "changed", data: { question: { answer: "A wire to the roofer", version: q.version } } });
  });

  it("writes only while the question is as it was read: the second of two at once is refused", async () => {
    const { mine } = await twoQuestions();
    const both = await Promise.all([refused(close(mine, "One")), refused(close(mine, "Two"))]);
    expect(both.filter((r: any) => r.ok)).toHaveLength(1);
    expect(both.find((r: any) => !r.ok)).toMatchObject({ status: 409, reason: "changed", data: { question: { state: "closed" } } });
  });
});

describe("notices (§7)", () => {
  const sent = () => cap.notices.map((n) => [n.recipientUserIds, n.subject]);

  it("tells the person asked, bell only, with nothing of the question in it", async () => {
    await helper(ID.memberBob);
    cap.notices.length = 0;
    as(WHO.ann);
    const { question: q } = await ask(ID.memberBob, { question: "Did Unit 4B pay $1,280.00 to J Smith?", rowIds: ["r1", "r2"], year: 2026, accountId: "chk" });
    expect(cap.notices).toHaveLength(1);
    const notice = cap.notices[0]!;
    expect(notice).toEqual({
      organizationId: ORG, recipientUserIds: [ID.userBob], category: "request", subject: "Ann Lee asked you a question about past finances",
      message: "", collection: "past_questions", item: q.id, push: false,
    });
    expect(notice.email).toBeUndefined();
    expect(JSON.stringify(notice)).not.toMatch(/4B|1,280|SMITH|Wire|Operating|2026/i);
  });

  it("asking yourself, passing to yourself and answering your own question send nothing", async () => {
    as(WHO.ann);
    const own = (await ask(PERSONAS.board.memberId)).question;
    await answer(own);
    expect(cap.notices).toEqual([]);
  });

  it("tells the new person when it is passed on, under the asker's name", async () => {
    await helper(ID.memberBob);
    as(WHO.ann);
    const { question: q } = await ask(ID.memberBob);
    cap.notices.length = 0;
    await pass(q, DI.memberId);
    expect(sent()).toEqual([[[DI.userId], "Ann Lee asked you a question about past finances"]]);
  });

  it("tells the asker of the first answer only, and nobody of a change or a close", async () => {
    await helper(ID.memberBob);
    as(WHO.ann);
    const { question: q } = await ask(ID.memberBob);
    cap.notices.length = 0;
    as(WHO.bob);
    const { question: answered } = await answer(q);
    expect(sent()).toEqual([[[ID.userAnn], "Bob Diaz answered your question about past finances"]]);
    expect(cap.notices[0]).toMatchObject({ push: false, collection: "past_questions", item: q.id, message: "" });
    cap.notices.length = 0;
    const { question: changedAnswer } = await answer(answered, "It was the roof");
    as(WHO.ann);
    await close(changedAnswer);
    expect(cap.notices).toEqual([]);
  });

  it("a notice that fails leaves the question, the pass and the answer saved", async () => {
    await helper(ID.memberBob);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const real = (globalThis as any).notifyUsers;
    vi.stubGlobal("notifyUsers", async () => {
      throw new Error("down");
    });
    try {
      as(WHO.ann);
      const { question: q } = await ask(DI.memberId);
      expect(stored(q.id).state).toBe("open");
      const { question: moved } = await pass(q, ID.memberBob);
      expect(stored(q.id).asked_user).toBe(ID.userBob);
      as(WHO.bob);
      await answer(moved);
      expect(stored(q.id).state).toBe("answered");
      expect(quiet).toHaveBeenCalledTimes(3);
    } finally {
      vi.stubGlobal("notifyUsers", real);
      quiet.mockRestore();
    }
  });
});

describe("gates", () => {
  const writes = (q: any) => [ask(DI.memberId), answer(q), pass(q, DI.memberId), close(q, "Done")];

  it("QuickBooks leads: reads, and refuses every write", async () => {
    const { mine } = await twoQuestions();
    state.db.quickbooks_links = [{ id: "qb", organization: ORG, mode: "quickbooks_leads", status: "live" }];
    for (const p of writes(mine)) expect(await refused(p)).toMatchObject({ status: 409, reason: "quickbooks_leads" });
    expect((await list()).questions).toHaveLength(2);
    expect(stored(mine.id).state).toBe("open");
  });

  it("the demo community is read only", async () => {
    const { mine } = await twoQuestions();
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.is_demo = true;
    for (const p of writes(mine)) expect(await refused(p)).toMatchObject({ status: 403, reason: "demo_read_only" });
    expect((await list()).questions).toHaveLength(2);
  });

  it("payments or funds must be on", async () => {
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.modules = { board: true, funds: false, payments: false };
    expect(await refused(list())).toMatchObject({ reason: "module_off" });
  });

  it("before the schema: nothing to show, and writes say so", async () => {
    state.notReady = true;
    as(WHO.ann);
    expect(await list()).toEqual({ ready: false, canAsk: false, questions: [], waiting: [] });
    expect(await people()).toEqual({ ready: false, groups: [] });
    for (const p of writes({ id: "x", version: "" })) expect(await refused(p)).toMatchObject({ status: 409, reason: "not_ready" });
  });

  it("an owner and someone signed out get nothing", async () => {
    await twoQuestions();
    as(WHO.cy);
    expect((await refused(list())).status).toBe(403);
    as(PERSONAS.nobody);
    expect((await refused(list())).status).toBe(401);
  });
});

// ── Files (OQ.7) ────────────────────────────────────────────────────────────

const PDF = Buffer.from("%PDF-1.4 made up");
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("made up")]);
const attach = (q: any, which: "question" | "answer", data: Buffer = PDF, over: Record<string, string> = {}) =>
  h.attach!({
    ...ev({ params: { id: q.id } }),
    __parts: [
      ...Object.entries({ orgId: ORG, which, seen: q.version, ...over }).map(([name, v]) => ({ name, data: Buffer.from(v) })),
      { name: "file", filename: "scan.pdf", type: "application/pdf", data },
    ],
  });
const open = (q: any, which: "question" | "answer") => h.open!(ev({ params: { id: q.id }, query: { orgId: ORG, which } }));
const files = () => state.db.directus_files!.filter((f) => f.description === "record-past-question");

/** Ann asks Bob, who is a helper, with a file. */
async function askedBob() {
  await helper(ID.memberBob);
  as(WHO.ann);
  const q = (await ask(ID.memberBob)).question;
  return (await attach(q, "question")).question;
}

describe("a file on a question", () => {
  it("is stored as a marked record file, counted, and its id never sent", async () => {
    const q = await askedBob();
    expect(q).toMatchObject({ hasFile: true, hasAnswerFile: false });
    const [file] = files();
    expect(file).toMatchObject({ folder: `opening-${ORG}`, uploaded_by: ID.userAnn, type: "application/pdf" });
    expect(stored(q.id).file).toBe(file!.id);
    expect(used.bytes).toBe(PDF.length);
    expect(JSON.stringify([q, await list()])).not.toContain(file!.id);
    expect(await open(q, "question")).toEqual({ streamed: file!.id });
    expect((await refused(open(q, "answer"))).reason).toBe("no_file");
  });

  it("refuses a wrong kind and one over 4 MB: the question stands and nothing is stored", async () => {
    await helper(ID.memberBob);
    as(WHO.ann);
    const q = (await ask(ID.memberBob)).question;
    expect(await refused(attach(q, "question", Buffer.from("just some text")))).toMatchObject({ status: 400, message: "Attach a photo (JPEG, PNG or WebP) or a PDF." });
    expect(await refused(attach(q, "question", Buffer.concat([PDF, Buffer.alloc(4 * 1024 * 1024)])))).toMatchObject({ status: 413 });
    expect(await refused(attach(q, "question", PDF, { which: "both" }))).toMatchObject({ reason: "bad_which" });
    expect([files().length, used.bytes, stored(q.id).file]).toEqual([0, 0, undefined]);
    expect((await list()).questions).toHaveLength(1);
  });

  it("is attached by an asker only, while open, from the question as it now reads", async () => {
    const q = await askedBob();
    for (const who of [WHO.bob, WHO.di]) {
      as(who);
      expect((await refused(attach(q, "question"))).status).toBe(403);
    }
    as(WHO.ann);
    expect((await refused(attach(q, "question", PDF, { seen: "old" }))).reason).toBe("changed");
    as(WHO.bob);
    const answered = (await answer(q)).question;
    as(WHO.ann);
    expect((await refused(attach(answered, "question"))).reason).toBe("answered");
    const closed = (await close(answered)).question;
    for (const which of ["question", "answer"] as const) expect((await refused(attach(closed, which))).reason).toBe("closed");
    expect(files()).toHaveLength(1);
  });

  it("puts a new file in place of the old one, which is deleted and its bytes given back", async () => {
    const q = await askedBob();
    const before = stored(q.id).file;
    const next = (await attach(q, "question", PNG)).question;
    expect(files()).toHaveLength(1);
    expect(files()[0]).toMatchObject({ type: "image/png", id: stored(next.id).file });
    expect(stored(next.id).file).not.toBe(before);
    expect(used.bytes).toBe(PNG.length);
  });

  it("stays when the question is passed on, and only the new person opens it", async () => {
    const q = await askedBob();
    await helper(CY.memberId);
    as(WHO.cy);
    expect((await refused(open(q, "question"))).status).toBe(404);
    as(WHO.ann);
    await pass(q, CY.memberId);
    as(WHO.bob);
    expect((await refused(open(q, "question"))).status).toBe(404);
    as(WHO.cy);
    expect(await open(q, "question")).toHaveProperty("streamed");
  });

  it("is not carried to a follow-up", async () => {
    const q = await askedBob();
    as(WHO.ann);
    expect((await ask(ID.memberBob, { follows: q.id })).question).toMatchObject({ hasFile: false, hasAnswerFile: false });
    expect(files()).toHaveLength(1);
  });
});

describe("a file on an answer", () => {
  it("is added after the words by the person asked, who keeps it through a changed answer", async () => {
    const q = await askedBob();
    as(WHO.bob);
    expect((await refused(attach(q, "answer"))).reason).toBe("answer_first");
    const answered = (await answer(q)).question;
    const done = (await attach(answered, "answer", PNG)).question;
    expect(done.hasAnswerFile).toBe(true);
    expect((await answer(done, "A wire to the plumber")).question.hasAnswerFile).toBe(true);
    expect(files()).toHaveLength(2);
    // An asker never changes the file of an answer the person typed.
    as(WHO.ann);
    expect((await refused(attach((await list()).questions[0], "answer"))).reason).toBe("their_answer");
  });

  it("is added to a written-down answer by an asker, and not by the person under someone else's words", async () => {
    const q = await askedBob();
    as(WHO.ann);
    const written = (await answer(q, "They said it was the roof")).question;
    const done = (await attach(written, "answer")).question;
    expect(done).toMatchObject({ writtenDown: true, hasAnswerFile: true });
    as(WHO.bob);
    expect((await refused(attach(done, "answer"))).reason).toBe("answer_first");
    as(WHO.di);
    expect((await refused(attach(done, "answer"))).status).toBe(403);
  });

  it("leaves the words saved when the file is refused", async () => {
    const q = await askedBob();
    as(WHO.bob);
    const answered = (await answer(q)).question;
    expect((await refused(attach(answered, "answer", Buffer.from("text")))).status).toBe(400);
    expect(stored(q.id)).toMatchObject({ state: "answered", answer: "A wire to the roofer" });
  });
});

/** Ann writes Bob's answer down and adds a file to it. */
async function writtenWithFile() {
  const q = await askedBob();
  as(WHO.ann);
  const written = (await answer(q, "They said it was the roof")).question;
  return (await attach(written, "answer")).question;
}
const answerFileId = (id: string) => stored(id).answer_file;

describe("the file of a written-down answer the person replaces (Peter, 2026-12-31)", () => {
  it("is kept by default, and says who added it", async () => {
    const done = await writtenWithFile();
    expect(done.answerFile).toEqual({ name: "scan.pdf", addedBy: done.answeredBy, theirs: true });
    const before = answerFileId(done.id);
    as(WHO.bob);
    const mineNow = (await answer(done, "It was the plumber")).question;
    expect(mineNow).toMatchObject({ writtenDown: false, hasAnswerFile: true });
    expect(mineNow.answerFile).toEqual({ name: "scan.pdf", addedBy: done.answeredBy, theirs: false });
    expect(answerFileId(done.id)).toBe(before);
    expect(await open(mineNow, "answer")).toEqual({ streamed: before });
  });

  it("is removed when they choose it, once the answer is saved", async () => {
    const done = await writtenWithFile();
    const bytes = used.bytes;
    as(WHO.bob);
    const mineNow = (await answer(done, "It was the plumber", { removeFile: true })).question;
    expect(mineNow).toMatchObject({ hasAnswerFile: false, answerFile: null, answer: "It was the plumber" });
    expect(files()).toHaveLength(1);
    expect(used.bytes).toBe(bytes - PDF.length);
  });

  it("is replaced by their own file, which counts as theirs", async () => {
    const done = await writtenWithFile();
    const before = answerFileId(done.id);
    as(WHO.bob);
    const mineNow = (await answer(done, "It was the plumber")).question;
    const next = (await attach(mineNow, "answer", PNG)).question;
    expect(next.answerFile).toMatchObject({ theirs: true });
    expect(answerFileId(done.id)).not.toBe(before);
    expect(files().map((f) => f.id)).not.toContain(before);
  });

  it("stays as it was when the save is refused", async () => {
    const done = await writtenWithFile();
    const before = answerFileId(done.id);
    as(WHO.bob);
    expect((await refused(answer(done, "It was the plumber", { removeFile: true, seen: "old" }))).reason).toBe("changed");
    expect((await refused(answer(done, "", { removeFile: true }))).status).toBe(400);
    as(WHO.di);
    expect((await refused(answer(done, "Mine", { removeFile: true }))).status).toBe(403);
    expect(answerFileId(done.id)).toBe(before);
    expect(files()).toHaveLength(2);
  });

  it("is kept or removed the same way when whoever may changes their own or a written-down answer", async () => {
    const done = await writtenWithFile();
    as(WHO.ann);
    const changedOne = (await answer(done, "They said the gutter")).question;
    expect(changedOne.hasAnswerFile).toBe(true);
    expect((await answer(changedOne, "They said the gutter", { removeFile: true })).question.hasAnswerFile).toBe(false);
    expect(files()).toHaveLength(1);
  });
});

describe("who opens a question's files", () => {
  it("is whoever reads the question: a helper only their own, and nothing once access ends", async () => {
    const q = await askedBob();
    as(WHO.ann);
    const other = (await attach((await ask(DI.memberId)).question, "question")).question;
    for (const who of [WHO.ann, WHO.admin, WHO.di]) {
      as(who);
      expect(await open(q, "question")).toHaveProperty("streamed");
    }
    as(WHO.bob);
    expect(await open(q, "question")).toHaveProperty("streamed");
    expect((await refused(open(other, "question"))).status).toBe(404);
    for (const who of [WHO.cy, WHO.max]) {
      as(who);
      expect((await refused(open(q, "question"))).status).toBe(403);
    }
    for (const end of [{ expires_at: "2026-01-01T00:00:00Z" }, { expires_at: "2099-01-01T00:00:00Z", revoked_at: "2026-02-01T00:00:00Z" }]) {
      Object.assign(grantOf(ID.memberBob), end);
      as(WHO.bob);
      expect((await refused(open(q, "question"))).status).toBe(403);
      expect((await refused(attach(q, "answer"))).status).toBe(403);
    }
  });

  it("is no one for another community's question", async () => {
    as(WHO.admin);
    expect((await refused(open({ id: "farq" }, "question"))).status).toBe(404);
  });
});

// ── OQ.8 ────────────────────────────────────────────────────────────────────

/** Runs `run` with every Directus request passing through `hook` first. */
async function withRequests<T>(hook: (op: any) => void, run: () => Promise<T>): Promise<T> {
  const real = (globalThis as any).getTypedDirectus;
  vi.stubGlobal("getTypedDirectus", (...args: any[]) => {
    const client = real(...args);
    return { ...client, request: async (op: any) => { hook(op); return client.request(op); } };
  });
  try {
    return await run();
  } finally {
    vi.stubGlobal("getTypedDirectus", real);
  }
}

describe("what the OQ.8 review found", () => {
  it("a failed read of the answers' files leaves the list and the answers there, and says nothing of who added one", async () => {
    const done = await writtenWithFile();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const noFiles = (op: any) => {
        if (op.op === "readItems" && op.collection === "directus_files") throw new Error("down");
      };
      as(WHO.bob);
      const [q] = (await withRequests(noFiles, () => list())).questions;
      expect(q).toMatchObject({ id: done.id, answer: "They said it was the roof", hasAnswerFile: true, answerFile: null });
      // And an answer saved meanwhile is saved, and says so.
      expect((await withRequests(noFiles, () => answer(q, "It was the plumber"))).question.answer).toBe("It was the plumber");
      expect(quiet).toHaveBeenCalled();
    } finally {
      quiet.mockRestore();
    }
  });

  it("an answer's file changed since the screen was read is not removed or replaced unseen", async () => {
    const seen = await writtenWithFile();
    as(WHO.admin);
    const newer = (await attach(seen, "answer", PNG)).question;
    const id = answerFileId(seen.id);
    as(WHO.ann);
    expect(await refused(answer(seen, "They said the roof", { removeFile: true }))).toMatchObject({ status: 409, reason: "changed", data: { question: { version: newer.version } } });
    expect((await refused(attach(seen, "answer"))).reason).toBe("changed");
    expect(answerFileId(seen.id)).toBe(id);
    expect(files().map((f) => f.id)).toContain(id);
    expect(newer.version).not.toContain(id);
  });

  it("a file another server's change landed over is not said to be attached, nor left behind", async () => {
    const q = await askedBob();
    const bytes = used.bytes;
    as(WHO.ann);
    const written = (await answer(q, "They said it was the roof")).question;
    let landed = false;
    const other = (op: any) => {
      // The reread after our write: the other server has written its own by now.
      if (landed || op.collection === "directus_files" || !stored(q.id).answer_file) return;
      landed = true;
      stored(q.id).answer_file = "theirs";
    };
    expect(await refused(withRequests(other, () => attach(written, "answer")))).toMatchObject({ status: 409, reason: "changed" });
    expect(answerFileId(q.id)).toBe("theirs");
    expect(files()).toHaveLength(1);
    expect(used.bytes).toBe(bytes);
  });

  it("someone whose membership was replaced is asked again, and can then answer", async () => {
    const { other: q } = await twoQuestions();
    const again = uuid(554);
    state.db.hoa_members!.find((m) => m.id === DI.memberId)!.status = "inactive";
    state.db.hoa_members!.push({ id: again, organization: ORG, user: DI.userId, first_name: "Di", last_name: "Dean", status: "active" });
    state.db.hoa_board_members!.find((b) => b.hoa_member === DI.memberId)!.hoa_member = again;
    const di = { ...WHO.di, memberId: again };
    as(di);
    expect((await list()).waiting).toEqual([]);
    as(WHO.ann);
    const { question: moved } = await pass(q, again);
    expect(await refused(pass(moved, again))).toMatchObject({ status: 409, reason: "already_theirs" });
    as(di);
    expect((await list()).waiting).toEqual([q.id]);
    expect((await answer(moved)).question.state).toBe("answered");
  });

  it("an asker who no longer reads Past Years is not told of the answer; an app administrator is", async () => {
    const { mine, other } = await twoQuestions();
    cap.notices.length = 0;
    const seat = state.db.hoa_board_members!.find((b) => b.hoa_member === PERSONAS.board.memberId)!;
    seat.term_end = "2026-01-02";
    seat.status = "archived";
    as(WHO.bob);
    await answer(mine);
    expect(cap.notices).toEqual([]);
    // The app administrator's hat is on their login, not a membership.
    state.db.directus_users = [...(state.db.directus_users ?? []).filter((u) => u.id !== ID.userAnn), { id: ID.userAnn, role: "app-admin" }];
    const real = (globalThis as any).isAppAdminSession;
    vi.stubGlobal("isAppAdminSession", (s: any) => (s?.user?.role?.id ?? s?.user?.role) === "app-admin" || real(s));
    try {
      as(WHO.di);
      await answer(other);
    } finally {
      vi.stubGlobal("isAppAdminSession", real);
    }
    expect(cap.notices.map((n) => n.recipientUserIds)).toEqual([[ID.userAnn]]);
  });

  it("an answer that is saved tells the asker and is logged, though reading it again fails", async () => {
    const { mine } = await twoQuestions();
    cap.notices.length = 0;
    as(WHO.bob);
    const lost = (op: any) => {
      if (op.op === "readItems" && op.collection === "past_questions" && stored(mine.id).state === "answered") throw new Error("down");
    };
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await refused(withRequests(lost, () => answer(mine)))).not.toHaveProperty("ok");
    } finally {
      quiet.mockRestore();
    }
    expect(stored(mine.id).answer).toBe("A wire to the roofer");
    expect(cap.notices).toHaveLength(1);
    expect(ledger()).toContain("past_helper_answered");
  });
});

describe("an answer whose asker has gone (Peter, 2026-12-31)", () => {
  const annLeaves = () => {
    const seat = state.db.hoa_board_members!.find((b) => b.hoa_member === PERSONAS.board.memberId)!;
    seat.term_end = "2026-01-02";
    seat.status = "archived";
  };
  const waitingFor = async (who: Who) => (as(who), (await list()).waiting);

  it("waits for everyone who can close it, and nobody else", async () => {
    const { mine, other } = await twoQuestions();
    as(WHO.bob);
    await answer(mine);
    expect(await waitingFor(WHO.admin)).toEqual([]);
    annLeaves();
    // Only the answered one: the other still waits for Di.
    expect(await waitingFor(WHO.admin)).toEqual([mine.id]);
    expect(await waitingFor(WHO.di)).toEqual([other.id]);
    expect(await waitingFor(WHO.bob)).toEqual([]);
    as(WHO.admin);
    const shown = (await list()).questions.find((q: any) => q.id === mine.id);
    await close(shown);
    expect(await waitingFor(WHO.admin)).toEqual([]);
  });

  it("also when the asker's login was deleted", async () => {
    const { mine } = await twoQuestions();
    as(WHO.bob);
    await answer(mine);
    stored(mine.id).asked_by = null;
    expect(await waitingFor(WHO.admin)).toEqual([mine.id]);
  });

  it("an app administrator is still here, and so is an asker whose login cannot be read", async () => {
    const { mine } = await twoQuestions();
    as(WHO.bob);
    await answer(mine);
    annLeaves();
    state.db.directus_users = [...(state.db.directus_users ?? []).filter((u) => u.id !== ID.userAnn), { id: ID.userAnn, role: "app-admin" }];
    const real = (globalThis as any).isAppAdminSession;
    vi.stubGlobal("isAppAdminSession", (s: any) => (s?.user?.role?.id ?? s?.user?.role) === "app-admin" || real(s));
    try {
      expect(await waitingFor(WHO.admin)).toEqual([]);
    } finally {
      vi.stubGlobal("isAppAdminSession", real);
    }
    expect(await waitingFor(WHO.admin)).toEqual([mine.id]);
    const down = (op: any) => {
      if (op.op === "readItem" && op.collection === "directus_users") throw new Error("down");
    };
    as(WHO.admin);
    expect((await withRequests(down, () => list())).waiting).toEqual([]);
  });
});
