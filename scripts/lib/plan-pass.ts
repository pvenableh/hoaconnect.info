/**
 * The billing worker's payment plans (docs/spec-payment-plans.md §4, §5.5,
 * §7). Before fees, interest, autopay and reminders:
 *
 * - an asked plan holds what it covers (§4.6), and is withdrawn when the home
 *   was sold or nothing is deciding it any more;
 * - a running plan of a sold home ends, what is unpaid due on the last day
 *   owned, and the board is told;
 * - otherwise a plan is stamped paid off, running again, or late, and the
 *   owner (and for a late payment the treasurer) told once.
 *
 * The rules are pure (core/shared/billing/payment-plan-run.ts); reading,
 * writing and telling are passed in, since the worker has no Nuxt.
 */
import type { ChargeLike } from "../../core/shared/billing/engine";
import { dueMoves, heldByPlans, planStepOf, plansOnAutopayOf, soldOn, type OwnerLink, type PlanRow } from "../../core/shared/billing/payment-plan-run";
import { formatDay, formatMoney } from "../../core/shared/ledger/entries";
import type { OwnerNotice } from "./owner-notices";

/** An ask younger than this may still be opening its approval. */
const ASK_SETTLING_MS = 60 * 60 * 1000;

export interface PlanPassInput {
  plans: PlanRow[];
  /** Every charge of the community, canceled ones too; due dates moved here are moved on these objects. */
  charges: ChargeLike[];
  links: readonly OwnerLink[];
  /** The plans' households, whatever their status. */
  members: Map<string, { status?: string | null; member_type?: unknown }>;
  /** Unit numbers by unit id. */
  units: Map<string, string | null | undefined>;
  /** Plans with an approval still open. */
  deciding: ReadonlySet<string>;
  today: string;
  now: string;
  graceDays: number;
  /** Charges a bank payment is clearing. */
  onTheirWay: ReadonlySet<string>;
  dryRun: boolean;
}

export interface PlanPassDeps {
  patchPlan(planId: string, patch: Record<string, unknown>): Promise<void>;
  patchCharge(chargeId: string, patch: Record<string, unknown>): Promise<void>;
  /** Close the plan's open approvals as superseded. */
  supersede(planId: string): Promise<void>;
  tellOwner(memberId: string, notice: OwnerNotice): Promise<unknown>;
  tellTreasurer(subject: string, message: string): Promise<unknown>;
  /** The HOA Admins and board seats. */
  tellBoard(subject: string, message: string): Promise<unknown>;
  log(line: string): void;
}

export interface PlanPassResult {
  /** Held from late fees, interest, `overdue`, autopay and reminders. */
  held: Set<string>;
  /** Plans whose installments autopay may carry. */
  plansOnAutopay: string[];
}

const unitLabel = (n: unknown): string => {
  const s = String(n ?? "").trim();
  return !s ? "Unit" : /^unit\b/i.test(s) ? s : `Unit ${s}`;
};

export async function runPlanPass(input: PlanPassInput, deps: PlanPassDeps): Promise<PlanPassResult> {
  const { today, now } = input;
  const after: PlanRow[] = [];
  const cta = { label: "See your payments", path: "/payments" };
  const tell = async (memberId: string | null, notice: Omit<OwnerNotice, "cta">) => {
    if (!memberId) return;
    if (input.dryRun) return deps.log(`   plan: would tell member ${memberId}: ${notice.message}`);
    await deps.tellOwner(memberId, { ...notice, cta });
  };

  for (const plan of input.plans) {
    const unit = unitLabel(plan.unit ? input.units.get(plan.unit) : null);
    const who = `${plan.member_name ?? "A household"}'s payment plan for ${unit}`;
    const lastDay =
      plan.member && plan.unit
        ? soldOn({ member: input.members.get(plan.member) ?? null, memberId: plan.member, unitId: plan.unit, links: input.links, today })
        : today;

    if (plan.status === "asked") {
      const orphaned = !input.deciding.has(plan.id) && Date.parse(now) - Date.parse(plan.date_created ?? now) > ASK_SETTLING_MS;
      if (lastDay === null && !orphaned) {
        after.push(plan);
        continue;
      }
      deps.log(`   plan: ${who} withdrawn (${lastDay === null ? "nothing is deciding it" : "the home was sold"})`);
      await deps.patchPlan(plan.id, { status: "withdrawn", open_key: null, ended_at: now });
      await deps.supersede(plan.id);
      if (lastDay !== null) await deps.tellBoard("Payment plan ask closed", `${who} was asked for and not yet decided. The home is no longer theirs, so the ask is closed.`);
      continue;
    }

    if (plan.status === "active" && lastDay !== null) {
      const moving = dueMoves(plan.id, input.charges, lastDay);
      for (const c of moving) {
        await deps.patchCharge(c.id, { due_date: lastDay });
        c.due_date = lastDay;
      }
      const owed = input.charges
        .filter((c) => c.source === "plan" && c.source_id === plan.id && ["active", "partially_paid", "overdue"].includes(String(c.status)))
        .reduce((s, c) => s + Math.round(Number(c.amount_remaining ?? 0) * 100), 0);
      deps.log(`   plan: ${who} ended (sold), ${moving.length} charge(s) due ${lastDay}`);
      await deps.patchPlan(plan.id, {
        status: "ended",
        end_reason: "sold",
        ended_at: now,
        open_key: null,
        late_since: null,
        notices: [...plan.notices, { kind: "ended", at: now }],
      });
      await deps.supersede(plan.id);
      await deps.tellBoard(
        "Payment plan ended: home sold",
        `${who} ended because the home is no longer theirs. ${formatMoney(owed / 100)} is due as of ${formatDay(lastDay)}: include it in the closing figures.`,
      );
      continue;
    }

    const step = planStepOf(plan, input.charges, { today, graceDays: input.graceDays, onTheirWay: input.onTheirWay, now });
    if (step.patch) {
      // A plan opened on the home since keeps the key.
      const taken = step.patch.open_key && input.plans.some((p) => p.id !== plan.id && p.open_key === step.patch!.open_key);
      await deps.patchPlan(plan.id, taken ? { ...step.patch, open_key: null } : step.patch);
      after.push({ ...plan, ...step.patch } as PlanRow);
    } else {
      after.push(plan);
    }
    for (const t of step.tell) {
      deps.log(`   plan: ${who} ${t.kind}${t.kind === "late" ? ` (payment ${t.n})` : ""}`);
      if (t.kind === "paid_off") {
        await tell(plan.member, { notice: "payment_received", subject: "Your payment plan is paid off", message: "Your payment plan is paid off." });
      } else if (t.kind === "reopened") {
        await tell(plan.member, {
          notice: "payment_failed",
          subject: "Your payment plan is running again",
          message: "A payment on your plan was returned or refunded, so the plan is running again. Check what is due.",
        });
      } else {
        const amount = formatMoney(t.cents / 100);
        await tell(plan.member, {
          notice: "payment_failed",
          subject: "A payment on your plan is late",
          message: `Payment ${t.n} of your plan was due ${formatDay(t.due)}. Pay ${amount} to keep it on track.`,
        });
        await deps.tellTreasurer("A payment plan is behind", `${who} is behind: payment ${t.n} (${amount}) was due ${formatDay(t.due)}.`);
      }
    }
  }
  return { held: heldByPlans(after), plansOnAutopay: plansOnAutopayOf(after) };
}
