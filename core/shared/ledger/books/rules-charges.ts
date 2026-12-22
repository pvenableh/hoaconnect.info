/**
 * Posting rules for charges and what is taken off them: L1–L3 (falls due, with
 * G9's due-day line), L14 (credit memo), L15 (waive), L16 (cancel), L17
 * (correct), L27 (payment plan), L35 (interest taken back).
 * docs/spec-fund-ledger.md §4. Package L.1.
 *
 * Pure: plain rows in, draft entries out.
 */
import { incomeAccountFor, type ChargeType } from "../chart";
import {
  assertCents,
  fundOf,
  laterDay,
  makeEntry,
  reverseEntry,
  sourceKey,
  type DraftEntry,
  type DraftLine,
  type LedgerContext,
} from "./draft";
import { assertValidEntry } from "./validate";

/** The parts of a `payment_requests` row the rules read. Amounts in cents. */
export interface ChargeRow {
  id: string;
  fund: string | null;
  member: string;
  unit?: string | null;
  request_type: ChargeType;
  /** `amount` today, after any cut. */
  amount_cents: number;
  /** `waived`: the cut kept on the charge (L15). */
  waived_cents?: number | null;
  due_date: string;
  status?: string | null;
  /** `origin`; a missing value is read as `app`. */
  origin?: string | null;
  source?: string | null;
}

/** L1's source filter: the charges that post when they fall due. */
export function chargePostsWhenDue(c: Pick<ChargeRow, "status" | "origin" | "source" | "request_type">): boolean {
  if (c.status === "draft" || c.status === "canceled") return false;
  if ((c.origin ?? "app") !== "app") return false;
  // `source = opening` and `balance_forward` are in the opening entry (L28); `source = plan` came in through L27 (§5).
  if (c.source === "opening" || c.source === "plan") return false;
  return c.request_type !== "balance_forward";
}

function ruleForChargeType(type: ChargeType): "L1" | "L2" | "L3" {
  if (type === "monthly_dues") return "L1";
  if (type === "assessment") return "L2";
  return "L3";
}

function receivable(charge: ChargeRow, fund: string, cents: number): DraftLine {
  return { account: "1100", fund, amount_cents: cents, charge: charge.id, member: charge.member, unit: charge.unit ?? null };
}

function chargeDueLines(charge: ChargeRow, ctx: LedgerContext, paidAheadCents: number): DraftLine[] {
  const fund = fundOf(charge.fund, ctx);
  // L15: L1 posts the full amount before any cut, so the waiver stays visible.
  const gross = charge.amount_cents + (charge.waived_cents ?? 0);
  assertCents(gross);
  assertCents(paidAheadCents, "paid-ahead amount");
  const lines: DraftLine[] = [receivable(charge, fund, gross), { account: incomeAccountFor(charge.request_type), fund, amount_cents: -gross }];
  if (paidAheadCents) {
    // G9: what was paid ahead on this charge moves from 2100 to clear its receivable on the due day.
    lines.push({ account: "2100", fund, amount_cents: paidAheadCents, charge: charge.id, member: charge.member, unit: charge.unit ?? null });
    lines.push(receivable(charge, fund, -paidAheadCents));
  }
  return lines;
}

export interface ChargeDueOptions {
  /** G9: the sum of `2100` credited on this charge before it fell due. */
  paidAheadCents?: number;
}

/**
 * L1 / L2 / L3: a charge falls due. Dr `1100` (charge, member, unit), Cr income
 * by `request_type`, both in the charge's fund, dated `due_date`; with G9's
 * Dr `2100` / Cr `1100` for what was paid ahead. Null when the charge does not
 * post (§5). The rule id follows the type: dues L1, assessment L2, other L3.
 */
export function postChargeDue(charge: ChargeRow, ctx: LedgerContext, opts: ChargeDueOptions = {}): DraftEntry | null {
  if (!chargePostsWhenDue(charge)) return null;
  const rule = ruleForChargeType(charge.request_type);
  return assertValidEntry(
    makeEntry(
      {
        rule,
        source_collection: "payment_requests",
        source_id: charge.id,
        source_key: sourceKey(rule, "payment_requests", charge.id),
        entry_date: charge.due_date,
      },
      chargeDueLines(charge, ctx, opts.paidAheadCents ?? 0),
    ),
  );
}

