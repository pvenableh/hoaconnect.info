// useChargesResource — owner charges (`payment_requests`) as a resource
// (docs/spec-resource-scaffold.md): the definition `useResource` runs on, and
// its actions: Mark paid, Ask to waive, and the corrections
// (docs/spec-charge-corrections.md): Edit, Withdraw, Move.
//
// Reads go through GET /api/org/money/charges (admins and every board seat,
// `money:read`); nothing here reads or writes `payment_requests` through
// Directus. Mark paid is the server's (POST /api/org/payments/record: admins,
// board seats, managers with `billing`; pages hide it behind `canWrite`). Nobody cancels a charge directly: cancelling gives up income,
// so it is a waiver the board approves like spending
// (docs/spec-money-approvals.md). Ask to waive is for admins and board seats,
// never a manager, which the read says (`canAsk`); a charge whose waiver
// awaits approval shows that instead.
//
// Corrections: an admin (`canCorrect`) edits the words, raises the amount or
// moves a due date before it is due (PATCH), and withdraws a fresh mistake
// within 24 hours. Lowering a charge is a partial waiver; the wrong household
// is a move. Both go to the board, asked by admins and board seats. Each row
// carries what the server would accept (`withdrawable`, `movable`,
// `due_date_lock`, `approval_pending`), so no control shows that would fail.
//
// Shared by the Charges index (`/admin/payments`) and its panel, which passes
// `reuse: true` so opening a charge over the index makes no second request.
import type { ChargeRow } from "./useMoneyReads";
import type { ResourceDefinition } from "./useResource";
import { useResource } from "./useResource";
import { useConfirm } from "./useConfirm";
import { isUpcoming } from "../../shared/home/glances";

export const CHARGE_TYPE_LABEL: Record<string, string> = {
  monthly_dues: "Monthly Dues",
  assessment: "Assessment",
  late_fee: "Late Fee",
  fine: "Fine",
  interest: "Interest",
  collection_cost: "Collection Costs",
  balance_forward: "Balance Forward",
  other: "Other",
};

// Status is meaning, not decoration, so it rides the status tokens rather than
// a hand-picked palette pair per mode — one definition that is already proven
// against both grounds.
export const CHARGE_STATUS_CLASS: Record<string, string> = {
  active: "bg-warning/15 text-warning",
  overdue: "bg-destructive/15 text-destructive",
  partially_paid: "bg-info/15 text-info",
  paid: "bg-success/15 text-success",
  canceled: "t-bg-subtle t-text-muted",
  withdrawn: "t-bg-subtle t-text-muted",
  draft: "t-bg-subtle t-text-muted",
};

/** The status a row shows: a withdrawn charge reads "withdrawn", not "canceled". */
export const chargeStatusOf = (r: Pick<ChargeRow, "status" | "withdrawn_at">) => (r.withdrawn_at ? "withdrawn" : String(r.status ?? ""));

/** The words for a charge's status, the ones a member reads on Pay. */
export const CHARGE_STATUS_LABEL: Record<string, string> = {
  active: "Due",
  overdue: "Overdue",
  partially_paid: "Partially Paid",
  paid: "Paid",
  canceled: "Canceled",
  withdrawn: "Withdrawn",
  draft: "Draft",
};

/** The viewer's calendar day, as YYYY-MM-DD. */
const localDayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * What the status pill says, never the raw value ("active", "partially_paid").
 * An active charge reads by its due day, as Home does (core/shared/home/up-next.ts):
 * "Upcoming" while it is ahead, "Due" on the day, and "Overdue" once the day has
 * passed, even before the stored status catches up.
 */
export function chargeStatusLabel(r: Pick<ChargeRow, "status" | "withdrawn_at" | "due_date">, now = Date.now()): string {
  const s = chargeStatusOf(r);
  if (s === "active" && r.due_date) {
    if (String(r.due_date).slice(0, 10) < localDayKey(now)) return CHARGE_STATUS_LABEL.overdue!;
    if (isUpcoming(r as Parameters<typeof isUpcoming>[0], now)) return "Upcoming";
  }
  return CHARGE_STATUS_LABEL[s] ?? s;
}

