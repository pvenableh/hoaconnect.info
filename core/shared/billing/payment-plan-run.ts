/**
 * What happens to a payment plan after it is asked (docs/spec-payment-plans.md
 * §4, §5.5, §7), decided here and carried out by the routes, the billing worker
 * and the allocation write. Pure: no Directus, no clock.
 *
 *   heldByPlans   charges an asked plan holds: no late fee, interest or overdue (§4.6)
 *   planStepOf    paid off, reopened, late or back on track, and who to tell
 *   soldOn        the last day the member owned the home, when they no longer do
 *   dueMoves      the plan charges an ending brings forward (§5.4, §5.5)
 *   planViewOf    the plan as the screens read it
 */
import { planState, type PlanInstallment, type PlanState } from "./payment-plan";
import { formatDay, formatMoney } from "../ledger/entries";
import type { ChargeLike } from "./engine";

export const PLAN_FIELDS = [
  "id", "organization", "member", "member_name", "unit", "status", "open_key", "total_cents", "installments", "covered",
  "moved", "autopay", "note", "approval", "requested_by", "approved_at", "ended_at", "end_reason", "late_since", "notices",
  "date_created",
] as const;

export type PlanStatus = "asked" | "active" | "paid_off" | "ended" | "rejected" | "withdrawn";

export interface PlanNoticeRecord {
  kind: "late" | "paid_off" | "reopened" | "ended";
  n?: number | null;
  at: string;
}

export interface PlanRow {
  id: string;
  organization: string;
  member: string | null;
  member_name: string | null;
  unit: string | null;
  status: PlanStatus;
  open_key: string | null;
  total_cents: number;
  installments: PlanInstallment[];
  covered: string[];
  moved: Array<{ charge: string; fund: string | null; request_type: string; cents: number; amount_before: number }>;
  autopay: boolean;
  note: string | null;
  approval: string | null;
  requested_by: string | null;
  approved_at: string | null;
  ended_at: string | null;
  end_reason: "board" | "sold" | null;
  late_since: string | null;
  notices: PlanNoticeRecord[];
  date_created: string | null;
}

const idOf = (v: unknown): string | null =>
  v == null || v === "" ? null : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : String(v);
const listOf = <T>(raw: unknown): T[] => {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  return Array.isArray(v) ? (v as T[]) : [];
};
const day = (v: unknown) => String(v ?? "").slice(0, 10);

export function planRowOf(raw: any): PlanRow {
  return {
    id: String(raw.id),
    organization: idOf(raw.organization) ?? "",
    member: idOf(raw.member),
    member_name: raw.member_name ?? null,
    unit: idOf(raw.unit),
    status: (raw.status ?? "asked") as PlanStatus,
    open_key: raw.open_key ?? null,
    total_cents: Math.round(Number(raw.total_cents ?? 0)),
    installments: listOf<PlanInstallment>(raw.installments).map((i) => ({ n: Number(i.n), due: day(i.due), cents: Math.round(Number(i.cents)) })),
    covered: listOf<unknown>(raw.covered).map((c) => String(c)),
    moved: listOf<any>(raw.moved),
    autopay: raw.autopay === true,
    note: raw.note ?? null,
    approval: idOf(raw.approval),
    requested_by: idOf(raw.requested_by),
    approved_at: raw.approved_at ?? null,
    ended_at: raw.ended_at ?? null,
    end_reason: raw.end_reason ?? null,
    late_since: raw.late_since ? day(raw.late_since) : null,
    notices: listOf<PlanNoticeRecord>(raw.notices),
    date_created: raw.date_created ?? null,
  };
}

/** `<org>:<member>:<unit>`, unique while a plan is asked or active (§9). */
export const planOpenKey = (orgId: string, member: string, unit: string) => `${orgId}:${member}:${unit}`;

/** The charges every asked plan covers: held from late fees, interest and `overdue` while the board decides (§4.6). */
export function heldByPlans(plans: ReadonlyArray<Pick<PlanRow, "status" | "covered">>): Set<string> {
  return new Set(plans.filter((p) => p.status === "asked").flatMap((p) => p.covered));
}

/** The plans whose charges autopay may carry (§6): on autopay, not ended. */
export function plansOnAutopayOf(plans: ReadonlyArray<Pick<PlanRow, "id" | "status" | "autopay">>): string[] {
  return plans.filter((p) => p.autopay && (p.status === "active" || p.status === "paid_off")).map((p) => p.id);
}

const OPEN = new Set(["active", "partially_paid", "overdue"]);
const owes = (c: Pick<ChargeLike, "status" | "amount_remaining">) => OPEN.has(String(c.status ?? "")) && Math.round(Number(c.amount_remaining ?? 0) * 100) > 0;

/** A plan's own charges, waived and paid ones included (drafts are never billed). */
export const chargesOfPlan = <C extends Pick<ChargeLike, "source" | "source_id" | "status">>(planId: string, charges: readonly C[]): C[] =>
  charges.filter((c) => c.source === "plan" && String(c.source_id ?? "") === planId && c.status !== "draft");

export interface PlanStep {
  /** The row's next fields; null when nothing changes. */
  patch: Partial<Pick<PlanRow, "status" | "late_since" | "ended_at" | "notices" | "open_key">> | null;
  /** Said once: a late installment (by n), paid off, or reopened. */
  tell: Array<{ kind: "late"; n: number; due: string; cents: number } | { kind: "paid_off" } | { kind: "reopened" }>;
  state: PlanState | null;
}

/**
 * Where an active or paid-off plan goes today (§4.1–§4.3, §7). Active with
 * nothing owed on it (paid or waived in full) is paid off; paid off with
 * something owed again (a refund or a return) is active again; an active plan's
 * first late installment is `late_since` and each is said once (`notices`).
 */
