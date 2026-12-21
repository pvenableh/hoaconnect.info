/**
 * The desk's "whose payment is this" (docs/spec-payment-options.md §3.5, §6.4):
 * the facts `suggestPayers` needs, read in one batch, and each suggestion
 * shaped for the page. Used by `GET /api/org/bank/matches`.
 *
 * Names on payments came after the feed: without them (or without the row's
 * `unit`) there is nothing to suggest, and the matches still read. The
 * notices and pay-to accounts are read only with the payment-options flag on.
 */
import { readItemsBatch, type ReadSpec } from "#core/server/utils/directus-graphql";
import { isSchemaMissing } from "#core/server/bank/sync";
import { PAYMENT_NAME_FIELDS, paymentNameFacts } from "#core/server/utils/payment-names";
import { paymentOptionsOn } from "#core/server/utils/payment-options";
import { bankRefId } from "#core/server/utils/bank";
import { payToOfFund, type PayToAccount } from "#core/shared/payments/pay-to";
import { suggestPayers, type LineRow, type LineSuggestion } from "#core/shared/payments/match-line";
import { checkNumberFromRow, methodFromRow } from "#core/shared/bank/record-from-row";
import { cents } from "#core/shared/money/charge-corrections";

/** Past rows read for payee memory: the latest. */
const CONFIRMED_CAP = 2000;
const CLOSED = ["paid", "canceled", "draft"];

export interface PayerOut extends LineSuggestion {
  transaction: Record<string, unknown>;
  unitLabel: string | null;
  others: Array<{ unitId: string; memberId: string | null; unitLabel: string | null }>;
  notice: { id: string; amount: number; sentOn: string; method: string } | null;
  /** What the record sheet opens with. */
  method: "check" | "ach" | "zelle";
  reference: string;
}

export async function readPayers(
  orgId: string,
  open: LineRow[],
  opts: { taken: ReadonlySet<string>; books: boolean; rowOut: (r: Record<string, any>) => Record<string, unknown> },
): Promise<PayerOut[]> {
  // Behind PAYMENT_OPTIONS like the rest of Track W (docs/spec-payment-options.md §2.7): off, the desk is today's.
  const flag = paymentOptionsOn();
  if (!flag) return [];
  if (!open.some((r) => cents(r.amount) > 0 && !opts.taken.has(String(r.id)))) return [];
  const org = { organization: { _eq: orgId } };
  const specs: Record<string, ReadSpec> = {
    units: { collection: "hoa_units", fields: ["id", "unit_number"], filter: org, limit: -1 },
    names: { collection: "payment_names", fields: [...PAYMENT_NAME_FIELDS], filter: org, limit: -1 },
    confirmed: {
      collection: "bank_transactions",
      fields: ["id", "payee_key", "name", "merchant", "unit"],
      filter: { ...org, unit: { _nnull: true } },
      sort: ["-date", "-id"],
      limit: CONFIRMED_CAP,
    },
    owing: {
      collection: "payment_requests",
      fields: ["id", "status", "amount", "amount_paid", "member", "unit", "fund"],
      filter: { ...org, status: { _nin: CLOSED }, member: { _nnull: true } },
      limit: -1,
    },
    ...(flag
      ? {
          notices: { collection: "payment_notices", fields: ["id", "member", "unit", "amount", "sent_on", "method", "pay_to"], filter: { ...org, status: { _eq: "open" } }, limit: 500 },
          payTo: { collection: "pay_to_accounts", fields: ["id", "bank_account", "is_default", "status"], filter: org, limit: -1 },
          payFunds: { collection: "finance_funds", fields: ["id", "pay_to"], filter: org, limit: -1 },
        }
      : {}),
  } as Record<string, ReadSpec>;

  let read: Record<string, any[]>;
  try {
    read = (await readItemsBatch(specs as any)) as Record<string, any[]>;
  } catch (e) {
    if (isSchemaMissing(e)) return [];
    throw e;
  }

  const payTo: PayToAccount[] = (read.payTo ?? []).map((a) => ({ id: String(a.id), bank_account: bankRefId(a.bank_account), is_default: !!a.is_default, status: a.status ?? null }));
  const fundById = new Map((read.payFunds ?? []).map((f) => [String(f.id), f]));
  const accountOfFund = (fundId: string | null): string | null => (flag ? (payToOfFund(fundId ? fundById.get(fundId) : null, payTo)?.bank_account ?? null) : null);
  const accountOfPayTo = (id: string | null) => (id ? (payTo.find((a) => a.id === id)?.bank_account ?? null) : null);

  // What each household owes, per account its charges are payable to.
  const owed = new Map<string, { memberId: string; unitId: string | null; account: string | null; cents: number }>();
  for (const c of read.owing ?? []) {
    const left = Math.max(0, cents(c.amount) - cents(c.amount_paid));
    const memberId = bankRefId(c.member);
    if (!left || !memberId) continue;
    const unitId = bankRefId(c.unit);
    const account = accountOfFund(bankRefId(c.fund));
    const k = `${memberId}|${unitId}|${account}`;
    const cur = owed.get(k) ?? { memberId, unitId, account, cents: 0 };
    cur.cents += left;
    owed.set(k, cur);
  }

  const units = (read.units ?? []).map((u) => ({ id: String(u.id), unit_number: u.unit_number ?? null }));
  const unitLabel = (id: string | null) => {
    const u = id ? units.find((x) => x.id === id) : null;
    return u ? `Unit ${u.unit_number ?? "—"}` : null;
  };
  const notices = (read.notices ?? []).map((n) => ({
    id: String(n.id),
    member: bankRefId(n.member),
    unit: bankRefId(n.unit),
    cents: cents(n.amount),
    sent_on: String(n.sent_on).slice(0, 10),
    bankAccount: accountOfPayTo(bankRefId(n.pay_to)),
    method: String(n.method ?? "other"),
  }));

  const suggestions = suggestPayers(open, {
    names: (read.names ?? []).map(paymentNameFacts),
    notices,
    units,
    confirmed: (read.confirmed ?? []).map((r) => ({ id: String(r.id), payee_key: r.payee_key ?? null, name: r.name ?? null, merchant: r.merchant ?? null, unit: bankRefId(r.unit) })),
    owed: [...owed.values()],
    taken: opts.taken,
  });

  const byId = new Map(open.map((r) => [String(r.id), r]));
  return suggestions.map((s) => {
    const row = byId.get(s.rowId)!;
    const n = s.noticeId ? notices.find((x) => x.id === s.noticeId)! : null;
    return {
      ...s,
      transaction: opts.rowOut(row),
      unitLabel: unitLabel(s.unitId),
      others: s.others.map((o) => ({ ...o, unitLabel: unitLabel(o.unitId) })),
      notice: n ? { id: n.id, amount: n.cents / 100, sentOn: n.sent_on, method: n.method } : null,
      method: methodFromRow(row),
      // The bank's words are withheld from whoever gets no names today.
      reference: opts.books ? checkNumberFromRow(row) : "",
    };
  });
}
