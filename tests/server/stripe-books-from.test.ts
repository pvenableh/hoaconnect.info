/**
 * Rule 28's starting point (docs/spec-payout-clarity.md §3.5): with
 * `stripe_books_from` set, `readStripeForBooks` reads Stripe's movements from
 * before it, page by page, and hands them to the rule; without it, none are
 * read. Stripe is a hand-made fake.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);

const { readStripeBefore, readStripeForBooks } = await import("#core/server/utils/route-payouts");

const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const FROM = "2026-12-16T12:00:00.000Z";

function fakeStripe(history: Array<{ id: string; created: number; net: number }>, balance = 0) {
  const calls: any[] = [];
  const stripe = {
    balance: { retrieve: async () => ({ available: [{ currency: "usd", amount: balance }], pending: [] }) },
    balanceTransactions: {
      list: async (params: any, opts: any) => {
        calls.push({ params, opts });
        const newestFirst = history.filter((b) => b.created < params.created.lt).sort((a, b) => b.created - a.created);
        const start = params.starting_after ? newestFirst.findIndex((b) => b.id === params.starting_after) + 1 : 0;
        const data = newestFirst.slice(start, start + params.limit).map((b) => ({ ...b, currency: "usd" }));
        return { data, has_more: start + params.limit < newestFirst.length };
      },
    },
  };
  return { stripe: stripe as any, calls };
}

describe("readStripeBefore (§3.5)", () => {
  it("reads every page before the stamp on the community's account", async () => {
    const history = Array.from({ length: 250 }, (_, i) => ({ id: `txn_${i}`, created: at("2026-12-11T00:00:00Z") + i * 60, net: 100 }));
    history.push({ id: "txn_after", created: at("2026-12-17T00:00:00Z"), net: 99999 });
    const { stripe, calls } = fakeStripe(history);
    expect(await readStripeBefore(stripe, "acct_1", FROM)).toEqual({ from: FROM, count: 250, cents: 25000 });
    expect(calls).toHaveLength(3);
    expect(calls[0]).toMatchObject({ params: { created: { lt: at(FROM) }, limit: 100 }, opts: { stripeAccount: "acct_1" } });
    // Newest first: page one ends at txn_150, so page two starts after it.
    expect(calls[0].params.starting_after).toBeUndefined();
    expect(calls[1].params.starting_after).toBe("txn_150");
  });

  it("gives up past twenty pages", async () => {
    const history = Array.from({ length: 2001 }, (_, i) => ({ id: `txn_${i}`, created: at("2026-12-01T00:00:00Z") + i, net: 1 }));
    expect(await readStripeBefore(fakeStripe(history).stripe, "acct_1", FROM)).toBeNull();
  });
});

describe("readStripeForBooks with and without the stamp", () => {
  const history = [
    { id: "txn_old", created: at("2026-12-12T20:15:00Z"), net: 417731 },
    { id: "txn_new", created: at("2026-12-17T17:27:00Z"), net: 500 },
  ];

  it("hands the pre-reset movements to rule 28", async () => {
    const { stripe } = fakeStripe(history, 418231);
    const r = await readStripeForBooks(stripe, { stripe_connect_account_id: "acct_1", stripe_books_from: FROM }, [], []);
    expect(r).toMatchObject({ balanceCents: 418231, before: { from: FROM, count: 1, cents: 417731 } });
  });

  it("reads no history when the community has no stamp", async () => {
    const { stripe, calls } = fakeStripe(history, 418231);
    const r = await readStripeForBooks(stripe, { stripe_connect_account_id: "acct_1" }, [], []);
    expect(r).toMatchObject({ balanceCents: 418231, before: null });
    expect(calls).toHaveLength(0);
  });

  it("is not checked when the history is too long to read", async () => {
    const long = Array.from({ length: 2001 }, (_, i) => ({ id: `txn_${i}`, created: at("2026-12-01T00:00:00Z") + i, net: 1 }));
    const r = await readStripeForBooks(fakeStripe(long).stripe, { stripe_connect_account_id: "acct_1", stripe_books_from: FROM }, [], []);
    expect(r).toEqual({ failed: "too much Stripe history from before these books started to read" });
  });
});
