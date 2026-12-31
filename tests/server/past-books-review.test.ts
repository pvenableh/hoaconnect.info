/**
 * Past Years: Review with the Assistant (docs/plan-past-books-worksheet.md
 * §2.2a, docs/spec-past-books.md §13, PB.8a). The model is never called: its
 * reply is mocked from the payload it would have read, so the test also
 * proves what was sent. A 2025 statements year before a 2027 start: a
 * nickname payer, an LLC payer, a check to the landscaper, a card purchase and
 * a wire, each carrying the numbers banks print.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, PERSONAS, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

const ai = vi.hoisted(() => ({
  balance: 5000,
  calls: [] as any[],
  charged: [] as any[],
  activity: [] as any[],
  reply: null as null | ((payload: any) => any),
  stopReason: "tool_use",
  gate: null as null | { statusCode: number; why?: string; error?: string },
}));
vi.mock("#core/server/utils/ai-wallet", () => ({
  getWalletSummary: async () => ({ balanceCredits: ai.balance }),
  chargeForCompletion: async (opts: any) => {
    ai.charged.push(opts);
    return { credits: 7, balanceCredits: ai.balance - 7, transactionId: "t1" };
  },
}));
vi.mock("#core/server/utils/llm/provider", () => ({
  getLlmProvider: () => ({
    completeWithTools: async (params: any) => {
      ai.calls.push(params);
      const payload = JSON.parse(params.messages[0].content);
      return {
        text: "",
        toolCalls: ai.reply ? [{ id: "c1", name: "suggest_labels", input: ai.reply(payload) }] : [],
        stopReason: ai.stopReason,
        usage: { input_tokens: 8000, output_tokens: 1200 },
        rawContent: [],
      };
    },
  }),
}));
vi.mock("#core/server/utils/ai-activity", () => ({ recordAiActivity: async (_e: any, input: any) => void ai.activity.push(input) }));

// ── The community ───────────────────────────────────────────────────────────

const KEEPER = { userId: uuid(306), memberId: uuid(316), grants: { bookkeeper: true } } as Who;
const OWNERS = [
  { id: uuid(401), unit: "u1", first: "William", last: "Smith" },
  { id: uuid(402), unit: "u2", first: "Pat", last: "Lee" },
  { id: uuid(403), unit: "u3", first: "Dana", last: "Ortiz" },
];

const txn = (id: string, date: string, amount: number, name: string) => ({
  id, organization: ORG, account: "chk", source: "upload", external_id: `upload:${id}`, date, amount, name, merchant: null,
  pending: false, removed_at: null, match_kind: "none", unit: null, vendor: null,
});

/** Numbers that must never reach the model. */
const SECRETS = ["9ABCD12345", "123456789012", "4111", "1111 1111", "021000021", "8X2KQ7", "XXXXXX6789", "6789", "1042", "pat@example.com"];

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG
        ? { ...o, name: "Acme", is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track", funds: true }, books_start_date: "2027-01-01", fiscal_year_start_month: 1, allocation_order: "due_date_then_type" }
        : o),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === (PERSONAS.admin.memberId as string) ? { ...m, role: ROLE.admin } : m)),
      { id: KEEPER.memberId, organization: ORG, user: KEEPER.userId, first_name: "Kay", last_name: "Books", status: "active", role: ROLE.pm, manager_permissions: { bookkeeper: true } },
      ...OWNERS.map((o) => ({ id: o.id, organization: ORG, user: null, first_name: o.first, last_name: o.last, status: "active", member_type: "owner" })),
    ],
    hoa_units: ["1", "2", "3"].map((n) => ({ id: `u${n}`, organization: ORG, unit_number: n, dues_rate: null, voting_weight: null })),
    hoa_member_units: OWNERS.map((o, i) => ({ id: `mu${i}`, member_id: o.id, unit_id: o.unit, member_type: "owner", status: "active", start_date: "2019-05-01", end_date: null })),
    payment_names: [{ id: "pn1", organization: ORG, name: "DANA O", unit: "u3", end_date: null }],
    finance_funds: [
      { id: "f-op", organization: ORG, kind: "operating", name: "Operating", status: "active" },
      { id: "f-sa", organization: ORG, kind: "special_assessment", name: "Special assessment", status: "active" },
    ],
    bank_accounts: [{ id: "chk", organization: ORG, connection: null, external_id: "manual:x", name: "Operating checking", mask: "6789", status: "statements", fund: "f-op" }],
    bank_transactions: [
      txn("r-done", "2025-02-03", 500, "ZELLE FROM DANA O"),
      txn("r-nick", "2025-03-03", 500, "ZELLE FROM BILL SMITH CONF# 9ABCD12345 pat@example.com"),
      txn("r-llc", "2025-03-04", 500, "ACH DEPOSIT LEE HOLDINGS LLC ACCT 123456789012"),
      txn("r-check", "2025-03-09", -900, "CHECK 1042 GREEN LAWNS"),
      txn("r-card", "2025-03-12", -50, "DEBIT CARD 4111 1111 1111 1111 HOME DEPOT XXXXXX6789"),
      txn("r-wire", "2025-03-20", 75, "WIRE IN ABA 021000021 REF 8X2KQ7"),
    ],
    bank_statement_imports: [],
    bank_row_lines: [
      { id: "l-done", organization: ORG, row: "r-done", position: 0, amount: 500, kind: "owner_payment", unit: "u3", category: "dues", fund: "f-op", confirmed_by: PERSONAS.admin.userId },
    ],
    past_years: [{ id: "py", organization: ORG, year: 2025, scope_key: `${ORG}:2025`, source: "statements", state: "working" }],
    past_rates: [],
  };
}

