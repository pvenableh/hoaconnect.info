/**
 * "Say it in a sentence" (docs/plan-past-years-questions.md Q3) over the real
 * route. The model is never called: each sentence has the reply a model would
 * give, written from the payload it would have read, so the tests prove what
 * is sent, what a reply may become, and that nothing is written. Made-up names.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { pastQuestions, planAnswer, type Question } from "#core/shared/bank/past-questions";
import { sayText } from "#core/shared/bank/past-say";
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
  gate: false,
}));
vi.mock("#core/server/utils/ai-wallet", () => ({
  getWalletSummary: async () => ({ balanceCredits: ai.balance }),
  chargeForCompletion: async (opts: any) => {
    ai.charged.push(opts);
    return { credits: 1, balanceCredits: ai.balance - 1, transactionId: "t1" };
  },
}));
vi.mock("#core/server/utils/llm/provider", () => ({
  getLlmProvider: () => ({
    completeWithTools: async (params: any) => {
      ai.calls.push(params);
      const payload = JSON.parse(params.messages[0].content);
      return {
        text: "",
        toolCalls: ai.reply ? [{ id: "c1", name: "answer_question", input: ai.reply(payload) }] : [],
        stopReason: ai.stopReason,
        usage: { input_tokens: 900, output_tokens: 60 },
        rawContent: [],
      };
    },
  }),
}));
vi.mock("#core/server/utils/ai-activity", () => ({ recordAiActivity: async (_e: any, input: any) => void ai.activity.push(input) }));

let n = 0;
const up = (amount: number, month: number, name: string) => {
  n += 1;
  return {
    id: `q${n}`, organization: ORG, account: "chk", source: "upload", external_id: `upload:imp:${n}`, date: `2025-${String(month).padStart(2, "0")}-${String((n % 27) + 1).padStart(2, "0")}`,
    amount, name, merchant: null, pending: false, removed_at: null, match_kind: "none", unit: null, vendor: null,
  };
};
const each = (count: number, amount: number, name: string) => Array.from({ length: count }, (_, i) => up(amount, (i % 12) + 1, name));
const OWNER = uuid(401);

function db(): Db {
  n = 0;
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track" }, books_start_date: "2026-01-01", fiscal_year_start_month: 1 } : o),
    hoa_members: [
      ...base.hoa_members!.map((m) => (m.id === (PERSONAS.admin.memberId as string) ? { ...m, role: ROLE.admin } : m)),
      { id: OWNER, organization: ORG, user: null, first_name: "Jane", last_name: "Doe", status: "active", member_type: "owner" },
    ],
    hoa_units: ["312", "314"].map((u) => ({ id: `u${u}`, organization: ORG, unit_number: u })),
    hoa_member_units: [{ id: "mu1", member_id: OWNER, unit_id: "u312", member_type: "owner", status: "active", start_date: "2020-01-01", end_date: null }],
    hoa_vendors: [{ id: "v-acme", organization: ORG, name: "Acme Contracting", company: null }],
    finance_funds: [{ id: "f-op", organization: ORG, kind: "operating", name: "Operating", status: "active" }],
    bank_accounts: [{ id: "chk", organization: ORG, connection: null, external_id: "manual:c", name: "Checking", mask: "1111", status: "statements", fund: null }],
    bank_transactions: [
      ...each(22, 2634.61, "DEPOSIT"),
      ...each(12, 400, "ZELLE FROM J DOE CONF# 9ABCD12345"),
      ...each(14, -1500, "ACME CONTRACTING LLC ACCT 123456789012"),
      ...each(10, -900, "SUNRISE LENDING"),
      ...each(12, 45, "WASHCO SERVICES"),
      ...each(6, 8200, "DEPOSIT"),
    ],
    bank_row_lines: [],
    past_years: [],
    past_rates: [
      { id: "r1", organization: ORG, from_month: "2025-01", stream: "dues", scope: "all", units: null, method: "equal", amount: 400, unit_amounts: null, frequency: "monthly", title: "Dues", fund_lines: null },
      { id: "r2", organization: ORG, from_month: "2025-06", stream: "assessment", scope: "all", units: null, method: "equal", amount: 2634.61, unit_amounts: null, frequency: "once", title: "Roof", fund_lines: null },
    ],
    payment_names: [],
  };
}

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
const h: Record<string, (e: any) => Promise<any>> = {};

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  vi.stubGlobal("requireAiAccess", async (_e: any, surface: string, _org: string, opts: any) => {
    ai.calls.push({ gate: surface, spends: opts?.spends });
    if (ai.gate) throw Object.assign(new Error("AI not available"), { statusCode: 403, data: { ai: surface, why: "feature_off" } });
  });
  h.year = (await import("#core/server/api/org/past-books/years/[year]/index.get")).default;
  h.say = (await import("#core/server/api/org/past-books/say.post")).default;
});
beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  fake.reset();
  Object.assign(ai, { balance: 5000, calls: [], charged: [], activity: [], reply: null, stopReason: "tool_use", gate: false });
});

async function screen() {
  const year = await h.year!({ __query: { orgId: ORG }, __params: { year: "2025" } } as any);
  const facts = { rows: year.rows, charges: new Map(Object.entries(year.charges ?? {})) as never };
  return { year, facts, questions: pastQuestions(facts) };
}
const send = (questions: Question[], sentence: string, extra: Record<string, unknown> = {}) =>
  h.say!({ __body: { orgId: ORG, year: 2025, sentence, questions: questions.map((q) => ({ kind: q.kind, rowIds: q.rowIds })), ...extra } } as any);

const Q = (p: any, has: (q: any) => boolean) => p.questions.find(has)?.key;
const about = (p: any, word: string) => Q(p, (q) => String(q.who ?? "").toUpperCase().includes(word));
const home = (p: any, label: string) => p.homes.find((x: any) => x.label === label)?.key;
const vendorKey = (p: any, name: string) => p.vendors.find((v: any) => v.name === name)?.key;

/** Ten sentences, what a model would reply, and what the card gets (the question by kind and payee). */
const SAMPLES: Array<{ say: string; reply: (p: any) => any; kind?: Question["kind"]; who?: string; answer: unknown }> = [
  { say: "Jane pays for unit 312", reply: (p) => ({ answer: "home", question: about(p, "DOE"), home: home(p, "Unit 312") }), kind: "home", who: "DOE", answer: { type: "home", unit: "u312" } },
  { say: "Acme is our general contractor", reply: (p) => ({ answer: "vendor", question: about(p, "ACME"), category: "maintenance", vendor: vendorKey(p, "Acme Contracting") }), kind: "payee", who: "ACME", answer: { type: "vendor", vendor: "v-acme", category: "maintenance" } },
  { say: "Sunrise is the loan we took for the roof", reply: (p) => ({ answer: "loan", question: about(p, "SUNRISE") }), kind: "payee", who: "SUNRISE", answer: { type: "loan", vendor: null } },
  { say: "Washco is our laundry company", reply: (p) => ({ answer: "income", question: about(p, "WASHCO"), note: "Laundry" }), kind: "repeat", who: "WASHCO", answer: { type: "income", note: "Laundry" } },
  { say: "The $8,200 deposits were the paint assessment", reply: (p) => ({ answer: "assessment", question: Q(p, (q) => q.eachAmount === 8200), title: "Paint" }), kind: "amount", answer: { type: "rate", stream: "assessment", title: "Paint" } },
  { say: "Yes, the $2,634.61 ones are the roof", reply: (p) => ({ answer: "label", question: Q(p, (q) => q.eachAmount === 2634.61) }), kind: "assessment", answer: { type: "label" } },
  { say: "Sunrise is our own savings account", reply: (p) => ({ answer: "own", question: about(p, "SUNRISE") }), kind: "payee", who: "SUNRISE", answer: { type: "own" } },
  // Can't: nothing it is about, a home that is not there, and an answer the question does not take.
  { say: "What time is the meeting?", reply: () => ({ answer: "cannot" }), answer: null },
  { say: "Jane pays for unit 999", reply: (p) => ({ answer: "home", question: about(p, "DOE"), home: "u999" }), answer: null },
  { say: "Acme owns unit 314", reply: (p) => ({ answer: "home", question: about(p, "ACME"), home: home(p, "Unit 314") }), answer: null },
];

