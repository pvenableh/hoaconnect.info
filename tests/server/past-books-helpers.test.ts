/**
 * The past books helper (docs/spec-past-books.md §15 PB.11, §11). 2026 was
 * rebuilt from statements: a Zelle row labelled and confirmed, a Zelle row not
 * yet labelled. Ann is the Treasurer; Bob is an owner and the old treasurer;
 * Pia was invited and has not accepted; Nell is active with no login yet; Max
 * is a property manager.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney, type MoneyCapture } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  // PB.11's schema is there: the layout knows the new collections and field.
  return { ...m, readItemsBatch: m.readItemsBatchRest, liveFieldsOf: (_c: string, fields: readonly string[]) => [...fields] };
});

const PIA = { userId: uuid(451), memberId: uuid(551) };
const NELL = { memberId: uuid(552) };
const MAX = { userId: uuid(6), memberId: uuid(16) };
const WHO = {
  admin: PERSONAS.admin,
  ann: { ...PERSONAS.board, office: "treasurer" } as Who,
  bob: PERSONAS.owner,
  max: { userId: MAX.userId, memberId: MAX.memberId } as Who,
};

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, name: "1033 Lenox", books_start_date: "2027-01-01", fiscal_year_start_month: 1, is_demo: false, modules: { board: true, finance_level: "track", funds: true } } : o),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
      { id: PIA.memberId, organization: ORG, user: PIA.userId, first_name: "Pia", last_name: "Park", status: "pending" },
      { id: NELL.memberId, organization: ORG, user: null, first_name: "Nell", last_name: "Nolog", status: "active" },
      { id: MAX.memberId, organization: ORG, user: MAX.userId, first_name: "Max", last_name: "Manager", status: "active", role: ROLE.pm, manager_permissions: {} },
    ],
    hoa_units: [{ id: "u1", organization: ORG, unit_number: "1" }, { id: "u2", organization: ORG, unit_number: "2" }],
    hoa_member_units: [],
    finance_funds: [{ id: "f-op", organization: ORG, name: "Operating", kind: "operating", status: "active", date_created: "2026-01-01" }],
    hoa_vendors: [],
    books_openings: [],
    bank_accounts: [{ id: "chk", organization: ORG, connection: null, external_id: "manual:x", name: "Operating checking", mask: "6789", status: "statements", fund: "f-op" }],
    bank_transactions: [
      { id: "r1", organization: ORG, account: "chk", source: "upload", external_id: "upload:r1", date: "2026-03-03", amount: 1280, name: "ZELLE FROM J SMITH", pending: false, removed_at: null, match_kind: "none", unit: "u1" },
      { id: "r2", organization: ORG, account: "chk", source: "upload", external_id: "upload:r2", date: "2026-03-04", amount: 400, name: "ZELLE FROM PAT LEE", pending: false, removed_at: null, match_kind: "none", unit: null },
    ],
    bank_statement_imports: [],
    bank_row_lines: [
      { id: "l1", organization: ORG, row: "r1", past_year: "py26", position: 0, amount: 1280, kind: "owner_payment", unit: "u1", fund: "f-op", category: "dues", for_months: [{ month: "2026-03", cents: 128_000 }], months_by: "rule", confirmed_by: ID.userAnn, confirmed_at: "2026-12-05T10:00:00Z" },
    ],
    past_years: [{ id: "py26", organization: ORG, year: 2026, scope_key: `${ORG}:2026`, source: "statements", state: "working", shared_at: null, unshared_at: null }],
    past_rates: [],
    past_reference_rows: [],
    past_year_notes: [],
    past_helpers: [],
    past_row_notes: [],
    payment_names: [],
    opening_adjustments: [],
    money_approvals: [],
    payment_requests: [],
    payment_transactions: [],
    payment_allocations: [],
    quickbooks_links: [],
  };
}

const state: { who: Who; db: Db } = { who: WHO.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let cap: MoneyCapture;
const h: Record<string, (e: any) => Promise<any>> = {};
const PB = "#core/server/api/org/past-books";
const ROUTES = {
  helpers: `${PB}/helpers/index.get`,
  grant: `${PB}/helpers/index.post`,
  renew: `${PB}/helpers/[id]/renew.post`,
  revoke: `${PB}/helpers/[id]/revoke.post`,
  settings: `${PB}/helpers/settings.patch`,
  years: `${PB}/years/index.get`,
  year: `${PB}/years/[year]/index.get`,
  summary: `${PB}/years/[year]/summary.get`,
  note: `${PB}/rows/[id]/notes.post`,
  suggest: `${PB}/rows/[id]/suggest.post`,
  label: `${PB}/rows/[id]/lines.put`,
  confirm: `${PB}/rows/[id]/confirm.post`,
  bulk: `${PB}/lines/bulk.post`,
  preview: `${PB}/imports/preview.post`,
  imports: `${PB}/imports/index.post`,
  close: `${PB}/years/[year]/close.post`,
  share: `${PB}/years/[year]/share.post`,
  ask: `${PB}/years/[year]/adjustments.post`,
  review: `${PB}/review.post`,
  owners: `${PB}/years/[year]/owners.get`,
  rates: `${PB}/rates/index.get`,
  books: `${PB}/years/[year]/books.get`,
};

const as = (who: Who) => (state.who = who);
const refused = (p: Promise<any>) => p.then((v) => ({ ok: v }), (e) => ({ status: e.statusCode, reason: e.data?.reason, message: e.message }));
const y26 = { year: "2026" };
const grant = (memberId: string, over: Record<string, unknown> = {}) => h.grant!(ev({ body: { orgId: ORG, memberId, level: "read_note", acknowledged: true, ...over } }));
const year = () => h.year!(ev({ params: y26, query: { orgId: ORG } }));
const note = (rowId: string, text = "Pat Lee paid for unit 2; she rents it out") => h.note!(ev({ params: { id: rowId }, body: { orgId: ORG, note: text } }));
const ownerLine = (unit: string, amount: number) => ({ amount, kind: "owner_payment", unit, fund: "f-op", category: "dues", forMonths: [{ month: "2026-03", amount }] });
const suggest = (rowId = "r2") => h.suggest!(ev({ params: { id: rowId }, body: { orgId: ORG, lines: [ownerLine("u2", 400)] } }));
const ledger = () => cap.ledger.map((e) => e.event_type);
const grantRow = () => state.db.past_helpers!.find((g) => g.member === ID.memberBob)!;
const multipart = (fields: Record<string, string>) => {
  const e = ev();
  e.__parts = [
    ...Object.entries(fields).map(([name, v]) => ({ name, data: Buffer.from(v) })),
    { name: "file", filename: "march.csv", type: "text/csv", data: Buffer.from("Date,Description,Amount\n2026-03-05,DEPOSIT,10.00\n") },
  ];
  return e;
};

/** Ann gives Bob access; then Bob is the caller. */
async function bobHelps(level: "read_note" | "suggest" = "read_note") {
  as(WHO.ann);
  await grant(ID.memberBob, { level });
  as(WHO.bob);
}

