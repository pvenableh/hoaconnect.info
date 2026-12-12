// GET /api/org/money/booked (2.6): the pay sheet waits on it so the page reads
// its bills once, after the webhook has written the payment and its split.
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
vi.stubGlobal("createError", (e: { statusCode: number; message: string }) => Object.assign(new Error(e.message), e));
const route = (await import("#core/server/api/org/money/booked.get")).default as (e: any) => Promise<any>;

const ORG = "org-1";
const INTENT = "pi_3AbCdEfGh123";
type Row = Record<string, any>;
let tx: Row[];
let allocations: Row[];
let me: string;
let query: Row;
let batches: number;

beforeEach(() => {
  me = "m-owen";
  query = { orgId: ORG, intent: INTENT };
  batches = 0;
  tx = [{ id: "t-1", status: "succeeded", member: { id: "m-owen" }, amount: "403.00", convenience_fee: "3.00", metadata: {} }];
  allocations = [{ amount: "320.00" }, { amount: "80.00" }];
  vi.stubGlobal("getQuery", () => query);
  vi.stubGlobal("requireAuthenticatedUser", async () => ({ userId: "u-owen" }));
  vi.stubGlobal("requireMembership", async () => ({ memberId: me }));
  vi.stubGlobal("requireModule", vi.fn(async () => undefined));
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    batches++;
    expect(specs.tx.filter).toMatchObject({ organization: { _eq: ORG }, stripe_payment_intent_id: { _eq: INTENT } });
    expect(specs.allocations.filter).toMatchObject({ organization: { _eq: ORG }, transaction: { stripe_payment_intent_id: { _eq: INTENT } } });
    return { tx, allocations };
  });
});

describe("booked", () => {
  it("names the payment once its split covers what it paid, in one batch", async () => {
    expect(await route({})).toEqual({ transactionId: "t-1", status: "succeeded" });
    expect(batches).toBe(1);
  });

  it("is not booked while the split is still being written", async () => {
    allocations = [{ amount: "320.00" }];
    expect(await route({})).toEqual({ transactionId: null, status: null });
  });

  it("is not booked before the webhook writes the row", async () => {
    tx = [];
    expect(await route({})).toEqual({ transactionId: null, status: null });
  });

  it("a bank payment still clearing is booked as pending", async () => {
    tx = [{ ...tx[0], status: "pending" }];
    allocations = [];
    expect(await route({})).toEqual({ transactionId: "t-1", status: "pending" });
  });

  it("a representative who paid sees it; another member does not", async () => {
    tx = [{ ...tx[0], metadata: { paid_by_member_id: "m-rita" } }];
    me = "m-rita";
    expect((await route({})).transactionId).toBe("t-1");
    me = "m-someone";
    expect(await route({})).toEqual({ transactionId: null, status: null });
  });

  it("refuses an address that is not a payment intent", async () => {
    query = { orgId: ORG, intent: "../t-1" };
    await expect(route({})).rejects.toMatchObject({ statusCode: 400 });
  });
});