const RATES = [
  { id: "rt-d", organization: ORG, from_month: "2025-01", stream: "dues", scope: "all", units: null, method: "equal", amount: 380, unit_amounts: null, frequency: "monthly", due_date: null, title: "Dues", fund_lines: [{ fundId: "f-op", cents: 38000 }], basis: "record" },
  { id: "rt-a", organization: ORG, from_month: "2025-01", stream: "assessment", scope: "all", units: null, method: "equal", amount: 120, unit_amounts: null, frequency: "monthly", due_date: null, title: "Roof", fund_lines: [{ fundId: "f-sa", cents: 12000 }], basis: "record" },
];

/** What a good reviewer answers: found by the row's words, so it also proves what the words were. */
function goodReply(p: any) {
  const key = (start: string) => p.rows.find((r: any) => r.words.startsWith(start))?.key;
  const home = (label: string) => p.homes.find((h: any) => h.label === label)?.key;
  return {
    suggestions: [
      { row: key("ZELLE FROM BILL SMITH"), kind: "owner_payment", home: home("Unit 1"), months: ["2025-03"], reason: "Bill is short for William; William Smith owns Unit 1." },
      { row: key("ACH DEPOSIT LEE HOLDINGS"), kind: "owner_payment", home: home("Unit 2"), reason: "Lee Holdings LLC is named for Pat Lee, who owns Unit 2. ACCT 123456789012" },
      { row: key("CHECK"), kind: "expense", category: "landscaping", reason: "Green Lawns is a landscaper." },
      { row: key("DEBIT"), kind: "expense", category: "not_a_category", reason: "A hardware store purchase." },
      { row: "R99", kind: "bank_fee", reason: "Not a row of this review." },
    ],
    look_at: [{ rows: [key("WIRE IN")], text: "A wire with no name: ask the bank who sent it." }],
  };
}

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
const h: Record<string, (e: any) => Promise<any>> = {};
const ev = (body: Record<string, unknown>) => ({ __body: body }) as any;
const refused = (p: Promise<any>) => p.then((v) => ({ ok: v }), (e) => ({ status: e.statusCode, reason: e.data?.reason, why: e.data?.why, error: e.data?.error }));
const review = (extra: Record<string, unknown> = {}) => h.review!(ev({ orgId: ORG, year: 2025, ...extra }));
const bulk = (rows: unknown[]) => h.bulk!(ev({ orgId: ORG, rows }));
const modelCalls = () => ai.calls.filter((c) => c.messages);
const lineIds = () => state.db.bank_row_lines!.map((l) => l.id);

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  vi.stubGlobal("requireAiAccess", async (_e: any, surface: string, _org: string, opts: any) => {
    ai.calls.push({ gate: surface, spends: opts?.spends });
    if (ai.gate) throw Object.assign(new Error("AI not available"), { statusCode: ai.gate.statusCode, data: { ai: surface, why: ai.gate.why, error: ai.gate.error } });
  });
  h.review = (await import("#core/server/api/org/past-books/review.post")).default;
  h.bulk = (await import("#core/server/api/org/past-books/lines/bulk.post")).default;
});

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  fake.reset();
  Object.assign(ai, { balance: 5000, calls: [], charged: [], activity: [], reply: goodReply, stopReason: "tool_use", gate: null });
});

