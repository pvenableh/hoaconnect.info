/**
 * The Transfers screen's one answer (docs/plan-payment-options.md §3.4): money
 * sitting in another fund's account, and the loans between funds. The maths is
 * `core/shared/funds/between-funds.ts`; the rows are the guided sweep's own
 * read (fund-sweep.ts), so both screens agree.
 *
 * Only money that has reached the bank counts (`moneyInBank`, D-179): nobody is
 * asked to move money still in Stripe. A community with routed payouts has its
 * online money sent straight to each fund's account, so there the sweep's own
 * items are the lines. A community with no bank account in the feed has no
 * "wrong account" to show. Never names a payer.
 */
import { readItems } from "@directus/sdk";
import { fundLoans, wrongAccountLines, type BetweenTransferRow } from "#core/shared/funds/between-funds";
import { moneyInBank, sweepAccountFor } from "#core/shared/funds/sweep";
import { paymentOptionsOn } from "./payment-options";
import { readSweepState, type SweepState } from "./fund-sweep";

export const LOAN_FIELDS = ["id", "from_fund", "to_fund", "amount", "status", "date", "kind", "reason", "is_loan", "repay_by", "repays"] as const;

interface Line {
  from: string;
  to: string;
  amountCents: number;
  coveredCents: number;
  uncoveredCents: number;
}

function wrongAccounts(state: SweepState): Line[] {
  if (!state.input || !state.accounts.length) return [];
  if (state.routing === "routed") {
    return state.items.map((i) => {
      const covered = i.waiting ? Math.min(i.waiting.amountCents, i.owedCents) : 0;
      return { from: i.fromFundId, to: i.toFundId, amountCents: i.owedCents, coveredCents: covered, uncoveredCents: i.owedCents - covered };
    });
  }
  const { input } = state;
  return wrongAccountLines({
    operatingFundId: state.operatingFundId,
    accounts: state.accounts,
    allocations: input.allocations.filter((a) => moneyInBank(a, input.deposits)),
    expenses: input.expenses,
    transfers: input.transfers as BetweenTransferRow[],
    funds: input.funds,
  }).lines.map((l) => ({ from: l.holder, to: l.owner, amountCents: l.amountCents, coveredCents: l.coveredCents, uncoveredCents: l.uncoveredCents }));
}

/** Loan fields are named only once they exist (PAYMENT_OPTIONS): Directus answers 403 for an unknown field. */
export async function readLoanRows(orgId: string): Promise<Array<BetweenTransferRow & { reason?: string | null }>> {
  return ((await getTypedDirectus().request(
    readItems("fund_transfers" as never, {
      filter: { organization: { _eq: orgId }, status: { _in: ["proposed", "approved", "done"] } } as never,
      fields: [...LOAN_FIELDS] as never,
      limit: -1,
    })
  )) ?? []) as never;
}

const accountLabel = (a: { name?: string | null; mask?: string | null } | null) =>
  a ? `${a.name?.trim() || "Account"}${a.mask ? ` ••${a.mask}` : ""}` : null;

export async function readTransfersScreen(orgId: string, today: string) {
  const state = await readSweepState(orgId);
  const loansOn = paymentOptionsOn();
  const funds = state?.funds ?? (await ensureFunds(orgId));
  const nameOf = (id: string) => String(funds.find((f: any) => f.id === id)?.name ?? "a fund");

  const lines = !state
    ? []
    : wrongAccounts(state)
        .filter((l) => l.amountCents > 0)
        .map((l) => ({
          ...l,
          fromName: nameOf(l.from),
          toName: nameOf(l.to),
          fromAccount: accountLabel(sweepAccountFor(state.accounts, l.from, state.operatingFundId)),
          toAccount: accountLabel(sweepAccountFor(state.accounts, l.to, state.operatingFundId)),
        }));

  const rows = loansOn ? await readLoanRows(orgId) : [];
  const { loans } = fundLoans(rows, today);
  const reasonOf = new Map(rows.map((r) => [String(r.id), r.reason ?? ""]));
  return {
    lines,
    loansOn,
    loans: loans.map((l) => ({ ...l, lenderName: nameOf(l.lender), borrowerName: nameOf(l.borrower), reason: reasonOf.get(l.id) ?? "" })),
    funds: funds.map((f: any) => ({ id: String(f.id), name: String(f.name), kind: String(f.kind), status: String(f.status ?? "active") })),
  };
}