beforeAll(async () => {
  fake = stubGlobals(state);
  cap = await stubMoney(state);
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("readMultipartFormData", async (e: any) => e?.__parts ?? []);
  const addons = await import("#core/server/utils/addons");
  vi.stubGlobal("orgGateSpecs", addons.orgGateSpecs);
  vi.stubGlobal("rememberOrgGate", () => null);
  vi.stubGlobal("loadFeatureOrg", async (orgId: string) => state.db.hoa_organizations!.find((o) => o.id === orgId) ?? {});
  vi.stubGlobal("inOrgModulesQueue", async (_orgId: string, run: () => Promise<unknown>) => run());
  for (const [name, path] of Object.entries(ROUTES)) h[name] = (await import(/* @vite-ignore */ path)).default;
});

beforeEach(() => {
  state.db = db();
  as(WHO.admin);
  fake.reset();
  cap.notices.length = 0;
  cap.ledger.length = 0;
});

describe("granting", () => {
  it("refuses anyone not yet an active member with a login, and invites no one", async () => {
    as(WHO.ann);
    expect(await refused(grant(PIA.memberId))).toMatchObject({ status: 422, reason: "not_active" });
    expect(await refused(grant(NELL.memberId))).toMatchObject({ status: 422, reason: "no_login" });
    expect(await refused(grant("nobody"))).toMatchObject({ status: 404, reason: "not_found" });
    expect(state.db.past_helpers).toEqual([]);
    expect(cap.notices).toEqual([]);
    expect(state.db.directus_users!.length).toBe(seed().directus_users!.length);
  });

  it("asks for the warning to be acknowledged first", async () => {
    as(WHO.ann);
    expect(await refused(grant(ID.memberBob, { acknowledged: false }))).toMatchObject({ status: 400, reason: "warning_not_acknowledged" });
    expect(state.db.past_helpers).toEqual([]);
  });

  it("the Treasurer grants an active member 60 days, logged under her name; a second grant is refused", async () => {
    as(WHO.ann);
    const before = Date.now();
    const { grant: g } = await grant(ID.memberBob);
    expect(g).toMatchObject({ name: "Bob Diaz", level: "read_note", status: "active", grantedBy: "Ann Lee" });
    const row = grantRow();
    expect(row).toMatchObject({ organization: ORG, user: ID.userBob, level: "read_note", granted_by: ID.userAnn, user_created: ID.userAnn });
    expect(row.revoked_at ?? null).toBeNull();
    const days = (new Date(row.expires_at).getTime() - before) / 86_400_000;
    expect(days).toBeGreaterThan(59.9);
    expect(days).toBeLessThan(60.1);
    expect(ledger()).toEqual(["past_helper_granted"]);
    expect(cap.ledger[0]).toMatchObject({ actor_user: ID.userAnn, actor_name: "Ann Lee", visibility: "board" });
    expect(cap.ledger[0].summary).toMatch(/^Ann Lee gave Bob Diaz past books helper access \(Read and note\) until /);
    expect(cap.notices).toEqual([]);
    expect(await refused(grant(ID.memberBob))).toMatchObject({ status: 409, reason: "already_helper" });
  });

  it("admins, the President and the Secretary grant; a director and an owner do not", async () => {
    const seat = (office: string) => {
      state.db.hoa_board_members![0]!.title = office;
      as({ ...PERSONAS.board, office });
    };
    seat("director");
    expect((await refused(grant(ID.memberBob))).status).toBe(403);
    expect((await refused(h.helpers!(ev({ query: { orgId: ORG } })))).status).toBe(403);
    as(WHO.bob);
    expect((await refused(grant(ID.memberAdmin))).status).toBe(403);
    for (const office of ["president", "secretary"]) {
      state.db = db();
      seat(office);
      expect((await grant(ID.memberBob)).grant.status).toBe("active");
    }
    state.db = db();
    as(WHO.admin);
    expect((await grant(ID.memberBob)).grant.status).toBe("active");
  });

  it("a property manager grants only once the board turns it on", async () => {
    as(WHO.max);
    expect((await refused(grant(ID.memberBob))).status).toBe(403);
    as(WHO.ann);
    expect((await h.helpers!(ev({ query: { orgId: ORG } }))).managersMayGrant).toBe(false);
    await h.settings!(ev({ body: { orgId: ORG, managersMayGrant: true } }));
    expect(state.db.hoa_organizations!.find((o) => o.id === ORG)!.modules.managers_may_grant_past_helpers).toBe(true);
    as(WHO.max);
    expect((await grant(ID.memberBob)).grant.grantedBy).toBe("Max Manager");
  });
});

