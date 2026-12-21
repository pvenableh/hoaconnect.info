/**
 * POST /api/org/funds/transfers — { orgId, transfer: { from_fund, to_fund,
 * amount, reason, kind? } } (docs/spec-funds.md §4, Q8): propose moving money
 * between two funds, or, as `kind: bank_move`, a fund's own money to its bank
 * (no balance changes). `fund_move` when not said. canMoveFunds (an admin, a board seat, a manager with the billing grant).
 *
 * The funds must be different, both this community's and both open (400 each;
 * a foreign fund answers as a missing one). The transfer starts `proposed`
 * and opens a `transfer` approval under the same rule as spending: whoever
 * proposes cannot decide it. A bank move the same as one still proposed or
 * approved (same funds, same amount) is 409 `already_proposed`, so a line on
 * the Transfers page is not proposed twice. The approvers are told. Nothing reaches the
 * Ledger until it is recorded done (done.post.ts); each decision does
 * (money_decision). The author is set in a second write (create-as.ts).
 *
 * A loan between funds (`is_loan`, `repay_by`) and a repayment (`repays`, the
 * loan's id) are fund moves (docs/plan-payment-options.md §3.4). Their fields
 * exist only with PAYMENT_OPTIONS=1; without it they are refused (503) and
 * never named in a write. So are Florida's reserve rules
 * (core/shared/funds/florida.ts): money leaves a reserve only with the owners'
 * `vote` (422), and SIRS money goes to no other use (422).
 */
import { readItems, updateItem } from "@directus/sdk";
import { cents } from "#core/shared/money/charge-corrections";
import { z } from "zod";
import { TRANSFER_KINDS } from "#core/shared/funds/bank-move";
import { transferSubject } from "#core/server/utils/money-approvals";
import { fundLoans } from "#core/shared/funds/between-funds";
import { localIsoDate } from "#core/shared/org-timezone";
import { paymentOptionsOn } from "#core/server/utils/payment-options";
import { readLoanRows } from "#core/server/utils/transfers-screen";
import { readFundRules } from "#core/server/utils/fund-rules";
import { transferRefusal } from "#core/shared/funds/florida";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    transfer: z
      .object({
        from_fund: z.string().min(1, "Pick the fund the money leaves."),
        to_fund: z.string().min(1, "Pick the fund the money enters."),
        amount: z
          .number({ message: "Use a number." })
          .finite()
          .positive("A transfer is over zero.")
          .max(100_000_000, "That is more than a transfer can hold.")
          .refine((n) => Math.round(n * 100) / 100 === n, "Use dollars and cents."),
        reason: z.string().trim().min(1, "Say why the money moves.").max(1000, "Keep the reason to 1000 characters."),
        kind: z.enum(TRANSFER_KINDS, { message: "Say what the money is." }).default("fund_move"),
        is_loan: z.boolean().optional(),
        repay_by: z.string().date("Use a date like 2027-06-30.").optional(),
        repays: z.string().min(1).optional(),
        vote: z
          .object({ held_on: z.string().date("Use a date like 2026-12-01."), result: z.string().trim().min(1, "Say what the owners decided.").max(500, "Keep the result to 500 characters.") })
          .strict()
          .optional(),
      })
      .strict(),
  })
  .strict();

const refuse = (message: string) => createError({ statusCode: 400, message });

/** Florida's reserve rules, then the vote to write; `{}` when none was given. */
async function voteFields(
  orgId: string,
  t: { kind: string; vote?: { held_on: string; result: string } },
  fromId: string,
  toId: string
): Promise<{ vote?: Record<string, unknown> }> {
  if (!paymentOptionsOn()) {
    if (t.vote) throw createError({ statusCode: 503, statusMessage: "payment_options_not_ready", message: "Recording a vote is not set up yet." });
    return {};
  }
  const rules = await readFundRules(orgId);
  const fund = (id: string) => rules.funds.find((f) => f.id === id);
  const refusal = transferRefusal({ law: rules.law, from: fund(fromId), to: fund(toId), kind: t.kind, vote: t.vote, today: localIsoDate("America/New_York", new Date()) });
  if (refusal) throw createError({ statusCode: refusal.statusCode, message: refusal.message, data: { reason: refusal.reason } });
  return t.vote ? { vote: { meeting: null, held_on: t.vote.held_on, result: t.vote.result, document: null } } : {};
}

