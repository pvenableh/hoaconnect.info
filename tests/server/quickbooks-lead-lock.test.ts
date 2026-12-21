/**
 * The lock, per record (docs/spec-quickbooks-push.md §6, §10.1; before it
 * docs/spec-quickbooks.md §4, Decided Q3 and Q6).
 *
 * With QUICKBOOKS_PUSH unset (the first half of this file, as it was): while a
 * community's QuickBooks link is not frozen and its mode is `quickbooks_leads`,
 * every app money write refuses with 409 `quickbooks_leads` and writes nothing.
 * Before the schema (Directus answers 403 for the unknown collection) the lock
 * is off and no money write fails for it.
 *
 * With it on: each record kind has one owner (owners.ts), and a write to a
 * kind the app does not own is refused (`quickbooks_leads`,
 * `bookkeeper_records`, `other_system_leads`). Every §6 site is checked for
 * its kind, the loaded routes are run in B, C (both recorders) and D, and the
 * plan's §3.3 table has one named test per cell.
 *
 * ORG: Ada is its admin. OTHER has a link of its own, which never reaches ORG.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: {} };
let fake: ReturnType<typeof stubGlobals>;
let baseDirectus: () => any;
let lock: typeof import("#core/server/utils/quickbooks");
const handlers: Record<string, (e: any) => Promise<any>> = {};

const link = (over: Record<string, unknown> = {}) => ({ id: uuid(700), organization: ORG, mode: "quickbooks_leads", status: "live", ...over });
const F_OP = uuid(901);

function db(links: Array<Record<string, unknown>> = []): Db {
  const base = seed();
  return {
    ...base,
    hoa_members: base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m)),
    finance_funds: [{ id: F_OP, organization: ORG, name: "Operating", kind: "operating", status: "active" }],
    payment_requests: [],
    payment_transactions: [],
    payment_allocations: [],
    money_approvals: [],
    quickbooks_links: links,
  };
}
const writes = () => fake.calls.filter((c) => !String(c.op).startsWith("read"));
const reads = (collection: string) => fake.calls.filter((c) => String(c.op).startsWith("read") && c.collection === collection);

/** A Directus that answers 403 for the QuickBooks collections, as it does before the schema. */
function schemaMissing() {
  const inner = fake;
  const base = baseDirectus;
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      if (op.collection === "quickbooks_links") {
        inner.calls.push(op);
        throw Object.assign(new Error("Forbidden"), { errors: [{ extensions: { code: "FORBIDDEN" } }] });
      }
      return base().request(op);
    },
  }));
}

beforeAll(async () => {
  fake = stubGlobals(state);
  baseDirectus = (globalThis as any).getTypedDirectus;
  await stubMoney(state);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("fundsOnFor", async () => true);
  vi.stubGlobal("requireAdminAccess", async (_e: unknown, org: string) => {
    if (!state.who.admin || org !== ORG) throw Object.assign(new Error("Admin access required"), { statusCode: 403 });
    return { isAdmin: true, userId: state.who.userId };
  });
  vi.stubGlobal("requireMoneyEnter", async () => ({ userId: state.who.userId }));
  vi.stubGlobal("resolveFund", (await import("#core/server/utils/funds")).resolveFund);
  vi.stubGlobal("createAs", (await import("#core/server/utils/create-as")).createAs);
  vi.stubGlobal("numericMoney", (await import("#core/server/utils/money-access")).numericMoney);
  for (const mod of ["fund-assessments", "funds"]) for (const [k, v] of Object.entries(await import(/* @vite-ignore */ `#core/server/utils/${mod}`))) vi.stubGlobal(k, v);
  vi.stubGlobal("notifyPaymentReceived", async () => true);
  vi.stubGlobal("requireChargeAsk", async () => ({ userId: state.who.userId }));
  lock = await import("#core/server/utils/quickbooks");
  const route = async (name: string, path: string) => (handlers[name] = (await import(/* @vite-ignore */ path)).default);
  await route("charge", "#core/server/api/org/money/charges/index.post");
  await route("correct", "#core/server/api/org/money/charges/[id].patch");
  await route("waive", "#core/server/api/org/money/charges/[id]/waive.post");
  await route("move", "#core/server/api/org/money/charges/[id]/move.post");
  await route("withdraw", "#core/server/api/org/money/charges/[id]/withdraw.post");
  await route("record", "#core/server/api/org/payments/record.post");
  await route("reverse", "#core/server/api/org/payments/[id]/reverse.post");
  await route("edit", "#core/server/api/org/payments/[id].patch");
  await route("publish", "#core/server/api/org/funds/assessments/index.post");
  await route("decide", "#core/server/api/org/money/approvals/[id]/decide.post");
  await route("credit", "#core/server/api/org/money/credits/index.post");
});

