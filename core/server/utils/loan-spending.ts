/**
 * The spending one loan entry makes after the books start, and its undo
 * (docs/plan-loan-tracking.md §4.5, LN.7).
 *
 * An entry, its interest and fee expenses and the bank row's match are one
 * nested create (and one nested update to undo), so Directus writes all of them
 * or none. Ids come from the entry's, so a replay finds what it made.
 */
import { createHash } from "node:crypto";
import { expenseCategoryLabel } from "#core/shared/finance/categories";
import { buildExpenseRecordedEntry } from "#core/shared/ledger/entries";
import { ledgerActorFor } from "#core/server/utils/member-names";

const uuidOf = (seed: string): string => {
  const h = createHash("sha256").update(seed).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

/** The ids a bank row's entry may take, in order: a voided attempt keeps its own. */
export const loanRowEntryIds = (orgId: string, rowId: string): string[] => Array.from({ length: 10 }, (_, n) => uuidOf(`bank-row-loan:${orgId}:${rowId}:${n}`));

export const loanEntryId = (): string => crypto.randomUUID();

/** Expenses a loan entry already stands for: a bank row may not claim one of them too. */
export const loanExpenseSpec = (orgId: string) => ({
  collection: "hoa_loan_entries",
  fields: ["id", "interest_expense", "fee_expense", "direct_expense"],
  filter: { organization: { _eq: orgId }, voided_at: { _null: true } },
  limit: -1,
});

export const loanExpenseIds = (entries: ReadonlyArray<Record<string, unknown>> | null | undefined): string[] =>
  (entries ?? []).flatMap((e) => [e.interest_expense, e.fee_expense, e.direct_expense]).flatMap((v) => (v ? [typeof v === "object" ? String((v as { id: unknown }).id) : String(v)] : []));

export interface SpendingInput {
  orgId: string;
  userId: string;
  entryId: string;
  date: string;
  /** Dollars. */
  interest: number;
  fee: number;
  fund: string | null;
  lender: { id: string; name: string } | null;
  reference: string | null;
}

/** The nested `interest_expense` and `fee_expense` of an entry: paid at the bank, from the loan's fund. */
export function loanSpending(i: SpendingInput): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [field, category, amount] of [["interest_expense", "loan_interest", i.interest], ["fee_expense", "bank_fees", i.fee]] as const) {
    if (!(amount > 0)) continue;
    out[field] = {
      id: uuidOf(`${i.entryId}:${field}`),
      organization: i.orgId,
      title: i.lender?.name ?? expenseCategoryLabel(category),
      vendor: i.lender?.name ?? null,
      vendor_ref: i.lender?.id ?? null,
      category,
      amount,
      status: "paid",
      paid_at_bank: true,
      paid_date: i.date,
      expense_date: i.date,
      paid_by: i.userId,
      entered_by: i.userId,
      paid_reference: i.reference,
      fund: i.fund,
    };
  }
  return out;
}

/**
 * The bill the lender paid straight to a contractor (§4.2): paid from no bank
 * account of the community's, so it posts by L38 and not L18.
 */
export function contractorSpending(i: SpendingInput & { amount: number; category: string; who: string; vendorId: string | null }): Record<string, any> {
  return {
    direct_expense: {
      id: uuidOf(`${i.entryId}:direct_expense`),
      organization: i.orgId,
      title: i.who,
      vendor: i.who,
      vendor_ref: i.vendorId,
      category: i.category,
      amount: i.amount,
      status: "paid",
      paid_at_bank: false,
      paid_date: i.date,
      expense_date: i.date,
      paid_by: i.userId,
      entered_by: i.userId,
      paid_reference: "Paid straight from the loan",
      fund: i.fund,
    },
  };
}

/** One `expense_recorded` audit line per expense made. A failed line never fails the save. */
export async function auditLoanSpending(orgId: string, session: { user?: unknown }, spending: Record<string, any>): Promise<void> {
  const made = Object.values(spending);
  if (!made.length) return;
  try {
    const [name, actor] = await Promise.all([orgName(orgId), ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>)]);
    for (const m of made) {
      const entry = buildExpenseRecordedEntry({
        organizationId: orgId,
        organizationName: name,
        expense: { expenseId: m.id, title: m.title, vendor: m.vendor, categoryLabel: expenseCategoryLabel(m.category), amount: m.amount, paidDate: m.paid_date },
        previousStatus: null,
        actor,
        occurredAt: new Date().toISOString(),
        paidBy: null,
        paidReference: m.paid_reference,
        paidWithoutApproval: false,
      });
      if (entry) await writeAuditEntry({ ...entry, payload: { ...entry.payload, paid_at_bank: m.paid_at_bank } } as any);
    }
  } catch (e) {
    console.error("[loans] audit write failed:", e);
  }
}

/** The nested update that undoes an entry: its expenses voided and its bank row put back. */
export function loanUndo(entry: Record<string, any>, userId: string, reason: string | null): Record<string, unknown> {
  const idOf = (v: any) => (v == null ? null : typeof v === "object" ? String(v.id) : String(v));
  const out: Record<string, unknown> = { voided_at: new Date().toISOString(), voided_by: userId, void_reason: reason };
  for (const field of ["interest_expense", "fee_expense", "direct_expense"]) {
    const id = idOf(entry[field]);
    if (id) out[field] = { id, status: "void", void_reason: reason ?? "The loan entry was undone." };
  }
  const row = idOf(entry.bank_row);
  if (row) out.bank_row = { id: row, match_kind: "none", matched_by: null, matched_at: null };
  return out;
}
