/**
 * The one batched read behind My account, its statements and the year-end PDF
 * (docs/spec-payments-owner.md §5.1, §5.4), and the response built from it.
 *
 * Own household only: every filter names the subject member. A representative
 * may pass `payer`, an owner whose billing they manage: then only the managed
 * unit's charges, and the rows on them, leave (managed.ts). The owner's credit,
 * saved methods and autopay never do.
 */
import { DOCUMENT_BRAND_FIELDS } from "#core/server/utils/document-brand";
import { asApplyOrder, chargeKindOf } from "#core/shared/funds/allocate";
import { accountStatement, methodWords, withAutopayLines, type AccountLine, type AccountTx, type AutopayRecordRow, type MyAccount, type PendingTx, type PlanMoveSource, type WaiverApproval } from "#core/shared/money/my-account";
import type { AllocRow, StatementCharge, StatementFee, StatementKeep } from "#core/shared/receivables/statement";
import { fromStart } from "#core/shared/money/statement-period";
import { isCurrentLink, normalizeResidency } from "#core/shared/members/residency";
import { forOwnerWords, managedChargeFor, type ManagedOwner, type OwnLink } from "#core/shared/billing/managed";
import { modeOfOrg } from "#core/shared/billing/stripe-mode";
import { chargeIdsOfTransaction } from "#core/shared/billing/pending-payments";
import { fullName } from "#core/shared/members/display-name";
import { billingLinksSpec, readManagedOwners } from "#core/server/utils/managed-billing";
import { receivablesFieldsOn } from "#core/server/utils/allocations";
import { isStripeLiveMode } from "#core/server/utils/stripe";
import type { ReadSpec } from "#core/server/utils/directus-graphql";
import { ownerBalanceFromRows, quickbooksView, type LeadLink } from "#core/shared/money/owner-balance";
import { readBatchWithLead } from "#core/server/utils/quickbooks";

const idOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? ((v as { id?: unknown }).id == null ? null : String((v as { id: unknown }).id)) : String(v) || null;

export const unitWords = (n: string | null | undefined): string => {
  const s = String(n ?? "").trim();
  return !s ? "Unit" : /^unit\b/i.test(s) ? s : `Unit ${s}`;
};

export interface AccountData {
  subject: string;
  payers: Array<{ id: string; label: string }>;
  payer: string | null;
  charges: StatementCharge[];
  /** Charge id → the unit it is on, after the home-unit rule. */
  unitOfCharge: Map<string, string>;
  units: Map<string, string>;
  allocations: AllocRow[];
  fees: StatementFee[];
  approvals: WaiverApproval[];
  /** Approved payment plans, for their statement rows. */
  plans: PlanMoveSource[];
  pending: PendingTx[];
  methodOfTx: Map<string, string>;
  records: AutopayRecordRow[];
  fundNames: Map<string, string>;
  operatingFundId: string;
  /** Set while QuickBooks leads: `charges` and `allocations` are then what counts there. */
  quickbooks: LeadLink | null;
  /** The caller reading their own account is an owner. */
  isOwner: boolean;
  org: { name: string | null; testMode: boolean; applyOrder: string; booksStart?: string | null };
  /** The organization as read, with `DOCUMENT_BRAND_FIELDS`, for a route that draws a document. */
  orgRow?: Record<string, any>;
}