beforeEach(() => {
  delete process.env.QUICKBOOKS_PUSH;
  delete process.env.PAYMENT_OPTIONS;
  state.db = db([link()]);
  state.who = PERSONAS.admin;
  fake.reset();
  vi.stubGlobal("getTypedDirectus", baseDirectus);
  lock.resetAccountingLeadCache();
});

const CHARGE = { member: ID.memberBob, request_type: "assessment", title: "Roof", amount: 120, due_date: "2026-12-31" };
const T = uuid(950);
const calls: Record<string, () => Promise<any>> = {
  "POST money/charges": () => handlers.charge!(ev({ body: { orgId: ORG, charge: CHARGE } })),
  "charge correction (PATCH)": () => handlers.correct!(ev({ params: { id: uuid(951) }, body: { orgId: ORG, title: "New" } })),
  "charge waive": () => handlers.waive!(ev({ params: { id: uuid(951) }, body: { orgId: ORG, reason: "Hardship" } })),
  "charge move": () => handlers.move!(ev({ params: { id: uuid(951) }, body: { orgId: ORG, member: ID.memberAnn, reason: "Wrong unit" } })),
  "charge withdraw": () => handlers.withdraw!(ev({ params: { id: uuid(951) }, body: { orgId: ORG, reason: "Entered twice" } })),
  "POST payments/record": () =>
    handlers.record!(ev({ body: { orgId: ORG, memberId: ID.memberBob, amount: 100, method: "check", receivedOn: "2026-11-14", clientKey: crypto.randomUUID() } })),
  "payments/[id]/reverse": () => handlers.reverse!(ev({ params: { id: T }, body: { orgId: ORG, amount: 10, reason: "returned", clientKey: crypto.randomUUID() } })),
  "payments/[id] edit": () => handlers.edit!(ev({ params: { id: T }, body: { orgId: ORG, notes: "x" } })),
  "assessment publish": () =>
    handlers.publish!(
      ev({ body: { orgId: ORG, key: uuid(960), purpose: "Roof", totalAmount: 1000, split_method: "equal", co_owner_split: "primary", installments: [{ dueDate: "2027-01-01", share: 1 }], fund: { name: "Roof fund" } } })
    ),
};
const refused = { statusCode: 409, data: { reason: "quickbooks_leads" } };

describe("accountingLead", () => {
  it("is true for a live link in quickbooks_leads mode, in any non-frozen status", async () => {
    for (const status of ["backfilling", "live", "failing"]) {
      state.db.quickbooks_links = [link({ status })];
      expect(await lock.accountingLead(ORG)).toBe(true);
    }
  });

  it("is false for no link, a frozen link, app_leads mode, and another community's link", async () => {
    for (const rows of [[], [link({ status: "frozen" })], [link({ mode: "app_leads" })], [link({ organization: OTHER })]]) {
      state.db.quickbooks_links = rows;
      expect(await lock.accountingLead(ORG)).toBe(false);
    }
  });

  it("answers false before the schema, and remembers it: the second ask reads nothing", async () => {
    schemaMissing();
    expect(await lock.accountingLead(ORG)).toBe(false);
    expect(await lock.accountingLead(ORG)).toBe(false);
    expect(reads("quickbooks_links")).toHaveLength(1);
  });

  it("still throws for a failure that is not the missing schema", async () => {
    vi.stubGlobal("getTypedDirectus", () => ({ request: async () => Promise.reject(Object.assign(new Error("down"), { response: { status: 500 } })) }));
    await expect(lock.accountingLead(ORG)).rejects.toThrow("down");
  });

  it("readBatchWithLead reads the link inside the route's batch, or runs it again without the link", async () => {
    const batch = vi.fn(async (specs: Record<string, any>) => Object.fromEntries(Object.keys(specs).map((k) => [k, k === "__quickbooks_lead" ? [{ id: "x" }] : [k]])));
    expect(await lock.readBatchWithLead(batch, { a: { collection: "a" } }, ORG)).toEqual({ read: { a: ["a"] }, lead: true });
    expect(batch).toHaveBeenCalledTimes(1);

    const missing = vi.fn(async (specs: Record<string, any>) => {
      if ("__quickbooks_lead" in specs) throw Object.assign(new Error("Forbidden"), { response: { status: 403 } });
      return { a: ["a"] };
    });
    expect(await lock.readBatchWithLead(missing, { a: { collection: "a" } }, ORG)).toEqual({ read: { a: ["a"] }, lead: false });
    expect(missing).toHaveBeenCalledTimes(2);
    // Remembered: the next batch carries no link spec at all.
    await lock.readBatchWithLead(missing, { a: { collection: "a" } }, ORG);
    expect(missing).toHaveBeenCalledTimes(3);
  });
});

