/**
 * The billing worker's autopay send/run path (scripts/lib/autopay-pass.ts),
 * with SendGrid and Stripe stood in: notices stamped only when sent, one
 * priced PaymentIntent per run with its idempotency key, the first failure
 * told to the owner at once, and the skips that charge nothing.
 */
import { describe, it, expect, vi } from "vitest";
import { runAutopayPass, noticeCopy, type AutopayPassDeps, type AutopayPassInput } from "../../scripts/lib/autopay-pass";
import type { AutopayAttempt } from "#core/shared/billing/autopay";
import type { Quote } from "#core/shared/billing/quote";

const ORG = { id: "org-1", name: "Oak Court", slug: "oak", is_demo: false, stripe_connect_account_id: "acct_1", connect_charges_enabled: true };
const method = { id: "pm-row", member: "m1", is_autopay: true, status: "active", type: "us_bank_account", autopay_authorized_at: "2026-01-01T00:00:00Z", stripe_customer_id: "cus_1", stripe_payment_method_id: "pm_1", last4: "6789", brand: "STRIPE TEST BANK" };
const charge = { id: "c1", member: "m1", status: "active", amount: 300, amount_remaining: 300, due_date: "2026-05-01", request_type: "monthly_dues" };
const prior: AutopayAttempt = { member: "m1", date: "2026-04-01", status: "succeeded", amountCents: 30000, charges: ["c0"], authorizedAt: method.autopay_authorized_at };
const q = { totalCents: 30300, subtotalCents: 30000, feeCents: 300, absorbedFeeCents: 0, applicationFeeCents: 300, stripeCostEstimateCents: 240, feeReason: "owner_pays" } as unknown as Quote;

function setup(over: Partial<AutopayPassInput> = {}, intent: { status?: string; throws?: boolean } = {}) {
  const sent: any[] = [];
  const stamped: any[] = [];
  const intents: any[] = [];
  const deps: AutopayPassDeps = {
    price: vi.fn(async () => q),
    send: vi.fn(async (n) => (sent.push(n), true)),
    stamp: vi.fn(async (n) => void stamped.push(n)),
    stripe: () => ({
      createIntent: async (params, opts) => {
        intents.push({ params, opts });
        if (intent.throws) throw Object.assign(new Error("Your card was declined."), { code: "card_declined" });
        return { id: "pi_1", status: intent.status ?? "processing" };
      },
    }),
    log: () => {},
    warn: () => {},
  };
  const input: AutopayPassInput = {
    asOf: "2026-05-01",
    org: ORG,
    methods: [method],
    history: { attempts: [prior], notices: [] },
    charges: [charge],
    members: new Map([["m1", { first_name: "Dana", last_name: "Reyes", email: "dana@example.com" }]]),
    onTheirWay: new Set(),
    enabled: true,
    dryRun: false,
    onlyMember: null,
    mode: "test",
    ...over,
  };
  const counts = { autopayAttempted: 0, autopaySucceeded: 0, autopayAmount: 0 };
  return { deps, input, counts, sent, stamped, intents };
}

