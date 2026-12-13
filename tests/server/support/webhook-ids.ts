/**
 * Event ids for the webhook suites (docs/spec-pay-link.md §7.3). Under the
 * event ledger a second delivery of the same event id never reaches a handler,
 * so every "replayed" assertion runs twice:
 *
 *   - "same event id": Stripe redelivering one event. The ledger answers
 *     `{ received: true, duplicate: true }` and nothing else is written.
 *   - "new event id": a different event about the same object (a dashboard
 *     resend, `charge.succeeded` beside `payment_intent.succeeded`). The
 *     handlers' own guards keep the money booked once.
 *
 * `stampEventId` is applied where the suite's `readRawBody` hands the bytes to
 * the (mocked) `constructEvent`: in "new event id" mode each delivery gets an
 * id of its own.
 */
import { expect } from "vitest";

export type IdMode = "same event id" | "new event id";
export const ID_MODES: IdMode[] = ["same event id", "new event id"];

/** The ledger's unique key, for every suite's MemoryDirectus. */
export const LEDGER_UNIQUE = { stripe_webhook_events: ["stripe_event_id"] } as const;

let seq = 0;

/** The body with its event id rewritten: to `eventId` when given, else per mode. */
export function stampEventId(raw: string, mode: IdMode, eventId?: string): string {
  if (!eventId && mode === "same event id") return raw;
  const ev = JSON.parse(raw);
  ev.id = eventId ?? `${ev.id ?? "evt"}_d${++seq}`;
  return JSON.stringify(ev);
}

/**
 * Run one delivery and, when the ledger answered it as a duplicate, assert
 * the handler made no Directus write or Stripe call: only the ledger was
 * touched.
 */
export async function deliverChecked<T>(
  run: () => Promise<T>,
  watch: { ops: () => any[]; stripeCalls?: () => number },
): Promise<T> {
  const before = watch.ops().length;
  const calls = watch.stripeCalls?.() ?? 0;
  const res = await run();
  if ((res as { duplicate?: boolean } | null)?.duplicate) {
    const touched = watch.ops().slice(before).filter((o) => o.collection !== "stripe_webhook_events");
    expect(touched).toEqual([]);
    if (watch.stripeCalls) expect(watch.stripeCalls()).toBe(calls);
  }
  return res;
}
