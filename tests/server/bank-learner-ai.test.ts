/**
 * The bank learner's AI tier (docs/spec-bank-learner.md §8, plan 6.1). The
 * model is never called: a faked provider records the payload and answers
 * from it, so the tests prove what was sent. All names are made up.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, ev, seed, stubGlobals, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";
import { featureOn } from "#core/shared/finance/levels";
import { payeeKey } from "#core/shared/bank/payee-key";
import { strength } from "#core/shared/bank/payee-memory";
import { CLASSIFY_MAX_KEYS, classifyCandidates, classifyFrom, classifyPayload } from "#core/shared/bank/payee-classify";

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
  denyAccess: false,
}));
vi.mock("#core/server/utils/ai-wallet", () => ({
  getWalletSummary: async () => ({ balanceCredits: ai.balance }),
  chargeForCompletion: async (opts: any) => {
    ai.charged.push(opts);
    return { credits: 2, balanceCredits: ai.balance - 2, transactionId: "t1" };
  },
}));
vi.mock("#core/server/utils/llm/provider", () => ({
  getLlmProvider: () => ({
    completeWithTools: async (params: any) => {
      ai.calls.push(params);
      const payload = JSON.parse(params.messages[0].content);
      return {
        text: "",
        toolCalls: ai.reply ? [{ id: "c1", name: "classify_payees", input: ai.reply(payload) }] : [],
        stopReason: "tool_use",
        usage: { input_tokens: 600, output_tokens: 80 },
        rawContent: [],
      };
    },
  }),
}));
vi.mock("#core/server/utils/ai-activity", () => ({ recordAiActivity: async (_e: any, input: any) => void ai.activity.push(input) }));

const tx = (id: string, amount: string, name: string) => ({
  id, organization: ORG, account: "chk", date: "2027-02-03", amount, name, merchant: null, pending: false, removed_at: null,
  match_kind: "none", payee_key: payeeKey({ name }), learned: null,
});

const SUPPLY = payeeKey({ name: "QUILLMORE SUPPLY" });
const BRANDT = payeeKey({ name: "BRANDT VOSSEL" });
const KNOWN = payeeKey({ name: "OSTERHAVEN PAINT" });
const DEPOSIT = payeeKey({ name: "DORNEY FAMILY" });
const HOME = payeeKey({ name: "PELLWOOD HARTE" });
const ZELLE = payeeKey({ name: "ZELLE PAYMENT TO MADE UP PERSON" });

function db(over: Record<string, unknown> = {}): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG
        ? { ...o, is_demo: false, active_addons: {}, books_start_date: "2027-01-01", modules: { board: true, finance_level: "track" }, bank_learner_ai: "ask", bank_learner_ai_cap: 300, ...over }
        : o),
    hoa_members: base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
    hoa_units: [{ id: "u4b", organization: ORG, unit_number: "4B" }],
    bank_accounts: [{ id: "chk", organization: ORG, name: "Operating checking", mask: "1234", status: "active", fund: null }],
    bank_transactions: [
      tx("s1", "-412.37", "QUILLMORE SUPPLY"),
      tx("s2", "-58.19", "QUILLMORE SUPPLY"),
      tx("b1", "-1234.56", "BRANDT VOSSEL"),
      tx("k1", "-77.00", "OSTERHAVEN PAINT"),
      tx("dep", "987.65", "DORNEY FAMILY"),
      tx("home-in", "350.00", "PELLWOOD HARTE"),
      tx("home-out", "-35.00", "PELLWOOD HARTE"),
      tx("zelle", "-90.00", "ZELLE PAYMENT TO MADE UP PERSON"),
    ],
    // A home's payment name: also on a refund, so it is a money-out key too.
    payment_names: [{ id: "n1", organization: ORG, unit: "u4b", vendor: null, name: "Pellwood Harte", key: HOME, end_date: null }],
    payee_memory: [{
      id: "m1", organization: ORG, key: `${ORG}:out:${KNOWN}`, payee_key: KNOWN, direction: "out", label: "Osterhaven Paint", total: 2,
      answers: [{ kind: "expense", category: "maintenance", vendor: null, fund: null, count: 2, first_at: "2027-01-01T00:00:00Z", last_at: "2027-01-20T00:00:00Z" }],
      last_tagged_at: "2027-01-20T00:00:00Z", last_corrected_at: null, assistant: null, ai_checked_at: null,
    }],
    ai_transactions: [],
  };
}

const state: { who: Who; db: Db; fail?: any } = { who: PERSONAS.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let ask: (e: any) => Promise<any>;
let afterImport: (orgId: string, brought: number) => Promise<void>;
let readSetting: (e: any) => Promise<any>;
let writeSetting: (e: any) => Promise<any>;
const code = (p: Promise<any>) => p.then(() => 200, (e) => e.statusCode ?? 500);
const go = () => ask(ev({ body: { orgId: ORG } }));
const mem = (key: string) => state.db.payee_memory!.find((m) => m.payee_key === key);
const sentKeys = () => ai.calls.flatMap((c) => JSON.parse(c.messages[0].content).payees.map((p: any) => p.text));
const answerAll = (payload: any) => ({ answers: payload.payees.map((p: any) => ({ id: p.id, kind: "expense", category: "maintenance" })) });

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  vi.stubGlobal("requireModule", async (_e: unknown, orgId: string, key: string) => {
    const org = state.db.hoa_organizations!.find((o) => o.id === orgId);
    if (org && featureOn(org.modules, key)) return;
    throw Object.assign(new Error("Not found"), { statusCode: 404 });
  });
  vi.stubGlobal("requireAiAccess", async () => {
    if (ai.denyAccess) throw Object.assign(new Error("Forbidden"), { statusCode: 403, data: { ai: "assistant", why: "denied" } });
  });
  ask = (await import("#core/server/api/org/bank/transactions/classify-payees.post")).default;
  readSetting = (await import("#core/server/api/org/bank/learner-ai.get")).default;
  writeSetting = (await import("#core/server/api/org/bank/learner-ai.patch")).default;
  afterImport = (await import("#core/server/utils/payee-classify")).classifyAfterImport;
});

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  fake.reset();
  ai.balance = 5000;
  ai.calls.length = 0;
  ai.charged.length = 0;
  ai.activity.length = 0;
  ai.denyAccess = false;
  ai.reply = answerAll;
});

describe("what is sent", () => {
  it("only outflow vendor keys: no deposit key, no Zelle key, no key a home's payment name holds, no amount", async () => {
    await go();
    expect(ai.calls).toHaveLength(1);
    expect(sentKeys().sort()).toEqual([BRANDT, SUPPLY].sort());
    for (const k of [DEPOSIT, ZELLE, HOME, KNOWN]) expect(sentKeys()).not.toContain(k);
    const raw = ai.calls[0].messages[0].content as string;
    expect(Object.keys(JSON.parse(raw)).sort()).toEqual(["categories", "kinds", "payees", "task"]);
    for (const n of ["412", "58.19", "1234", "987", "350", "chk", "1234", "4B", "Pellwood", "2027"]) expect(raw).not.toContain(n);
    expect(ai.calls[0].model).toBe("claude-haiku-4-5");
  });

  it("the pure candidates and payload hold the same rules", () => {
    const keys = classifyCandidates({ rows: state.db.bank_transactions as any, memory: state.db.payee_memory as any, homeNameKeys: [HOME] });
    expect(keys.sort()).toEqual([BRANDT, SUPPLY].sort());
    const { payload } = classifyPayload(Array.from({ length: 40 }, (_, i) => `made up ${i}`));
    expect(payload.payees).toHaveLength(CLASSIFY_MAX_KEYS);
  });

  it("an unknown id, kind or category is dropped; unknown is no answer", () => {
    const ids = new Map([["p1", "a"], ["p2", "b"], ["p3", "c"], ["p4", "d"]]);
    const out = classifyFrom({ answers: [
      { id: "p1", kind: "expense", category: "maintenance" },
      { id: "p2", kind: "expense", category: "made_up" },
      { id: "p3", kind: "unknown" },
      { id: "p9", kind: "bank_fee" },
      { id: "p4", kind: "owner_payment" },
    ] }, ids);
    expect(out).toEqual([{ key: "a", kind: "expense", category: "maintenance" }]);
  });
});

describe("what is kept", () => {
  it("answers are stored as assistant memory, every key sent is checked, and the answer is never strong", async () => {
    ai.reply = (p) => ({ answers: [{ id: p.payees.find((x: any) => x.text === SUPPLY).id, kind: "expense", category: "maintenance" }] });
    const res = await go();
    expect(res).toMatchObject({ asked: 2, answered: 1, credits: 2, more: 0 });
    expect(mem(SUPPLY)).toMatchObject({ direction: "out", total: 0, answers: [], assistant: { kind: "expense", category: "maintenance" } });
    expect(mem(SUPPLY)!.ai_checked_at).toBeTruthy();
    expect(mem(BRANDT)!.assistant ?? null).toBeNull();
    expect(mem(BRANDT)!.ai_checked_at).toBeTruthy();
    expect(strength(mem(SUPPLY) as any, new Date())).toBe("suggest");
    expect(ai.charged).toEqual([expect.objectContaining({ feature: "bank_learner", model: "claude-haiku-4-5", orgId: ORG })]);
    expect(ai.activity).toHaveLength(1);
    expect(JSON.stringify(ai.activity)).not.toContain(SUPPLY);
  });

  it("a known key makes no call: a second ask sends nothing", async () => {
    await go();
    ai.calls.length = 0;
    expect(await go()).toMatchObject({ asked: 0, more: 0 });
    expect(ai.calls).toHaveLength(0);
    expect(ai.charged).toHaveLength(1);
  });

  it("more than 25 keys go in batches of 25, one call each", async () => {
    state.db.bank_transactions!.push(...Array.from({ length: 30 }, (_, i) => tx(`x${i}`, "-10.00", `MADE UP VENDOR ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))} WORKS`)));
    const res = await go();
    expect(ai.calls.map((c) => JSON.parse(c.messages[0].content).payees.length)).toEqual([25, 7]);
    expect(res).toMatchObject({ asked: 32, more: 0 });
  });
});

describe("money and the setting", () => {
  it("an empty wallet refuses and calls nothing", async () => {
    ai.balance = 0;
    expect(await code(go())).toBe(402);
    expect(ai.calls).toHaveLength(0);
    expect(mem(SUPPLY)).toBeUndefined();
  });

  it("a spent monthly cap refuses and calls nothing", async () => {
    state.db.ai_transactions = [{ id: "d1", organization: ORG, type: "debit", feature: "bank_learner", credits: 300, date_created: new Date().toISOString() }];
    expect(await code(go())).toBe(409);
    expect(ai.calls).toHaveLength(0);
  });

  it("last month's spend does not count against the cap", async () => {
    state.db.ai_transactions = [{ id: "d1", organization: ORG, type: "debit", feature: "bank_learner", credits: 300, date_created: "2000-01-15T00:00:00Z" }];
    expect(await code(go())).toBe(200);
    expect(ai.calls).toHaveLength(1);
  });

  it("off refuses the ask; the automatic run only runs when set to auto, and skips quietly without credits", async () => {
    state.db = db({ bank_learner_ai: "off" });
    expect(await code(go())).toBe(409);
    await afterImport(ORG, 3);
    expect(ai.calls).toHaveLength(0);

    state.db = db({ bank_learner_ai: "ask" });
    await afterImport(ORG, 3);
    expect(ai.calls).toHaveLength(0);

    state.db = db({ bank_learner_ai: "auto" });
    ai.balance = 0;
    await expect(afterImport(ORG, 3)).resolves.toBeUndefined();
    expect(ai.calls).toHaveLength(0);

    ai.balance = 5000;
    await afterImport(ORG, 3);
    expect(sentKeys().sort()).toEqual([BRANDT, SUPPLY].sort());
    expect(ai.activity).toHaveLength(0);
  });

  it("an owner who cannot match bank rows is refused before anything is read for the assistant", async () => {
    state.who = PERSONAS.owner;
    expect(await code(go())).toBe(403);
    expect(ai.calls).toHaveLength(0);
  });
});

describe("gates (as tests/server/bank-routes.test.ts)", () => {
  const BILLING = { ...PERSONAS.manager, grants: { billing: true } } as Who;
  const feedOff = () => {
    state.db.hoa_organizations = state.db.hoa_organizations!.map((o) => (o.id === ORG ? { ...o, modules: { board: true, finance_level: "off" } } : o));
  };
  const orgRow = () => state.db.hoa_organizations!.find((o) => o.id === ORG)!;
  const read = () => readSetting(ev({ query: { orgId: ORG } }));
  const write = (body: Record<string, unknown> = { setting: "auto", cap: 50 }) => writeSetting(ev({ body: { orgId: ORG, ...body } }));

  it("classify-payees: no session 401; an owner, a billing manager and a manager 403; the bank feed off 404; no AI access 403; none calls the model", async () => {
    state.who = PERSONAS.nobody;
    expect(await code(go())).toBe(401);
    for (const who of [PERSONAS.owner, BILLING, PERSONAS.manager]) {
      state.who = who;
      expect(await code(go())).toBe(403);
    }
    state.who = PERSONAS.admin;
    ai.denyAccess = true;
    expect(await code(go())).toBe(403);
    ai.denyAccess = false;
    feedOff();
    expect(await code(go())).toBe(404);
    expect(ai.calls).toHaveLength(0);
    expect(ai.charged).toHaveLength(0);
  });

  it("classify-payees: a board seat may ask", async () => {
    state.who = PERSONAS.board;
    ai.reply = answerAll;
    expect(await code(go())).toBe(200);
    expect(ai.calls.length).toBeGreaterThan(0);
  });

  it("GET learner-ai: an admin and a board seat read it; no session 401; an owner, a billing manager and a manager 403; the feed off 404", async () => {
    for (const who of [PERSONAS.admin, PERSONAS.board]) {
      state.who = who;
      expect(await read()).toEqual({ setting: "ask", cap: 300 });
    }
    state.who = PERSONAS.nobody;
    expect(await code(read())).toBe(401);
    for (const who of [PERSONAS.owner, BILLING, PERSONAS.manager]) {
      state.who = who;
      expect(await code(read())).toBe(403);
    }
    state.who = PERSONAS.admin;
    feedOff();
    expect(await code(read())).toBe(404);
  });

  it("an unset setting reads as off with the default cap", async () => {
    state.db = db({ bank_learner_ai: null, bank_learner_ai_cap: null });
    expect(await read()).toEqual({ setting: "off", cap: 300 });
  });

  it("PATCH learner-ai: an admin saves; a board seat, a billing manager, a manager and an owner get 403 and change nothing; bad values 400", async () => {
    for (const who of [PERSONAS.board, BILLING, PERSONAS.manager, PERSONAS.owner]) {
      state.who = who;
      expect(await code(write())).toBe(403);
    }
    state.who = PERSONAS.nobody;
    expect(await code(write())).toBe(401);
    expect(orgRow()).toMatchObject({ bank_learner_ai: "ask", bank_learner_ai_cap: 300 });
    state.who = PERSONAS.admin;
    expect(await code(write({ setting: "always" }))).toBe(400);
    expect(await code(write({ cap: -1 }))).toBe(400);
    expect(await code(write({ cap: 1.5 }))).toBe(400);
    expect(await code(write({ setting: "off", extra: true }))).toBe(400);
    expect(orgRow()).toMatchObject({ bank_learner_ai: "ask", bank_learner_ai_cap: 300 });
    expect(await write()).toEqual({ setting: "auto", cap: 50 });
    expect(orgRow()).toMatchObject({ bank_learner_ai: "auto", bank_learner_ai_cap: 50 });
    feedOff();
    expect(await code(write({ setting: "off" }))).toBe(404);
  });
});
