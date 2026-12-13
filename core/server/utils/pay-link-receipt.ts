/**
 * What the webhook does for a payment made from a pay link
 * (docs/spec-pay-link.md §5.1, §2.7, §3.3): the receipt and "on its way"
 * emails to the address on file (and the one the payer typed), and the link
 * row's counters.
 *
 * Called from inside the webhook's `switch`, so behind the event ledger: a
 * redelivered event never gets here. A different event about the same payment
 * is stopped by the stamp on the transaction (`metadata.receipt_sent_at`,
 * `metadata.on_its_way_sent_at`), written before the send, so an address gets
 * at most one of each. Best-effort throughout: the money is already booked, and
 * none of this is worth a retry of it.
 */
import { updateItem } from "@directus/sdk";
import type Stripe from "stripe";
import { buildReceiptDoc, receiptNumber, type ReceiptLine } from "#core/shared/reporting/receipt-pdf";
import { signPayToken } from "#core/shared/billing/pay-link-token";
import { recentCardFailures } from "#core/shared/billing/pay-link";
import { TEST_MODE_NOTICE } from "#core/shared/billing/stripe-mode";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { cents } from "#core/shared/money/charge-corrections";
import { methodWords } from "#core/shared/money/my-account";
import { renderMoneyPdf } from "./money-pdf";
import { appOrigin, payLinkKeysFromConfig } from "./pay-links";
import { fundContext } from "./receivables";
import { sendBrandedTransactionalEmail } from "./transactional-email";
import receiptMjml from "../emails/pay-link-receipt.mjml";

type Client = { request: (op: any) => Promise<any> };
type Intent = Pick<Stripe.PaymentIntent, "id" | "metadata" | "livemode"> & Partial<Stripe.PaymentIntent>;

