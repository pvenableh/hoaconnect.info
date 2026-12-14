// One charge, as the resident who owes it reads it on /[slug]/payments/:id:
// the charge, the late fees it drew, the payments that cover it, the board's
// waivers on it, and, once it is paid, the receipt. Pure: the server route
// (core/server/api/org/money/my-charges/[id].get.ts) reads the rows and these
// decide what they say.
//
// A payment is a `payment_transactions` row; which charges it paid, and how
// much of it each took, are its `payment_allocations` rows (docs/spec-funds.md
// §2), written by the webhook and by an admin's "Mark paid"
// (core/server/api/org/payments/record.post.ts: `offline_<client key>`, and
// `manual_<charge id>` on rows from before Phase 3). Stripe payments carry the
// method and last four; offline ones their method, reference and the day they
// were received (docs/spec-receivables.md §2). The older link — the
// transaction's `payment_request` plus the metadata's `charge_ids` — is still
// read by `chargeIdsOf` for the Pay list.
import { num } from "../home/glances";
import { METHOD_LABELS, isCalendarDay, isOfflineMethod, isOfflinePayment } from "../receivables/record";
import { planLineOf } from "./payment-plan";

const dollars = (v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v);

export interface DetailPayment {
  id: string;
  amount?: number | string | null;
  status?: string | null;
  date_created?: string | null;
  stripe_payment_method?: string | null;
  last4?: string | null;
  stripe_payment_intent_id?: string | null;
  stripe_charge_id?: string | null;
  receipt_url?: string | null;
  /** Offline payments (Phase 3): check, ach, cash, …; null reads online, or "recorded" on an old offline row. */
  method?: string | null;
  /** Offline payments: the check or confirmation number, as the recorder wrote it. */
  reference?: string | null;
  /** Offline payments: the day it was received (YYYY-MM-DD). */
  received_on?: string | null;
  /** How many charges this one payment covers (1 unless autopay paid several). */
  covers?: number;
  /** What this payment put on this charge, after any refund (from its allocations). */
  applied?: number;
  /** Who paid it for the owner: their representative. Absent when the owner paid. */
  paid_by?: string;
}

/** A transaction as the server reads it: the links that say which charges it pays. */
export interface StoredPayment extends DetailPayment {
  payment_request?: string | { id: string } | null;
  metadata?: unknown;
}

export interface DetailCharge {
  id: string;
  status?: string | null;
  request_type?: string | null;
  source_id?: string | null;
  amount?: number | string | null;
  amount_paid?: number | string | null;
  paid_at?: string | null;
  waiver?: unknown;
  withdrawn_at?: string | null;
  /** What a payment plan took over from it, in dollars (docs/spec-payment-plans.md §3.5); null when none. */
  moved_to_plan?: number | null;
  /** One fund's part of a plan payment billed in parts: payment n of `of`, and the whole payment in dollars. */
  installment?: { n: number; of: number; amount: number } | null;
}

export interface ChargeReceipt {
  /** When it was paid: the charge's `paid_at`, else the last payment's date. */
  paidOn: string | null;
  amount: number;
  method: string;
  reference: string;
  /** Stripe's own receipt, when one exists. */
  receiptUrl: string | null;
  /** The owner's representative who paid, when one did. */
  paidBy: string | null;
}

/** "Dec 2, 2026", read as the calendar day it names (no timezone shift). */
function dayLabel(d: string): string {
  const [y, m, day] = d.slice(0, 10).split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(y!, m! - 1, day!))
  );
}

/**
 * How a payment was made, in words: "Card ending 4242", "Check 1042, received
 * Dec 2, 2026", "Cash", or "Recorded by your community" for an offline row
 * that says no more (one from before the method field).
 */
export function paymentMethodLabel(p: DetailPayment): string {
  if (isOfflinePayment(p)) {
    if (!isOfflineMethod(p.method)) return "Recorded by your community";
    const ref = p.reference?.trim();
    const how = p.method === "other" ? (ref ? "Payment" : "Payment outside the app") : METHOD_LABELS[p.method];
    const received = p.received_on && isCalendarDay(String(p.received_on).slice(0, 10)) ? `, received ${dayLabel(String(p.received_on))}` : "";
    return `${how}${ref ? ` ${ref}` : ""}${received}`;
  }
  const last4 = p.last4 ? ` ending ${p.last4}` : "";
  if (p.stripe_payment_method === "card") return `Card${last4}`;
  if (p.stripe_payment_method === "us_bank_account") return `Bank account${last4}`;
  return "Online payment";
}

