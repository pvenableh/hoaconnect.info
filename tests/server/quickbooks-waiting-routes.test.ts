/**
 * What waits on a person (docs/spec-quickbooks-push.md §3.5, §3.6, §8): the
 * list, retry, settle and adding households to QuickBooks.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sdkMock } from "./__fixtures__/ideas-db";
import { ORG, REALM, call, install, link, reset, signIn, state } from "./__fixtures__/quickbooks-setup-db";

vi.mock("@directus/sdk", async () => sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

beforeAll(async () => {
  await install();
});
beforeEach(async () => {
  vi.stubEnv("QUICKBOOKS_PUSH", "1");
  await reset();
});
afterEach(() => {
  vi.unstubAllEnvs();
});
const status = (p: Promise<unknown>) => p.then(() => 200, (e) => e.statusCode as number);
const reason = (p: Promise<unknown>) => p.then(() => null, (e) => e.data?.reason as string);

async function connected() {
  await signIn(ORG);
  await call("confirm", { orgId: ORG });
  Object.assign(link(), { status: "live" });
  state.ledger = [];
  return link().id as string;
}
const row = (l: string, over: Record<string, unknown>) => ({ link: l, organization: ORG, kind: "payment", dedupe_key: `pay:${over.id}`, status: "waiting", ...over });

describe("outbox", () => {
  it("lists needs-a-person first, in words, and leaves sent rows out", async () => {
    const l = await connected();
    state.db.quickbooks_outbox.push(
      row(l, { id: "a", status: "sent" }),
      row(l, { id: "b", status: "waiting", reason: "quickbooks_down", label: "Dues, Unit 4B" }),
      row(l, { id: "c", status: "needs_person", reason: "customer_missing", kind: "invoice", dedupe_key: "wait:invoice:x", label: "4B" })
    );
    const out = await call("outbox", undefined, { orgId: ORG });
    expect(out.rows.map((r: any) => r.id)).toEqual(["c", "b"]);
    expect(out.rows[0].words).toBe("Unit 4B has no match in QuickBooks.");
    expect(out.counts).toMatchObject({ sent: 1, waiting: 1, needs_person: 1 });
    state.who = "board";
    expect((await call("outbox", undefined, { orgId: ORG })).rows).toHaveLength(2);
    expect(await status(call("retry", { orgId: ORG }, {}, { id: "b" }))).toBe(403);
  });

  it("retries a refused write, not a wait row", async () => {
    const l = await connected();
    state.db.quickbooks_outbox.push(row(l, { id: "a", status: "needs_person", reason: "refused:2020" }), row(l, { id: "w", status: "needs_person", dedupe_key: "wait:payment:x" }));
    await call("retry", { orgId: ORG }, {}, { id: "a" });
    expect(state.db.quickbooks_outbox[0]).toMatchObject({ status: "waiting", reason: null });
    expect(await reason(call("retry", { orgId: ORG }, {}, { id: "w" }))).toBe("not_retryable");
  });

  it("a row the writer took meanwhile is not sent again", async () => {
    const l = await connected();
    const taken = row(l, { id: "a", status: "waiting" });
    state.db.quickbooks_outbox.push(taken);
    const answers = Promise.all([reason(call("retry", { orgId: ORG }, {}, { id: "a" })), (async () => {
      // The writer claims it between the route's read and its write.
      while (!state.requests.includes("read:quickbooks_outbox")) await Promise.resolve();
      Object.assign(taken, { status: "sending" });
    })()]);
    expect((await answers)[0]).toBe("not_retryable");
    expect(taken.status).toBe("sending");
  });
});

describe("holds", () => {
  async function held(over: Record<string, unknown> = {}) {
    const l = await connected();
    state.db.payment_transactions.push({ id: "t1", organization: ORG, amount: 350 });
    state.db.quickbooks_holds.push({
      id: "h1", link: l, organization: ORG, hold_key: `${REALM}:Payment:77`, reason: "possible_duplicate", qbo_entity: "Payment", qbo_id: "77", transaction: "t1", status: "open", amount: 350, ...over,
    });
    return l;
  }

  it("Same Payment on an unwritten payment takes theirs, so ours is never written", async () => {
    await held();
    expect(await call("settle", { orgId: ORG, decision: "same" }, {}, { id: "h1" })).toEqual({ status: "settled" });
    expect(state.db.quickbooks_outbox[0]).toMatchObject({ dedupe_key: "pay:t1", status: "not_needed", qbo_id: "77" });
    expect(state.db.payment_transactions[0]).toMatchObject({ qbo_id: "77", origin: "app" });
    expect(state.db.quickbooks_holds[0]).toMatchObject({ status: "settled", decision: "same", settled_by: "uA" });
    expect(state.ledger.map((e: any) => e.event_type)).toEqual(["quickbooks_hold_settled"]);
    expect(await reason(call("settle", { orgId: ORG, decision: "same" }, {}, { id: "h1" }))).toBe("already_settled");
  });

  it("Same Payment on one already written asks for theirs to be deleted and stays open", async () => {
    const l = await held();
    state.db.quickbooks_outbox.push(row(l, { id: "a", source_id: "t1", dedupe_key: "pay:t1", status: "sent" }));
    expect(await call("settle", { orgId: ORG, decision: "same" }, {}, { id: "h1" })).toEqual({ status: "open", deleteInQuickbooks: "77" });
    expect(state.db.quickbooks_holds[0].status).toBe("open");
  });

  it("Two Payments has the company read again so theirs is copied", async () => {
    await held();
    await call("settle", { orgId: ORG, decision: "separate" }, {}, { id: "h1" });
    expect(link().backfill_cursor).toMatchObject({ reconcile: true });
  });
});

describe("customers", () => {
  it("adds a household by unit and last name, once", async () => {
    await connected();
    state.db.hoa_units.push({ id: "u1", organization: ORG, unit_number: "4B" });
    state.db.hoa_member_units.push({ id: "mu1", unit_id: "u1", end_date: null, member_type: "owner", is_primary_unit: true, member_id: { last_name: "Reyes", status: "active" } });
    expect(await call("addCustomers", { orgId: ORG, unitIds: ["u1"] })).toEqual({ added: 1, skipped: 0 });
    expect(state.db.quickbooks_outbox[0]).toMatchObject({ kind: "customer", dedupe_key: "cust:u1", label: "4B Reyes", status: "waiting" });
    expect(await call("addCustomers", { orgId: ORG, unitIds: ["u1"] })).toEqual({ added: 0, skipped: 1 });
  });
});