export const isPayLinkPayment = (metadata: Record<string, string> | null | undefined): boolean =>
  metadata?.paid_via === "pay_link" && !!metadata.pay_link_id;

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const usd = (c: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(c / 100);
const longDay = (d: string) => formatCalendarDay(d, { year: "numeric", month: "long", day: "numeric" });
const unitName = (n: unknown): string => {
  const s = String(n ?? "").trim();
  return !s ? "" : /^unit\b/i.test(s) ? s : `Unit ${s}`;
};

const TX_FIELDS = ["id", "status", "organization", "member", "amount", "convenience_fee", "date_created", "stripe_payment_method", "stripe_payment_method_id", "last4", "metadata"];
const LINK_FIELDS = ["id", "organization", "member", "expires_at", "revoked_at", "paid_count"];

/** The payment's row and the link it came from: one read. Null when either is missing or they disagree. */
async function paymentAndLink(intent: Intent): Promise<{ tx: any; link: any; orgId: string; memberId: string } | null> {
  const linkId = String(intent.metadata?.pay_link_id ?? "");
  const read = await readItemsBatch({
    tx: { collection: "payment_transactions", filter: { stripe_payment_intent_id: { _eq: intent.id } }, fields: TX_FIELDS, limit: 1 },
    link: { collection: "pay_links", filter: { id: { _eq: linkId } }, fields: LINK_FIELDS, limit: 1 },
  });
  const tx = ((read.tx ?? []) as any[])[0];
  const link = ((read.link ?? []) as any[])[0];
  const orgId = idOf(tx?.organization);
  const memberId = idOf(tx?.member);
  if (!tx || !link || !orgId || !memberId) return null;
  if (idOf(link.organization) !== orgId || idOf(link.member) !== memberId) {
    console.warn("[pay-link] the payment's household is not the link's", { linkId, transaction: tx.id });
    return null;
  }
  return { tx, link, orgId, memberId };
}

const stampOf = (tx: any, key: string): unknown => (tx.metadata && typeof tx.metadata === "object" ? tx.metadata[key] : null);
const stamp = (directus: Client, tx: any, key: string) =>
  directus.request((updateItem as any)("payment_transactions", tx.id, { metadata: { ...(tx.metadata && typeof tx.metadata === "object" ? tx.metadata : {}), [key]: new Date().toISOString() } }));

/** The household's address on file (the account's own, else the roster's), and the typed one: each once. */
function addressesOf(member: any, typed: string | undefined): Array<{ email: string; first_name?: string | null }> {
  const user = member?.user && typeof member.user === "object" ? member.user : null;
  const onFile = String(user?.email ?? "").trim() || String(member?.email ?? "").trim();
  const out: Array<{ email: string; first_name?: string | null }> = [];
  if (onFile) out.push({ email: onFile, first_name: member?.first_name ?? null });
  const extra = String(typed ?? "").trim();
  if (extra && extra.toLowerCase() !== onFile.toLowerCase()) out.push({ email: extra });
  return out;
}

const MEMBER_FIELDS = ["id", "first_name", "last_name", "email", "user.id", "user.email"];
const ORG_FIELDS = ["id", "name", "slug", "street_address", "city", "state", "zip", "payments_test_mode"];

/** Where the receipt's button goes: the link's page (it decides on tap, §3.5), else the sign-in. */
function autopayHref(link: any, slug: string): string {
  const key = payLinkKeysFromConfig()[0];
  const exp = Math.floor(new Date(String(link.expires_at)).getTime() / 1000);
  if (key && !link.revoked_at && Number.isFinite(exp) && exp > Math.floor(Date.now() / 1000)) {
    return `${appOrigin()}/pay/${signPayToken({ linkId: String(link.id), exp }, key)}?account=1`;
  }
  return `${appOrigin()}/auth/login?redirect=/${slug}/payments`;
}

/** `payment_intent.succeeded`: the receipt, once, and the link's paid count. */
export async function sendPayLinkReceipt(directus: Client, intent: Intent): Promise<number> {
  if (!isPayLinkPayment(intent.metadata)) return 0;
  try {
    const found = await paymentAndLink(intent);
    if (!found || found.tx.status !== "succeeded" || stampOf(found.tx, "receipt_sent_at")) return 0;
    const { tx, link, orgId, memberId } = found;
    await stamp(directus, tx, "receipt_sent_at");
    await directus.request((updateItem as any)("pay_links", link.id, { paid_count: (Number(link.paid_count) || 0) + 1, last_paid_at: new Date().toISOString() }));

    const org = { organization: { _eq: orgId } };
    const read = await readItemsBatch({
      allocations: { collection: "payment_allocations", filter: { ...org, transaction: { _eq: tx.id } }, fields: ["kind", "amount", "date", "fund", "payment_request"], sort: ["date"], limit: 200 },
      charges: { collection: "payment_requests", filter: { ...org, member: { _eq: memberId } }, fields: ["id", "title", "unit.id", "unit.unit_number", "fund"], limit: -1 },
      people: { collection: "hoa_members", filter: { ...org, id: { _eq: memberId } }, fields: MEMBER_FIELDS, limit: 1 },
      units: { collection: "hoa_member_units", filter: { member_id: { id: { _eq: memberId } } }, fields: ["unit_id.id", "unit_id.unit_number", "end_date"], limit: 100 },
      org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ORG_FIELDS, limit: 1 },
      funds: { collection: "finance_funds", filter: org, fields: ["id", "name", "kind", "status", "date_created"], limit: -1 },
    });
    const orgRow = ((read.org ?? []) as any[])[0] ?? {};
    const member = ((read.people ?? []) as any[])[0];
    const to = addressesOf(member, intent.metadata?.receipt_to);
    if (!to.length) return 0;

    const charges = new Map(((read.charges ?? []) as any[]).map((c) => [String(c.id), c]));
    const funds = fundContext((read.funds ?? []) as any);
    const fundName = (f: unknown) => funds.names.get(idOf(f) ?? funds.operatingId ?? "") ?? "Operating";
    const allocations = ((read.allocations ?? []) as any[]).filter((a) => (a.kind === "payment" || a.kind === "credit") && cents(a.amount) > 0);
    const chargeOf = (a: any) => charges.get(idOf(a.payment_request) ?? "");
    const units = [
      ...new Set(
        [
          ...allocations.map((a) => unitName(chargeOf(a)?.unit?.unit_number)),
          ...((read.units ?? []) as any[]).filter((l) => !l.end_date).map((l) => unitName(l.unit_id?.unit_number)),
        ].filter(Boolean),
      ),
    ];
    const lines: ReceiptLine[] = allocations.map((a) => {
      const c = chargeOf(a);
      return {
        unit: units.length > 1 ? unitName(c?.unit?.unit_number) || null : null,
        what: a.payment_request ? String(c?.title ?? "").trim() || "Charge" : "Held as credit",
        fund: fundName(a.fund ?? c?.fund),
        cents: cents(a.amount),
      };
    });

    const feeCents = Math.max(0, cents(tx.convenience_fee));
    const totalCents = cents(tx.amount);
    const type = tx.stripe_payment_method ?? (intent.payment_method_types?.length === 1 ? intent.payment_method_types[0] : null);
    const method = methodWords({ ...tx, stripe_payment_method: type }, () => null) || "Online payment";
    const date = String(((read.allocations ?? []) as any[])[0]?.date ?? tx.date_created ?? new Date().toISOString()).slice(0, 10);
    const testMode = intent.livemode === false;
    const orgName = String(orgRow.name ?? "").trim() || "your association";
    const doc = buildReceiptDoc({
      orgName: orgRow.name,
      orgAddress: [orgRow.street_address, orgRow.city, [orgRow.state, orgRow.zip].filter(Boolean).join(" ")].filter(Boolean).join(", "),
      transactionId: String(tx.id),
      date,
      // The home, not the person: the typed address may be anyone holding the link (S4).
      paidBy: units.length ? units.join(", ") : "This home",
      method,
      lines,
      feeCents,
      totalCents,
      testMode,
      currency: (v) => usd(Math.round(v * 100)),
      fdate: longDay,
    });
    const pdf = await renderMoneyPdf(doc);

    const user = member?.user && typeof member.user === "object" ? member.user : null;
    const cta = { label: user?.id ? "Sign In to Turn On Autopay" : "Create Your Account", path: "", href: autopayHref(link, String(orgRow.slug ?? "")) };
    const feeName = type === "card" ? "Card fee" : "Bank fee";
    const rows = [
      ...lines.map((l) => ({ label: l.unit ? `${l.unit} · ${l.what}` : l.what, sub: l.fund, cents: l.cents })),
      ...(feeCents > 0 ? [{ label: feeName, sub: "", cents: feeCents }] : []),
    ];
    const intro = `${longDay(date)}${units.length ? ` · ${units.join(", ")}` : ""}`;
    const autopay = "Turn on autopay so next month pays itself.";
    const heading = `We received your payment to ${orgName}.`;
    return await sendBrandedTransactionalEmail({
      organizationId: orgId,
      recipientUserIds: [],
      recipientAddresses: to,
      subject: testMode ? `Receipt from ${orgName} (test mode)` : `Receipt from ${orgName}`,
      heading,
      bodyHtml: [
        testMode ? `<p>${TEST_MODE_NOTICE}</p>` : "",
        `<p>${esc(intro)}</p>`,
        ...rows.map((r) => `<p>${esc(r.label)}: ${usd(r.cents)}</p>`),
        `<p>Total: ${usd(totalCents)}</p>`,
        `<p>${esc(method)} · Receipt ${receiptNumber(String(tx.id))}</p>`,
        `<p>${autopay}</p>`,
      ].join(""),
      cta,
      essential: true,
      attachments: [{ content: pdf.toString("base64"), filename: doc.filename, type: "application/pdf", disposition: "attachment" }],
      contentPartial: {
        name: "pay-link-receipt",
        source: receiptMjml,
        vars: {
          testNotice: testMode ? TEST_MODE_NOTICE : "",
          heading: esc(heading),
          intro: esc(intro),
          lineRows: rows
            .map(
              (r) => `<tr>
              <td style="padding:6px 0;">${esc(r.label)}${r.sub ? `<br /><span style="color:#6b7280;font-size:13px;">${esc(r.sub)}</span>` : ""}</td>
              <td style="padding:6px 0;text-align:right;vertical-align:top;">${usd(r.cents)}</td>
            </tr>`,
            )
            .join("\n            "),
          total: usd(totalCents),
          method: esc(method),
          number: receiptNumber(String(tx.id)),
          autopay,
        },
      },
    });
  } catch (e) {
    console.warn("[pay-link] receipt not sent:", (e as Error).message);
    return 0;
  }
}