describe("a helper reads and notes", () => {
  it("reads every past row, the summary and the year list, marked as a helper", async () => {
    await bobHelps();
    state.db.past_year_notes = [{ id: "n1", organization: ORG, year: 2026, state: "open" }];
    const list = await h.years!(ev({ query: { orgId: ORG } }));
    // Owners' messages are not a helper's to see, not even counted.
    expect(list.years.every((y: any) => y.ownerNotes === 0)).toBe(true);
    expect(list).toMatchObject({ canUpload: false, canLabel: false, canGrant: false, helper: { level: "read_note" } });
    const y = await year();
    expect(y.rows.map((r: any) => r.id)).toEqual(["r1", "r2"]);
    expect(y).toMatchObject({ canNote: true, canSuggest: false, canLabel: false, canUpload: false, helper: { level: "read_note" } });
    expect((await h.summary!(ev({ params: y26, query: { orgId: ORG } }))).year).toBe(2026);
  });

  it("notes a row, logged under the helper's name; the board sees it on the row", async () => {
    await bobHelps();
    const { note: n } = await note("r2");
    expect(n).toMatchObject({ author: "Bob Diaz", byHelper: true });
    expect(state.db.past_row_notes![0]).toMatchObject({ row: "r2", past_year: "py26", author: ID.userBob, user_created: ID.userBob, helper: grantRow().id });
    expect(ledger()).toEqual(["past_helper_granted", "past_helper_noted"]);
    expect(cap.ledger[1]).toMatchObject({ actor_user: ID.userBob, actor_name: "Bob Diaz", visibility: "board", payload: { note: "Pat Lee paid for unit 2; she rents it out" } });
    expect(cap.ledger[1].summary).toBe("Bob Diaz (past books helper) noted Mar 4, 2026 ZELLE FROM PAT LEE (+$400.00).");
    as(WHO.ann);
    const r2 = (await year()).rows.find((r: any) => r.id === "r2");
    expect(r2.notes).toEqual([expect.objectContaining({ note: "Pat Lee paid for unit 2; she rents it out", author: "Bob Diaz", byHelper: true })]);
    // The board notes too, and that is no helper's line.
    await note("r1", "Unit 1's March");
    expect(state.db.past_row_notes![1]).toMatchObject({ author: ID.userAnn, helper: null });
    expect(ledger()).toEqual(["past_helper_granted", "past_helper_noted"]);
  });

  it("cannot upload, ask, close or share, label, or open the owners, rates or books", async () => {
    await bobHelps();
    const attempts: Record<string, () => Promise<any>> = {
      upload: () => h.preview!(multipart({ orgId: ORG, accountId: "chk" })),
      import: () => h.imports!(multipart({ orgId: ORG, accountId: "chk", clientKey: "6f1c2b6e-1d2a-4c3b-9a8b-0c1d2e3f4a5b" })),
      ask: () => h.ask!(ev({ params: y26, body: { orgId: ORG, clientKey: "ask-12345678", fundId: "f-op" } })),
      askAssistant: () => h.review!(ev({ body: { orgId: ORG, year: 2026 } })),
      close: () => h.close!(ev({ params: y26, body: { orgId: ORG } })),
      share: () => h.share!(ev({ params: y26, body: { orgId: ORG } })),
      label: () => h.label!(ev({ params: { id: "r2" }, body: { orgId: ORG, lines: [ownerLine("u2", 400)] } })),
      suggest: () => suggest(),
      owners: () => h.owners!(ev({ params: y26, query: { orgId: ORG } })),
      rates: () => h.rates!(ev({ query: { orgId: ORG } })),
      books: () => h.books!(ev({ params: y26, query: { orgId: ORG } })),
      helpers: () => h.helpers!(ev({ query: { orgId: ORG } })),
      grant: () => grant(ID.memberAdmin),
    };
    for (const [what, go] of Object.entries(attempts)) expect([what, (await refused(go())).status]).toEqual([what, 403]);
    expect(state.db.bank_row_lines!.map((l) => l.id)).toEqual(["l1"]);
    expect(state.db.bank_statement_imports).toEqual([]);
    expect(state.db.past_years![0]).toMatchObject({ state: "working", shared_at: null });
  });
});

