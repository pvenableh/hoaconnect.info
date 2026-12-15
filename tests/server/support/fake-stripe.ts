/**
 * A small, stateful Stripe for platform subscriptions. The rules it keeps were
 * checked against Stripe test mode on 2026-12-15 (API 2024-11-20.acacia):
 *
 *  - `default_incomplete` makes an `incomplete` subscription with an open invoice;
 *  - one idempotency key makes one subscription: the same params replay it, other
 *    params are a StripeIdempotencyError, a second request in flight is a 409;
 *  - voiding the first invoice ends it as `incomplete_expired` and cancels its
 *    PaymentIntent, and a paid invoice can't be voided;
 *  - a trial is `trialing` from the start, with a `pending_setup_intent` until a
 *    card is entered, after which that intent can't be canceled.
 */
const stripeError = (type: string, message: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(message), { type, ...extra });

export class FakeStripe {
  subs: any[] = [];
  customersMade: any[] = [];
  /** Runs before a void reaches Stripe: a payment landing in that moment. */
  beforeVoid: ((sub: any) => void) | null = null;
  private keys = new Map<string, { params: string; result?: any; error?: any }>();

  private async once(key: string | undefined, params: any, make: () => any) {
    const tick = () => new Promise((r) => setTimeout(r, 1));
    const body = JSON.stringify(params);
    const seen = key ? this.keys.get(key) : undefined;
    if (seen) {
      if (!seen.result && !seen.error) throw stripeError("StripeInvalidRequestError", "in use", { code: "idempotency_key_in_use", statusCode: 409 });
      if (seen.params !== body) throw stripeError("StripeIdempotencyError", "Keys for idempotent requests can only be used with the same parameters", { statusCode: 400 });
      if (seen.error) throw Object.assign(seen.error, { headers: { "idempotent-replayed": "true" } });
      return structuredClone(seen.result);
    }
    const entry: { params: string; result?: any; error?: any } = { params: body };
    if (key) this.keys.set(key, entry);
    await tick();
    try {
      entry.result = structuredClone(make());
    } catch (e) {
      entry.error = e;
      throw e;
    }
    return structuredClone(entry.result);
  }

  customers = {
    search: async () => ({ data: [] as any[] }),
    retrieve: async (id: string) => ({ id }),
    create: (params: any, opts?: any) =>
      this.once(opts?.idempotencyKey, params, () => {
        const c = { id: `cus_${this.customersMade.length + 1}`, ...params };
        this.customersMade.push(c);
        return c;
      }),
  };

  subscriptions = {
    create: (params: any, opts?: any) =>
      this.once(opts?.idempotencyKey, params, () => {
        const n = this.subs.length + 1;
        const trial = params.trial_period_days > 0;
        const sub = {
          id: `sub_${n}`,
          created: n,
          customer: params.customer,
          params,
          status: trial ? "trialing" : "incomplete",
          trial_end: trial ? 1_800_000_000 : null,
          metadata: { ...params.metadata },
          items: { data: [{ quantity: params.items[0].quantity, price: { id: params.items[0].price, recurring: { interval: /y$|annual/.test(params.items[0].price) ? "year" : "month" } } }] },
          pending_setup_intent: trial ? { id: `seti_${n}`, client_secret: `seti_${n}_secret`, status: "requires_payment_method" } : null,
          latest_invoice: {
            id: `in_${n}`,
            status: trial ? "paid" : "open",
            amount_due: 100,
            payment_intent: trial ? null : { id: `pi_${n}`, client_secret: `pi_${n}_secret`, status: "requires_payment_method" },
          },
        };
        this.subs.unshift(sub);
        return sub;
      }),
    list: async ({ customer }: any) => ({ data: structuredClone(this.subs.filter((s) => s.customer === customer)) }),
    update: async (id: string, { metadata }: any) => {
      const s = this.sub(id);
      Object.assign(s.metadata, metadata);
      return structuredClone(s);
    },
    cancel: async (id: string) => {
      this.sub(id).status = "canceled";
    },
  };

  setupIntents = {
    cancel: async (id: string) => {
      const s = this.subs.find((x) => x.pending_setup_intent?.id === id);
      if (!s) throw stripeError("StripeInvalidRequestError", "You cannot cancel this SetupIntent because it has a status of succeeded.");
      s.pending_setup_intent.status = "canceled";
    },
  };

  invoices = {
    voidInvoice: async (id: string) => {
      const s = this.subs.find((x) => x.latest_invoice.id === id);
      this.beforeVoid?.(s);
      if (s.latest_invoice.status !== "open") throw stripeError("StripeInvalidRequestError", "Invoices with `paid` payments cannot be voided.");
      this.expire(s.id);
      return structuredClone(s.latest_invoice);
    },
  };

  sub(id: string) {
    return this.subs.find((s) => s.id === id)!;
  }
  /** The card form's confirm: Stripe takes it only while the intent can be paid. */
  pay(clientSecret: string) {
    const s = this.subs.find((x) => x.latest_invoice.payment_intent?.client_secret === clientSecret);
    if (s.latest_invoice.payment_intent.status !== "requires_payment_method") throw stripeError("StripeInvalidRequestError", "payment_intent_unexpected_state");
    s.latest_invoice.payment_intent.status = "succeeded";
    s.latest_invoice.status = "paid";
    s.status = "active";
    return s;
  }
  /** The trial's card form: the card goes on file and the pending intent clears. */
  enterCard(id: string) {
    this.sub(id).pending_setup_intent = null;
  }
  /** What Stripe does 23 hours after an attempt nobody paid. */
  expire(id: string) {
    const s = this.sub(id);
    s.status = "incomplete_expired";
    s.latest_invoice.status = "void";
    if (s.latest_invoice.payment_intent) s.latest_invoice.payment_intent.status = "canceled";
  }
  live() {
    return this.subs.filter((s) => ["active", "trialing", "past_due", "unpaid"].includes(s.status));
  }
  payable() {
    return this.subs.filter((s) => s.status === "incomplete" && s.latest_invoice.status === "open");
  }
}