export function planStepOf(plan: PlanRow, charges: readonly ChargeLike[], opts: { today: string; graceDays: number; onTheirWay?: Iterable<string>; now: string }): PlanStep {
  const none: PlanStep = { patch: null, tell: [], state: null };
  if (plan.status !== "active" && plan.status !== "paid_off") return none;
  const mine = chargesOfPlan(plan.id, charges);
  // No charges read: nothing to judge (a plan is never active without them).
  if (!mine.length) return none;
  const owing = mine.some(owes);
  const state = planState({ id: plan.id }, mine, opts.today, opts.graceDays, opts.onTheirWay);

  if (!owing) {
    if (plan.status === "paid_off") return { ...none, state };
    return {
      patch: { status: "paid_off", ended_at: opts.now, late_since: null, open_key: null, notices: [...plan.notices, { kind: "paid_off", at: opts.now }] },
      tell: [{ kind: "paid_off" }],
      state,
    };
  }

  const lateSince = state.late[0]?.due ?? null;
  const told = new Set(plan.notices.filter((r) => r.kind === "late").map((r) => Number(r.n)));
  const tell: PlanStep["tell"] = state.late.filter((l) => !told.has(l.n)).map((l) => ({ kind: "late" as const, ...l }));
  const notices = [...plan.notices, ...tell.map((t) => ({ kind: "late" as const, n: (t as { n: number }).n, at: opts.now }))];

  if (plan.status === "paid_off") {
    return {
      patch: {
        status: "active",
        ended_at: null,
        late_since: lateSince,
        open_key: plan.member && plan.unit ? planOpenKey(plan.organization, plan.member, plan.unit) : null,
        notices: [...notices, { kind: "reopened", at: opts.now }],
      },
      tell: [{ kind: "reopened" }, ...tell],
      state,
    };
  }
  const changed = lateSince !== plan.late_since || tell.length > 0;
  return { patch: changed ? { late_since: lateSince, ...(tell.length ? { notices } : {}) } : null, tell, state };
}

export interface OwnerLink {
  member_id?: unknown;
  unit_id?: unknown;
  member_type?: unknown;
  end_date?: string | null;
}

/**
 * The last day the member owned the home, when they no longer do (§5.5); null
 * while they still own it. Gone: the membership is missing, archived or
 * inactive, or no owner link for the home is without an end date. A link that
 * names no type reads the member's own (residencyFor's fallback).
 */
export function soldOn(input: {
  member: { status?: string | null; member_type?: unknown } | null;
  memberId: string;
  unitId: string;
  links: readonly OwnerLink[];
  today: string;
}): string | null {
  const mine = input.links.filter((l) => idOf(l.member_id) === input.memberId && idOf(l.unit_id) === input.unitId);
  const owner = mine.filter((l) => (l.member_type ?? input.member?.member_type ?? "owner") === "owner");
  const gone = !input.member || input.member.status === "archived" || input.member.status === "inactive";
  if (!gone && owner.some((l) => !l.end_date)) return null;
  const ends = owner.map((l) => day(l.end_date)).filter(Boolean).sort();
  return ends.at(-1) ?? day(input.today);
}

/** The plan charges still owed that fall due after `to`: an ending brings them forward to it. */
export function dueMoves<C extends ChargeLike>(planId: string, charges: readonly C[], to: string): C[] {
  return chargesOfPlan(planId, charges).filter((c) => owes(c) && day(c.due_date) > day(to));
}

/** "6 monthly payments of $206.06". */
export function planPaymentsPhrase(installments: readonly PlanInstallment[]): string {
  const n = installments.length;
  return `${n} monthly payments of ${formatMoney((installments[0]?.cents ?? 0) / 100)}`;
}

/** "$206.06 on January 1, …" for the owner's email: every date and amount. */
export const planScheduleLines = (installments: readonly PlanInstallment[]): string[] =>
  installments.map((i) => `Payment ${i.n}: ${formatMoney(i.cents / 100)} due ${formatDay(i.due)}`);

export interface PlanView {
  id: string;
  status: PlanStatus;
  /** Who owes. */
  member: { id: string | null; name: string | null };
  unit: string | null;
  totalCents: number;
  /** The schedule as asked (asked, rejected, withdrawn) or as settled (approved). */
  installments: PlanInstallment[];
  autopay: boolean;
  note: string | null;
  askedAt: string | null;
  approvedAt: string | null;
  endedAt: string | null;
  endReason: "board" | "sold" | null;
  lateSince: string | null;
  /** The charges held while asked. */
  covered: string[];
  approvalId: string | null;
  notices: PlanNoticeRecord[];
  /** Null until approved (no installment charges). */
  state: PlanState | null;
}

export function planViewOf(plan: PlanRow, charges: readonly ChargeLike[], opts: { today: string; graceDays: number; onTheirWay?: Iterable<string> }): PlanView {
  const billed = plan.status === "active" || plan.status === "paid_off" || plan.status === "ended";
  return {
    id: plan.id,
    status: plan.status,
    member: { id: plan.member, name: plan.member_name },
    unit: plan.unit,
    totalCents: plan.total_cents,
    installments: plan.installments,
    autopay: plan.autopay,
    note: plan.note,
    askedAt: plan.date_created,
    approvedAt: plan.approved_at,
    endedAt: plan.ended_at,
    endReason: plan.end_reason,
    lateSince: plan.late_since,
    covered: plan.covered,
    approvalId: plan.approval,
    notices: plan.notices,
    state: billed ? planState({ id: plan.id }, charges, opts.today, opts.graceDays, opts.onTheirWay) : null,
  };
}
