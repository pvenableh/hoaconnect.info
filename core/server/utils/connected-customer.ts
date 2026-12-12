/**
 * The member's Stripe customer on the community's CONNECTED account
 * (docs/spec-payments-owner.md §3.1, D-1): one per member per connected
 * account, so a method saved on the pay sheet and one saved for autopay belong
 * to the same customer and either can pay.
 *
 * Found, in order: the `payment_methods` row that remembers it (when Stripe
 * still has it), else a Stripe customer search on the connected account by
 * `metadata['member_id']` and `metadata['organization_id']`, else made. The
 * search covers a customer made by an earlier payment that saved nothing.
 */
import type Stripe from "stripe";
import { readItems } from "@directus/sdk";
import { STRIPE_APP } from "#core/shared/billing/stripe-app";
import type { CardFunding } from "#core/shared/billing/quote";

type Client = { request: (cmd: any) => Promise<any> };

export interface ConnectedCustomerMember {
  id: string;
  email?: string | null;
  first_name?: string | null;
  last_name?: string | null;
}

export interface ConnectedMethodRow {
  id: string;
  stripe_customer_id?: string | null;
  stripe_payment_method_id?: string | null;
  status?: string | null;
}

const SAFE_ID = /^[0-9a-f-]{36}$/i;

/** The member's methods in this community: the memory of their customer. */
export async function readMemberMethods(directus: Client, orgId: string, memberId: string): Promise<ConnectedMethodRow[]> {
  return ((await directus.request(
    readItems("payment_methods" as never, {
      filter: { organization: { _eq: orgId }, member: { _eq: memberId } },
      fields: ["id", "stripe_customer_id", "stripe_payment_method_id", "status"],
      limit: -1,
    } as any),
  )) ?? []) as ConnectedMethodRow[];
}

export async function ensureConnectedCustomer(
  stripe: Stripe,
  input: {
    orgId: string;
    accountId: string;
    member: ConnectedCustomerMember;
    /** The member's `payment_methods` rows, when the caller already read them. */
    methods?: ConnectedMethodRow[];
    directus?: Client;
  },
): Promise<string> {
  const connected = { stripeAccount: input.accountId };
  const methods = input.methods ?? (input.directus ? await readMemberMethods(input.directus, input.orgId, input.member.id) : []);

  const remembered = methods.find((m) => m.stripe_customer_id)?.stripe_customer_id ?? null;
  if (remembered) {
    try {
      const c = await stripe.customers.retrieve(remembered, connected);
      if (!(c as Stripe.DeletedCustomer).deleted) return remembered;
    } catch (err: any) {
      if (err?.code !== "resource_missing") throw err;
    }
  }

  // Both ids are UUIDs from our own rows; checked so nothing odd reaches the query.
  if (SAFE_ID.test(input.member.id) && SAFE_ID.test(input.orgId)) {
    const found = await stripe.customers.search(
      { query: `metadata['member_id']:'${input.member.id}' AND metadata['organization_id']:'${input.orgId}'`, limit: 1 },
      connected,
    );
    const hit = found.data?.[0];
    if (hit) return hit.id;
  }

  const m = input.member;
  const customer = await stripe.customers.create(
    {
      email: m.email || undefined,
      name: [m.first_name, m.last_name].filter(Boolean).join(" ") || undefined,
      metadata: { app: STRIPE_APP, organization_id: input.orgId, member_id: m.id },
    },
    // One request per member and account: a double click makes one customer.
    // (A customer deleted on Stripe is replaced under another key.)
    { ...connected, idempotencyKey: `connected-customer:${input.accountId}:${m.id}:${remembered ?? "new"}` },
  );
  return customer.id;
}

export interface SavedMethod {
  /** Our `payment_methods.id`. */
  id: string;
  stripePaymentMethodId: string;
  type: "card" | "us_bank_account";
  funding: CardFunding;
}

const FUNDINGS: readonly CardFunding[] = ["credit", "debit", "prepaid"];

/**
 * The payer's own active saved method (spec-payments-owner §3.3), with its
 * real type and card funding read from Stripe on the connected account:
 * nothing is trusted from the browser. Anyone else's row, a disabled one, or
 * one whose Stripe method left the customer is 404 `saved_method_missing`.
 */
export async function readSavedMethod(
  stripe: Stripe,
  directus: Client,
  input: { orgId: string; payerId: string; savedMethodId: string; connected: { stripeAccount: string } },
): Promise<SavedMethod & { customerId: string }> {
  const missing = () =>
    createError({ statusCode: 404, message: "No such saved payment method of yours.", data: { reason: "saved_method_missing" } });
  const [row] = ((await directus.request(
    readItems("payment_methods" as never, {
      filter: {
        id: { _eq: input.savedMethodId },
        organization: { _eq: input.orgId },
        member: { _eq: input.payerId },
        status: { _eq: "active" },
      },
      fields: ["id", "stripe_payment_method_id", "stripe_customer_id", "type"],
      limit: 1,
    } as any),
  )) ?? []) as Array<{ id: string; stripe_payment_method_id?: string | null; stripe_customer_id?: string | null }>;
  if (!row?.stripe_payment_method_id || !row.stripe_customer_id) throw missing();
  let pm: Stripe.PaymentMethod;
  try {
    pm = await stripe.paymentMethods.retrieve(row.stripe_payment_method_id, undefined, input.connected);
  } catch (err: any) {
    if (err?.code === "resource_missing") throw missing();
    throw err;
  }
  const pmCustomer = typeof pm.customer === "string" ? pm.customer : (pm.customer?.id ?? null);
  if (pmCustomer !== row.stripe_customer_id) throw missing();
  const type: "card" | "us_bank_account" = pm.type === "us_bank_account" ? "us_bank_account" : "card";
  const f = pm.card?.funding as CardFunding | undefined;
  return {
    id: row.id,
    stripePaymentMethodId: pm.id,
    type,
    funding: type === "card" && f && FUNDINGS.includes(f) ? f : "unknown",
    customerId: row.stripe_customer_id,
  };
}
