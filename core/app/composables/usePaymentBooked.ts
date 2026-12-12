/**
 * Waits for the webhook to book a payment Stripe has confirmed (2.6): asks
 * `GET /api/org/money/booked` on a short back-off and resolves with the
 * transaction id once the payment and its split are written, or null when it
 * has not booked within about half a minute (the page then reads once anyway).
 */
const WAITS_MS = [800, 1200, 2000, 3000, 5000, 8000, 10000];

export async function waitForBooking(orgId: string, intent: string, opts: { waits?: number[]; signal?: { cancelled: boolean } } = {}): Promise<string | null> {
  for (const ms of opts.waits ?? WAITS_MS) {
    await new Promise((r) => setTimeout(r, ms));
    if (opts.signal?.cancelled) return null;
    try {
      const res = await $fetch<{ transactionId: string | null }>("/api/org/money/booked", { query: { orgId, intent } });
      if (res?.transactionId) return res.transactionId;
    } catch {
      // A blip: ask again at the next step.
    }
  }
  return null;
}

/** The receipt PDF of a booked payment (spec §5.3). */
export const receiptUrl = (orgId: string, transactionId: string) =>
  `/api/org/money/receipts/${encodeURIComponent(transactionId)}.pdf?orgId=${encodeURIComponent(orgId)}`;