export async function readAccount(orgId: string, memberId: string, payer: string | null): Promise<AccountData> {
  const managedPayer = payer && payer !== memberId ? payer : null;
  let owners: ManagedOwner[] | null = null;
  if (managedPayer) {
    // Who they may read for comes first: nothing of the owner's is asked until it is known.
    const { managing } = await readItemsBatch({ managing: billingLinksSpec(orgId, memberId) });
    owners = await readManagedOwners(orgId, memberId, (managing ?? []) as OwnLink[]);
    if (!owners.some((o) => o.memberId === managedPayer)) {
      throw createError({ statusCode: 403, message: "You don't manage that owner's account." });
    }
  }
  const subject = managedPayer ?? memberId;
  const org = { organization: { _eq: orgId } };
  const mine = { ...org, member: { _eq: subject } };
  const specs: Record<string, ReadSpec> = {
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: [...DOCUMENT_BRAND_FIELDS, "allocation_order", "payments_test_mode", "books_start_date"], limit: 1 },
    funds: { collection: "finance_funds", filter: org, fields: ["id", "name", "kind", "status", "date_created"], sort: ["sort", "name"], limit: -1 },
    person: { collection: "hoa_members", filter: { id: { _eq: subject }, ...org }, fields: ["id", "first_name", "last_name", "member_type"], limit: 1 },
    links: {
      collection: "hoa_member_units",
      filter: { member_id: { id: { _eq: subject } } },
      fields: ["unit_id.id", "unit_id.unit_number", "is_primary_unit", "end_date"],
      limit: 100,
    },
    charges: {
      collection: "payment_requests",
      filter: { _and: [org, { member: { _eq: subject } }, { status: { _neq: "draft" } }] },
      fields: ["id", "title", "description", "status", "request_type", "source", "source_id", "amount", "amount_paid", "due_date", "date_created", "paid_at", "member", "unit.id", "unit.unit_number", "fund.id"],
      sort: ["due_date", "date_created"],
      limit: -1,
    },
    allocations: {
      collection: "payment_allocations",
      filter: mine,
      fields: [
        "id", "kind", "payment_request", "fund", "member", "amount", "date", "refund_ref",
        ...["id", "stripe_payment_method", "stripe_payment_method_id", "last4", "convenience_fee", "metadata", ...(receivablesFieldsOn() ? ["method", "reference", "notes"] : [])].map((f) => `transaction.${f}`),
      ],
      sort: ["date"],
      limit: -1,
    },
    approvals: {
      collection: "money_approvals",
      filter: { ...org, kind: { _eq: "waive" }, state: { _eq: "approved" }, charge: { member: { _eq: subject } } },
      fields: ["charge", "kind", "state", "amount", "decided_at"],
      sort: ["decided_at"],
      limit: -1,
    },
    plans: {
      collection: "payment_plans",
      filter: { ...mine, status: { _in: ["active", "paid_off", "ended"] } },
      fields: ["id", "approved_at", "moved"],
      limit: -1,
    },
    pending: {
      collection: "payment_transactions",
      filter: { ...mine, status: { _eq: "pending" } },
      fields: ["id", "status", "amount", "convenience_fee", "date_created", "pending_since", "payment_request", "metadata"],
      limit: 200,
    },
  };
  if (!managedPayer) {
    // Removed methods too: an old payment keeps its bank's name.
    specs.methods = { collection: "payment_methods", filter: mine, fields: ["stripe_payment_method_id", "brand"], limit: 200 };
    specs.managing = billingLinksSpec(orgId, memberId);
    specs.records = { collection: "autopay_authorizations", filter: mine, fields: ["method_label", "authorized_at", "ended_at"], sort: ["authorized_at"], limit: 200 };
  }
  const batch = await readBatchWithLead(readItemsBatch, specs, orgId, ["cdc_since", "status"]);
  const read = batch.read as Record<string, any[]>;
  const quickbooks: LeadLink | null = batch.lead ? (batch.link ?? {}) : null;
  if (!owners) owners = read.managing?.length ? await readManagedOwners(orgId, memberId, read.managing as OwnLink[]) : [];

  const funds = fundContext((read.funds ?? []) as any);
  const orgRow = (read.org?.[0] ?? {}) as { name?: string | null; allocation_order?: string | null; payments_test_mode?: boolean | null; books_start_date?: string | null };
  const owner = managedPayer ? owners.find((o) => o.memberId === managedPayer)! : null;

  const links = ((read.links ?? []) as any[]).filter((l) => l.unit_id && isCurrentLink(l, new Date()));
  const home = links.find((l) => l.is_primary_unit) ?? (links.length === 1 ? links[0] : undefined);
  const units = new Map<string, string>();
  if (owner) for (const u of owner.units) units.set(u.id, unitWords(u.number));
  else for (const l of links) units.set(idOf(l.unit_id)!, unitWords(l.unit_id?.unit_number));

  const rows = ((read.charges ?? []) as any[]).flatMap((c) => {
    if (!owner) {
      const unit = idOf(c.unit) ?? idOf(home?.unit_id);
      if (unit && !units.has(unit)) units.set(unit, unitWords(c.unit?.unit_number));
      return [{ c, unit }];
    }
    const m = managedChargeFor([owner], c);
    return m ? [{ c, unit: m.unit.id as string | null }] : [];
  });
  const unitOfCharge = new Map(rows.filter((r) => r.unit).map((r) => [String(r.c.id), r.unit!]));
  const charges: StatementCharge[] = rows.map(({ c, unit }) => ({
    id: String(c.id),
    title: c.title ?? null,
    amount: c.amount,
    fundId: idOf(c.fund),
    dueDate: c.due_date ?? null,
    createdAt: c.date_created ?? null,
    status: c.status ?? null,
    memberId: subject,
    unitId: unit,
    amountPaid: c.amount_paid,
    paidAt: c.paid_at ?? null,
    requestType: c.request_type ?? null,
    description: c.description ?? null,
    source: c.source ?? null,
    sourceId: c.source_id ?? null,
  }));
  const ids = new Set(charges.map((c) => c.id));
  const counted = new Set(quickbooksView(!!quickbooks, charges, []).charges.map((c) => c.id));

  const brands = new Map(((read.methods ?? []) as any[]).map((m) => [String(m.stripe_payment_method_id), m.brand as string | null]));
  const allRows = (read.allocations ?? []) as any[];
  // A representative sees a payment's fee only when the whole payment was for the managed unit.
  const reaches = new Set<string>();
  for (const a of allRows) if (owner && idOf(a.payment_request) && !ids.has(idOf(a.payment_request)!)) reaches.add(idOf(a.transaction) ?? "");
  const household = owner ? allRows.filter((a) => ids.has(idOf(a.payment_request) ?? "")) : allRows;
  // While QuickBooks leads, only what was put on the mirrored charges, and its own unapplied payments.
  const kept = quickbooks
    ? household.filter((a) => (idOf(a.payment_request) ? counted.has(idOf(a.payment_request)!) : String(a.refund_ref ?? "").startsWith("qbo:")))
    : household;

  const methodOfTx = new Map<string, string>();
  const fees: StatementFee[] = [];
  const feeSeen = new Set<string>();
  const allocations: AllocRow[] = kept.map((a) => {
    const tx = (a.transaction && typeof a.transaction === "object" ? a.transaction : null) as (AccountTx & { notes?: string | null }) | null;
    const txId = idOf(a.transaction);
    if (txId && tx && !methodOfTx.has(txId)) methodOfTx.set(txId, methodWords(tx, (pm) => brands.get(pm)));
    if (txId && !feeSeen.has(txId) && a.kind !== "refund" && !reaches.has(txId)) {
      feeSeen.add(txId);
      if (Number(tx?.convenience_fee) > 0) fees.push({ transactionId: txId, date: String(a.date ?? "").slice(0, 10), amount: tx!.convenience_fee });
    }
    return {
      kind: a.kind,
      chargeId: idOf(a.payment_request),
      fundId: idOf(a.fund),
      amount: a.amount,
      date: String(a.date ?? "").slice(0, 10),
      transactionId: txId,
      method: tx?.method ?? null,
      reference: tx?.reference ?? null,
      refundRef: a.refund_ref ?? null,
      // Only a credit memo's note is the owner's to read: it is why they were credited.
      note: tx?.method === "credit_memo" ? (tx.notes ?? null) : null,
    };
  });

  const person = (read.person?.[0] ?? null) as { first_name?: string | null; last_name?: string | null; member_type?: string | null } | null;
  // Nothing is paid online while QuickBooks leads.
  const pending = (quickbooks ? [] : ((read.pending ?? []) as PendingTx[])).filter((t) => {
    const paying = chargeIdsOfTransaction(t);
    return !owner || (paying.length > 0 && paying.every((id) => ids.has(id)));
  });
  return {
    subject: owner ? owner.name : (person && fullName(person)) || "Your account",
    payers: owners.map((o) => ({ id: o.memberId, label: forOwnerWords({ name: o.name, unit: o.units[0]?.number ?? null }) })),
    payer: managedPayer,
    charges: charges.filter((c) => counted.has(c.id)),
    quickbooks,
    isOwner: !managedPayer && normalizeResidency(person?.member_type) === "owner",
    unitOfCharge,
    units,
    allocations,
    fees,
    approvals: (read.approvals ?? []) as WaiverApproval[],
    plans: (read.plans ?? []) as PlanMoveSource[],
    pending,
    methodOfTx,
    records: (read.records ?? []) as AutopayRecordRow[],
    fundNames: funds.names,
    operatingFundId: funds.operatingId ?? "",
    org: { name: orgRow.name ?? null, testMode: modeOfOrg(orgRow, isStripeLiveMode()) === "test", applyOrder: asApplyOrder(orgRow.allocation_order), booksStart: orgRow.books_start_date ?? null },
  };
}