/** The pill's colour, which follows its label: a charge that reads Overdue is red. */
export function chargeStatusClass(r: Pick<ChargeRow, "status" | "withdrawn_at" | "due_date">, now = Date.now()): string {
  const key = chargeStatusLabel(r, now) === CHARGE_STATUS_LABEL.overdue ? "overdue" : chargeStatusOf(r);
  return CHARGE_STATUS_CLASS[key] ?? "";
}

/** The status dot's tone (AppStatusDot), which follows its label as the pill's colour does. */
export function chargeStatusTone(r: Pick<ChargeRow, "status" | "withdrawn_at" | "due_date">, now = Date.now()): "neutral" | "good" | "warn" | "bad" {
  const label = chargeStatusLabel(r, now);
  if (label === CHARGE_STATUS_LABEL.overdue) return "bad";
  if (label === CHARGE_STATUS_LABEL.paid) return "good";
  if (label === CHARGE_STATUS_LABEL.active || label === CHARGE_STATUS_LABEL.partially_paid) return "warn";
  return "neutral";
}

/** The type tag, or null when the title already names it ("Monthly dues — January 2027"). */
export function chargeTypeTag(r: Pick<ChargeRow, "request_type" | "title">): string | null {
  const label = CHARGE_TYPE_LABEL[r.request_type as string];
  if (!label) return null;
  return String(r.title || "").toLowerCase().includes(label.toLowerCase()) ? null : label;
}

/** A charge that still asks the member for money. */
export const isOpenCharge = (r: Pick<ChargeRow, "status">) => !["paid", "canceled"].includes(r.status as string);

/** A waiver or move of it awaits the board. */
export const hasPendingApproval = (r: ChargeRow) => !!r.approval_pending || !!r.waiver_pending;

/** What a row shows while the board decides: "Waiver of $50.00 awaiting approval". */
export function pendingLabel(r: ChargeRow): string | null {
  if (!isOpenCharge(r) || !hasPendingApproval(r)) return null;
  const p = r.approval_pending;
  if (p?.kind === "move") return "Move awaiting approval";
  return p?.amount != null ? `Waiver of ${chargeCurrency(p.amount)} awaiting approval` : "Waiver awaiting approval";
}

/** Ask to waive is offered: the caller may ask (admin or board seat), it is open, and nothing of it is waiting. */
export const canAskToWaive = (r: ChargeRow, canAsk: boolean) => canAsk && isOpenCharge(r) && !hasPendingApproval(r);

/** Move is offered: an admin or a board seat, open, nothing paid, nothing waiting (the server's `movable`). */
export const canMoveCharge = (r: ChargeRow, canAsk: boolean) => canAsk && isOpenCharge(r) && r.movable === true;

/** Edit is offered: an admin, on an open charge (the words stay free while the board decides). */
export const canEditCharge = (r: ChargeRow, canCorrect: boolean) => canCorrect && isOpenCharge(r);

/** Withdraw is offered: an admin, inside the 24-hour window (the server's `withdrawable`). */
export const canWithdrawCharge = (r: ChargeRow, canCorrect: boolean) => canCorrect && r.withdrawable === true;

/** The row's overflow menu has something in it. */
export const hasChargeMenu = (r: ChargeRow, canAsk: boolean, canCorrect: boolean) =>
  canEditCharge(r, canCorrect) || canWithdrawCharge(r, canCorrect) || canAskToWaive(r, canAsk) || canMoveCharge(r, canAsk);

export type ChargeSheetMode = "edit" | "waive" | "move";

export function chargeMemberName(m: unknown): string {
  const mm = m && typeof m === "object" ? (m as { first_name?: string; last_name?: string; email?: string }) : null;
  if (!mm) return "—";
  return [mm.first_name, mm.last_name].filter(Boolean).join(" ") || mm.email || "—";
}

export const chargeCurrency = (v?: number | null) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v || 0);

/**
 * What still owes on a charge, in dollars, as the server reckons it: amount
 * less paid (`amount_remaining` can lag), else the remaining, else the amount.
 */
