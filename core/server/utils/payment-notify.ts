/**
 * The owner's payment notices (docs/spec-payments-owner.md §6): new bill,
 * payment received, bank payment on its way, payment failed, bank to verify.
 * Each is a bell, a push and a branded email through `notifyUsers`, gated by
 * the member's switch for that notice. The billing worker sends its own (it has
 * no Nuxt): scripts/lib/owner-notices.ts.
 *
 * Best-effort and silent about its own failure, like `recordPaymentInLedger`:
 * the payment is already booked, and a webhook that threw here would be one
 * Stripe retries for a step that is not the payment. A member with no app
 * account has nobody to tell.
 *
 * Callers are already exactly-once (the webhook's PaymentIntent guard; the
 * manual route's `paid` check), so this needs no key of its own.
 */
import { readItems, updateItem } from "@directus/sdk";
import { notifyUsers } from "./notify";
import { payLinkHrefs } from "./pay-links";
import { TEST_MODE_NOTICE } from "#core/shared/billing/stripe-mode";
import { chargePostedNotices, postedNoticeDue, receiptBillLines, type PaidLine, type PostedCharge } from "#core/shared/billing/posted-notices";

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

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const paragraphs = (...lines: Array<string | null | undefined>) =>
  lines.filter((l): l is string => !!l).map((l) => `<p style="margin:0 0 8px">${esc(l)}</p>`).join("");
const appUrl = () => (useRuntimeConfig().public.appUrl as string) || "";
/** Test mode: the subject says so, and the body says first that no money moved (spec §6.4). */
const testSubject = (subject: string, testMode?: boolean) => (testMode ? `${subject} (test mode)` : subject);

const CHARGE_FIELDS = ["id", "member", "unit", "title", "request_type", "amount", "amount_remaining", "due_date", "fund", "status", "source", "source_id", "metadata"];

async function fundNamesOf(directus: Client, orgId: string): Promise<Record<string, string>> {
  const rows = (await directus.request((readItems as any)("finance_funds", { filter: { organization: { _eq: orgId } }, fields: ["id", "name"], limit: -1 }))) as Array<{ id: string; name?: string | null }>;
  return Object.fromEntries((rows ?? []).map((f) => [f.id, f.name ?? ""]));
}