function assertType(charge: ChargeRow, rule: "L1" | "L2" | "L3"): void {
  if (ruleForChargeType(charge.request_type) !== rule) throw new Error(`${charge.request_type} charges post by ${ruleForChargeType(charge.request_type)}, not ${rule}`);
}

/** L1 — a dues charge (`monthly_dues`) falls due. */
export function postL1ChargeDue(charge: ChargeRow, ctx: LedgerContext, opts: ChargeDueOptions = {}): DraftEntry | null {
  assertType(charge, "L1");
  return postChargeDue(charge, ctx, opts);
}

/** L2 — a special assessment charge falls due (income 4010, in the assessment's fund). */
export function postL2AssessmentDue(charge: ChargeRow, ctx: LedgerContext, opts: ChargeDueOptions = {}): DraftEntry | null {
  assertType(charge, "L2");
  return postChargeDue(charge, ctx, opts);
}

/** L3 — a late fee, interest, fine, collection cost or other charge falls due. */
export function postL3FeeDue(charge: ChargeRow, ctx: LedgerContext, opts: ChargeDueOptions = {}): DraftEntry | null {
  assertType(charge, "L3");
  return postChargeDue(charge, ctx, opts);
}

/** An allocation of a credit memo (L14). Amount in cents, positive. */
export interface CreditMemoAllocation {
  kind: "payment" | "credit";
  fund: string | null;
  amount_cents: number;
  member: string;
  charge?: string | null;
  unit?: string | null;
  /** G9: false when the charge's L1 has not posted yet. */
  charge_due_posted?: boolean;
}

/**
 * The credit side of an owner allocation: Cr `1100` on a posted charge, Cr
 * `2100` with the charge when it has not fallen due (G9), Cr `2100` with the
 * member only for kind `credit`. `cents` is the allocation's signed amount.
 */
export function ownerCreditLine(
  a: { kind: "payment" | "credit"; member: string; charge?: string | null; unit?: string | null; charge_due_posted?: boolean },
  fund: string,
  cents: number,
): DraftLine {
  if (a.kind === "credit") return { account: "2100", fund, amount_cents: -cents, member: a.member };
  if (!a.charge) throw new Error("A payment allocation needs its charge");
  const refs = { charge: a.charge, member: a.member, unit: a.unit ?? null };
  if (a.charge_due_posted === false) return { account: "2100", fund, amount_cents: -cents, ...refs };
  return { account: "1100", fund, amount_cents: -cents, ...refs };
}

/**
 * L14 — a credit given to a household (credit memo). Dated the approval's
 * decision day. Dr `4900`, Cr `1100` (kind `payment`) or `2100` (kind
 * `credit`), in each allocation's fund. No cash.
 */
export function postL14CreditMemo(
  tx: { id: string; decided_on: string; approval?: string | null },
  allocations: readonly CreditMemoAllocation[],
  ctx: LedgerContext,
): DraftEntry {
  const lines: DraftLine[] = [];
  for (const a of allocations) {
    const fund = fundOf(a.fund, ctx);
    lines.push({ account: "4900", fund, amount_cents: a.amount_cents });
    lines.push(ownerCreditLine(a, fund, a.amount_cents));
  }
  return assertValidEntry(
    makeEntry(
      {
        rule: "L14",
        source_collection: "payment_transactions",
        source_id: tx.id,
        source_key: sourceKey("L14", "payment_transactions", tx.id),
        entry_date: tx.decided_on,
        approval: tx.approval ?? null,
      },
      lines,
    ),
  );
}

/**
 * L15 — a charge is waived or written off (`money_approvals` kind `waive`,
 * applied). Dr `4900`, Cr `1100` in the charge's fund. Dated the decision day,
 * or the charge's due day when decided before it fell due.
 */