/** `payment_intent.processing` (a bank payment): "on its way", once. */
export async function sendPayLinkOnItsWay(directus: Client, intent: Intent): Promise<number> {
  if (!isPayLinkPayment(intent.metadata)) return 0;
  try {
    const found = await paymentAndLink(intent);
    if (!found || found.tx.status !== "pending" || stampOf(found.tx, "on_its_way_sent_at")) return 0;
    const { tx, orgId, memberId } = found;
    await stamp(directus, tx, "on_its_way_sent_at");
    const read = await readItemsBatch({
      people: { collection: "hoa_members", filter: { organization: { _eq: orgId }, id: { _eq: memberId } }, fields: MEMBER_FIELDS, limit: 1 },
      org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "name"], limit: 1 },
    });
    const to = addressesOf(((read.people ?? []) as any[])[0], intent.metadata?.receipt_to);
    if (!to.length) return 0;
    const orgName = String(((read.org ?? []) as any[])[0]?.name ?? "").trim() || "your association";
    const testMode = intent.livemode === false;
    const subject = `Your payment to ${orgName} is on its way`;
    return await sendBrandedTransactionalEmail({
      organizationId: orgId,
      recipientUserIds: [],
      recipientAddresses: to,
      subject: testMode ? `${subject} (test mode)` : subject,
      heading: `${subject}.`,
      bodyHtml: [
        testMode ? `<p>${TEST_MODE_NOTICE}</p>` : "",
        `<p>${usd(cents(tx.amount))} by bank. Bank payments take up to 4 business days. We'll email the receipt when it clears.</p>`,
      ].join(""),
      essential: true,
    });
  } catch (e) {
    console.warn("[pay-link] on-its-way email not sent:", (e as Error).message);
    return 0;
  }
}

/** `payment_intent.payment_failed`: a declined card counts towards the link's pause (D-110). */
export async function countPayLinkCardFailure(directus: Client, intent: Intent, now: Date = new Date()): Promise<void> {
  if (!isPayLinkPayment(intent.metadata)) return;
  const declined = intent.last_payment_error?.payment_method?.type ?? (intent.payment_method_types?.length === 1 ? intent.payment_method_types[0] : null);
  if (declined !== "card") return;
  try {
    const linkId = String(intent.metadata!.pay_link_id);
    const read = await readItemsBatch({ link: { collection: "pay_links", filter: { id: { _eq: linkId } }, fields: ["id", "organization", "card_failures"], limit: 1 } });
    const link = ((read.link ?? []) as any[])[0];
    if (!link || idOf(link.organization) !== intent.metadata!.organization_id) return;
    await directus.request((updateItem as any)("pay_links", linkId, { card_failures: [...recentCardFailures(link.card_failures, now), { at: now.toISOString() }] }));
  } catch (e) {
    console.warn("[pay-link] card failure not counted:", (e as Error).message);
  }
}