describe("a helper who may suggest", () => {
  it("labels as a suggestion, counted nowhere until the Treasurer confirms, the helper named throughout", async () => {
    await bobHelps("suggest");
    expect((await year()).canSuggest).toBe(true);
    const { row } = await suggest();
    expect(row.state).toBe("suggested");
    const line = state.db.bank_row_lines!.find((l) => l.row === "r2")!;
    expect(line).toMatchObject({ suggested_from: "helper", suggested_by: ID.userBob, confirmed_by: null, confirmed_at: null });
    // No home put on the row, no payer name remembered.
    expect(state.db.bank_transactions!.find((r) => r.id === "r2")!.unit).toBeNull();
    expect(state.db.payment_names).toEqual([]);
    expect(ledger()).toEqual(["past_helper_granted", "past_helper_suggested"]);
    expect(cap.ledger[1]).toMatchObject({ actor_name: "Bob Diaz" });

    // A suggestion counts as not labelled.
    const list = await h.years!(ev({ query: { orgId: ORG } }));
    expect(list.years[0]).toMatchObject({ rows: 2, labelled: 1, unlabelled: 1 });
    // Already labelled rows are not his to change.
    expect(await refused(suggest("r1"))).toMatchObject({ status: 409, reason: "already_labelled" });

    as(WHO.ann);
    const r2 = (await year()).rows.find((r: any) => r.id === "r2");
    expect(r2.lines[0]).toMatchObject({ suggestedFrom: "helper", suggestedBy: "Bob Diaz", confirmed: false });
    const lines = r2.lines.map(({ id: _i, confirmed: _c, suggestedBy: _b, ...l }: any) => l);
    const confirmed = await h.label!(ev({ params: { id: "r2" }, body: { orgId: ORG, lines } }));
    expect(confirmed.row.state).toBe("labelled");
    expect(state.db.bank_row_lines!.find((l) => l.row === "r2")).toMatchObject({ suggested_from: "helper", suggested_by: ID.userBob, confirmed_by: ID.userAnn });
    expect((await h.years!(ev({ query: { orgId: ORG } }))).years[0]).toMatchObject({ labelled: 2, unlabelled: 0 });
  });

  it("a closed year takes no suggestion", async () => {
    await bobHelps("suggest");
    state.db.past_years![0]!.state = "closed";
    expect(await refused(suggest())).toMatchObject({ status: 409, reason: "year_closed" });
  });
});