/** The reference a resident quotes if they ask about it. */
export function paymentReference(p: DetailPayment): string {
  if (isOfflinePayment(p)) return p.reference?.trim() || `HOA-${String(p.id).slice(0, 8).toUpperCase()}`;
  return p.stripe_charge_id || p.stripe_payment_intent_id || String(p.id);
}

const time = (d?: string | null) => {
  const t = Date.parse(d ?? "");
  return Number.isFinite(t) ? t : 0;
};

/** `charge_ids` as the webhook reads it: comma-separated, trimmed, each once. */
export function parseChargeIds(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  return [...new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))];
}

/**
 * Stripe caps a metadata value at 500 characters, so a payment covering more
 * than 13 charges cannot carry its ids in one key (found in 2.1). On a Stripe
 * object the ids go in `charge_ids`, then `charge_ids_2`, `charge_ids_3`…,
 * each under the cap; `chargeIdsFromMetadata` reads them back in order. The
 * transaction row in Directus keeps the one joined `charge_ids` key
 * (`bookedMetadata`), which every other reader reads.
 */
export const STRIPE_METADATA_VALUE_MAX = 500;
const CHUNK_KEY = /^charge_ids(?:_(\d+))?$/;

export function chargeIdsMetadata(ids: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  let n = 1;
  let cur = "";
  for (const id of [...new Set(ids.map(String))]) {
    const next = cur ? `${cur},${id}` : id;
    if (next.length > STRIPE_METADATA_VALUE_MAX && cur) {
      out[n === 1 ? "charge_ids" : `charge_ids_${n}`] = cur;
      n++;
      cur = id;
    } else cur = next;
  }
  out[n === 1 ? "charge_ids" : `charge_ids_${n}`] = cur;
  return out;
}

/** Stripe merges metadata on update: each `charge_ids*` key the new metadata drops is unset with "". */
export function clearedChargeIdKeys(had: Record<string, unknown> | null | undefined, next: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of Object.keys(had ?? {})) if (CHUNK_KEY.test(k) && !(k in next)) out[k] = "";
  return out;
}

/** Every charge id a Stripe object's metadata names, across its `charge_ids*` keys. */
export function chargeIdsFromMetadata(md: Record<string, unknown> | null | undefined): string[] {
  const parts = Object.entries(md ?? {})
    .map(([k, v]) => ({ m: CHUNK_KEY.exec(k), v }))
    .filter((p) => p.m)
    .sort((a, b) => Number(a.m![1] ?? 1) - Number(b.m![1] ?? 1))
    .map((p) => (typeof p.v === "string" ? p.v : ""));
  return parseChargeIds(parts.filter(Boolean).join(","));
}

/** A Stripe object's metadata as the transaction row stores it: one joined `charge_ids`. */
export function bookedMetadata(md: Record<string, string> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(md ?? {})) if (!CHUNK_KEY.test(k)) out[k] = v;
  const ids = chargeIdsFromMetadata(md);
  if (ids.length) out.charge_ids = ids.join(",");
  return out;
}

/**
 * A booked metadata object with more charges in its `charge_ids`: the months a
 * pay-ahead payment made as it cleared (spec-payments-owner §2.9.2), so every
 * reader of `charge_ids` finds the payment that paid them.
 */
export function withChargeIds(md: Record<string, string>, extra: readonly string[]): Record<string, string> {
  if (!extra.length) return md;
  const ids = [...new Set([...parseChargeIds(md.charge_ids), ...extra.map(String)])];
  return { ...md, charge_ids: ids.join(",") };
}