/** The loan or repayment fields to write; `{}` for a plain transfer. */
async function loanFields(
  orgId: string,
  t: { is_loan?: boolean; repay_by?: string; repays?: string; kind: string; amount: number },
  fromId: string,
  toId: string
): Promise<{ is_loan?: boolean; repay_by?: string; repays?: string }> {
  if (!t.is_loan && !t.repay_by && !t.repays) return {};
  if (!paymentOptionsOn()) {
    throw createError({ statusCode: 503, statusMessage: "payment_options_not_ready", message: "Loans between funds are not set up yet." });
  }
  if (t.kind !== "fund_move") throw refuse("A loan or a repayment moves money between funds.");
  if (t.is_loan && t.repays) throw refuse("A repayment is not a loan of its own.");
  const today = localIsoDate("America/New_York", new Date());
  if (t.is_loan) {
    if (!t.repay_by) throw refuse("Say when the loan is to be repaid.");
    if (t.repay_by < today) throw refuse("Pick a repayment date that has not passed.");
    return { is_loan: true, repay_by: t.repay_by };
  }
  if (!t.repays) throw refuse("A repayment date goes with a loan.");
  const loan = fundLoans(await readLoanRows(orgId), today).loans.find((l) => l.id === t.repays);
  if (!loan || loan.borrower !== fromId || loan.lender !== toId) throw refuse("That loan isn't owed between these two funds.");
  const left = loan.outstandingCents - loan.pendingCents;
  if (Math.round(t.amount * 100) > left) {
    throw refuse(left > 0 ? `Only $${(left / 100).toFixed(2)} of that loan is left to repay.` : "That loan has nothing left to repay.");
  }
  return { repays: t.repays };
}

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, transfer: t } = parsed.data;
  const viewer = await requireFundMove(event, orgId);
  await requireModule(event, orgId, "funds");

  if (t.from_fund === t.to_fund) throw createError({ statusCode: 400, message: "Pick two different funds." });
  const funds = await ensureFunds(orgId);
  const from = await resolveFund(orgId, t.from_fund, funds);
  const to = await resolveFund(orgId, t.to_fund, funds);
  // The same bank move proposed again (a line's button twice, two tabs): the first stands.
  if (t.kind === "bank_move") {
    const open = ((await getTypedDirectus().request(
      readItems("fund_transfers" as never, {
        filter: { organization: { _eq: orgId }, from_fund: { _eq: from.id }, to_fund: { _eq: to.id }, kind: { _eq: "bank_move" }, status: { _in: ["proposed", "approved"] } } as never,
        fields: ["id", "amount"] as never,
        limit: -1,
      })
    )) ?? []) as Array<{ id: string; amount: unknown }>;
    if (open.some((o) => cents(o.amount as number) === cents(t.amount))) {
      throw createError({ statusCode: 409, message: "That bank move is already proposed. It is in the list below.", data: { reason: "already_proposed" } });
    }
  }
  const vote = await voteFields(orgId, t as Parameters<typeof voteFields>[1], from.id, to.id);
  const loan = await loanFields(orgId, t as Parameters<typeof loanFields>[1], from.id, to.id);

  const row = await createAs(
    "fund_transfers",
    { organization: orgId, from_fund: from.id, to_fund: to.id, amount: t.amount, reason: t.reason, kind: t.kind, status: "proposed", proposed_by: viewer.userId, ...loan, ...vote },
    viewer.userId,
    { query: { fields: ["id", "from_fund", "to_fund", "amount", "reason", "status", "kind", "proposed_by", "date_created"] } }
  );

  const seats = await loadCurrentSeats(orgId);
  let opened;
  try {
    opened = await openApproval({ orgId, kind: "transfer", transfer: String(row.id), round: 1, requestedBy: viewer.userId, excluded: [], reason: t.reason, seats });
    await getTypedDirectus().request(updateItem("fund_transfers" as never, row.id as never, { approval: opened.approval.id } as never));
  } catch (e) {
    // A transfer nobody can decide must not sit proposed.
    await getTypedDirectus().request(updateItem("fund_transfers" as never, row.id as never, { status: "void" } as never)).catch(() => null);
    throw e;
  }
  const { approval, view } = opened;
  await notifyApprovers({
    orgId,
    approval,
    view,
    transfer: await transferSubject(orgId, row),
    origin: await safeRequestOrigin(event).catch(() => null),
  });
  return {
    transfer: { id: row.id, from_fund: from.id, to_fund: to.id, amount: t.amount, reason: t.reason, kind: t.kind, status: "proposed", approval: approval.id },
    approval: { id: approval.id, state: view.state, needed: view.needed },
  };
});