/** What the payment covered, one line per bill; null when it cannot be read (the receipt then says the label). */
async function receiptLines(directus: Client, orgId: string, lines: PaidLine[] | null | undefined): Promise<string[] | null> {
  const ids = [...new Set((lines ?? []).map((l) => l.chargeId).filter((x): x is string => !!x))];
  if (!ids.length) return null;
  try {
    const [charges, funds] = await Promise.all([
      directus.request((readItems as any)("payment_requests", { filter: { id: { _in: ids }, organization: { _eq: orgId } }, fields: CHARGE_FIELDS, limit: -1 })) as Promise<PostedCharge[]>,
      fundNamesOf(directus, orgId),
    ]);
    const out = receiptBillLines(lines!, charges ?? [], funds);
    return out.length ? out : null;
  } catch (e) {
    console.warn("[payments] receipt lines unreadable:", (e as Error).message);
    return null;
  }
}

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
    /** How the payment was booked: the receipt lists each bill on its own line. */
    lines?: PaidLine[] | null;
    /** The `payment_transactions` row, for the receipt PDF's link. */
    transactionId?: string | null;
    /** Bell and push only: a pay link's payment emails its own receipt (pay-link-receipt.ts, D-116). */
    skipEmail?: boolean;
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
    const test = input.testMode ? TEST_MODE_NOTICE : null;
    const bills = await receiptLines(directus, input.organizationId, input.lines);
    const feeCents = input.feeCents ?? 0;
    const fee = bills && feeCents > 0 ? `Processing fee: ${usd(feeCents / 100, input.currency)}` : null;
    const headline = bills ? `We received your payment of ${usd(input.amount, input.currency)}.` : paymentReceivedMessage(input.amount, input.currency, input.label, feeCents);
    const name = [payer?.first_name, payer?.last_name].filter(Boolean).join(" ").trim() || "Your representative";
    const told = [
      { user: userOf(payer), lead: headline },
      { user: userOf(owner), lead: `${name} made a payment for you. ${headline.replace("your payment", "the payment").replace(" Thank you.", "")}` },
    ].filter((t): t is { user: string; lead: string } => !!t.user);
    const subject = testSubject(`Payment received: ${usd(input.amount, input.currency)}`, input.testMode);
    const receipt = input.transactionId && appUrl()
      ? `${appUrl()}/money-docs/receipt/${input.transactionId}?org=${input.organizationId}` // sign-in first when signed out (2.6)
      : undefined;
    for (const { user, lead } of told) {
      await notifyUsers({
        organizationId: input.organizationId,
        recipientUserIds: [user],
        category: "payment",
        notice: "payment_received",
        subject,
        message: [test, lead, ...(bills ?? []), fee].filter(Boolean).join("\n"),
        path: "/payments",
        origin: appUrl() || null,
        ...(input.skipEmail
          ? {}
          : {
              email: {
                bodyHtml: paragraphs(test, lead, ...(bills ?? []), fee, receipt ? "View your receipt below." : null),
                cta: receipt ? { label: "View Receipt", path: "/payments", href: receipt } : { label: "See Payments", path: "/payments" },
              },
            }),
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
  /** Stripe's decline, failure or dispute code, said in plain words. */
  reason?: string | null;
  /** What the charges still owe after this, in dollars. */
  stillOwed?: number | null;
}): string {
  const what = String(input.label ?? "").trim();
  const forWhat = what && what.length <= 80 ? ` for ${what}` : "";
  const lead = input.afterSuccess
    ? `Your payment of ${usd(input.amount, input.currency)}${forWhat} was returned.`
    : `Your payment of ${usd(input.amount, input.currency)}${forWhat} did not go through.`;
  const why = declineWords(input.reason);
  const owed = input.stillOwed && input.stillOwed > 0
    ? `${usd(input.stillOwed, input.currency)} is still owed.`
    : input.afterSuccess ? "The charge is open again." : "The charge is still open.";
  const fee = input.feeAmount && input.feeAmount > 0 ? ` A ${usd(input.feeAmount, input.currency)} returned-payment fee was added to your account.` : "";
  return `${lead}${why ? ` ${why}` : ""} ${owed}${fee} You can pay again from Payments.`;
}

/** Stripe's code for why a payment failed, as the owner reads it; null when there is none. */
export function declineWords(code: string | null | undefined): string | null {
  switch (String(code ?? "")) {
    case "":
      return null;
    case "insufficient_funds":
      return "Your bank returned it: insufficient funds.";
    case "account_closed":
      return "Your bank returned it: the account is closed.";
    case "no_account":
    case "incorrect_account_details":
    case "invalid_account_number":
      return "Your bank could not find that account.";
    case "debit_not_authorized":
    case "customer_initiated":
      return "Your bank says the payment was not authorized.";
    case "expired_card":
      return "Your card has expired.";
    case "card_declined":
    case "generic_decline":
      return "Your card was declined.";
    default:
      return "Your bank did not accept it.";
  }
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
    reason?: string | null;
    /** The charges the payment named: what they still owe is said. */
    chargeIds?: string[];
  },
): Promise<boolean> {
  if (!input.organizationId) return false;
  try {
    let stillOwed: number | null = null;
    if (input.chargeIds?.length) {
      try {
        const open = (await directus.request(
          (readItems as any)("payment_requests", {
            filter: { id: { _in: input.chargeIds }, organization: { _eq: input.organizationId }, status: { _in: ["active", "overdue", "partially_paid"] } },
            fields: ["amount_remaining"],
            limit: -1,
          }),
        )) as Array<{ amount_remaining?: number | string | null }>;
        stillOwed = Math.round((open ?? []).reduce((s, c) => s + Number(c.amount_remaining ?? 0), 0) * 100) / 100;
      } catch (e) {
        console.warn("[payments] what is still owed could not be read:", (e as Error).message);
      }
    }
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
      // The billed owner's email pays from their link; a representative keeps `/payments` (D-101).
      const payUrl = (await payLinkHrefs(input.organizationId, input.memberId ? [input.memberId] : [])).get(input.memberId ?? "");
      const ownerUser = userIdOf(owner?.user);
      const sends = payUrl && ownerUser
        ? [{ users: [ownerUser], href: payUrl }, { users: ownerUsers.filter((u) => u !== ownerUser), href: undefined }]
        : [{ users: ownerUsers, href: undefined }];
      for (const { users, href } of sends) {
        if (!users.length) continue;
        await notifyUsers({
          organizationId: input.organizationId,
          recipientUserIds: users,
          category: "payment",
          notice: "payment_failed",
          essential: true,
          subject: testSubject(`Your ${usd(input.amount, input.currency)} payment did not go through`, input.testMode),
          message: `${test}${paymentReturnedMessage({ ...input, stillOwed })}`,
          // No amount on a lock screen (spec §6.1).
          pushText: { title: "A payment did not go through", body: "Open Payments to see it." },
          path: "/payments",
          origin,
          email: {
            emailType: "alert",
            bodyHtml: paragraphs(input.testMode ? TEST_MODE_NOTICE : null, paymentReturnedMessage({ ...input, stillOwed })),
            cta: { label: "Pay Again", path: "/payments", ...(href ? { href } : {}) },
          },
        });
      }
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

// ---------------------------------------------------------------------------
// On its way, and a bank to verify (spec-payments-owner §3.6, §6)
// ---------------------------------------------------------------------------

/** The members' app accounts, inside the community. */
async function usersOfMembers(directus: Client, orgId: string, memberIds: Array<string | null | undefined>): Promise<string[]> {
  const ids = memberIds.filter((x): x is string => !!x);
  if (!ids.length) return [];
  const rows = (await directus.request(
    (readItems as any)("hoa_members", { filter: { id: { _in: ids }, organization: { _eq: orgId } }, fields: ["id", "user"], limit: ids.length }),
  )) as MemberRow[];
  return [...new Set((rows ?? []).map((m) => userIdOf(m.user)).filter((x): x is string => !!x))];
}

/** A bank payment went out and is clearing. Best-effort; the pending row's write is the once-per-event guard. */
export async function notifyPaymentOnItsWay(
  directus: Client,
  input: { organizationId: string | null; memberId: string | null; paidByMemberId?: string; amount: number; currency?: string | null; testMode?: boolean },
): Promise<boolean> {
  if (!input.organizationId || !(input.amount > 0)) return false;
  try {
    const users = await usersOfMembers(directus, input.organizationId, [input.memberId, input.paidByMemberId]);
    if (!users.length) return false;
    const message = "It usually takes 3–5 business days. Your balance updates when it clears.";
    const test = input.testMode ? TEST_MODE_NOTICE : null;
    await notifyUsers({
      organizationId: input.organizationId,
      recipientUserIds: users,
      category: "payment",
      notice: "payment_on_its_way",
      subject: testSubject(`Your ${usd(input.amount, input.currency)} bank payment is on its way`, input.testMode),
      message: [test, message].filter(Boolean).join(" "),
      path: "/payments",
      origin: appUrl() || null,
      email: { bodyHtml: paragraphs(test, message), cta: { label: "See Payments", path: "/payments" } },
    });
    return true;
  } catch (e) {
    console.warn("[payments] on-its-way notification failed:", (e as Error).message);
    return false;
  }
}

/** Microdeposits are on the way: the link that finishes adding the bank. Always sent. */
export async function notifyVerifyBank(
  directus: Client,
  input: { organizationId: string | null; memberId: string | null; url: string | null | undefined; testMode?: boolean },
): Promise<boolean> {
  if (!input.organizationId || !input.url) return false;
  try {
    const users = await usersOfMembers(directus, input.organizationId, [input.memberId]);
    if (!users.length) return false;
    const message = "Check your bank in 1–2 business days for a small deposit from Stripe, then finish adding your account.";
    const test = input.testMode ? TEST_MODE_NOTICE : null;
    await notifyUsers({
      organizationId: input.organizationId,
      recipientUserIds: users,
      category: "payment",
      notice: "payment_verify_bank",
      essential: true,
      subject: testSubject("Finish adding your bank account", input.testMode),
      message: [test, message].filter(Boolean).join(" "),
      path: "/payments",
      origin: appUrl() || null,
      email: { bodyHtml: paragraphs(test, message), cta: { label: "Verify Account", path: "/payments", href: input.url } },
    });
    return true;
  } catch (e) {
    console.warn("[payments] verify-bank notification failed:", (e as Error).message);
    return false;
  }
}

// ---------------------------------------------------------------------------
// New bills (spec-payments-owner §6.3)
// ---------------------------------------------------------------------------

/**
 * Tell the owners of charges just posted by a route (a manual charge, a
 * published assessment), one notice per bill, and stamp the charges so nothing
 * tells them again. The words are `chargePostedNotices`'s; the billing worker
 * sends its own. Best-effort: the charges are already written.
 */
export async function notifyChargesPosted(
  directus: Client,
  input: { organizationId: string; charges: PostedCharge[] },
): Promise<number> {
  const orgId = input.organizationId;
  const charges = input.charges.filter((c) => c.id && postedNoticeDue(c));
  if (!charges.length) return 0;
  try {
    const memberIds = [...new Set(charges.map((c) => userIdOf(c.member)).filter((x): x is string => !!x))];
    const [members, methods, funds, orgs] = await Promise.all([
      directus.request((readItems as any)("hoa_members", { filter: { id: { _in: memberIds }, organization: { _eq: orgId }, status: { _eq: "active" } }, fields: ["id", "user"], limit: -1 })) as Promise<MemberRow[]>,
      directus.request((readItems as any)("payment_methods", { filter: { organization: { _eq: orgId }, member: { _in: memberIds }, is_autopay: { _eq: true }, status: { _eq: "active" } }, fields: ["member", "autopay_scope", "autopay_ceiling"], limit: -1 })) as Promise<any[]>,
      fundNamesOf(directus, orgId),
      directus.request((readItems as any)("hoa_organizations", { filter: { id: { _eq: orgId } }, fields: ["payments_test_mode"], limit: 1 })) as Promise<Array<{ payments_test_mode?: boolean | null }>>,
    ]);
    const autopay = new Map((methods ?? []).map((m) => [userIdOf(m.member), m]));
    const users = new Map((members ?? []).map((m) => [m.id!, userIdOf(m.user)]));
    const testMode = orgs?.[0]?.payments_test_mode === true;
    const test = testMode ? TEST_MODE_NOTICE : null;
    const today = new Date().toISOString().slice(0, 10);
    const notices = chargePostedNotices(charges, (members ?? []).map((m) => ({ id: m.id!, autopay: autopay.get(m.id!) ?? null })), today, funds);
    const byId = new Map(charges.map((c) => [c.id, c]));
    // One read and one write for every home told in this posting.
    const payUrls = await payLinkHrefs(orgId, notices.map((n) => n.memberId).filter((m) => users.get(m)));
    let told = 0;
    for (const n of notices) {
      const user = users.get(n.memberId);
      if (!user) continue;
      await notifyUsers({
        organizationId: orgId,
        recipientUserIds: [user],
        category: "payment",
        notice: "payment_posted",
        subject: testSubject(n.subject, testMode),
        message: [test, n.message].filter(Boolean).join(" "),
        path: "/payments",
        origin: appUrl() || null,
        email: { bodyHtml: paragraphs(test, n.message), cta: { ...n.cta, ...(payUrls.has(n.memberId) ? { href: payUrls.get(n.memberId) } : {}) } },
      });
      told++;
      for (const id of n.chargeIds) {
        const meta = byId.get(id)?.metadata;
        await directus.request(
          (updateItem as any)("payment_requests", id, { metadata: { ...(meta && typeof meta === "object" ? meta : {}), posted_notice_at: new Date().toISOString() } }),
        );
      }
    }
    return told;
  } catch (e) {
    console.warn("[payments] new-bill notification failed:", (e as Error).message);
    return 0;
  }
}