describe("who confirms a helper's suggestion (PB.11a)", () => {
  const seat = (office: string) => {
    state.db.hoa_board_members![0]!.title = office;
    as({ ...PERSONAS.board, office });
  };
  const bookkeeperMax = () => (state.db.hoa_members!.find((m) => m.id === MAX.memberId)!.manager_permissions = { bookkeeper: true });
  const switchOn = () => {
    const org = state.db.hoa_organizations!.find((o) => o.id === ORG)!;
    org.modules = { ...org.modules, managers_may_grant_past_helpers: true };
  };
  const stored = (rowId = "r2") => state.db.bank_row_lines!.filter((l) => l.row === rowId);
  const confirm = (lineIds = stored().map((l) => l.id), rowId = "r2") => h.confirm!(ev({ params: { id: rowId }, body: { orgId: ORG, lineIds } }));
  const put = (lines: unknown[], rowId = "r2") => h.label!(ev({ params: { id: rowId }, body: { orgId: ORG, lines } }));
  const asSuggested = { ...ownerLine("u2", 400), suggestedFrom: "helper" };
  /** Bob suggests r2 for unit 2. */
  async function suggested() {
    await bobHelps("suggest");
    await suggest();
  }

  it("admins, the President, the Treasurer and the Secretary confirm; the helper stays named", async () => {
    for (const who of ["admin", "president", "treasurer", "secretary"]) {
      state.db = db();
      await suggested();
      if (who === "admin") as(WHO.admin);
      else seat(who);
      expect([who, (await year()).canConfirmHelper]).toEqual([who, true]);
      expect([who, (await confirm()).row.state]).toEqual([who, "labelled"]);
      expect(stored()).toHaveLength(1);
      expect(stored()[0]).toMatchObject({ suggested_from: "helper", suggested_by: ID.userBob, unit: "u2" });
      expect(stored()[0]!.confirmed_by).toBeTruthy();
    }
  });

  it("a director and a bookkeeper manager without the switch see it and are refused, and label it no other way with the helper's answer", async () => {
    await suggested();
    bookkeeperMax();
    for (const who of [() => seat("director"), () => seat("vice_president"), () => as(WHO.max)]) {
      who();
      const y = await year();
      expect(y).toMatchObject({ canLabel: true, canConfirmHelper: false });
      expect(y.rows.find((r: any) => r.id === "r2").lines[0]).toMatchObject({ suggestedFrom: "helper", suggestedBy: "Bob Diaz" });
      expect((await refused(confirm())).status).toBe(403);
      for (const lines of [[asSuggested], [ownerLine("u2", 400)]]) {
        expect(await refused(put(lines))).toMatchObject({ status: 403, reason: "helper_confirm", message: expect.stringMatching(/the Treasurer or the Secretary confirms it/) });
      }
      expect(await refused(h.bulk!(ev({ body: { orgId: ORG, rows: [{ rowId: "r2", lines: [asSuggested] }] } })))).toMatchObject({ status: 403, reason: "helper_confirm" });
      expect(stored()[0]).toMatchObject({ confirmed_by: null, suggested_by: ID.userBob });
    }
    // Their own answer is ordinary labelling, in their name, not the helper's.
    seat("director");
    expect((await put([{ ...ownerLine("u1", 400), suggestedFrom: "helper" }])).row.state).toBe("labelled");
    expect(stored()[0]).toMatchObject({ unit: "u1", suggested_from: null, suggested_by: null, confirmed_by: ID.userAnn });
  });

  it("the helper, and a manager with neither grant nor switch, are refused", async () => {
    await suggested();
    expect((await refused(confirm())).status).toBe(403);
    expect((await refused(put([asSuggested]))).status).toBe(403);
    as(WHO.max);
    expect((await refused(confirm())).status).toBe(403);
    expect((await refused(year())).status).toBe(403);
    expect(stored()[0]!.confirmed_by).toBeNull();
  });

  it("a property manager with the board's switch reads Past Years and confirms as it stands, and labels nothing else", async () => {
    await suggested();
    switchOn();
    as(WHO.max);
    expect(await year()).toMatchObject({ canLabel: false, canUpload: false, canConfirmHelper: true, helper: null });
    expect((await h.years!(ev({ query: { orgId: ORG } }))).canGrant).toBe(true);
    expect((await h.summary!(ev({ params: y26, query: { orgId: ORG } }))).year).toBe(2026);
    expect((await refused(put([ownerLine("u1", 400)]))).status).toBe(403);
    const res = await confirm();
    expect(res.row.state).toBe("labelled");
    expect(stored()[0]).toMatchObject({ unit: "u2", suggested_by: ID.userBob, confirmed_by: MAX.userId });
    expect(state.db.bank_transactions!.find((r) => r.id === "r2")!.unit).toBe("u2");
  });

  it("confirms only what was seen, and only a helper's suggestion", async () => {
    await suggested();
    as(WHO.ann);
    expect(await refused(confirm(["older"]))).toMatchObject({ status: 409, reason: "suggestion_changed" });
    expect(await refused(confirm(["l1"], "r1"))).toMatchObject({ status: 409, reason: "no_suggestion" });
    expect(stored()[0]!.confirmed_by).toBeNull();
  });

  it("the assistant's suggestion is still confirmed by anyone who labels", async () => {
    bookkeeperMax();
    for (const who of [() => seat("director"), () => as(WHO.max)]) {
      state.db.bank_row_lines = state.db.bank_row_lines!.filter((l) => l.row !== "r2");
      who();
      expect((await put([{ ...ownerLine("u2", 400), suggestedFrom: "assistant", suggestedReason: "Unit 2's dues" }])).row.state).toBe("labelled");
      expect(stored()[0]).toMatchObject({ suggested_from: "assistant" });
    }
  });
});