/** A JSON field, tolerating a string. */
function metadataOf(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

/** Every charge a payment pays: its `payment_request` and its metadata's `charge_ids` and `payment_request_id`. */
export function chargeIdsOf(p: StoredPayment): string[] {
  const linked = p.payment_request && typeof p.payment_request === "object" ? p.payment_request.id : p.payment_request;
  const meta = metadataOf(p.metadata);
  const ids = [
    ...(linked ? [String(linked)] : []),
    ...(typeof meta.payment_request_id === "string" && meta.payment_request_id ? [meta.payment_request_id] : []),
    ...parseChargeIds(meta.charge_ids),
  ];
  return [...new Set(ids)];
}

/**
 * The payments that went through for this charge, oldest first, found by any
 * charge they cover (not only the first one linked). Each carries `covers`
 * and leaves its metadata behind: the page needs neither the other charges'
 * ids nor the PaymentIntent's keys.
 */
export function paymentsCovering(rows: StoredPayment[], chargeId: string): DetailPayment[] {
  return rows
    .filter((p) => p.status === "succeeded")
    .map((p) => ({ p, ids: chargeIdsOf(p) }))
    .filter(({ ids }) => ids.includes(String(chargeId)))
    .sort((a, b) => time(a.p.date_created) - time(b.p.date_created))
    .map(({ p, ids }) => {
      const { payment_request: _link, metadata: _meta, ...rest } = p;
      return { ...rest, covers: Math.max(1, ids.length) };
    });
}

/** A `payment_allocations` row as the charge page reads it, its transaction expanded. */
export interface StoredAllocation {
  kind?: string | null;
  amount?: number | string | null;
  payment_request?: string | { id: string } | null;
  transaction?: DetailPayment | string | null;
}

const cents = (v: unknown) => Math.round(num(v as number | string | null | undefined) * 100);
const idOf = (v: string | { id: string } | null | undefined) => (v && typeof v === "object" ? v.id : v) ?? null;

/**
 * The payments that went through for this charge, oldest first, from the
 * member's allocation rows: a payment counts when one of its rows is on this
 * charge. `covers` is how many charges the payment paid; `applied` what this
 * charge took of it, net of refunds.
 */
export function paymentsFromAllocations(rows: StoredAllocation[], chargeId: string): DetailPayment[] {
  const byTx = new Map<string, { tx: DetailPayment; rows: StoredAllocation[] }>();
  for (const r of rows) {
    const tx = r.transaction && typeof r.transaction === "object" ? r.transaction : null;
    if (!tx?.id) continue;
    const key = String(tx.id);
    if (!byTx.has(key)) byTx.set(key, { tx, rows: [] });
    byTx.get(key)!.rows.push(r);
  }
  const out: DetailPayment[] = [];
  for (const { tx, rows: mine } of byTx.values()) {
    if (tx.status !== "succeeded") continue;
    const here = mine.filter((r) => String(idOf(r.payment_request) ?? "") === String(chargeId));
    if (!here.length) continue;
    const paid = new Set(
      mine
        .filter((r) => (r.kind === "payment" || r.kind === "credit_applied") && cents(r.amount) > 0 && idOf(r.payment_request))
        .map((r) => String(idOf(r.payment_request)))
    );
    const applied = here.reduce((s, r) => s + cents(r.amount), 0) / 100;
    // The page needs neither the transaction's links nor its PaymentIntent keys.
    const { payment_request: _link, metadata, ...rest } = tx as StoredPayment;
    const paidBy = paidByName(metadata);
    out.push({ ...rest, covers: Math.max(1, paid.size), applied, ...(paidBy ? { paid_by: paidBy } : {}) });
  }
  return out.sort((a, b) => time(a.date_created) - time(b.date_created));
}

/** The representative who paid, as the payment route wrote it (stripe/paymentintent.post.ts). */
function paidByName(raw: unknown): string | null {
  const name = raw && typeof raw === "object" ? (raw as Record<string, unknown>).paid_by_name : null;
  return typeof name === "string" && name.trim() ? name.trim() : null;
}

/** The fund a charge is in, by name: its own, else the community's operating fund. */
export function chargeFundName(
  charge: { fund?: { name?: string | null } | string | null },
  operating: { name?: string | null } | null | undefined
): string | null {
  const own = charge.fund && typeof charge.fund === "object" ? charge.fund.name : null;
  return own || operating?.name || null;
}

/**
 * The receipt, for a paid charge only. A charge paid in parts names each
 * method once. When a payment covers several charges its amount is all of
 * them, so the receipt shows what this charge took (`amount_paid`, else its
 * amount). A paid charge with no payment on file reads "Not recorded".
 */
export function chargeReceipt(charge: DetailCharge, payments: DetailPayment[]): ChargeReceipt | null {
  if (charge.status !== "paid" || charge.withdrawn_at) return null;
  const last = payments[payments.length - 1];
  const shared = payments.some((p) => (p.covers ?? 1) > 1);
  const paidTotal = payments.reduce((s, p) => s + num(p.amount), 0);
  // From allocations, what this charge took is known exactly (an overpayment's
  // credit and other charges' shares left out).
  const applied = Math.round(payments.reduce((s, p) => s + (p.applied ?? 0), 0) * 100) / 100;
  const ownShare = num(charge.amount_paid) || num(charge.amount);
  const methods = [...new Set(payments.map(paymentMethodLabel))];
  return {
    paidOn: charge.paid_at ?? last?.date_created ?? null,
    amount: applied > 0 ? applied : shared || paidTotal <= 0 ? ownShare : paidTotal,
    method: methods.length ? methods.join(", ") : "Not recorded",
    reference: last ? paymentReference(last) : `HOA-${String(charge.id).slice(0, 8).toUpperCase()}`,
    receiptUrl: last?.receipt_url ?? null,
    paidBy: [...new Set(payments.map((p) => p.paid_by).filter(Boolean))].join(", ") || null,
  };
}

/** A charge the board waived in full: canceled, with a waive approval on it. */
export const isWaived = (c: Pick<DetailCharge, "status" | "waiver">) => c.status === "canceled" && !!c.waiver;

/** Closed by a payment plan with nothing paid on it: all of it is owed in the plan's payments instead. */
export const isMovedToPlan = (c: Pick<DetailCharge, "status" | "moved_to_plan">) => c.status === "canceled" && c.moved_to_plan != null;

/**
 * What a payment plan took over from each charge, in cents, by charge id
 * (docs/spec-payment-plans.md §3.5): the plan's `moved` line for a charge
 * that names the plan in `metadata.plan`, else, for one closed with nothing
 * paid, what it still read as owed. Charges no plan closed are left out.
 */
export function movedToPlanCents(
  rows: ReadonlyArray<{ id: unknown; status?: unknown; metadata?: unknown; amount?: unknown; amount_remaining?: unknown }>,
  plans: ReadonlyArray<{ id: unknown; moved?: unknown }>,
): Map<string, number> {
  const lines = new Map<string, number>();
  for (const p of plans) {
    for (const m of Array.isArray(p.moved) ? (p.moved as Array<{ charge?: unknown; cents?: unknown }>) : []) {
      if (m?.charge != null) lines.set(`${String(p.id)}:${String(m.charge)}`, Math.round(Number(m.cents) || 0));
    }
  }
  const out = new Map<string, number>();
  for (const r of rows) {
    const plan = planOfMeta(r.metadata);
    if (!plan) continue;
    const id = String(r.id);
    const line = lines.get(`${plan}:${id}`);
    if (line != null) out.set(id, line);
    else if (r.status === "canceled") out.set(id, Math.round((Number(r.amount_remaining ?? r.amount) || 0) * 100));
  }
  return out;
}

/** The plan a covered charge was moved to (`metadata.plan`), or null. */
export function planOfMeta(metadata: unknown): string | null {
  let m = metadata;
  if (typeof m === "string") {
    try {
      m = JSON.parse(m);
    } catch {
      return null;
    }
  }
  const plan = m && typeof m === "object" ? (m as { plan?: unknown }).plan : null;
  return plan ? String(plan) : null;
}

/**
 * What a resident may see of a waive or move approval on their charge: what
 * it is, where it stands, how much, and when it was decided. Never who asked,
 * who voted, or why.
 */
export interface ChargeApprovalView {
  charge: string;
  kind: "waive" | "move";
  state: string;
  amount: number | null;
  decided_at: string | null;
}

const OPEN = new Set(["pending", "cannot_approve"]);

/** Pick a stored `money_approvals` row down to the resident's view; superseded rounds say nothing. */
export function approvalView(row: {
  charge?: string | { id: string } | null;
  kind?: string | null;
  state?: string | null;
  amount?: number | string | null;
  decided_at?: string | null;
}): ChargeApprovalView | null {
  const charge = row.charge && typeof row.charge === "object" ? row.charge.id : row.charge;
  if (!charge || (row.kind !== "waive" && row.kind !== "move") || !row.state || row.state === "superseded") return null;
  const amount = row.amount == null || row.amount === "" ? null : num(row.amount);
  return { charge: String(charge), kind: row.kind, state: row.state, amount, decided_at: row.decided_at ?? null };
}

/**
 * The line a charge shows for the board's decisions on it: an open waiver or
 * move first ("awaiting the board"), else what an approved waiver took off
 * ("$50.00 waived", or "Waived by the board" for all of it). Declined ones
 * say nothing: the charge still reads as owed.
 */
export function waiverNote(charge: DetailCharge, approvals: ChargeApprovalView[]): string | null {
  const mine = approvals.filter((a) => a.charge === String(charge.id));
  if (mine.some((a) => a.kind === "waive" && OPEN.has(a.state))) return "Waiver requested · awaiting the board";
  if (mine.some((a) => a.kind === "move" && OPEN.has(a.state))) return "A move to another home is awaiting the board";
  if (isWaived(charge)) return "Waived by the board";
  const cut = mine
    .filter((a) => a.kind === "waive" && a.state === "approved" && (a.amount ?? 0) > 0)
    .reduce((s, a) => s + (a.amount ?? 0), 0);
  if (cut > 0) return `${dollars(cut)} waived`;
  if (charge.status === "canceled" && mine.some((a) => a.kind === "waive" && a.state === "approved")) return "Waived by the board";
  return null;
}

/**
 * The read returns the charge and the late fees it drew in one list. Split
 * them: the charge by id, the fees by `source_id`, oldest first as entered.
 */
export function splitChargeAndFees<T extends DetailCharge>(rows: T[], id: string): { charge: T | null; lateFees: T[] } {
  const charge = rows.find((r) => String(r.id) === String(id)) ?? null;
  const lateFees = rows.filter(
    (r) => String(r.id) !== String(id) && r.request_type === "late_fee" && String(r.source_id ?? "") === String(id)
  );
  return { charge, lateFees };
}

/**
 * The Directus filter for one charge and its late fees, narrowed to the
 * caller's own rows in this community: the member policy's own-rows rule
 * (`member.user`), written out because the server reads with its own token.
 */
export function chargeDetailFilter(orgId: string, userId: string, id: string) {
  return detailFilter(orgId, { user: { _eq: userId } }, id);
}
/** The same for a charge billed to `memberIds`: the caller must be shown to manage it (managed.ts). */
export function managedDetailFilter(orgId: string, memberIds: string[], id: string) {
  return detailFilter(orgId, { _in: memberIds }, id);
}

function detailFilter(orgId: string, member: Record<string, unknown>, id: string) {
  return {
    _and: [
      { organization: { _eq: orgId } },
      { member },
      { status: { _neq: "draft" } },
      { _or: [{ id: { _eq: id } }, { _and: [{ source_id: { _eq: id } }, { request_type: { _eq: "late_fee" } }] }] },
    ],
  };
}

type UnitRef = { unit_number?: string | null } | string | null | undefined;
interface MemberUnitRef {
  is_primary_unit?: boolean | null;
  end_date?: string | null;
  unit_id?: UnitRef;
}

const unitNumber = (u: UnitRef) => (u && typeof u === "object" ? u.unit_number || null : null);

/**
 * The home a charge belongs to: its own unit when the charge names one, else
 * the member's primary unit (most charges are billed to the household, with no
 * unit), else their only current one. Null when nothing says.
 */
export function chargeHome(charge: {
  unit?: UnitRef;
  member?: { units?: MemberUnitRef[] | string[] | null } | string | null;
}): string | null {
  const own = unitNumber(charge.unit);
  if (own) return `Unit ${own}`;
  const member = charge.member && typeof charge.member === "object" ? charge.member : null;
  const links = (member?.units ?? []).filter((l): l is MemberUnitRef => !!l && typeof l === "object" && !l.end_date);
  const pick = links.find((l) => l.is_primary_unit) ?? (links.length === 1 ? links[0] : undefined);
  const n = unitNumber(pick?.unit_id);
  return n ? `Unit ${n}` : null;
}

/**
 * A plan payment billed in parts, one charge per fund (docs/spec-payment-plans.md
 * §3.5): which payment this line is part of and the whole payment, so its page
 * says "Part of payment 6 of 6, $106.10 in all" where the bill read $106.10
 * (7.3 walk). Null for any other charge and for a payment billed in one line.
 */
export function planInstallmentOf(
  charge: { id: unknown; source?: unknown; source_id?: unknown; metadata?: unknown },
  siblings: ReadonlyArray<{ id: unknown; source_id?: unknown; metadata?: unknown; amount?: unknown }>,
): { n: number; of: number; amount: number } | null {
  if (charge.source !== "plan" || !charge.source_id) return null;
  const line = planLineOf(charge.metadata);
  if (!line) return null;
  const parts = siblings.filter((r) => String(r.source_id) === String(charge.source_id) && planLineOf(r.metadata)?.n === line.n);
  if (!parts.some((r) => String(r.id) === String(charge.id))) parts.push(charge as (typeof parts)[number]);
  if (parts.length < 2) return null;
  const cents = parts.reduce((sum, r) => sum + (planLineOf(r.metadata)?.cents ?? Math.round((Number(r.amount) || 0) * 100)), 0);
  return { n: line.n, of: line.of, amount: cents / 100 };
}
