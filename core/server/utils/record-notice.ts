/**
 * A recorded payment and the "I've sent it" notice it answers
 * (docs/spec-payment-options.md §5, W.4). Both record routes use it:
 * `payments/record.post.ts` and a bank row's `record-payment.post.ts`.
 *
 * - `noticeId` given: it must be this community's (404) and this household's
 *   (400, checked before anything is booked). After booking it becomes
 *   `matched` with the transaction. One already matched, withdrawn or
 *   dismissed does not undo the payment: the answer says `noticeMatched: false`.
 * - No `noticeId`: exactly one open notice of the household that
 *   `noticeMatches` the payment is matched by the server; none or several,
 *   nothing is.
 *
 * With the payment-options flag off nothing is read or written: the notices
 * collection is not there yet, and naming it would be a 403.
 */
import { updateItem } from "@directus/sdk";
import { noticeMatches } from "#core/shared/payments/notices";
import { paymentOptionsOn } from "#core/server/utils/payment-options";

const NOTICE_READ_FIELDS = ["id", "member", "status", "transaction", "amount", "sent_on"];
const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "object" ? String((v as { id?: unknown }).id ?? "") || null : String(v));

/** The notice's reads, for the caller's own batch. Empty with the flag off. */
export function noticeReadSpecs(orgId: string, input: { memberId: string; noticeId?: unknown }): Record<string, any> {
  if (!paymentOptionsOn() || !input.memberId) return {};
  const org = { organization: { _eq: orgId } };
  const id = typeof input.noticeId === "string" ? input.noticeId.trim() : "";
  return id
    ? { noticePicked: { collection: "payment_notices", fields: NOTICE_READ_FIELDS, filter: { ...org, id: { _eq: id } }, limit: 1 } }
    : { noticesOpen: { collection: "payment_notices", fields: NOTICE_READ_FIELDS, filter: { ...org, member: { _eq: input.memberId }, status: { _eq: "open" } }, limit: 50 } };
}

/** A `noticeId` that is not a string, not this community's or not this household's is refused before booking. */
export function checkPickedNotice(read: Record<string, any[]>, input: { memberId: string; noticeId?: unknown }): void {
  if (input.noticeId == null || input.noticeId === "") return;
  if (typeof input.noticeId !== "string") throw createError({ statusCode: 400, statusMessage: "noticeId must be text", data: { reason: "bad_notice" } });
  if (!paymentOptionsOn()) return;
  const n = read.noticePicked?.[0];
  if (!n) throw createError({ statusCode: 404, statusMessage: "No such notice in this community.", data: { reason: "notice_not_found" } });
  if (idOf(n.member) !== input.memberId) {
    throw createError({ statusCode: 400, statusMessage: "That notice is from another household.", data: { reason: "notice_other_member" } });
  }
}

/**
 * After booking: match the picked notice, or the one open notice the payment
 * fits. Never throws for the notice's state: the payment stands either way.
 */
export async function settleNotice(
  read: Record<string, any[]>,
  input: { memberId: string; noticeId?: unknown; transactionId: string | null; cents: number; day: string; userId: string | null },
): Promise<{ noticeId: string | null; noticeMatched: boolean }> {
  if (!paymentOptionsOn() || !input.transactionId) return { noticeId: null, noticeMatched: false };
  const picked = typeof input.noticeId === "string" && input.noticeId ? read.noticePicked?.[0] : null;
  let target: any = picked;
  if (!picked && !input.noticeId) {
    const fits = (read.noticesOpen ?? []).filter((n) =>
      noticeMatches({ member: idOf(n.member), cents: Math.round(Number(n.amount) * 100), sent_on: String(n.sent_on).slice(0, 10) }, { memberId: input.memberId, cents: input.cents, day: input.day }),
    );
    target = fits.length === 1 ? fits[0] : null;
  }
  if (!target) return { noticeId: null, noticeMatched: false };
  const id = String(target.id);
  // A replay: this payment already matched it.
  if (target.status === "matched" && idOf(target.transaction) === input.transactionId) return { noticeId: id, noticeMatched: true };
  if ((target.status ?? "open") !== "open") return { noticeId: id, noticeMatched: false };
  try {
    await getTypedDirectus().request(
      updateItem("payment_notices" as never, id as never, {
        status: "matched", transaction: input.transactionId, settled_by: input.userId, settled_at: new Date().toISOString(),
      } as never),
    );
    return { noticeId: id, noticeMatched: true };
  } catch (e) {
    console.error("[record-notice] matching the notice failed:", e);
    return { noticeId: id, noticeMatched: false };
  }
}

/** Cents of an amount the booking already accepted. */
export const bookedCents = (amount: unknown): number => Math.round(Number(String(amount ?? "").replace(/,/g, "").trim()) * 100);
