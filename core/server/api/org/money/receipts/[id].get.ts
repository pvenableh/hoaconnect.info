/**
 * GET /api/org/money/receipts/<transaction>.pdf?orgId= — one payment's receipt,
 * drawn on the server (docs/spec-payments-owner.md §5.3). The caller's own
 * payments (billed to them, or paid by them for an owner), or a managed
 * owner's when the whole payment is for a unit whose billing they manage.
 * Succeeded, refunded, or still clearing (it says so); failed or canceled is
 * a 404. The route is `[id]`: the `.pdf` in the address is cut off here.
 */
import { buildReceiptDoc, type ReceiptLine } from "#core/shared/reporting/receipt-pdf";
import { chargeIdsOfTransaction } from "#core/shared/billing/pending-payments";
import { managedChargeFor, type OwnLink } from "#core/shared/billing/managed";
import { modeOfOrg } from "#core/shared/billing/stripe-mode";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { cents } from "#core/shared/money/charge-corrections";
import { methodWords } from "#core/shared/money/my-account";
import { fullName } from "#core/shared/members/display-name";
import { billingLinksSpec, readManagedOwners } from "#core/server/utils/managed-billing";
import { receivablesFieldsOn } from "#core/server/utils/allocations";
import { renderMoneyPdf, sendPdf } from "#core/server/utils/money-pdf";
import { unitWords } from "#core/server/utils/my-account";
import { isStripeLiveMode } from "#core/server/utils/stripe";

const RECEIPT_STATUSES = new Set(["succeeded", "pending", "refunded"]);
const idOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? ((v as { id?: unknown }).id == null ? null : String((v as { id: unknown }).id)) : String(v) || null;

