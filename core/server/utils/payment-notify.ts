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

// ---------------------------------------------------------------------------
// A bank payment that failed or came back, and disputes (spec-payments-exact §3)
// ---------------------------------------------------------------------------

type Client = { request: (op: any) => Promise<any> };
const userIdOf = (u: unknown): string | null =>
  typeof u === "string" ? u : u && typeof u === "object" && (u as { id?: unknown }).id ? String((u as { id: unknown }).id) : null;

/**
 * Who hears about a payment problem: `treasurer` is the current-term
 * treasurer, `board` every current-term board seat. With nobody in the seat,
 * the community's admins and property managers (adminUserIds), so the notice
 * always reaches someone who can act.
 */
export async function paymentStaffUserIds(directus: Client, orgId: string, who: "treasurer" | "board"): Promise<string[]> {
  const today = new Date().toISOString().slice(0, 10);
  const seats = (await directus.request(
    (readItems as any)("hoa_board_members", {
      filter: {
        _and: [
          { hoa_member: { organization: { _eq: orgId }, status: { _eq: "active" } } },
          { status: { _eq: "published" } },
          ...(who === "treasurer" ? [{ title: { _eq: "treasurer" } }] : []),
          { _or: [{ term_start: { _lte: today } }, { term_start: { _null: true } }] },
          { _or: [{ term_end: { _gte: today } }, { term_end: { _null: true } }] },
        ],
      },
      fields: ["title", { hoa_member: ["user"] }],
      limit: -1,
    }),
  )) as Array<{ hoa_member?: { user?: unknown } | null }>;
  const ids = [...new Set((seats ?? []).map((s) => userIdOf(s.hoa_member?.user)).filter((x): x is string => !!x))];
  if (ids.length) return ids;
  const { adminUserIds } = await import("./notification-events");
  return adminUserIds(orgId);
}

export function paymentReturnedMessage(input: {
  amount: number;
  currency?: string | null;
  label?: string | null;
  /** Booked and then returned by the bank, rather than failing while it cleared. */
  afterSuccess?: boolean;
  /** The returned-payment fee posted on the account, in dollars; 0 when the community charges none. */
  feeAmount?: number;
}): string {
  const what = String(input.label ?? "").trim();
  const forWhat = what && what.length <= 80 ? ` for ${what}` : "";
  const lead = input.afterSuccess
    ? `Your bank returned your payment of ${usd(input.amount, input.currency)}${forWhat}. The charge is open again.`
    : `Your bank payment of ${usd(input.amount, input.currency)}${forWhat} didn't go through. The charge is still open.`;
  const fee = input.feeAmount && input.feeAmount > 0 ? ` A ${usd(input.feeAmount, input.currency)} returned-payment fee was added to your account.` : "";
  return `${lead}${fee} You can pay again from Payments.`;
}

/**
 * The owner (and their representative, when one paid) and the treasurer are
 * told a payment failed after it was on its way, or came back after it
 * landed. Best-effort, like the receipt: the webhook's status write is the
 * exactly-once guard.
 */
