/**
 * "Payment received" (Earnest parity round 3, Phase 5b): the receipt a member
 * sees in their bell, and as a push, the moment a payment lands — online (the
 * Stripe webhook, autopay included) or recorded by an admin (an offline check).
 * Bell and push only: Stripe already emails its own receipt for online payments.
 *
 * Best-effort and silent about its own failure, like `recordPaymentInLedger`:
 * the payment is already booked, and a webhook that threw here would be one
 * Stripe retries for a step that is not the payment. A member with no app
 * account has nobody to tell.
 *
 * Callers are already exactly-once (the webhook's PaymentIntent guard; the
 * manual route's `paid` check), so this needs no key of its own.
 */
import { readItems } from "@directus/sdk";
import { notifyUsers } from "./notify";
import { TEST_MODE_NOTICE } from "#core/shared/billing/stripe-mode";

const usd = (amount: number, currency: string | null | undefined) => {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: (currency || "usd").toUpperCase() }).format(amount);
  } catch {
    return `$${amount.toFixed(2)}`;
  }
};

export function paymentReceivedMessage(
  amount: number,
  currency: string | null | undefined,
  label: string | null | undefined,
  /** The processing fee inside `amount`, in cents: the receipt names it as its own line. */
  feeCents = 0,
): string {
  const what = String(label ?? "").trim();
  const fee = feeCents > 0 ? ` That includes a ${usd(feeCents / 100, currency)} processing fee.` : "";
  return `We received your payment of ${usd(amount, currency)}${what && what.length <= 80 ? ` for ${what}` : ""}.${fee} Thank you.`;
}

type MemberRow = { id?: string; first_name?: string | null; last_name?: string | null; user?: string | { id?: string } | null };

export async function notifyPaymentReceived(
  directus: { request: (op: any) => Promise<any> },
  input: {
    organizationId: string | null;
    /** The `hoa_members` row that paid. */
    memberId: string | null;
    /** The owner's representative who paid it for them, when one did: both are told. */
    paidByMemberId?: string;
    amount: number;
    currency?: string | null;
    /** What it was for ("November dues"). */
    label?: string | null;
    /** The owner's processing fee inside `amount`, in cents. */
    feeCents?: number;
    /** A Stripe test-mode payment (spec-payments-exact §7): the receipt says no real money moved. */
    testMode?: boolean;
  }
): Promise<boolean> {
  if (!input.organizationId || !input.memberId || !(input.amount > 0)) return false;
  try {
    const rows = (await directus.request(
      // Untyped: `directus` is whatever client the caller holds (the webhook's typed one, a test's fake).
      (readItems as any)("hoa_members", {
        filter: { id: input.paidByMemberId ? { _in: [input.memberId, input.paidByMemberId] } : { _eq: input.memberId }, organization: { _eq: input.organizationId } },
        fields: input.paidByMemberId ? ["id", "user", "first_name", "last_name"] : ["user"],
        limit: 2,
      })
    )) as MemberRow[];
    const userOf = (m?: MemberRow) => (typeof m?.user === "string" ? m.user : m?.user?.id ? String(m.user.id) : null);
    const payer = input.paidByMemberId ? rows?.find((r) => r.id === input.paidByMemberId) : rows?.[0];
    const owner = input.paidByMemberId ? rows?.find((r) => r.id === input.memberId) : undefined;
    const received = `${input.testMode ? `${TEST_MODE_NOTICE} ` : ""}${paymentReceivedMessage(input.amount, input.currency, input.label, input.feeCents)}`;
    const name = [payer?.first_name, payer?.last_name].filter(Boolean).join(" ").trim() || "Your representative";
    const told = [
      { user: userOf(payer), message: received },
      { user: userOf(owner), message: `${name} made a payment for you. ${received.replace("your payment", "the payment").replace(" Thank you.", "")}` },
    ].filter((t): t is { user: string; message: string } => !!t.user);
    for (const { user, message } of told) {
      await notifyUsers({
        organizationId: input.organizationId,
        recipientUserIds: [user],
        category: "payment",
        subject: input.testMode ? "Payment received (test mode)" : "Payment received",
        message,
        path: "/payments",
        origin: (useRuntimeConfig().public.appUrl as string) || null,
      });
    }
    return told.length > 0;
  } catch (e) {
    console.warn("[payments] receipt notification failed:", (e as Error).message);
    return false;
  }
}