export default defineEventHandler(async (event) => {
  await requireAuthenticatedUser(event);
  const orgId = String(getQuery(event).orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const id = String(getRouterParam(event, "id") || "").replace(/\.pdf$/i, "");
  if (!/^[\w-]{1,64}$/.test(id)) throw createError({ statusCode: 404, message: "No such payment." });
  const { memberId: caller } = (await requireMembership(event, orgId)) as { memberId?: string | null };
  await requireModule(event, orgId, "payments");
  if (!caller) throw createError({ statusCode: 403, message: "Members of this community only." });

  const org = { organization: { _eq: orgId } };
  const offline = receivablesFieldsOn() ? ["method", "reference", "received_on"] : [];
  const read = await readItemsBatch({
    tx: {
      collection: "payment_transactions",
      filter: { id: { _eq: id }, ...org },
      fields: ["id", "status", "member", "amount", "net_amount", "convenience_fee", "date_created", "stripe_payment_method", "stripe_payment_method_id", "last4", "metadata", "payment_request", ...offline],
      limit: 1,
    },
    allocations: {
      collection: "payment_allocations",
      filter: { ...org, transaction: { _eq: id } },
      fields: ["kind", "amount", "date", "fund", "payment_request"],
      sort: ["date"],
      limit: 200,
    },
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["name", "street_address", "city", "state", "zip", "payments_test_mode"], limit: 1 },
    funds: { collection: "finance_funds", filter: org, fields: ["id", "name", "kind", "status", "date_created"], limit: -1 },
  });
  const tx = ((read.tx ?? []) as any[])[0];
  if (!tx) throw createError({ statusCode: 404, message: "No such payment." });
  const allocations = (read.allocations ?? []) as any[];
  const member = idOf(tx.member) ?? "";
  const md = (tx.metadata && typeof tx.metadata === "object" ? tx.metadata : {}) as Record<string, unknown>;
  const chargeIds = [...new Set([...allocations.map((a) => idOf(a.payment_request)).filter((v): v is string => !!v), ...chargeIdsOfTransaction(tx)])];

  const second = await readItemsBatch({
    ...(chargeIds.length
      ? {
          charges: {
            collection: "payment_requests",
            filter: { ...org, id: { _in: chargeIds } },
            fields: ["id", "title", "member", "unit.id", "unit.unit_number", "fund", "amount", "amount_remaining"],
            limit: -1,
          },
          credit: {
            collection: "payment_allocations",
            filter: { ...org, member: { _eq: member }, kind: { _eq: "credit_applied" }, payment_request: { _in: chargeIds } },
            fields: ["amount", "date"],
            limit: 200,
          },
        }
      : {}),
    people: { collection: "hoa_members", filter: { ...org, id: { _in: [member, String(md.paid_by_member_id ?? member)] } }, fields: ["id", "first_name", "last_name"], limit: 2 },
    units: { collection: "hoa_member_units", filter: { member_id: { id: { _eq: member } } }, fields: ["unit_id.id", "unit_id.unit_number", "is_primary_unit", "end_date"], limit: 100 },
    ...(tx.stripe_payment_method_id
      ? { methods: { collection: "payment_methods", filter: { ...org, stripe_payment_method_id: { _eq: tx.stripe_payment_method_id } }, fields: ["brand"], limit: 1 } }
      : {}),
  });
  const charges = new Map(((second.charges ?? []) as any[]).map((c) => [String(c.id), c]));

  // Failed or canceled: no receipt, whoever asks (spec §5.3).
  if (!RECEIPT_STATUSES.has(String(tx.status))) throw createError({ statusCode: 404, message: "No receipt: this payment did not go through." });
  // A representative who did not make the payment sees the managed unit's
  // lines only, never the owner's credit (as my-account.ts).
  let managedView = false;
  if (member !== caller && md.paid_by_member_id !== caller) {
    // Their representative: every charge the payment is on must be one they manage for that owner.
    const { links } = await readItemsBatch({ links: billingLinksSpec(orgId, caller) });
    const owner = (await readManagedOwners(orgId, caller, (links ?? []) as OwnLink[])).find((o) => o.memberId === member);
    const all = !!owner && chargeIds.length > 0 && chargeIds.every((c) => charges.has(c) && !!managedChargeFor([owner], charges.get(c)));
    if (!all) throw createError({ statusCode: 403, message: "That payment is not yours." });
    managedView = true;
  }

  const funds = fundContext((read.funds ?? []) as any);
  const fundName = (f: unknown) => funds.names.get(idOf(f) ?? funds.operatingId ?? "") ?? "Operating";
  // The unit column shows only for a household with two or more.
  const links = ((second.units ?? []) as any[]).filter((l) => l.unit_id);
  const unitIds = new Set([...links.map((l) => idOf(l.unit_id)), ...[...charges.values()].map((c) => idOf(c.unit))].filter(Boolean));
  const home = links.find((l) => l.is_primary_unit) ?? (links.length === 1 ? links[0] : undefined);
  const unitOf = (c: any) => {
    if (unitIds.size < 2) return null;
    const unit = c?.unit ?? home?.unit_id;
    return unit ? unitWords(unit.unit_number) : null;
  };

  const feeCents = Math.max(0, cents(tx.convenience_fee));
  const totalCents = cents(tx.amount);
  let lines: ReceiptLine[] = allocations
    .filter((a) => (a.kind === "payment" || (a.kind === "credit" && !managedView)) && cents(a.amount) > 0)
    .map((a) => {
      const c = charges.get(idOf(a.payment_request) ?? "");
      return { unit: unitOf(c), what: a.payment_request ? (c?.title?.trim() || "Charge") : "Held as credit", fund: fundName(a.fund ?? c?.fund), cents: cents(a.amount) };
    });
  if (!lines.length) {
    // Still clearing, so nothing is booked: what it names. Where the amounts
    // do not add up to it (a part payment), the titles share one line.
    const named = chargeIds.map((c) => charges.get(c)).filter(Boolean);
    const dues = totalCents - feeCents;
    const owed = named.map((c) => cents(c.amount_remaining ?? c.amount));
    lines =
      named.length && owed.reduce((s, v) => s + v, 0) === dues
        ? named.map((c, i) => ({ unit: unitOf(c), what: c.title?.trim() || "Charge", fund: fundName(c.fund), cents: owed[i]! }))
        : [{ unit: null, what: named.map((c) => c.title?.trim() || "Charge").join(", ") || "Payment", fund: named.length === 1 ? fundName(named[0].fund) : "", cents: dues }];
  }

  const paidOn = allocations.find((a) => a.kind === "payment" || a.kind === "credit");
  const date = String(tx.received_on ?? paidOn?.date ?? tx.date_created ?? "").slice(0, 10);
  const person = (who: unknown) => {
    const p = ((second.people ?? []) as any[]).find((m) => String(m.id) === String(who));
    return (p && fullName(p)) || "Member";
  };
  const representative = typeof md.paid_by_member_id === "string" && md.paid_by_member_id !== member ? md.paid_by_member_id : null;
  const creditCents = managedView ? 0 : ((second.credit ?? []) as any[]).filter((a) => String(a.date ?? "").slice(0, 10) === date).reduce((s, a) => s + Math.max(0, cents(a.amount)), 0);
  const orgRow = ((read.org ?? []) as any[])[0] ?? {};
  const net = tx.net_amount == null || tx.net_amount === "" ? totalCents : cents(tx.net_amount);
  const brand = ((second.methods ?? []) as any[])[0]?.brand ?? null;

  const doc = buildReceiptDoc({
    orgName: orgRow.name,
    orgAddress: [orgRow.street_address, orgRow.city, [orgRow.state, orgRow.zip].filter(Boolean).join(" ")].filter(Boolean).join(", "),
    transactionId: String(tx.id),
    date,
    pending: tx.status === "pending",
    paidBy: representative ? String(md.paid_by_name || person(representative)) : person(member),
    forName: representative ? person(member) : null,
    method: methodWords(tx, () => brand) || "Online payment",
    lines,
    feeCents,
    totalCents,
    creditCents,
    refundedCents: tx.status === "pending" ? 0 : Math.max(0, totalCents - net),
    testMode: modeOfOrg(orgRow, isStripeLiveMode()) === "test",
    currency: (v) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v),
    fdate: (d) => formatCalendarDay(d, { year: "numeric", month: "long", day: "numeric" }),
  });
  return sendPdf(event, await renderMoneyPdf(doc), doc.filename);
});