describe("while QuickBooks leads, every app money write refuses 409 quickbooks_leads", () => {
  for (const [name, call] of Object.entries(calls)) {
    it(`${name}: refused, nothing written`, async () => {
      await expect(call()).rejects.toMatchObject(refused);
      expect(writes()).toHaveLength(0);
    });
  }

  it("refuses only after the gate: a resident learns nothing from asking", async () => {
    state.who = PERSONAS.owner;
    await expect(calls["POST money/charges"]!()).rejects.toMatchObject({ statusCode: 403 });
    await expect(calls["POST payments/record"]!()).rejects.not.toMatchObject(refused);
  });

  it("does not refuse another community's admin for ORG's link", async () => {
    state.db.quickbooks_links = [link({ organization: OTHER })];
    expect(await calls["POST money/charges"]!()).toMatchObject({ amount: 120 });
  });
});

describe("when QuickBooks does not lead, or the schema is not there", () => {
  it("a frozen link lets the money write through", async () => {
    state.db.quickbooks_links = [link({ status: "frozen" })];
    expect(await calls["POST money/charges"]!()).toMatchObject({ amount: 120 });
    expect(await calls["POST payments/record"]!()).toMatchObject({ recordedPayment: true, replayed: false });
  });

  it("with no quickbooks_links collection, charges and payments are written as before", async () => {
    schemaMissing();
    expect(await calls["POST money/charges"]!()).toMatchObject({ amount: 120 });
    expect(await calls["POST payments/record"]!()).toMatchObject({ recordedPayment: true, replayed: false });
    expect(state.db.payment_transactions).toHaveLength(1);
  });
});

describe("a waiver or move approval is not settled while QuickBooks leads", () => {
  it("decide refuses 409 quickbooks_leads before anything is read or written about the charge", async () => {
    vi.stubGlobal("requireMoneyRead", async () => ({ userId: state.who.userId }));
    state.db.money_approvals = [{ id: uuid(970), organization: ORG, kind: "waive", charge: uuid(951), state: "pending", round: 1, excluded: [], needed: 1 }];
    await expect(handlers.decide!(ev({ params: { id: uuid(970) }, body: { orgId: ORG, decision: "approve" } }))).rejects.toMatchObject(refused);
    expect(writes()).toHaveLength(0);
  });
});

describe("a QuickBooks copy stays read-only once the link is frozen (Decided 10)", () => {
  const mirrored = { id: uuid(951), organization: ORG, member: ID.memberBob, source: "quickbooks", status: "active", title: "Invoice 1001", amount: 120, amount_paid: 0, amount_remaining: 120, due_date: "2026-12-31" };
  const calls2: Record<string, () => Promise<any>> = {
    "charge correction (PATCH)": calls["charge correction (PATCH)"]!,
    "charge waive": calls["charge waive"]!,
    "charge move": calls["charge move"]!,
    "charge withdraw": calls["charge withdraw"]!,
  };
  for (const [name, call] of Object.entries(calls2)) {
    it(`${name}: 409 quickbooks_mirrored, nothing written`, async () => {
      state.db.quickbooks_links = [link({ status: "frozen" })];
      state.db.payment_requests = [{ ...mirrored }];
      await expect(call()).rejects.toMatchObject({ statusCode: 409, data: { reason: "quickbooks_mirrored" } });
      expect(writes()).toHaveLength(0);
    });
  }
});