export function remainingOf(r: Pick<ChargeRow, "amount" | "amount_paid" | "amount_remaining" | "status">): number {
  if (r.status === "paid" || r.status === "canceled") return 0;
  const toCents = (v: unknown) => Math.round((Number(v) || 0) * 100);
  const owed =
    r.amount_paid != null ? toCents(r.amount) - toCents(r.amount_paid) : r.amount_remaining != null ? toCents(r.amount_remaining) : toCents(r.amount);
  return Math.max(0, owed) / 100;
}

/** What the record sheet entered; Mark paid alone sends none of it. */
export interface MarkPaidInput {
  /** Dollars; default all the charge still owes. More than it owes is the member's credit. */
  amount?: number;
  method?: "check" | "ach" | "cash" | "money_order" | "wire" | "other";
  reference?: string | null;
  /** YYYY-MM-DD; default today. */
  receivedOn?: string;
  depositId?: string | null;
  notes?: string | null;
}

export function useChargesResource(orgId: Ref<string | null | undefined>, opts: { reuse?: boolean } = {}) {
  const money = useMoneyReads();
  // Shared with the panel (`reuse: true`), which makes no read of its own.
  const canAsk = useState<boolean>("charges:canAsk", () => false);
  const canCorrect = useState<boolean>("charges:canCorrect", () => false);

  const def: ResourceDefinition<ChargeRow> = {
    key: "charges",
    panel: "charge",
    load: async (id) => {
      const res = await money.listChargesWithViewer(id, { limit: 200 });
      canAsk.value = res.canAsk;
      canCorrect.value = res.canCorrect === true;
      return res.charges;
    },
    search: (r) => [chargeMemberName(r.member), r.title, CHARGE_TYPE_LABEL[r.request_type as string]],
    statuses: [
      { value: "outstanding", label: "Outstanding", match: isOpenCharge },
      { value: "paid", label: "Paid", match: (r) => r.status === "paid" },
      { value: "all", label: "All" },
    ],
    filters: {
      type: { initial: "all", match: (r, v) => r.request_type === v },
    },
  };

  const resource = useResource(def, { orgId, reuse: opts.reuse });

  // One id at a time, shared by the row and the panel, so a double click (or a
  // click in both) records one payment.
  const markingId = useState<string | null>("charges:marking", () => null);
  // The replay key per charge until the server answers: a retry after a
  // timeout (the first may have booked) sends the same key, and the server
  // returns the first payment instead of booking a second.
  const markKeys = useState<Record<string, string>>("charges:markKeys", () => ({}));

  /**
   * Record an offline payment of this charge (docs/spec-receivables.md §4):
   * by default all it still owes, received today, as one line on it. The
   * record sheet passes what the recorder entered.
   */
  async function markPaid(r: ChargeRow, input: MarkPaidInput = {}) {
    if (markingId.value) return;
    const memberId = r.member && typeof r.member === "object" ? (r.member as { id?: string }).id : (r.member as string | null | undefined);
    const owed = remainingOf(r);
    const amount = input.amount ?? owed;
    if (!memberId || !(amount > 0)) {
      const { toast } = await import("vue-sonner");
      toast.error(!memberId ? "This charge has no household to record a payment for." : "Nothing is owed on this charge.");
      return;
    }
    markingId.value = r.id;
    const { toast } = await import("vue-sonner");
    const clientKey = (markKeys.value[r.id] ??= crypto.randomUUID());
    try {
      // The offline transaction, the charge's status, and the community's
      // permanent record of the payment all happen in one place —
      // core/server/api/org/payments/record.post.ts. An offline payment is the
      // one that later gets disputed, which is exactly why it needs the record.
      await $fetch("/api/org/payments/record", {
        method: "POST",
        body: {
          orgId: orgId.value,
          memberId,
          amount,
          method: input.method ?? "other",
          ...(input.reference ? { reference: input.reference } : {}),
          receivedOn: input.receivedOn ?? localDayKey(Date.now()),
          lines: [{ chargeId: r.id, amount: Math.min(amount, owed) }],
          ...(input.depositId ? { depositId: input.depositId } : {}),
          ...(input.notes ? { notes: input.notes } : {}),
          clientKey,
        },
      });
      delete markKeys.value[r.id];
      toast.success(amount < owed ? "Payment recorded" : "Marked as paid");
      await resource.refresh();
    } catch (e) {
      console.error("Failed to mark paid:", e);
      const err = e as { data?: { message?: string; statusMessage?: string }; statusCode?: number; message?: string };
      // A refusal (4xx) will not change on a retry: the next attempt is a new payment.
      if (err?.statusCode && err.statusCode < 500) delete markKeys.value[r.id];
      toast.error(err?.data?.message || err?.data?.statusMessage || err?.message || "Failed to mark paid");
    } finally {
      markingId.value = null;
    }
  }

  // One correction in flight at a time, shared by the row, the panel and the sheet.
  const waivingId = useState<string | null>("charges:waiving", () => null);
  const { prompt } = useConfirm();

  const FAILED = "That didn't go through. Try again.";
  /** Run one write against a charge. Throws the words to show when it did not go through. */
  async function write(r: ChargeRow, url: string, method: "POST" | "PATCH", body: Record<string, unknown>, done: string): Promise<void> {
    if (waivingId.value) throw new Error(FAILED);
    waivingId.value = r.id;
    const { toast } = await import("vue-sonner");
    try {
      await $fetch(url, { method, body: { orgId: orgId.value, ...body } });
      toast.success(done);
      await resource.refresh();
    } catch (e) {
      console.error(`Failed: ${method} ${url}`, e);
      throw new Error((e as { data?: { message?: string } })?.data?.message || FAILED, { cause: e });
    } finally {
      waivingId.value = null;
    }
  }

  /** The same, with a toast on failure. True when it went through. */
  async function send(...args: Parameters<typeof write>): Promise<boolean> {
    if (waivingId.value) return false;
    try {
      await write(...args);
      return true;
    } catch (e) {
      const { toast } = await import("vue-sonner");
      toast.error((e as Error).message);
      return false;
    }
  }

  /**
   * Ask the board to waive a charge, all that remains or part of it (an
   * `amount`), with a reason (required). Nothing changes on the charge until
   * the approval is met.
   */
  async function askWaive(r: ChargeRow, input: { reason: string; amount?: number | null }): Promise<boolean> {
    const reason = input.reason?.trim();
    if (!reason || !canAskToWaive(r, canAsk.value)) return false;
    const body: Record<string, unknown> = { reason };
    if (input.amount != null) body.amount = input.amount;
    return send(r, `/api/org/money/charges/${r.id}/waive`, "POST", body, "Sent to the board for approval");
  }

  /** Ask the board to move a charge to the household it belongs to. */
  async function askMove(r: ChargeRow, input: { member: string; reason: string }): Promise<boolean> {
    const reason = input.reason?.trim();
    if (!reason || !input.member || !canMoveCharge(r, canAsk.value)) return false;
    return send(r, `/api/org/money/charges/${r.id}/move`, "POST", { member: input.member, reason }, "Sent to the board for approval");
  }

  /** An admin's correction: only the fields given, and only those that differ, are sent. */
  async function saveCorrection(
    r: ChargeRow,
    input: { title?: string; description?: string | null; notes?: string | null; amount?: number; due_date?: string }
  ): Promise<boolean> {
    if (!canEditCharge(r, canCorrect.value)) return false;
    return send(r, `/api/org/money/charges/${r.id}`, "PATCH", input, "Charge updated");
  }

  /** Withdraw a fresh mistake, with a reason (required). */
  async function withdraw(r: ChargeRow): Promise<boolean> {
    if (waivingId.value || !canWithdrawCharge(r, canCorrect.value)) return false;
    const reason = await prompt({
      title: `Withdraw “${r.title}”?`,
      body: `${chargeMemberName(r.member)} will no longer owe ${chargeCurrency(r.amount_remaining ?? r.amount)}. You can withdraw a charge only within 24 hours of entering it, before anything is paid or reminded. It stays on record as withdrawn.`,
      label: "Why",
      multiline: true,
      required: true,
      maxLength: 1000,
      confirmLabel: "Withdraw Charge",
      // Written before the dialog closes: a refusal shows over the typed reason.
      save: (text) => write(r, `/api/org/money/charges/${r.id}/withdraw`, "POST", { reason: text.trim() }, "Charge withdrawn"),
    });
    return reason != null;
  }

  return { resource, markPaid, markingId, askWaive, askMove, saveCorrection, withdraw, waivingId, canAsk, canCorrect };
}