describe("the suggestions", () => {
  it("a nickname and an LLC payer are suggested to the right homes, with reasons; nothing is labelled", async () => {
    const before = structuredClone(state.db.bank_row_lines);
    const r = await review();
    const of = (id: string) => r.suggestions.find((s: any) => s.rowId === id);
    expect(of("r-nick")).toMatchObject({ reason: "Bill is short for William; William Smith owns Unit 1.", problem: null });
    expect(of("r-nick").lines).toEqual([expect.objectContaining({ amount: 500, kind: "owner_payment", unit: "u1", forMonths: [{ month: "2025-03", amount: 500 }], monthsBy: "assistant", suggestedFrom: "assistant" })]);
    expect(of("r-llc").lines).toEqual([expect.objectContaining({ amount: 500, kind: "owner_payment", unit: "u2", suggestedFrom: "assistant" })]);
    // The reason is stripped too: the model's words never carry a number back.
    expect(of("r-llc").reason).toBe("Lee Holdings LLC is named for Pat Lee, who owns Unit 2.");
    // An expense takes the account's fund when funds are on.
    expect(of("r-check").lines).toEqual([expect.objectContaining({ amount: -900, kind: "expense", category: "landscaping", fund: "f-op" })]);
    // A category not on the list is not accepted as it stands.
    expect(of("r-card")).toMatchObject({ problem: "Choose a category." });
    // The labelled row is not reviewed; a key outside the review is dropped.
    expect(r.suggestions.map((s: any) => s.rowId).sort()).toEqual(["r-card", "r-check", "r-llc", "r-nick"]);
    expect(r).toMatchObject({ reviewed: 5, unexplained: 1, more: 0, credits: 7 });
    expect(r.lookAt).toEqual([{ rowIds: ["r-wire"], text: "A wire with no name: ask the bank who sent it." }]);
    expect(state.db.bank_row_lines).toEqual(before);
    expect(state.db.bank_transactions!.every((t) => t.unit == null || t.id === "r-done")).toBe(true);
  });

  it("the payload holds no account, card, routing, reference or check number, and no id", async () => {
    await review();
    const [call] = modelCalls();
    const sent = JSON.stringify({ system: call.system, messages: call.messages });
    for (const s of SECRETS) expect(sent).not.toContain(s);
    for (const id of [ORG, "r-nick", "r-llc", "u1", "u2", "f-op", "chk", ...OWNERS.map((o) => o.id)]) expect(sent).not.toContain(`"${id}"`);
    const payload = JSON.parse(call.messages[0].content);
    expect(payload.rows.map((r: any) => r.words)).toEqual(["ZELLE FROM BILL SMITH", "ACH DEPOSIT LEE HOLDINGS LLC", "CHECK GREEN LAWNS", "DEBIT HOME DEPOT", "WIRE IN"]);
    // What helps: the owners, the remembered payer names, the earlier label.
    expect(payload.homes).toEqual([
      { key: "H1", label: "Unit 1", owners: [{ name: "William Smith", from: "2019-05-01" }] },
      { key: "H2", label: "Unit 2", owners: [{ name: "Pat Lee", from: "2019-05-01" }] },
      { key: "H3", label: "Unit 3", owners: [{ name: "Dana Ortiz", from: "2019-05-01" }], payerNames: ["DANA O"] },
    ]);
    expect(payload.labelledBefore).toEqual([{ words: "ZELLE FROM DANA O", kind: "owner_payment", home: "H3", category: "dues" }]);
    expect(call).toMatchObject({ toolChoice: "any", tools: [expect.objectContaining({ name: "suggest_labels" })] });
  });

  it("is sent no loan figures (docs/plan-loan-tracking.md §4.3)", async () => {
    state.db.hoa_loans = [{ id: "ln-1", organization: ORG, title: "Roof loan", status: "active", opening_owed: 550123.45 }];
    state.db.hoa_loan_terms = [{ id: "lt-1", organization: ORG, loan: "ln-1", rate: 6.875, payment: 6245.14 }];
    state.db.bank_transactions!.push(txn("r-loan", "2025-03-25", -6245.14, "FIRST HARBOR LOAN PMT"));
    state.db.bank_row_lines!.push({ id: "l-loan", organization: ORG, row: "r-loan", loan: "ln-1", position: 0, amount: -6245.14, kind: "loan_principal", confirmed_by: PERSONAS.admin.userId });
    await review();
    const [call] = modelCalls();
    const sent = JSON.stringify({ system: call.system, messages: call.messages });
    for (const fact of ["Roof loan", "550123", "6.875", "6245", "ln-1"]) expect(sent).not.toContain(fact);
    expect(call.tools[0].input_schema.properties.suggestions.items.properties.kind.enum.filter((k: string) => k.startsWith("loan_"))).toEqual([]);
  });

  it("an owner payment is split by fund from the past rates, as Split by Fund would", async () => {
    state.db.past_rates = structuredClone(RATES);
    const r = await review({ rowIds: ["r-nick"] });
    const [s] = r.suggestions;
    expect(s.rowId).toBe("r-nick");
    expect(s.lines.map((l: any) => [l.fund, l.amount, l.forMonths, l.suggestedFrom, l.monthsBy])).toEqual([
      ["f-op", 380, [{ month: "2025-03", amount: 380 }], "assistant", "assistant"],
      ["f-sa", 120, [{ month: "2025-03", amount: 120 }], "assistant", "assistant"],
    ]);
    expect(s.why.length).toBeGreaterThan(0);
    expect(s.problem).toBeNull();
  });

  it("reviews only the rows asked about, and refuses when they are all labelled", async () => {
    await review({ rowIds: ["r-check"] });
    expect(JSON.parse(modelCalls()[0].messages[0].content).rows).toHaveLength(1);
    expect(await refused(review({ rowIds: ["r-done"] }))).toMatchObject({ status: 400, reason: "no_rows" });
  });
});