describe("QUICKBOOKS_PUSH unset: no route names a field or collection of the new schema", () => {
  const NEW = /payment_setup|push_from|push_state|offline_recorder|"origin"|quickbooks_outbox|quickbooks_holds|quickbooks_account_map|"confirming"/;
  for (const name of Object.keys(calls)) {
    it(name, async () => {
      state.db.quickbooks_links = [link({ mode: "app_leads" })];
      state.db.payment_transactions = [{ id: T, organization: ORG, member: ID.memberBob, amount: 100, currency: "usd", status: "succeeded", method: "check", received_on: "2026-11-14", stripe_payment_intent_id: null }];
      fake.reset();
      await calls[name]!().catch(() => undefined);
      for (const c of fake.calls) expect(JSON.stringify(c)).not.toMatch(NEW);
    });
  }
});

// ════════════════════════════════════════════════════════════════════════════
// With QUICKBOOKS_PUSH=1: the lock, per record (docs/spec-quickbooks-push.md §6)
// ════════════════════════════════════════════════════════════════════════════

const { planPush, withPlanned } = await import("#core/shared/quickbooks/push");
const { classifyIncoming } = await import("#core/shared/quickbooks/holds");
type PushState = import("#core/shared/quickbooks/push").PushState;

const LOCK_REASONS = ["quickbooks_leads", "bookkeeper_records", "other_system_leads"];
type Setup = "B, app records" | "B, bookkeeper records" | "C, app records" | "C, bookkeeper records" | "D";
const SETUPS: Record<Setup, { links: Array<Record<string, unknown>>; setup?: string }> = {
  "B, app records": { links: [link({ mode: "app_leads", offline_recorder: "app", push_from: "2026-11-01" })] },
  "B, bookkeeper records": { links: [link({ mode: "app_leads", offline_recorder: "bookkeeper", push_from: "2026-11-01" })] },
  "C, app records": { links: [link({ mode: "quickbooks_leads", offline_recorder: "app", push_from: "2026-11-01" })] },
  "C, bookkeeper records": { links: [link({ mode: "quickbooks_leads", offline_recorder: "bookkeeper", push_from: "2026-11-01" })] },
  D: { links: [], setup: "other_system" },
};

function useSetup(name: Setup) {
  const s = SETUPS[name];
  state.db.quickbooks_links = s.links.map((l) => ({ ...l }));
  if (s.setup) {
    process.env.PAYMENT_OPTIONS = "1";
    state.db.hoa_organizations = state.db.hoa_organizations!.map((o) => (o.id === ORG ? { ...o, payment_setup: s.setup } : o));
  }
}

/** Refused by the lock with `reason`, or (null) not refused by it, whatever else the route answers. */
async function lockAnswer(call: () => Promise<any>): Promise<string | null> {
  try {
    await call();
    return null;
  } catch (e: any) {
    const reason = e?.data?.reason;
    return LOCK_REASONS.includes(reason) ? reason : null;
  }
}

const CHECK = { id: T, organization: ORG, member: ID.memberBob, amount: 100, currency: "usd", status: "succeeded", method: "check", received_on: "2026-11-14", stripe_payment_intent_id: null };