describe("ten sentences", () => {
  it.each(SAMPLES)("$say", async ({ say, reply, kind, who, answer }) => {
    const { questions } = await screen();
    const before = structuredClone(state.db);
    ai.reply = reply;
    const r = await send(questions, say);
    if (answer === null) expect(r.said).toBeNull();
    else {
      expect(r.said.answer).toEqual(answer);
      const q = questions[r.said.index]!;
      expect(q.kind).toBe(kind);
      if (who) expect(q.who.toUpperCase()).toContain(who);
    }
    // Nothing is saved: only a preview and Confirm writes.
    expect(state.db).toEqual(before);
    expect(ai.charged).toHaveLength(1);
  });
});

describe("what is sent and refused", () => {
  it("stripped bank words and keys, never an id; the answer then previews", async () => {
    const { year, facts, questions } = await screen();
    ai.reply = SAMPLES[0]!.reply;
    const r = await send(questions, "Jane pays for unit 312");
    const call = ai.calls.find((c) => c.messages);
    const sent = JSON.stringify({ system: call.system, messages: call.messages });
    for (const s of ["9ABCD12345", "123456789012"]) expect(sent).not.toContain(s);
    for (const id of [ORG, OWNER, "q1", "u312", "v-acme", "f-op", "chk"]) expect(sent).not.toContain(`"${id}"`);
    const payload = JSON.parse(call.messages[0].content);
    expect(payload.sentence).toBe("Jane pays for unit 312");
    expect(payload.homes[0]).toMatchObject({ key: "H1", label: "Unit 312", owners: [{ name: "Jane Doe", from: "2020-01-01" }] });
    expect(payload.questions[0]).toMatchObject({ key: "Q1", onScreen: true, rows: 22, eachAmount: 2634.61, canAnswer: ["label"] });
    expect(call).toMatchObject({ toolChoice: "any", tools: [expect.objectContaining({ name: "answer_question" })] });
    expect(ai.calls.find((c) => c.gate)).toEqual({ gate: "assistant", spends: true });
    expect(ai.activity[0].question).toBe("Read a sentence about past bank rows");
    expect(JSON.stringify(ai.activity[0])).not.toContain("Jane");

    const plan = planAnswer(questions[r.said.index]!, { ...r.said.answer, unitLabel: "Unit 312" }, {
      ...facts, accounts: year.accounts, funds: year.funds, fundsOn: year.fundsOn, startDate: year.startDate, units: new Set<string>(year.units.map((u: any) => u.id)),
    });
    expect(plan.rows).toHaveLength(12);
  });

  it("a reply with an id, an unknown category or no tool call is a can't", async () => {
    const { questions } = await screen();
    for (const reply of [
      (p: any) => ({ answer: "vendor", question: about(p, "ACME"), category: "bribes" }),
      () => ({ answer: "own", question: questions[2]!.id }),
    ]) {
      ai.reply = reply;
      expect((await send(questions, "Acme")).said).toBeNull();
    }
    ai.reply = (p) => ({ answer: "vendor", question: about(p, "ACME"), category: "maintenance", vendor: "v-acme" });
    expect((await send(questions, "Acme is our contractor")).said.answer).toEqual({ type: "vendor", vendor: null, category: "maintenance" });
    ai.reply = null;
    expect((await send(questions, "Acme")).said).toBeNull();
  });

  it("another community's rows and rows outside the year are not read", async () => {
    state.db.bank_transactions!.push({ ...up(-5, 3, "OTHER COMMUNITY SECRET"), id: "theirs", organization: "other-org" });
    const { questions } = await screen();
    ai.reply = () => ({ answer: "cannot" });
    await send(questions, "hello", { questions: [{ kind: "payee", rowIds: ["theirs"] }, { kind: questions[0]!.kind, rowIds: questions[0]!.rowIds }] });
    const call = ai.calls.find((c) => c.messages);
    expect(call.messages[0].content).not.toContain("SECRET");
    expect(JSON.parse(call.messages[0].content).questions).toHaveLength(1);
    // The index answered is the place in the list sent, past the dropped one.
    ai.reply = () => ({ answer: "label", question: "Q1" });
    const r = await send(questions, "yes", { questions: [{ kind: "payee", rowIds: ["theirs"] }, { kind: "assessment", rowIds: questions[0]!.rowIds }] });
    expect(r.said.index).toBe(1);
  });

  it("spends nothing with no sentence, the assistant off, no credits or the wrong person", async () => {
    const { questions } = await screen();
    await expect(send(questions, "   ")).rejects.toMatchObject({ statusCode: 400 });
    ai.gate = true;
    await expect(send(questions, "Jane pays for unit 312")).rejects.toMatchObject({ statusCode: 403 });
    ai.gate = false;
    ai.balance = 0;
    await expect(send(questions, "Jane pays for unit 312")).rejects.toMatchObject({ statusCode: 402 });
    ai.balance = 5000;
    state.who = PERSONAS.owner;
    await expect(send(questions, "Jane pays for unit 312")).rejects.toMatchObject({ statusCode: 403 });
    expect(ai.calls.filter((c) => c.messages)).toEqual([]);
    expect(ai.charged).toEqual([]);
  });

  it("the sentence keeps its unit number and amount, and loses an account number", () => {
    expect(sayText("Jane pays for unit number 312")).toBe("Jane pays for unit 312");
    expect(sayText("the $12500 deposits")).toBe("the $12,500 deposits");
    expect(sayText("Acme, account 123456789012")).toBe("Acme,");
  });
});
