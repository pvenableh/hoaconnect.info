/**
 * The community's law and each fund's rule fields (core/shared/funds/florida.ts).
 * The fields exist only with PAYMENT_OPTIONS=1: without it nothing is read and
 * no rule applies, so no working route breaks before the schema apply.
 */
import { readItems } from "@directus/sdk";
import { floridaLawOf, transferRefusal, type FloridaLaw, type Vote } from "#core/shared/funds/florida";
import { fundLoans } from "#core/shared/funds/between-funds";
import { cents } from "#core/shared/money/charge-corrections";
import { localIsoDate } from "#core/shared/org-timezone";
import { paymentOptionsOn } from "./payment-options";
import { readLoanRows } from "./transfers-screen";

export const RULE_FUND_FIELDS = ["id", "name", "kind", "status", "purpose", "sirs", "shares_operating_account", "assessment_notice", "close_out"] as const;

export interface FundRuleRow {
  id: string;
  name: string;
  kind: string;
  status?: string | null;
  purpose?: string | null;
  sirs?: boolean | null;
  shares_operating_account?: boolean | null;
  assessment_notice?: unknown;
  close_out?: unknown;
}

export interface FundRules {
  on: boolean;
  law: FloridaLaw | null;
  funds: FundRuleRow[];
}

export async function readFundRules(orgId: string): Promise<FundRules> {
  if (!paymentOptionsOn()) return { on: false, law: null, funds: [] };
  const d = getTypedDirectus();
  const [org] = ((await d.request(
    readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } } as never, fields: ["id", "governing_law"] as never, limit: 1 })
  )) ?? []) as any[];
  const funds = ((await d.request(
    readItems("finance_funds" as never, { filter: { organization: { _eq: orgId } } as never, fields: [...RULE_FUND_FIELDS] as never, limit: -1 })
  )) ?? []) as FundRuleRow[];
  return { on: true, law: floridaLawOf(org), funds };
}

const refOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : String(v) || null;

/**
 * The rules again as a transfer is about to count (done.post, a bank pair
 * linked to an approved one, settleTransfer). A transfer proposed before they
 * applied (the flag, the community's law, a fund's SIRS tag) may lack its
 * vote; repayments proposed at the same time may together pass what is left of
 * the loan. Null when it may be recorded done. Reads the new fields only with
 * PAYMENT_OPTIONS=1.
 */
export async function transferDoneRefusal(
  orgId: string,
  transfer: { id: unknown; from_fund: unknown; to_fund: unknown; kind?: unknown; amount: unknown }
): Promise<{ reason: string; message: string } | null> {
  if (!paymentOptionsOn()) return null;
  const [row] = ((await getTypedDirectus().request(
    readItems("fund_transfers" as never, {
      filter: { organization: { _eq: orgId }, id: { _eq: String(transfer.id) } } as never,
      fields: ["id", "vote", "repays"] as never,
      limit: 1,
    })
  )) ?? []) as any[];
  const rules = await readFundRules(orgId);
  const fund = (v: unknown) => rules.funds.find((f) => f.id === refOf(v));
  const today = localIsoDate("America/New_York", new Date());
  const kind = transfer.kind === "bank_move" ? "bank_move" : "fund_move";
  const vote = row?.vote && typeof row.vote === "object" ? (row.vote as Vote) : null;
  const refusal = transferRefusal({ law: rules.law, from: fund(transfer.from_fund), to: fund(transfer.to_fund), kind, vote, today });
  if (refusal) return { reason: refusal.reason, message: refusal.message };
  const repays = refOf(row?.repays);
  if (repays) {
    const loan = fundLoans(await readLoanRows(orgId), today).loans.find((l) => l.id === repays);
    if (!loan || cents(transfer.amount as number) > loan.outstandingCents) {
      return { reason: "repays_too_much", message: loan && loan.outstandingCents > 0 ? `Only $${(loan.outstandingCents / 100).toFixed(2)} of that loan is left to repay.` : "That loan has nothing left to repay." };
    }
  }
  return null;
}