describe("QUICKBOOKS_PUSH=1", () => {
  beforeEach(() => {
    process.env.QUICKBOOKS_PUSH = "1";
    lock.resetAccountingLeadCache();
    state.db.payment_transactions = [{ ...CHECK }];
  });
  afterEach(() => {
    delete process.env.QUICKBOOKS_PUSH;
    delete process.env.PAYMENT_OPTIONS;
  });

  describe("every route, in B, C (both recorders) and D", () => {
    const charge = ["POST money/charges", "charge correction (PATCH)", "charge waive", "charge move", "charge withdraw", "assessment publish"];
    const offline = ["POST payments/record", "payments/[id]/reverse", "payments/[id] edit"];
    const expected: Record<Setup, { charge: string | null; offline: string | null; credit: string | null }> = {
      "B, app records": { charge: null, offline: null, credit: null },
      "B, bookkeeper records": { charge: null, offline: "bookkeeper_records", credit: null },
      "C, app records": { charge: "quickbooks_leads", offline: null, credit: "quickbooks_leads" },
      "C, bookkeeper records": { charge: "quickbooks_leads", offline: "bookkeeper_records", credit: "quickbooks_leads" },
      D: { charge: "other_system_leads", offline: "other_system_leads", credit: "other_system_leads" },
    };
    for (const setup of Object.keys(expected) as Setup[]) {
      it(`${setup}: each write is refused only where the app does not own the record`, async () => {
        const want = expected[setup];
        for (const name of charge) {
          useSetup(setup);
          fake.reset();
          expect({ name, got: await lockAnswer(calls[name]!) }).toEqual({ name, got: want.charge });
          if (want.charge) expect(writes()).toHaveLength(0);
        }
        for (const name of offline) {
          useSetup(setup);
          fake.reset();
          expect({ name, got: await lockAnswer(calls[name]!) }).toEqual({ name, got: want.offline });
          if (want.offline) expect(writes()).toHaveLength(0);
        }
        useSetup(setup);
        fake.reset();
        const credit = await lockAnswer(() => handlers.credit!(ev({ body: { orgId: ORG, memberId: ID.memberBob, amount: 25, reason: "Goodwill", clientKey: crypto.randomUUID() } })));
        expect({ name: "POST money/credits", got: credit }).toEqual({ name: "POST money/credits", got: want.credit });
      });
    }

    it("a link still `confirming` locks nothing", async () => {
      state.db.quickbooks_links = [link({ status: "confirming" })];
      expect(await calls["POST money/charges"]!()).toMatchObject({ amount: 120 });
      expect(await lock.accountingLead(ORG)).toBe(false);
    });

    it("a payment copied from QuickBooks is never reversed or edited here (409 quickbooks_mirrored)", async () => {
      useSetup("B, app records");
      state.db.payment_transactions = [{ ...CHECK, stripe_payment_intent_id: `qbo_123_Payment_9` }];
      await expect(calls["payments/[id]/reverse"]!()).rejects.toMatchObject({ statusCode: 409, data: { reason: "quickbooks_mirrored" } });
      await expect(calls["payments/[id] edit"]!()).rejects.toMatchObject({ statusCode: 409, data: { reason: "quickbooks_mirrored" } });
      expect(writes()).toHaveLength(0);
    });

    it("payment_setup is read only while PAYMENT_OPTIONS=1", async () => {
      state.db.hoa_organizations = state.db.hoa_organizations!.map((o) => (o.id === ORG ? { ...o, payment_setup: "other_system" } : o));
      state.db.quickbooks_links = [];
      expect(await calls["POST money/charges"]!()).toMatchObject({ amount: 120 });
      expect(fake.calls.some((c) => JSON.stringify(c).includes("payment_setup"))).toBe(false);
    });
  });

  describe("every site of §6 names its record kind", () => {
    const src = (path: string) => readFileSync(`${process.cwd()}/core/server/${path}`, "utf8");
    const named = (path: string, kind: string) =>
      new RegExp(`(requireOurs|refuseNotOurs)\\([^,()]+,[^;]*"${kind}"[^;]*\\)`).test(src(path));
    const SITES: Record<string, string[]> = {
      charge: [
        "api/org/money/charges/index.post.ts", "api/org/money/charges/bulk.post.ts", "api/org/money/charges/[id].patch.ts", "api/org/money/charges/[id]/waive.post.ts",
        "api/org/money/charges/[id]/withdraw.post.ts", "api/org/money/charges/[id]/move.post.ts", "api/org/money/schedules/index.post.ts", "api/org/money/schedules/preview.post.ts",
        "api/org/money/schedules/[id].patch.ts", "api/org/money/unit-rates.patch.ts", "api/org/money/fines/index.post.ts", "api/org/money/collection-rules.patch.ts",
        "api/org/money/charge-asks.patch.ts", "api/org/money/will-post/skip.post.ts", "api/org/money/reminders.post.ts", "api/org/money/payment-plans/preview.get.ts",
        "utils/payment-plans.ts", "api/org/funds/assessments/index.post.ts", "utils/launch-kit.ts", "utils/opening.ts", "utils/past-books.ts", "utils/bookkeeper-pack.ts",
        "api/org/money/autopay/index.post.ts", "api/org/money/approvals/[id]/decide.post.ts",
      ],
      credit: ["api/org/money/credits/index.post.ts", "api/org/money/approvals/[id]/decide.post.ts"],
      offline_payment: [
        "api/org/payments/record.post.ts", "api/org/payments/[id]/assign.post.ts", "api/org/bank/transactions/[id]/record-payment.post.ts", "api/org/bank/transactions/[id]/record-unidentified.post.ts",
      ],
      online_payment: ["utils/pay-quote.ts", "api/org/money/refunds/index.post.ts", "api/org/money/approvals/[id]/decide.post.ts"],
      fund: ["utils/payout-accounts.ts", "api/org/funds/sweep/moved.post.ts", "api/org/funds/[id].patch.ts"],
    };
    for (const [kind, paths] of Object.entries(SITES)) {
      for (const path of paths) it(`${kind}: ${path}`, () => expect(named(path, kind)).toBe(true));
    }
    for (const path of ["api/org/payments/[id].patch.ts", "api/org/payments/[id]/reverse.post.ts"]) {
      it(`by the payment: ${path}`, () => expect(/paymentKindOf\(/.test(src(path)) && /refuseMirroredPayment\(/.test(src(path))).toBe(true));
    }
    it("approvals retry: credit, refund (online) or charge", () => expect(/requireOurs\(orgId, approval\.kind === "credit" \? "credit"/.test(src("api/org/money/approvals/[id]/retry.post.ts"))).toBe(true));
    it("no lock: a person may always stop autopay (flag on)", () => expect(/lead && !quickbooksPushOn\(\)/.test(src("api/org/money/autopay/index.delete.ts"))).toBe(true));
    it("no site is left on the old helpers", () => {
      for (const path of Object.values(SITES).flat()) expect(src(path)).not.toMatch(/requireNoAccountingLead|refuseWhileQuickbooksLeads\(\)/);
    });
  });

  // ── §10.1: the plan's §3.3 table, one named test per cell ────────────────
  describe("the plan's §3.3 table", () => {
    const CU = "cu-1";
    const base = (mode: "app_leads" | "quickbooks_leads", recorder: "app" | "bookkeeper" = "app"): PushState => ({
      link: { realm: "123", mode, offlineRecorder: recorder, pushFrom: "2026-11-01", environment: "demo", tracking: null },
      operatingFundId: F_OP,
      charges: [],
      transactions: [],
      allocations: [],
      payouts: [],
      transfers: [],
      customers: [{ qboCustomerId: CU, unitId: "u-1", memberId: ID.memberBob, status: "confirmed" }],
      accounts: [
        { role: "item", fundId: null, requestType: null, qboId: "it-1" },
        { role: "credit_item", fundId: null, requestType: null, qboId: "it-cr" },
        { role: "clearing", fundId: null, requestType: null, qboId: "ac-clear" },
        { role: "receivable", fundId: null, requestType: null, qboId: "ac-ar" },
        { role: "bank", fundId: F_OP, requestType: null, qboId: "ac-op" },
        { role: "bank", fundId: "f-res", requestType: null, qboId: "ac-res" },
      ],
      outbox: [],
      holds: [],
    });
    const ourCharge = (over: Record<string, unknown> = {}) => ({ id: "ch-1", memberId: ID.memberBob, unitId: "u-1", fundId: null, requestType: "monthly_dues", title: "Dues", cents: 30000, day: "2026-12-01", due: "2026-12-10", status: "active", origin: "app" as const, source: "schedule", ...over });
    /** The invoice for ourCharge(), as the outbox holds it once sent. */
    const sentInvoiceOf = (mode: "app_leads" | "quickbooks_leads" = "app_leads") => {
      const s = { ...base(mode), charges: [ourCharge()] };
      return withPlanned(s.outbox, planPush(s)).map((r) => (r.dedupeKey === `inv:ch-1:${CU}` ? { ...r, status: "sent" as const, qboId: "inv-900" } : r)).filter((r) => r.dedupeKey === `inv:ch-1:${CU}`);
    };
    const onlinePay = { id: "tx-1", memberId: ID.memberBob, unitId: "u-1", method: null, status: "succeeded", cents: 30000, day: "2026-12-03", livemode: false, origin: "app" as const };
    const theirs = (entity: "Payment" | "Invoice" | "CreditMemo") => ({ entity, id: "q-1", customerId: CU, cents: 5000, day: "2026-12-04", note: null, voided: false, deleted: false, intuitPayment: false });
    const cls = (mode: "app_leads" | "quickbooks_leads", recorder: "app" | "bookkeeper") => ({ realm: "123", mode, offlineRecorder: recorder, intuitPayOn: false, written: [], ours: [], holds: [] });
    const kinds = (s: PushState) => planPush(s).intents.map((i) => i.kind);

    it("B: an app charge is allowed and planned as an invoice", async () => {
      useSetup("B, app records");
      const made = await calls["POST money/charges"]!();
      expect(made).toMatchObject({ amount: 120 });
      const plan = planPush({ ...base("app_leads"), charges: [ourCharge({ id: String(made.id), cents: 12000 })] });
      expect(plan.intents.map((i) => [i.kind, i.dedupeKey])).toEqual([["invoice", `inv:${made.id}:${CU}`]]);
    });

    it("B: an invoice made in QuickBooks is held, not billed", () => {
      expect(classifyIncoming(theirs("Invoice"), cls("app_leads", "app"))).toBe("billed_in_quickbooks");
    });

    it("C: an app charge is refused, a QuickBooks invoice is copied", async () => {
      useSetup("C, app records");
      await expect(calls["POST money/charges"]!()).rejects.toMatchObject({ statusCode: 409, data: { reason: "quickbooks_leads" } });
      expect(classifyIncoming(theirs("Invoice"), cls("quickbooks_leads", "app"))).toBe("copy");
      expect(kinds({ ...base("quickbooks_leads"), charges: [ourCharge()] })).toEqual([]);
    });

    it("B: online payment writes one payment on the invoice", () => {
      const s: PushState = { ...base("app_leads"), charges: [ourCharge()], transactions: [onlinePay], allocations: [{ id: "a-1", transactionId: "tx-1", chargeId: "ch-1", kind: "payment", cents: 30000, day: "2026-12-03" }], outbox: sentInvoiceOf() };
      const plan = planPush(s);
      expect(plan.intents.map((i) => i.kind)).toEqual(["payment"]);
      expect(plan.intents[0]!.record).toMatchObject({ entity: "Payment", customerId: CU, cents: 30000, depositAccountId: "ac-clear", lines: [{ invoiceId: "inv-900", cents: 30000 }] });
    });

    it("C: online payment on a copied invoice writes one payment", () => {
      const copied = ourCharge({ origin: "quickbooks", source: "quickbooks", qboId: "inv-77" });
      const s: PushState = { ...base("quickbooks_leads"), charges: [copied], transactions: [onlinePay], allocations: [{ id: "a-1", transactionId: "tx-1", chargeId: "ch-1", kind: "payment", cents: 30000, day: "2026-12-03" }] };
      const plan = planPush(s);
      expect(plan.intents.map((i) => i.kind)).toEqual(["payment"]);
      expect(plan.intents[0]!.record).toMatchObject({ lines: [{ invoiceId: "inv-77", cents: 30000 }] });
    });

    for (const [letter, mode, setupApp, setupBk] of [
      ["B", "app_leads", "B, app records", "B, bookkeeper records"],
      ["C", "quickbooks_leads", "C, app records", "C, bookkeeper records"],
    ] as const) {
      it(`${letter}: app records, a QuickBooks entry is held`, async () => {
        useSetup(setupApp);
        expect(await calls["POST payments/record"]!()).toMatchObject({ recordedPayment: true });
        expect(classifyIncoming(theirs("Payment"), cls(mode, "app"))).toBe("recorded_in_quickbooks");
        // And the check we recorded is planned to the undeposited funds.
        const check = { ...onlinePay, method: "check", livemode: null };
        expect(planPush({ ...base(mode), transactions: [check] }).intents.map((i) => i.record)).toEqual([expect.objectContaining({ entity: "Payment", depositAccountId: null })]);
      });

      it(`${letter}: bookkeeper records, the app's record screen is refused, the payment is copied on our charge`, async () => {
        useSetup(setupBk);
        await expect(calls["POST payments/record"]!()).rejects.toMatchObject({ statusCode: 409, data: { reason: "bookkeeper_records" } });
        expect(writes()).toHaveLength(0);
        expect(classifyIncoming(theirs("Payment"), cls(mode, "bookkeeper"))).toBe("copy");
        // Nothing of ours is planned for an offline payment the bookkeeper records.
        const check = { ...onlinePay, method: "check", livemode: null };
        expect(kinds({ ...base(mode, "bookkeeper"), transactions: [check] })).toEqual([]);
      });
    }

    it("B: credit writes a credit memo; waiver updates or voids the invoice", async () => {
      useSetup("B, app records");
      expect(await lockAnswer(() => handlers.credit!(ev({ body: { orgId: ORG, memberId: ID.memberBob, amount: 25, reason: "Goodwill", clientKey: crypto.randomUUID() } })))).toBeNull();
      const credit = { id: "tx-cr", memberId: ID.memberBob, unitId: "u-1", method: "credit_memo", status: "succeeded", cents: 2500, day: "2026-12-05", origin: "app" as const };
      const s1: PushState = { ...base("app_leads"), transactions: [credit], allocations: [{ id: "a-cr", transactionId: "tx-cr", chargeId: null, kind: "credit", cents: 2500, day: "2026-12-05" }] };
      expect(planPush(s1).intents.map((i) => [i.kind, i.dedupeKey, i.record.entity])).toEqual([["credit", "cr:a-cr", "CreditMemo"]]);
      // Waived in full with nothing paid: void. Cut in part: an update.
      const voided = planPush({ ...base("app_leads"), charges: [ourCharge({ status: "canceled" })], outbox: sentInvoiceOf() });
      expect(voided.intents.map((i) => [i.kind, i.target])).toEqual([["invoice_void", `inv:ch-1:${CU}`]]);
      const cut = planPush({ ...base("app_leads"), charges: [ourCharge({ cents: 20000 })], outbox: sentInvoiceOf() });
      expect(cut.intents.map((i) => [i.kind, i.cents])).toEqual([["invoice_update", 20000]]);
    });

    it("C: credit and waiver refused; credit memo copied", async () => {
      useSetup("C, app records");
      await expect(handlers.credit!(ev({ body: { orgId: ORG, memberId: ID.memberBob, amount: 25, reason: "Goodwill", clientKey: crypto.randomUUID() } }))).rejects.toMatchObject({ statusCode: 409, data: { reason: "quickbooks_leads" } });
      await expect(calls["charge waive"]!()).rejects.toMatchObject({ statusCode: 409, data: { reason: "quickbooks_leads" } });
      expect(writes()).toHaveLength(0);
      expect(classifyIncoming(theirs("CreditMemo"), cls("quickbooks_leads", "app"))).toBe("copy");
    });

    for (const [letter, mode] of [["B", "app_leads"], ["C", "quickbooks_leads"]] as const) {
      it(`${letter}: a finished transfer is written once`, () => {
        const s: PushState = { ...base(mode), transfers: [{ id: "ft-1", fromFundId: F_OP, toFundId: "f-res", cents: 50000, day: "2026-12-06", status: "done", kind: "fund_move", origin: "app" }] };
        const plan = planPush(s);
        expect(plan.intents.map((i) => [i.kind, i.dedupeKey, i.record.entity])).toEqual([["fund_transfer", "ft:ft-1", "Transfer"]]);
        expect(planPush({ ...s, outbox: withPlanned(s.outbox, plan) }).intents).toEqual([]);
        // A transfer still proposed is not.
        expect(kinds({ ...s, transfers: [{ ...s.transfers[0]!, status: "proposed" }] })).toEqual([]);
      });

      it(`${letter}: no expense of ours is ever planned`, () => {
        const s: PushState = {
          ...base(mode),
          charges: [ourCharge()],
          transactions: [onlinePay],
          allocations: [{ id: "a-1", transactionId: "tx-1", chargeId: "ch-1", kind: "payment", cents: 30000, day: "2026-12-03" }],
          transfers: [{ id: "ft-1", fromFundId: F_OP, toFundId: "f-res", cents: 50000, day: "2026-12-06", status: "done", kind: "fund_move", origin: "app" }],
        };
        const collections = new Set(planPush(s).intents.map((i) => i.source.collection));
        for (const c of collections) expect(["payment_requests", "payment_transactions", "payment_allocations", "stripe_payouts", "fund_transfers", "hoa_units"]).toContain(c);
        expect([...collections].some((c) => /expense|vendor|bill|payroll|tax/.test(c))).toBe(false);
      });
    }
  });
});