export async function notifyPaymentReturned(
  directus: Client,
  input: {
    organizationId: string | null;
    memberId: string | null;
    paidByMemberId?: string;
    amount: number;
    currency?: string | null;
    label?: string | null;
    afterSuccess?: boolean;
    feeAmount?: number;
    testMode?: boolean;
  },
): Promise<boolean> {
  if (!input.organizationId) return false;
  try {
    const memberIds = [input.memberId, input.paidByMemberId].filter((x): x is string => !!x);
    const members = memberIds.length
      ? ((await directus.request(
          (readItems as any)("hoa_members", {
            filter: { id: { _in: memberIds }, organization: { _eq: input.organizationId } },
            fields: ["id", "user", "first_name", "last_name"],
            limit: 2,
          }),
        )) as MemberRow[])
      : [];
    const owner = members.find((m) => m.id === input.memberId);
    const ownerName = [owner?.first_name, owner?.last_name].filter(Boolean).join(" ").trim() || "An owner";
    const test = input.testMode ? `${TEST_MODE_NOTICE} ` : "";
    const subject = `${input.afterSuccess ? "Payment returned" : "Payment didn't go through"}${input.testMode ? " (test mode)" : ""}`;
    const origin = (useRuntimeConfig().public.appUrl as string) || null;
    const ownerUsers = [...new Set(members.map((m) => userIdOf(m.user)).filter((x): x is string => !!x))];
    if (ownerUsers.length) {
      await notifyUsers({
        organizationId: input.organizationId,
        recipientUserIds: ownerUsers,
        category: "payment",
        subject,
        message: `${test}${paymentReturnedMessage(input)}`,
        path: "/payments",
        origin,
      });
    }
    const staff = (await paymentStaffUserIds(directus, input.organizationId, "treasurer")).filter((u) => !ownerUsers.includes(u));
    if (staff.length) {
      const what = String(input.label ?? "").trim();
      const fee = input.feeAmount && input.feeAmount > 0 ? ` A ${usd(input.feeAmount, input.currency)} returned-payment fee was posted; you can waive it.` : "";
      await notifyUsers({
        organizationId: input.organizationId,
        recipientUserIds: staff,
        category: "payment",
        subject,
        message: `${test}${ownerName}'s bank payment of ${usd(input.amount, input.currency)}${what && what.length <= 80 ? ` for ${what}` : ""} ${input.afterSuccess ? "was returned. It is taken back off their charges" : "failed. Nothing was booked"}.${fee}`,
        path: "/admin/payments",
        origin,
      });
    }
    return ownerUsers.length + staff.length > 0;
  } catch (e) {
    console.warn("[payments] returned-payment notification failed:", (e as Error).message);
    return false;
  }
}

/** The board hears when an owner disputes a payment, and how it ended. Best-effort. */
export async function notifyPaymentDisputed(
  directus: Client,
  input: {
    organizationId: string | null;
    memberId: string | null;
    amount: number;
    currency?: string | null;
    stage: "open" | "won" | "lost";
    testMode?: boolean;
  },
): Promise<boolean> {
  if (!input.organizationId) return false;
  try {
    const [member] = input.memberId
      ? ((await directus.request(
          (readItems as any)("hoa_members", {
            filter: { id: { _eq: input.memberId }, organization: { _eq: input.organizationId } },
            fields: ["first_name", "last_name"],
            limit: 1,
          }),
        )) as MemberRow[])
      : [];
    const who = [member?.first_name, member?.last_name].filter(Boolean).join(" ").trim() || "An owner";
    const amount = usd(input.amount, input.currency);
    const message =
      input.stage === "open"
        ? `${who} disputed a payment of ${amount} with their bank. Stripe holds the money until the dispute ends; the books don't change unless it's lost.`
        : input.stage === "won"
          ? `The dispute over ${who}'s payment of ${amount} ended in the association's favor. Nothing changes in the books.`
          : `The dispute over ${who}'s payment of ${amount} was lost. The payment is taken back off their charges.`;
    const board = await paymentStaffUserIds(directus, input.organizationId, "board");
    if (!board.length) return false;
    await notifyUsers({
      organizationId: input.organizationId,
      recipientUserIds: board,
      category: "payment",
      subject: `${input.stage === "open" ? "Payment disputed" : input.stage === "won" ? "Dispute won" : "Dispute lost"}${input.testMode ? " (test mode)" : ""}`,
      message: `${input.testMode ? `${TEST_MODE_NOTICE} ` : ""}${message}`,
      path: "/admin/payments",
      origin: (useRuntimeConfig().public.appUrl as string) || null,
    });
    return true;
  } catch (e) {
    console.warn("[payments] dispute notification failed:", (e as Error).message);
    return false;
  }
}