export function postL15Waive(
  approval: { id: string; decided_on: string },
  charge: ChargeRow,
  cutCents: number,
  ctx: LedgerContext,
): DraftEntry {
  const fund = fundOf(charge.fund, ctx);
  return assertValidEntry(
    makeEntry(
      {
        rule: "L15",
        source_collection: "money_approvals",
        source_id: approval.id,
        source_key: sourceKey("L15", "money_approvals", approval.id),
        entry_date: laterDay(approval.decided_on, charge.due_date),
        approval: approval.id,
      },
      [{ account: "4900", fund, amount_cents: cutCents }, receivable(charge, fund, -cutCents)],
    ),
  );
}

/**
 * L16 — a charge is canceled or voided. The reversal of its L1 (G7) dated the
 * decision day; null when its L1 never posted.
 */
export function postL16Cancel(postedChargeEntry: DraftEntry | null, decidedOn: string, n = 1): DraftEntry | null {
  if (!postedChargeEntry) return null;
  return assertValidEntry(reverseEntry(postedChargeEntry, decidedOn, n, { rule: "L16" }));
}

/**
 * L17 — a posted charge is corrected (amount, fund, owner or type; approval
 * kind `move`). The reversal of its L1 and a new L1 with the new facts, both
 * dated the correction day. An edit before the charge falls due posts nothing:
 * pass null and get [].
 */
export function postL17Correct(
  postedChargeEntry: DraftEntry | null,
  corrected: ChargeRow,
  correctedOn: string,
  n: number,
  ctx: LedgerContext,
  approval?: string | null,
): DraftEntry[] {
  if (!postedChargeEntry) return [];
  const reversal = assertValidEntry(reverseEntry(postedChargeEntry, correctedOn, n, { rule: "L17" }));
  const fresh = assertValidEntry(
    makeEntry(
      {
        rule: "L17",
        source_collection: "payment_requests",
        source_id: corrected.id,
        source_key: sourceKey("L17", "payment_requests", corrected.id, n),
        entry_date: correctedOn,
        approval: approval ?? null,
      },
      chargeDueLines(corrected, ctx, 0),
    ),
  );
  return [reversal, fresh];
}

/** A charge cut or made by a payment plan (L27). */
export interface PlanChargePart {
  charge: string;
  fund: string | null;
  member: string;
  unit?: string | null;
  amount_cents: number;
}

/**
 * L27 — charges moved into a payment plan. Dated the decision day. Cr `1100`
 * for each old charge's cut, Dr `1100` for each instalment charge, member and
 * fund kept. No income line. (The instalments then never post L1.)
 */
export function postL27PaymentPlan(
  approval: { id: string; decided_on: string },
  cuts: readonly PlanChargePart[],
  instalments: readonly PlanChargePart[],
  ctx: LedgerContext,
): DraftEntry {
  const line = (p: PlanChargePart, sign: 1 | -1): DraftLine => ({
    account: "1100",
    fund: fundOf(p.fund, ctx),
    amount_cents: sign * p.amount_cents,
    charge: p.charge,
    member: p.member,
    unit: p.unit ?? null,
  });
  return assertValidEntry(
    makeEntry(
      {
        rule: "L27",
        source_collection: "money_approvals",
        source_id: approval.id,
        source_key: sourceKey("L27", "money_approvals", approval.id),
        entry_date: approval.decided_on,
        approval: approval.id,
      },
      [...instalments.map((p) => line(p, 1)), ...cuts.map((p) => line(p, -1))],
    ),
  );
}

/**
 * L35 — interest the owner already paid is handed back as credit
 * (`takeBackInterest`). Dr `4900`, Cr `2100` (member), in Operating, dated the
 * day it is taken back. Undone (`returnInterestTakenBack`): `reverseEntry`.
 */
export function postL35InterestTakenBack(
  tx: { id: string; taken_back_on: string },
  member: string,
  cents: number,
  ctx: LedgerContext,
): DraftEntry {
  const fund = ctx.operatingFund;
  return assertValidEntry(
    makeEntry(
      {
        rule: "L35",
        source_collection: "payment_transactions",
        source_id: tx.id,
        source_key: sourceKey("L35", "payment_transactions", tx.id),
        entry_date: tx.taken_back_on,
      },
      [
        { account: "4900", fund, amount_cents: cents },
        { account: "2100", fund, amount_cents: -cents, member },
      ],
    ),
  );
}