describe("runAutopayPass", () => {
  it("charges a due run once: the quote's total, the direct-charge fee, the run's key and metadata", async () => {
    const t = setup();
    await runAutopayPass(t.input, t.deps, t.counts);
    expect(t.intents).toHaveLength(1);
    const { params, opts } = t.intents[0];
    expect(params).toMatchObject({ amount: 30300, customer: "cus_1", payment_method: "pm_1", off_session: true, confirm: true, application_fee_amount: 60 });
    expect(params.metadata).toMatchObject({ autopay: "true", autopay_date: "2026-05-01", charge_ids: "c1", autopay_subtotal_cents: "30000", convenience_fee_cents: "300", organization_id: "org-1", member_id: "m1" });
    expect(opts).toEqual({ stripeAccount: "acct_1", idempotencyKey: "autopay:org-1:m1:2026-05-01" });
    expect(t.counts).toEqual({ autopayAttempted: 1, autopaySucceeded: 1, autopayAmount: 300 });
    expect(t.sent).toEqual([]);
  });

  it("a declined first run: the owner is told at once, with the retry, and it is stamped", async () => {
    const t = setup({}, { throws: true });
    await runAutopayPass(t.input, t.deps, t.counts);
    expect(t.sent).toEqual([expect.objectContaining({ kind: "failed_retry", to: "owner", runOn: "2026-05-01", amountCents: 30000, charges: ["c1"] })]);
    expect(t.stamped).toEqual(t.sent);
    expect(t.counts.autopaySucceeded).toBe(0);
  });

  it("an intent that comes back failed counts as a failure too", async () => {
    const t = setup({}, { status: "requires_payment_method" });
    await runAutopayPass(t.input, t.deps, t.counts);
    expect(t.sent.map((n) => n.kind)).toEqual(["failed_retry"]);
  });

  it("the retry, three days on, carries the retry key; its failure is the plan's failed_stop, not another failed_retry", async () => {
    const failed: AutopayAttempt = { ...prior, date: "2026-05-01", status: "failed", charges: ["c1"] };
    const told = { member: "m1", kind: "failed_retry" as const, runOn: "2026-05-01", amountCents: 30000, charges: ["c1"], sentOn: "2026-05-01" };
    const t = setup({ asOf: "2026-05-04", history: { attempts: [prior, failed], notices: [told] } }, { throws: true });
    await runAutopayPass(t.input, t.deps, t.counts);
    expect(t.intents[0].opts.idempotencyKey).toBe("autopay:org-1:m1:2026-05-01:retry");
    expect(t.sent).toEqual([]);
  });

  it("a notice is stamped only when the owner's copy went out", async () => {
    const t = setup({ asOf: "2026-04-21", history: { attempts: [{ ...prior, amountCents: 25000 }], notices: [] } });
    (t.deps.send as any).mockResolvedValueOnce(false);
    await runAutopayPass(t.input, t.deps, t.counts);
    expect((t.deps.send as any).mock.calls[0][0]).toMatchObject({ kind: "ten_day", runOn: "2026-05-01" });
    expect(t.stamped).toEqual([]);
    expect(t.intents).toEqual([]);
  });

  it("a 10-day notice that cannot be emailed is reported as blocked, not stamped", async () => {
    const t = setup({ asOf: "2026-04-21", history: { attempts: [{ ...prior, amountCents: 25000 }], notices: [] } });
    (t.deps.send as any).mockResolvedValueOnce(false);
    const blocked = vi.fn(async () => undefined);
    await runAutopayPass(t.input, { ...t.deps, blocked }, t.counts);
    expect(blocked).toHaveBeenCalledWith(expect.objectContaining({ kind: "ten_day" }));
  });

  it("without --autopay, or on a dry run, nothing is sent or charged", async () => {
    for (const over of [{ enabled: false }, { dryRun: true }]) {
      const t = setup(over, { throws: true });
      await runAutopayPass(t.input, t.deps, t.counts);
      expect(t.intents).toEqual([]);
      expect(t.deps.send).not.toHaveBeenCalled();
    }
  });

  it("charges nothing for the demo, without a connected account, without a key, or when it can't be priced", async () => {
    const cases: Array<[Partial<AutopayPassInput>, Partial<AutopayPassDeps>]> = [
      [{ org: { ...ORG, is_demo: true } }, {}],
      [{ org: { ...ORG, connect_charges_enabled: false } }, {}],
      [{}, { stripe: () => null }],
      [{}, { price: async () => null }],
    ];
    for (const [over, deps] of cases) {
      const t = setup(over);
      await runAutopayPass(t.input, { ...t.deps, ...deps }, t.counts);
      expect(t.intents).toEqual([]);
      expect(t.counts.autopayAttempted).toBe(0);
    }
  });

  it("a charge with a bank payment on its way is not charged again", async () => {
    const t = setup({ onTheirWay: new Set(["c1"]) });
    await runAutopayPass(t.input, t.deps, t.counts);
    expect(t.intents).toEqual([]);
  });

  it("more charges than one metadata value holds are split across keys", async () => {
    const charges = Array.from({ length: 30 }, (_, i) => ({ ...charge, id: `00000000-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`, amount: 10, amount_remaining: 10 }));
    const t = setup({ charges, history: { attempts: [{ ...prior, amountCents: 30000 }], notices: [] } });
    await runAutopayPass(t.input, t.deps, t.counts);
    const md = t.intents[0].params.metadata;
    const keys = Object.keys(md).filter((k) => k.startsWith("charge_ids"));
    expect(keys).toEqual(["charge_ids", "charge_ids_2", "charge_ids_3"]);
    for (const k of keys) expect(md[k].length).toBeLessThanOrEqual(500);
    expect(keys.flatMap((k) => md[k].split(","))).toHaveLength(30);
  });

  it("--autopay-member narrows it to one member", async () => {
    const t = setup({ onlyMember: "m2" });
    await runAutopayPass(t.input, t.deps, t.counts);
    expect(t.intents).toEqual([]);
  });
});

describe("noticeCopy", () => {
  const n = (kind: any, runOn = "2026-05-01") => ({ kind, member: "m1", method: "pm-row", runOn, amountCents: 40300, charges: ["c1"], to: "owner" as const });
  const copy = (kind: any, ctx = {}) => noticeCopy(n(kind), "Dana", "visa ending 4242", null, "Oak Court", 3, ctx);

  it("subjects and buttons are the spec's", () => {
    expect(copy("ten_day", { today: "2026-04-21", lastCents: 38300 })).toMatchObject({ subject: "Autopay will charge $403.00 on May 1", button: "See Autopay" });
    expect(copy("ten_day", { today: "2026-04-21", lastCents: 38300 }).lead).toContain("went up $20.00");
    expect(copy("three_day", { today: "2026-04-28" }).subject).toBe("Autopay charges $403.00 in 3 days");
    expect(copy("three_day", { today: "2026-04-30" }).subject).toBe("Autopay charges $403.00 on May 1");
    expect(copy("over_ceiling", { ceiling: 500 })).toMatchObject({ subject: "Autopay did not charge $403.00: over your $500.00 limit", button: "Pay Now" });
  });

  it("the first-failure notice names the amount and the retry day", () => {
    const { subject, lead } = noticeCopy({ kind: "failed_retry", member: "m1", method: "pm-row", runOn: "2026-05-01", amountCents: 30000, charges: ["c1"], to: "owner" }, "Dana Reyes", "bank account ending 6789", null, "Oak Court");
    expect(subject).toBe("Autopay could not charge $300.00");
    expect(lead).toContain("May 4.");
  });
});