describe("accepting", () => {
  it("accept-all is one lines/bulk request, the lines marked as the assistant's with its reason", async () => {
    const r = await review();
    const ready = r.suggestions.filter((s: any) => !s.problem);
    const written = await bulk(ready.map((s: any) => ({ rowId: s.rowId, lines: s.lines })));
    expect(written.rows.map((x: any) => [x.id, x.state])).toEqual([["r-nick", "labelled"], ["r-llc", "labelled"], ["r-check", "labelled"]]);
    const mine = state.db.bank_row_lines!.filter((l) => l.id !== "l-done");
    expect(mine).toHaveLength(3);
    expect(mine.every((l) => l.suggested_from === "assistant" && l.confirmed_by === PERSONAS.admin.userId)).toBe(true);
    expect(mine.find((l) => l.row === "r-nick")).toMatchObject({ unit: "u1", suggested_reason: "Bill is short for William; William Smith owns Unit 1.", months_by: "assistant" });
    // The home is remembered on the row as for any label (§4.1).
    expect(state.db.bank_transactions!.find((t) => t.id === "r-llc")!.unit).toBe("u2");
  });
});

describe("the gate", () => {
  const nothingHappened = () => {
    expect(modelCalls()).toEqual([]);
    expect(ai.charged).toEqual([]);
    expect(ai.activity).toEqual([]);
    expect(lineIds()).toEqual(["l-done"]);
  };

  it("passes the assistant's gate with its cap, charges once and records one line of history without the rows", async () => {
    await review();
    expect(ai.calls[0]).toEqual({ gate: "assistant", spends: true });
    expect(ai.charged).toEqual([expect.objectContaining({ orgId: ORG, userId: PERSONAS.admin.userId, feature: "ask" })]);
    expect(ai.activity).toEqual([expect.objectContaining({ surface: "assistant", question: "Reviewed 5 past bank rows", answer: "5 suggestions", credits: 7 })]);
    expect(JSON.stringify(ai.activity)).not.toContain("BILL");
  });

  it("refuses when the community has the assistant off", async () => {
    ai.gate = { statusCode: 403, why: "feature_off" };
    expect(await refused(review())).toMatchObject({ status: 403, why: "feature_off" });
    nothingHappened();
  });

  it("refuses a person the assistant is not on for", async () => {
    ai.gate = { statusCode: 403, why: "denied" };
    expect(await refused(review())).toMatchObject({ status: 403, why: "denied" });
    nothingHappened();
  });

  it("refuses at the person's monthly cap", async () => {
    ai.gate = { statusCode: 402, error: "member_cap" };
    expect(await refused(review())).toMatchObject({ status: 402, error: "member_cap" });
    nothingHappened();
  });

  it("refuses when the community's credits are used up", async () => {
    ai.balance = 0;
    expect(await refused(review())).toMatchObject({ status: 402, reason: "insufficient_credits" });
    nothingHappened();
  });

  it("refuses an owner and the bookkeeper (asking is the Treasurer's and admins')", async () => {
    for (const who of [PERSONAS.owner, KEEPER]) {
      state.who = who;
      expect((await refused(review())).status).toBe(403);
    }
    nothingHappened();
  });

  it("refuses a closed year, and an answer cut off or never given", async () => {
    state.db.past_years![0]!.state = "closed";
    expect(await refused(review())).toMatchObject({ status: 409, reason: "year_closed" });
    nothingHappened();
    state.db.past_years![0]!.state = "working";
    ai.stopReason = "max_tokens";
    expect(await refused(review())).toMatchObject({ status: 422, reason: "review_too_long" });
    ai.stopReason = "tool_use";
    ai.reply = null;
    expect(await refused(review())).toMatchObject({ status: 422, reason: "review_unanswered" });
    expect(lineIds()).toEqual(["l-done"]);
  });
});