export interface AccountQuery {
  year?: number | null;
  from?: string | null;
  to?: string | null;
  unitId?: string | null;
  fundId?: string | null;
}

/** The three balance lines (§5A): the whole account as of now, whatever the ledger is filtered to. */
export const balanceOfAccount = (data: AccountData, today: string, now: string = new Date().toISOString()) =>
  ownerBalanceFromRows(data, { today, now });

export function accountOf(data: AccountData, q: AccountQuery, today: string, now?: string): MyAccount {
  const thisYear = Number(today.slice(0, 4));
  const year = q.year ?? Number((q.from ?? today).slice(0, 4));
  // From before the community's start date, read from it (D-77).
  const booksStart = data.org.booksStart ? data.org.booksStart.slice(0, 10) : "";
  const { from, to, note } = fromStart(q.from ?? `${year}-01-01`, q.to ?? (year === thisYear ? today : `${year}-12-31`), booksStart, today);
  const startYear = booksStart ? Number(booksStart.slice(0, 4)) : 0;
  const filtered = !!(q.unitId || q.fundId);
  const onUnit = (id: string) => data.unitOfCharge.get(id) === q.unitId;
  const fundOfCharge = new Map(data.charges.map((c) => [c.id, c.fundId ?? data.operatingFundId]));
  const keep = filtered
    ? (l: StatementKeep) => {
        // A unit's or a fund's ledger is its charges and what was put on them.
        if (l.chargeIds) return l.chargeIds.some((id) => (!q.unitId || onUnit(id)) && (!q.fundId || fundOfCharge.get(id) === q.fundId));
        if (l.kind === "fee") return data.allocations.some((a) => a.transactionId === l.transactionId && !!a.chargeId && (!q.unitId || onUnit(a.chargeId)) && (!q.fundId || fundOfCharge.get(a.chargeId) === q.fundId));
        return !!l.chargeId && (!q.unitId || onUnit(l.chargeId)) && (!q.fundId || l.fundId === q.fundId);
      }
    : undefined;
  const input = { charges: data.charges, allocations: data.allocations, fees: data.fees, approvals: data.approvals, plans: data.plans, pending: data.pending, operatingFundId: data.operatingFundId };
  const statement = accountStatement({ ...input, keep, from, to });

  const fundName = (id: string) => data.fundNames.get(id) ?? "Operating";
  const named: AccountLine[] = statement.lines.map((l) => {
    const unit = l.chargeId ? data.unitOfCharge.get(l.chargeId) : undefined;
    const method = l.transactionId ? data.methodOfTx.get(l.transactionId) : undefined;
    return { ...l, unitLabel: unit ? (data.units.get(unit) ?? null) : null, fundName: fundName(l.fundId), ...(method ? { methodLabel: method } : {}) };
  });
  const lines = filtered ? named : withAutopayLines(named, data.records, from, to, statement.opening);

  const years = new Set(accountStatement({ ...input, from: "0000-01-01", to: "9999-12-31" }).lines.map((l) => Number(l.date.slice(0, 4))).filter(Boolean));
  const funds = [...new Set(data.charges.map((c) => c.fundId ?? data.operatingFundId))];
  return {
    year,
    years: [...years].filter((y) => y >= startYear).sort((a, b) => b - a),
    from,
    to,
    startNote: note,
    subject: data.subject,
    units: [...data.units].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label, "en-US", { numeric: true })),
    funds: funds.map((id) => ({ id, name: fundName(id) })),
    payers: data.payers,
    payer: data.payer,
    openingCents: statement.opening,
    lines,
    closingCents: statement.closing,
    creditCents: statement.creditCents,
    byFund: statement.byFund.map((f) => ({ ...f, name: fundName(f.fundId) })),
    operatingFundId: data.operatingFundId,
    fundNames: Object.fromEntries(data.fundNames),
    testMode: data.org.testMode,
    balance: balanceOfAccount(data, today, now),
  };
}

/** Charge id → its kind, for the year-end's interest and collection totals. */
export const kindsOf = (data: AccountData) => {
  const kinds = new Map(data.charges.map((c) => [c.id, chargeKindOf(c.requestType)]));
  return (id: string) => kinds.get(id) ?? "charge";
};
