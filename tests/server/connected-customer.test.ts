// The member's customer on the community's connected account
// (docs/spec-payments-owner.md §3.1): the saved row's customer, else a search
// by metadata, else a new one; never a second customer for one member.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ensureConnectedCustomer, readSavedMethod } from "#core/server/utils/connected-customer";

const ORG = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const member = { id: MEMBER, email: "dana@example.com", first_name: "Dana", last_name: "Reyes" };

let stripe: any;
beforeEach(() => {
  stripe = {
    customers: {
      retrieve: vi.fn(async (id: string) => ({ id })),
      search: vi.fn(async () => ({ data: [] })),
      create: vi.fn(async () => ({ id: "cus_new" })),
    },
    paymentMethods: { retrieve: vi.fn() },
  };
});

describe("ensureConnectedCustomer", () => {
  it("the row's customer first, read on the connected account", async () => {
    const id = await ensureConnectedCustomer(stripe, { orgId: ORG, accountId: "acct_1", member, methods: [{ id: "m1", stripe_customer_id: "cus_row" }] });
    expect(id).toBe("cus_row");
    expect(stripe.customers.retrieve).toHaveBeenCalledWith("cus_row", { stripeAccount: "acct_1" });
    expect(stripe.customers.search).not.toHaveBeenCalled();
    expect(stripe.customers.create).not.toHaveBeenCalled();
  });

  it("then a search by member and community metadata", async () => {
    stripe.customers.search.mockResolvedValue({ data: [{ id: "cus_found" }] });
    const id = await ensureConnectedCustomer(stripe, { orgId: ORG, accountId: "acct_1", member, methods: [] });
    expect(id).toBe("cus_found");
    expect(stripe.customers.search).toHaveBeenCalledWith(
      { query: `metadata['member_id']:'${MEMBER}' AND metadata['organization_id']:'${ORG}'`, limit: 1 },
      { stripeAccount: "acct_1" },
    );
    expect(stripe.customers.create).not.toHaveBeenCalled();
  });

  it("then creates one, tagged, with an idempotency key per member and account", async () => {
    const id = await ensureConnectedCustomer(stripe, { orgId: ORG, accountId: "acct_1", member, methods: [] });
    expect(id).toBe("cus_new");
    const [params, opts] = stripe.customers.create.mock.calls[0];
    expect(params).toMatchObject({ email: "dana@example.com", name: "Dana Reyes", metadata: { app: expect.any(String), organization_id: ORG, member_id: MEMBER } });
    expect(opts).toMatchObject({ stripeAccount: "acct_1", idempotencyKey: `connected-customer:acct_1:${MEMBER}:new` });
  });

  it("never a second customer: two calls for one member make the same request", async () => {
    await ensureConnectedCustomer(stripe, { orgId: ORG, accountId: "acct_1", member, methods: [] });
    await ensureConnectedCustomer(stripe, { orgId: ORG, accountId: "acct_1", member, methods: [] });
    const keys = stripe.customers.create.mock.calls.map((c: any[]) => c[1].idempotencyKey);
    expect(new Set(keys).size).toBe(1);
  });

  it("a customer deleted on Stripe is replaced (search, then create)", async () => {
    stripe.customers.retrieve.mockResolvedValue({ id: "cus_row", deleted: true });
    const id = await ensureConnectedCustomer(stripe, { orgId: ORG, accountId: "acct_1", member, methods: [{ id: "m1", stripe_customer_id: "cus_row" }] });
    expect(id).toBe("cus_new");
    expect(stripe.customers.create.mock.calls[0][1].idempotencyKey).toBe(`connected-customer:acct_1:${MEMBER}:cus_row`);
  });

  it("reads the member's rows when not given them", async () => {
    const directus = { request: vi.fn(async () => [{ id: "m1", stripe_customer_id: "cus_row" }]) };
    expect(await ensureConnectedCustomer(stripe, { orgId: ORG, accountId: "acct_1", member, directus })).toBe("cus_row");
    expect(directus.request).toHaveBeenCalledTimes(1);
  });
});

describe("readSavedMethod", () => {
  const input = { orgId: ORG, payerId: MEMBER, savedMethodId: "row-1", connected: { stripeAccount: "acct_1" } };
  it("prices a saved debit card by its real funding", async () => {
    const directus = { request: vi.fn(async () => [{ id: "row-1", stripe_payment_method_id: "pm_1", stripe_customer_id: "cus_1" }]) };
    stripe.paymentMethods.retrieve.mockResolvedValue({ id: "pm_1", type: "card", customer: "cus_1", card: { funding: "debit" } });
    expect(await readSavedMethod(stripe, directus, input)).toEqual({ id: "row-1", stripePaymentMethodId: "pm_1", type: "card", funding: "debit", customerId: "cus_1" });
  });
  it("no row of the payer's is 404", async () => {
    const directus = { request: vi.fn(async () => []) };
    await expect(readSavedMethod(stripe, directus, input)).rejects.toMatchObject({ statusCode: 404 });
    expect(stripe.paymentMethods.retrieve).not.toHaveBeenCalled();
  });
});