describe("an expired or taken-back grant reads nothing", () => {
  const reads = () => [year(), h.years!(ev({ query: { orgId: ORG } })), h.summary!(ev({ params: y26, query: { orgId: ORG } })), note("r2")];

  it("expired: refused everywhere; renewed: reads again, logged", async () => {
    await bobHelps();
    grantRow().expires_at = new Date(Date.now() - 1000).toISOString();
    for (const p of reads()) expect((await refused(p)).status).toBe(403);
    as(WHO.ann);
    expect((await h.helpers!(ev({ query: { orgId: ORG } }))).grants[0]).toMatchObject({ name: "Bob Diaz", status: "expired" });
    await h.renew!(ev({ params: { id: grantRow().id }, body: { orgId: ORG } }));
    expect(grantRow()).toMatchObject({ renewed_by: ID.userAnn });
    expect(ledger()).toEqual(["past_helper_granted", "past_helper_renewed"]);
    as(WHO.bob);
    expect((await year()).rows).toHaveLength(2);
  });

  it("taken back: refused at once, logged; a second take-back changes nothing; renewing it is refused", async () => {
    await bobHelps();
    as(WHO.ann);
    const id = grantRow().id;
    await h.revoke!(ev({ params: { id }, body: { orgId: ORG } }));
    expect(grantRow()).toMatchObject({ revoked_by: ID.userAnn });
    expect((await h.revoke!(ev({ params: { id }, body: { orgId: ORG } }))).already).toBe(true);
    expect(ledger()).toEqual(["past_helper_granted", "past_helper_revoked"]);
    expect(cap.ledger[1].summary).toBe("Ann Lee took back Bob Diaz's past books helper access.");
    expect(await refused(h.renew!(ev({ params: { id }, body: { orgId: ORG } })))).toMatchObject({ status: 409, reason: "revoked" });
    as(WHO.bob);
    for (const p of reads()) expect((await refused(p)).status).toBe(403);
    // Granted again, they read again.
    as(WHO.ann);
    await grant(ID.memberBob);
    as(WHO.bob);
    expect((await year()).rows).toHaveLength(2);
  });

  it("a membership no longer active reads nothing", async () => {
    await bobHelps();
    state.db.hoa_members!.find((m) => m.id === ID.memberBob)!.status = "inactive";
    for (const p of reads()) expect((await refused(p)).status).toBe(403);
  });
});
