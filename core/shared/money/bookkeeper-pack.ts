/**
 * The bookkeeper's pack (docs/spec-payments-desk.md §20, D-49; package 4.10).
 * Pure: from the community's rows to one month's postings, settlements and
 * what has not settled, plus the CSV files the route zips. Integer cents
 * inside; dollars, 2 places, only in the files.
 *
 * Settled means it reached the bank: online money in the month its Stripe
 * payout ARRIVED (`stripe_payouts.status = paid`), offline money in the month
 * its deposit CLOSED. Each settlement's rows net to what reached the bank:
 *
 *   payout  = Σ its payments' (income rows + fee row) + Σ its items' rows
 *   deposit = Σ its payments' income (or unidentified) rows
 *
 * A payment's online fee row is gross = the owner's fee, fee = Stripe's fee +
 * the application fee (only the application fee on a legacy destination
 * charge, where the platform paid Stripe), so its rows net to what it put in
 * the payout, as books rule 17 counts it. Refund and return items post by the
 * reversed allocations (`refund_ref`), disputes and other items whole to
 * "Disputes". A payout our rows cannot explain keeps its gap: the settlement
 * row shows it, never a balancing line.
 *
 * A routed payout (spec-fund-routing §4.7, 6.2b) is manual: Stripe cannot
 * list it, so it settles by its stored `route_lines`, one `route` row per fund
 * ("Sent to Reserve savings"), Operating's line already net of fees. Its
 * payments are not named one by one; an online payment made since routing
 * began counts as settled once a routed payout that arrived by month end was
 * planned on or after the day its money became available.
 *
 * Credit memos are not money and QuickBooks' mirrored rows are QuickBooks'
 * (D-52): neither enters a pack.
 *
 * `stripe-account.csv` (spec-payout-clarity §5.3) is the one file not built
 * from the settlements: it is `stripeHeld`'s movements to month end, with a
 * running balance.
 */
import type { PaymentDebit } from "../funds/route-read";
import { stripeHeld } from "../billing/stripe-held";
import { orgTimeZone } from "../org-timezone";

type Ref = string | { id?: unknown } | null | undefined;

export interface PackTransaction {
  id: string;
  status?: string | null;
  method?: string | null;
  member?: Ref;
  unit?: Ref;
  amount?: unknown;
  convenience_fee?: unknown;
  platform_fee?: unknown;
  stripe_fee?: unknown;
  stripe_payment_intent_id?: string | null;
  stripe_charge_id?: string | null;
  stripe_payment_method?: string | null;
  reference?: string | null;
  received_on?: string | null;
  date_created?: string | null;
  deposit?: Ref;
  payout?: Ref;
  disputed?: string | null;
  unidentified?: boolean | null;
  assigned_at?: string | null;
  qbo_id?: string | null;
  /** When Stripe made its money available (6.2b): a routed payout after it carried it. */
  available_on?: string | null;
  net_amount?: unknown;
  balance_transaction?: string | null;
}

export interface PackAllocation {
  id: string;
  kind: string;
  amount: unknown;
  date?: string | null;
  transaction?: Ref;
  payment_request?: Ref;
  fund?: Ref;
  refund_ref?: string | null;
}

export interface PackCharge {
  id: string;
  title?: string | null;
  request_type?: string | null;
  unit?: Ref;
}

export interface PackFund {
  id: string;
  name?: string | null;
  kind?: string | null;
  accounting_class?: string | null;
}

export interface PackPayout {
  id: string;
  stripe_payout_id?: string | null;
  amount?: unknown;
  status?: string | null;
  arrival_date?: string | null;
  destination_last4?: string | null;
  bank_account?: Ref;
  items?: unknown;
  /** When Stripe's listing was read (4.5a). A payout never read names none of its payments. */
  items_read_at?: string | null;
  /** A routed payout (6.2b): its key and what it carried per fund (`[{ fund, cents }]`). */
  route_key?: string | null;
  route_lines?: unknown;
  date_created?: string | null;
}

export interface PackDeposit {
  id: string;
  status?: string | null;
  deposit_date?: string | null;
  reference?: string | null;
  bank_account?: Ref;
}

export interface PackRows {
  transactions: readonly PackTransaction[];
  allocations: readonly PackAllocation[];
  charges: readonly PackCharge[];
  funds: readonly PackFund[];
  payouts: readonly PackPayout[];
  deposits: readonly PackDeposit[];
  members?: ReadonlyArray<{ id: string; first_name?: string | null; last_name?: string | null; email?: string | null }>;
  units?: ReadonlyArray<{ id: string; unit_number?: string | null }>;
  bankAccounts?: ReadonlyArray<{ id: string; name?: string | null; mask?: string | null }>;
  /** `fund_routing_from` (6.2b): online money from then on settles by routed payouts. */
  routedFrom?: string | null;
  /** The community's time zone: the Stripe account sheet's days. */
  timeZone?: string | null;
  /** Stripe's debits and the payments read, as the last route run stored them. */
  stripeDebits?: readonly PaymentDebit[];
  stripeRead?: ReadonlySet<string>;
}

export const POSTING_KINDS = ["income", "fee", "refund", "return", "dispute", "adjustment", "unidentified", "reclass", "route"] as const;
export type PostingKind = (typeof POSTING_KINDS)[number];

export interface Posting {
  /** `po_…` or `deposit:<id>`; blank for a reclass or an offline return. */
  settlement: string;
  settledOn: string;
  kind: PostingKind;
  method: string;
  receivedOn: string;
  household: string;
  unit: string;
  fundId: string | null;
  fund: string;
  class: string;
  charge: string;
  chargeType: string;
  grossCents: number;
  feeCents: number;
  netCents: number;
  reference: string;
  paymentId: string;
}

export interface Settlement {
  settlement: string;
  kind: "payout" | "deposit";
  id: string;
  settledOn: string;
  bank: string;
  amountCents: number;
  rowsCents: number;
  differenceCents: number;
  /** A payout whose listing was never read from Stripe (a manual payout): its gap is unread, not wrong. */
  unread?: boolean;
}

export type NotSettledWhy = "on_its_way" | "failed" | "disputed" | "unidentified";

export interface NotSettled {
  why: NotSettledWhy;
  words: string;
  amountCents: number;
  date: string;
  household: string;
  method: string;
  reference: string;
  paymentId: string;
}

export interface PackTotals {
  /** What reached the bank: Σ settlement amounts. */
  settledCents: number;
  settlements: number;
  /** Settlements whose rows do not return to zero. */
  unbalanced: number;
  byFund: Array<{ fundId: string; fund: string; class: string; cents: number }>;
  /** Stripe's fee and the application fee (the fee column). */
  feesCents: number;
  /** The owners' fees (the fee rows' gross). */
  ownerFeesCents: number;
  /** Refund and return rows (negative). */
  refundsCents: number;
  unidentifiedCents: number;
  notSettledCount: number;
  notSettledCents: number;
}

export interface Pack {
  month: string;
  postings: Posting[];
  settlements: Settlement[];
  notSettled: NotSettled[];
  totals: PackTotals;
}

// ── Helpers ────────────────────────────────────────────────────────────────

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;
const cents = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v !== "" ? Number(v) : 0;
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const dayOf = (v: unknown): string => (typeof v === "string" ? v.slice(0, 10) : "");

/** `YYYY-MM`, or null. */
export function packMonthOf(v: unknown): string | null {
  const s = String(v ?? "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) return null;
  return s;
}
const inMonth = (day: string, month: string) => day.slice(0, 7) === month;
const afterMonth = (day: string, month: string) => !!day && day.slice(0, 7) > month;
const prevMonth = (month: string): string => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

export const UNIDENTIFIED_CLASS = "Unidentified receipts";
export const DISPUTES_CLASS = "Disputes";

const REFUND_ITEMS = new Set(["refund", "payment_refund", "refund_failure"]);
const RETURN_ITEMS = new Set(["payment_failure_refund"]);
const SKIP_ITEMS = new Set(["unbooked_payment", "destination_payment", "payout"]);

const isOnline = (t: PackTransaction) => !t.method || t.method === "online";
const left = (t: PackTransaction) => t.method === "credit_memo" || !!t.qbo_id;
/** Recorded with no name: it posts to "Unidentified receipts" when it settles, whatever happened later. */
const wasUnidentified = (t: PackTransaction) => t.unidentified === true || !!t.assigned_at;
const paymentDay = (t: PackTransaction) => dayOf(t.received_on) || dayOf(t.date_created);

const METHOD_WORDS: Record<string, string> = {
  check: "check",
  zelle: "zelle",
  ach: "ach",
  cash: "cash",
  money_order: "money order",
  wire: "wire",
  other: "other",
};
export function methodWords(t: Pick<PackTransaction, "method" | "stripe_payment_method">): string {
  if (!t.method || t.method === "online") return t.stripe_payment_method === "us_bank_account" ? "online bank" : "online card";
  return METHOD_WORDS[t.method] ?? t.method;
}

/** `route_lines` as stored: `[{ fund, cents }]` (or a JSON string). */
function routeLines(raw: unknown): Array<{ fundId: string; cents: number }> {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(v)) return [];
  return v
    .filter((l) => l && typeof l === "object")
    .map((l: any) => ({ fundId: String(l.fund ?? l.fundId ?? ""), cents: Math.trunc(Number(l.cents) || 0) }))
    .filter((l) => l.fundId);
}
const isRouted = (p: PackPayout) => !!p.route_key;

function storedItems(raw: unknown): Array<{ type: string; cents: number; ref: string | null; charge?: string }> {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(v)) return [];
  return v
    .filter((i) => i && typeof i === "object")
    .map((i: any) => ({
      type: String(i.type ?? ""),
      cents: typeof i.cents === "number" ? i.cents : cents(i.amount),
      ref: i.ref ? String(i.ref) : null,
      ...(i.charge ? { charge: String(i.charge) } : {}),
    }));
}

const memberNames = (rows: Pick<PackRows, "members">) =>
  new Map((rows.members ?? []).map((m) => [String(m.id), [m.first_name, m.last_name].filter(Boolean).join(" ") || m.email || "A household"]));
/** A payer as `postings.csv` names them. */
const householdOf = (names: ReadonlyMap<string, string>, id: string | null) => (id ? (names.get(id) ?? "A household") : "");

// ── Build ──────────────────────────────────────────────────────────────────

export function buildPack(rows: PackRows, month: string): Pack {
  const end = `${month}-31`;
  const funds = new Map(rows.funds.map((f) => [String(f.id), f]));
  const operating = rows.funds.find((f) => f.kind === "operating") ?? null;
  const fundName = (id: string | null) => (id ? (funds.get(id)?.name ?? "Fund") : "");
  const classOf = (id: string | null) => {
    if (!id) return "";
    const f = funds.get(id);
    return (f?.accounting_class ?? "").trim() || f?.name || "Fund";
  };
  const opId = operating ? String(operating.id) : null;
  const opClass = opId ? classOf(opId) : "Operating";
  const opName = opId ? fundName(opId) : "Operating";
  const charges = new Map(rows.charges.map((c) => [String(c.id), c]));
  const units = new Map((rows.units ?? []).map((u) => [String(u.id), u.unit_number ?? ""]));
  const members = memberNames(rows);
  const banks = new Map((rows.bankAccounts ?? []).map((b) => [String(b.id), b]));
  const household = (t: PackTransaction) => householdOf(members, idOf(t.member));
  const unitLabel = (id: string | null) => (id ? (units.get(id) ?? "") : "");

  const allocsOf = new Map<string, PackAllocation[]>();
  for (const a of rows.allocations) {
    const t = idOf(a.transaction);
    if (t) allocsOf.set(t, [...(allocsOf.get(t) ?? []), a]);
  }
  const txs = rows.transactions.filter((t) => !left(t));
  const txById = new Map(txs.map((t) => [t.id, t]));
  const txByCharge = new Map(txs.filter((t) => t.stripe_charge_id).map((t) => [String(t.stripe_charge_id), t]));

  const postings: Posting[] = [];
  const base = (t: PackTransaction, settlement: string, settledOn: string) => ({
    settlement,
    settledOn,
    method: methodWords(t),
    receivedOn: paymentDay(t),
    household: household(t),
    reference: isOnline(t) ? t.stripe_payment_intent_id || "" : t.reference || "",
    paymentId: t.id,
  });
  const fundRow = (a: PackAllocation, t: PackTransaction) => {
    const fid = idOf(a.fund);
    const chargeId = idOf(a.payment_request);
    const c = chargeId ? charges.get(chargeId) : undefined;
    return {
      unit: unitLabel(idOf(c?.unit) ?? idOf(t.unit)),
      fundId: fid,
      fund: fundName(fid),
      class: classOf(fid),
      charge: c ? c.title || "Charge" : "Held credit",
      chargeType: c ? c.request_type || "other" : "credit",
    };
  };
  /** The money a payment brought in, by fund: its positive payment and credit rows. */
  const incomeAllocs = (t: PackTransaction) =>
    (allocsOf.get(t.id) ?? []).filter((a) => (a.kind === "payment" || a.kind === "credit") && cents(a.amount) > 0);

  const pushIncome = (t: PackTransaction, settlement: string, settledOn: string) => {
    if (wasUnidentified(t)) {
      const g = cents(t.amount);
      postings.push({
        ...base(t, settlement, settledOn),
        household: "",
        kind: "unidentified",
        unit: "",
        fundId: null,
        fund: "",
        class: UNIDENTIFIED_CLASS,
        charge: "Not named yet",
        chargeType: "",
        grossCents: g,
        feeCents: 0,
        netCents: g,
      });
      return;
    }
    for (const a of incomeAllocs(t)) {
      const g = cents(a.amount);
      postings.push({ ...base(t, settlement, settledOn), kind: "income", ...fundRow(a, t), grossCents: g, feeCents: 0, netCents: g });
    }
  };

  const settlements: Settlement[] = [];
  const settledTx = new Set<string>();
  const claimedRefs = new Set<string>();

  // Payouts that arrived in the month.
  for (const p of rows.payouts) {
    const day = dayOf(p.arrival_date);
    if (p.status !== "paid" || !inMonth(day, month)) continue;
    const name = p.stripe_payout_id || `payout:${p.id}`;
    const start = postings.length;
    if (isRouted(p)) {
      // A routed payout: what it carried per fund, as the job stored it.
      for (const l of routeLines(p.route_lines)) {
        postings.push({
          settlement: name, settledOn: day, kind: "route", method: "online", receivedOn: "", household: "", unit: "",
          fundId: l.fundId, fund: fundName(l.fundId), class: classOf(l.fundId), charge: `Sent to ${fundName(l.fundId)}`, chargeType: "",
          grossCents: l.cents, feeCents: 0, netCents: l.cents, reference: p.route_key ?? "", paymentId: "",
        });
      }
      const rowsCents = postings.slice(start).reduce((s, r) => s + r.netCents, 0);
      const amountCents = cents(p.amount);
      const bank = banks.get(idOf(p.bank_account) ?? "");
      const last4 = bank?.mask || p.destination_last4 || "";
      settlements.push({ settlement: name, kind: "payout", id: p.id, settledOn: day, bank: last4 ? `••${last4}` : "", amountCents, rowsCents, differenceCents: amountCents - rowsCents });
      continue;
    }
    const items = storedItems(p.items);
    const destination = new Set(items.filter((i) => i.type === "destination_payment").map((i) => String(i.ref)));
    for (const t of txs) {
      if (idOf(t.payout) !== p.id) continue;
      settledTx.add(t.id);
      pushIncome(t, name, day);
      const ownerFee = Math.max(0, cents(t.convenience_fee));
      const fee = cents(t.platform_fee) + (destination.has(t.id) ? 0 : cents(t.stripe_fee));
      postings.push({
        ...base(t, name, day),
        kind: "fee",
        unit: unitLabel(idOf(t.unit)),
        fundId: opId,
        fund: opName,
        class: opClass,
        charge: ownerFee ? "Owner's fee" : "Processing fee",
        chargeType: "",
        grossCents: ownerFee,
        feeCents: fee,
        netCents: ownerFee - fee,
      });
    }
    for (const i of items) {
      if (SKIP_ITEMS.has(i.type)) continue;
      if (REFUND_ITEMS.has(i.type) || RETURN_ITEMS.has(i.type)) {
        reversalRows(i, name, day, REFUND_ITEMS.has(i.type) ? "refund" : "return");
        continue;
      }
      if (i.type === "application_fee_refund") {
        const t = i.charge ? txByCharge.get(i.charge) : undefined;
        postings.push({
          settlement: name,
          settledOn: day,
          kind: "fee",
          method: t ? methodWords(t) : "",
          receivedOn: t ? paymentDay(t) : "",
          household: t ? household(t) : "",
          unit: "",
          fundId: opId,
          fund: opName,
          class: opClass,
          charge: "Application fee given back",
          chargeType: "",
          grossCents: 0,
          feeCents: -i.cents,
          netCents: i.cents,
          reference: i.ref ?? "",
          paymentId: t?.id ?? "",
        });
        continue;
      }
      const isDispute = /dispute/.test(i.type);
      const t = i.charge ? txByCharge.get(i.charge) : undefined;
      postings.push({
        settlement: name,
        settledOn: day,
        kind: isDispute ? "dispute" : "adjustment",
        method: t ? methodWords(t) : "",
        receivedOn: t ? paymentDay(t) : "",
        household: t ? household(t) : "",
        unit: "",
        fundId: null,
        fund: "",
        class: DISPUTES_CLASS,
        charge: isDispute ? "Dispute" : `Stripe ${i.type.replace(/_/g, " ")}`,
        chargeType: "",
        grossCents: i.cents,
        feeCents: 0,
        netCents: i.cents,
        reference: i.ref ?? "",
        paymentId: t?.id ?? "",
      });
    }
    const rowsCents = postings.slice(start).reduce((s, r) => s + r.netCents, 0);
    const amountCents = cents(p.amount);
    const bank = banks.get(idOf(p.bank_account) ?? "");
    const last4 = bank?.mask || p.destination_last4 || "";
    settlements.push({
      settlement: name, kind: "payout", id: p.id, settledOn: day, bank: last4 ? `••${last4}` : "", amountCents, rowsCents, differenceCents: amountCents - rowsCents,
      ...(p.items_read_at ? {} : { unread: true }),
    });
  }

  /** A refund or return item, by the allocations it reversed; the owner's fee given back as its own row. */
  function reversalRows(i: { type: string; cents: number; ref: string | null; charge?: string }, settlement: string, day: string, kind: "refund" | "return") {
    const byRef = i.ref ? rows.allocations.find((a) => a.refund_ref === `refund:${i.ref}` || a.refund_ref === `refund-failed:${i.ref}`) : undefined;
    const t = (i.charge ? txByCharge.get(i.charge) : undefined) ?? (byRef ? txById.get(idOf(byRef.transaction) ?? "") : undefined);
    if (!t) return; // not booked here: the settlement keeps the gap
    const reversals = (allocsOf.get(t.id) ?? []).filter((a) => a.kind === "refund" && a.refund_ref && !claimedRefs.has(a.refund_ref));
    const groups = new Map<string, PackAllocation[]>();
    for (const a of reversals) groups.set(a.refund_ref!, [...(groups.get(a.refund_ref!) ?? []), a]);
    const fee = Math.max(0, cents(t.convenience_fee));
    const want = [
      ...(i.ref ? [`refund:${i.ref}`, `refund-failed:${i.ref}`] : []),
      ...(kind === "return" ? [`fail:${t.stripe_payment_intent_id}`] : []),
    ];
    let ref = want.find((r) => groups.has(r));
    if (!ref && i.charge) {
      // A refund made in Stripe's dashboard is booked as `<charge>:<refunded to date>`.
      const fits = (r: string) => {
        const total = groups.get(r)!.reduce((s, a) => s + cents(a.amount), 0);
        const gap = total - i.cents; // both negative for a refund
        return gap >= 0 && gap <= fee;
      };
      ref = [...groups.keys()].find((r) => r.startsWith(`${i.charge}:`) && fits(r));
    }
    if (!ref) return;
    claimedRefs.add(ref);
    const list = groups.get(ref)!;
    let sum = 0;
    for (const a of list) {
      const g = cents(a.amount);
      sum += g;
      postings.push({ ...base(t, settlement, day), kind, ...fundRow(a, t), grossCents: g, feeCents: 0, netCents: g, reference: i.ref ?? "" });
    }
    const rest = i.cents - sum;
    if (rest !== 0 && Math.abs(rest) <= fee) {
      postings.push({
        ...base(t, settlement, day),
        kind,
        unit: unitLabel(idOf(t.unit)),
        fundId: opId,
        fund: opName,
        class: opClass,
        charge: "Owner's fee given back",
        chargeType: "",
        grossCents: rest,
        feeCents: 0,
        netCents: rest,
        reference: i.ref ?? "",
      });
    }
  }

  // Deposits that closed in the month.
  for (const d of rows.deposits) {
    const day = dayOf(d.deposit_date);
    if (d.status !== "closed" || !inMonth(day, month)) continue;
    const name = `deposit:${d.id}`;
    const start = postings.length;
    let amountCents = 0;
    for (const t of txs) {
      if (idOf(t.deposit) !== d.id || t.status === "pending" || t.status === "canceled") continue;
      settledTx.add(t.id);
      amountCents += cents(t.amount);
      pushIncome(t, name, day);
    }
    const rowsCents = postings.slice(start).reduce((s, r) => s + r.netCents, 0);
    const bank = banks.get(idOf(d.bank_account) ?? "");
    settlements.push({ settlement: name, kind: "deposit", id: d.id, settledOn: day, bank: bank?.mask ? `••${bank.mask}` : "", amountCents, rowsCents, differenceCents: amountCents - rowsCents });
  }

  // An offline payment taken back (a returned check): no settlement carries it.
  for (const a of rows.allocations) {
    if (a.kind !== "refund" || !String(a.refund_ref ?? "").startsWith("offline:") || !inMonth(dayOf(a.date), month)) continue;
    const t = txById.get(idOf(a.transaction) ?? "");
    if (!t) continue;
    const g = cents(a.amount);
    postings.push({ ...base(t, "", dayOf(a.date)), kind: "return", ...fundRow(a, t), grossCents: g, feeCents: 0, netCents: g });
  }

  // Named in the month: out of "Unidentified receipts", into the funds. No money moves.
  for (const t of txs) {
    const day = dayOf(t.assigned_at);
    if (!day || !inMonth(day, month)) continue;
    const g = cents(t.amount);
    postings.push({ ...base(t, "", day), kind: "reclass", unit: "", fundId: null, fund: "", class: UNIDENTIFIED_CLASS, charge: "Named", chargeType: "", grossCents: -g, feeCents: 0, netCents: -g });
    for (const a of incomeAllocs(t)) {
      const c = cents(a.amount);
      postings.push({ ...base(t, "", day), kind: "reclass", ...fundRow(a, t), grossCents: c, feeCents: 0, netCents: c });
    }
  }

  // ── Not settled by month end ──
  const payouts = new Map(rows.payouts.map((p) => [String(p.id), p]));
  const deposits = new Map(rows.deposits.map((d) => [String(d.id), d]));
  const recent = (day: string) => inMonth(day, month) || inMonth(day, prevMonth(month));
  // Routed payouts that arrived by month end, by the day each was planned.
  const routedArrived = rows.payouts
    .filter((p) => isRouted(p) && p.status === "paid" && dayOf(p.arrival_date) && !afterMonth(dayOf(p.arrival_date), month))
    .map((p) => dayOf(p.date_created) || dayOf(p.arrival_date));
  const routedSince = rows.routedFrom ? String(rows.routedFrom) : null;
  const isRoutedPayment = (t: PackTransaction) => !!routedSince && isOnline(t) && !idOf(t.payout) && String(t.date_created ?? "") >= routedSince;
  const notSettled: NotSettled[] = [];
  const add = (t: PackTransaction, why: NotSettledWhy, words: string) =>
    notSettled.push({
      why,
      words,
      amountCents: cents(t.amount),
      date: paymentDay(t),
      household: household(t),
      method: methodWords(t),
      reference: isOnline(t) ? t.stripe_payment_intent_id || "" : t.reference || "",
      paymentId: t.id,
    });
  for (const t of txs) {
    const day = paymentDay(t);
    if (!day || day > end) continue;
    const assigned = dayOf(t.assigned_at);
    if (t.unidentified === true || (assigned && assigned > end)) {
      add(t, "unidentified", "Received, nobody named yet");
      continue;
    }
    if (settledTx.has(t.id)) continue;
    if (t.disputed === "open") {
      add(t, "disputed", "The payer disputed it");
      continue;
    }
    if (t.status === "failed") {
      if (inMonth(day, month)) add(t, "failed", "It failed");
      continue;
    }
    if (t.status !== "succeeded" && t.status !== "pending") continue;
    if (!recent(day)) continue;
    if (isRoutedPayment(t)) {
      const avail = dayOf(t.available_on);
      const carried = !!avail && routedArrived.some((d) => d >= avail);
      if (!carried) add(t, "on_its_way", t.status === "pending" ? "A bank payment still clearing" : "Waiting for its fund's daily payout");
    } else if (isOnline(t)) {
      const p = payouts.get(idOf(t.payout) ?? "");
      const arrived = p && p.status === "paid" && !afterMonth(dayOf(p.arrival_date), month);
      if (!arrived) add(t, "on_its_way", t.status === "pending" ? "A bank payment still clearing" : p ? "In a payout not yet arrived" : "Not in a payout yet");
    } else {
      const d = deposits.get(idOf(t.deposit) ?? "");
      const closed = d && d.status === "closed" && !afterMonth(dayOf(d.deposit_date), month);
      if (!closed) add(t, "on_its_way", d ? "In a deposit not yet closed" : "Not in a deposit yet");
    }
  }

  // ── Totals ──
  const byFund = new Map<string, { fundId: string; fund: string; class: string; cents: number }>();
  for (const r of postings) {
    if ((r.kind !== "income" && r.kind !== "route") || !r.fundId) continue;
    const f = byFund.get(r.fundId) ?? { fundId: r.fundId, fund: r.fund, class: r.class, cents: 0 };
    f.cents += r.grossCents;
    byFund.set(r.fundId, f);
  }
  const sumOf = (pred: (r: Posting) => boolean, pick: (r: Posting) => number) => postings.filter(pred).reduce((s, r) => s + pick(r), 0);
  const totals: PackTotals = {
    settledCents: settlements.reduce((s, x) => s + x.amountCents, 0),
    settlements: settlements.length,
    unbalanced: settlements.filter((s) => s.differenceCents !== 0).length,
    byFund: [...byFund.values()],
    feesCents: sumOf((r) => r.kind === "fee", (r) => r.feeCents),
    ownerFeesCents: sumOf((r) => r.kind === "fee", (r) => r.grossCents),
    refundsCents: sumOf((r) => r.kind === "refund" || r.kind === "return", (r) => r.grossCents),
    unidentifiedCents: sumOf((r) => r.kind === "unidentified", (r) => r.grossCents),
    notSettledCount: notSettled.length,
    notSettledCents: notSettled.reduce((s, n) => s + n.amountCents, 0),
  };

  return { month, postings, settlements, notSettled, totals };
}

/**
 * Books rule 19 for one month's pack (§11): every settlement returns to
 * $0.00; Σ `income` and `reclass` rows by fund equals the fund income of the
 * settled (and newly named) payments; nothing is both posted and not settled
 * but an unidentified receipt (D-49).
 */
export function packProblems(rows: PackRows, pack: Pack): string[] {
  const problems: string[] = [];
  const usd = (c: number) => `${c < 0 ? "−" : ""}$${(Math.abs(c) / 100).toFixed(2)}`;
  for (const s of pack.settlements) {
    // As rule 17: a payout whose listing was never read cannot be checked against our rows.
    if (s.differenceCents !== 0 && !s.unread) {
      problems.push(`${pack.month} ${s.settlement}: ${usd(s.amountCents)} settled, its rows make ${usd(s.rowsCents)} (${usd(s.differenceCents)})`);
    }
  }
  // Fund income, recomputed from the allocations of what settled and of what was named.
  const settled = new Set(pack.postings.filter((p) => p.settlement && p.kind === "income").map((p) => p.paymentId));
  const named = new Set(pack.postings.filter((p) => p.kind === "reclass").map((p) => p.paymentId));
  const want = new Map<string, number>();
  for (const a of rows.allocations) {
    const t = idOf(a.transaction) ?? "";
    if (!settled.has(t) && !named.has(t)) continue;
    if ((a.kind !== "payment" && a.kind !== "credit") || cents(a.amount) <= 0) continue;
    const f = idOf(a.fund) ?? "";
    want.set(f, (want.get(f) ?? 0) + cents(a.amount));
  }
  const got = new Map<string, number>();
  for (const p of pack.postings) {
    if ((p.kind !== "income" && p.kind !== "reclass") || !p.fundId) continue;
    got.set(p.fundId, (got.get(p.fundId) ?? 0) + p.grossCents);
  }
  for (const f of new Set([...want.keys(), ...got.keys()])) {
    if ((want.get(f) ?? 0) !== (got.get(f) ?? 0)) {
      const name = rows.funds.find((x) => String(x.id) === f)?.name ?? "A fund";
      problems.push(`${pack.month} ${name}: the pack posts ${usd(got.get(f) ?? 0)}, the settled payments' allocations make ${usd(want.get(f) ?? 0)}`);
    }
  }
  // A reclass moves no money: a payment named before its deposit closes is
  // reclassed and still on its way, which is not a double count (4.6).
  const posted = new Set(pack.postings.filter((p) => p.kind !== "unidentified" && p.kind !== "reclass" && p.paymentId).map((p) => p.paymentId));
  for (const n of pack.notSettled) {
    if (n.why !== "unidentified" && posted.has(n.paymentId)) problems.push(`${pack.month} payment ${n.reference || n.paymentId.slice(0, 8)} is both posted and not settled`);
  }
  return problems;
}

/** The months anything settled in: payouts that arrived, deposits that closed. */
export function settledMonths(rows: Pick<PackRows, "payouts" | "deposits" | "transactions">): string[] {
  const out = new Set<string>();
  for (const p of rows.payouts) if (p.status === "paid" && dayOf(p.arrival_date)) out.add(dayOf(p.arrival_date).slice(0, 7));
  for (const d of rows.deposits) if (d.status === "closed" && dayOf(d.deposit_date)) out.add(dayOf(d.deposit_date).slice(0, 7));
  for (const t of rows.transactions) if (dayOf(t.assigned_at)) out.add(dayOf(t.assigned_at).slice(0, 7));
  return [...out].sort();
}

// ── Files ──────────────────────────────────────────────────────────────────

const BOM = "﻿";
const money = (c: number) => (c / 100).toFixed(2);

/** One CSV cell: quoted where needed; text starting with = + - @ gets a leading ' (formula injection). */
export function csvText(v: unknown): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

type Cell = { n: number } | unknown;
const cell = (v: Cell) => (v && typeof v === "object" && "n" in (v as object) ? money((v as { n: number }).n) : csvText(v));
const csvOf = (head: readonly string[], body: ReadonlyArray<readonly Cell[]>) =>
  `${BOM}${[head.map(csvText), ...body.map((r) => r.map(cell))].map((r) => r.join(",")).join("\r\n")}\r\n`;
const n = (c: number) => ({ n: c });

export const POSTING_COLUMNS = [
  "settlement", "settled_on", "kind", "method", "received_on", "household", "unit", "fund", "class", "charge", "charge_type", "gross", "fee", "net", "reference", "payment_id",
] as const;

export function postingsCsv(pack: Pick<Pack, "postings">): string {
  return csvOf(
    POSTING_COLUMNS,
    pack.postings.map((p) => [
      p.settlement, p.settledOn, p.kind, p.method, p.receivedOn, p.household, p.unit, p.fund, p.class, p.charge, p.chargeType,
      n(p.grossCents), n(p.feeCents), n(p.netCents), p.reference, p.paymentId,
    ]),
  );
}

export function settlementsCsv(pack: Pick<Pack, "settlements">): string {
  return csvOf(
    ["settlement", "settled_on", "bank", "amount", "sum_of_rows", "difference"],
    pack.settlements.map((s) => [s.settlement, s.settledOn, s.bank, n(s.amountCents), n(s.rowsCents), n(s.differenceCents)]),
  );
}

export const STRIPE_ACCOUNT_COLUMNS = ["date", "kind", "payer", "reference", "gross", "fees", "net", "balance"] as const;

/**
 * The Stripe account for one month (spec-payout-clarity §5.3): what was with
 * Stripe when it began, then every movement. Read to the month's last day, so
 * the last balance is `stripeHeld`'s `withStripeNow` then. A payout leaves on
 * the day it arrived; one that failed makes no row.
 */
export function stripeAccountCsv(rows: PackRows, month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const start = `${month}-01`;
  const held = stripeHeld(
    { transactions: rows.transactions, allocations: rows.allocations, payouts: rows.payouts, debits: rows.stripeDebits, stripeRead: rows.stripeRead },
    { asOf: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10), timeZone: orgTimeZone({ timezone: rows.timeZone }) },
  );
  const names = memberNames(rows);
  let balance = held.rows.filter((r) => r.date < start).reduce((s, r) => s + r.netCents, 0);
  const body: Cell[][] = [[start, "opening", "", "", "", "", n(balance), n(balance)]];
  for (const r of held.rows) {
    if (r.date < start) continue;
    balance += r.netCents;
    body.push([
      r.date, r.kind, householdOf(names, r.memberId ?? null), r.reference,
      r.grossCents == null ? "" : n(r.grossCents), r.feesCents == null ? "" : n(r.feesCents), n(r.netCents), n(balance),
    ]);
  }
  return csvOf(STRIPE_ACCOUNT_COLUMNS, body);
}

const WHY_WORDS: Record<NotSettledWhy, string> = { on_its_way: "on its way", failed: "failed", disputed: "disputed", unidentified: "unidentified" };

export function notSettledCsv(pack: Pick<Pack, "notSettled">): string {
  return csvOf(
    ["status", "amount", "date", "household", "method", "reference", "why", "payment_id"],
    pack.notSettled.map((x) => [WHY_WORDS[x.why], n(x.amountCents), x.date, x.household, x.method, x.reference, x.words, x.paymentId]),
  );
}

export function readMe(pack: Pack, info: { community: string; madeAt: string; madeBy: string; pastFiles?: readonly string[] }): string {
  const usd = (c: number) => `$${money(c)}`;
  const gaps = pack.settlements.filter((s) => s.differenceCents !== 0);
  return [
    `Bookkeeper's pack: ${info.community}, ${pack.month}`,
    `Made ${info.madeAt} by ${info.madeBy}.`,
    "",
    "postings.csv: one row per allocation of the money that reached the bank this month (a Stripe payout that arrived, or a deposit that closed), the fees apart.",
    "  income: post to the income account for its charge_type, by class.",
    "  fee: gross is the owner's fee (to fee income); the fee column is Stripe's and the platform's fee (to bank charges).",
    "  refund / return: money given back, negative, by class as it was booked.",
    "  dispute / adjustment: Stripe's items, to class Disputes.",
    "  unidentified: money received before anyone named the payer. Post it to a suspense account; a later pack reclasses it.",
    "  reclass: in the month a receipt is named, out of Unidentified receipts and into the funds. No money moves, so these rows have no settlement.",
    ...(pack.postings.some((p) => p.kind === "route")
      ? ["  route: a routed payout (each fund's money to its own bank account), one row per fund: what it sent that fund, Operating's row already net of Stripe's and the platform's fees. Its payments are not listed one by one."]
      : []),
    "  net = gross - fee. The rows of one payment share a payment_id.",
    "",
    "settlements.csv: one row per payout or deposit. amount is what reached the bank; sum_of_rows is the postings' net; difference should be 0.00.",
    ...(gaps.length
      ? [
          "",
          "These do not return to zero; the difference is money our books cannot explain yet:",
          ...gaps.map((g) => `  ${g.settlement}: ${usd(g.differenceCents)}${g.unread ? " (Stripe's list of what this payout carried was never read, so none of its payments are named)" : ""}`),
        ]
      : []),
    "",
    "not-settled.csv: money received by month end that had not reached the bank: on its way (a payment received this month or last, not yet in an arrived payout or a closed deposit), failed, disputed, and unidentified receipts (listed here and, once deposited, in postings too).",
    "",
    "stripe-account.csv: every movement in the Stripe account this month, with a running balance. A payout leaves on the day it reached the bank. The last balance is what was with Stripe at month end: waiting, plus payouts on their way.",
    "",
    ...(info.pastFiles?.length
      ? [
          `${info.pastFiles.join(", ")}: the years before the books started, from old bank statements, labelled on Past Years. Not reviewed and not in the books: one row per labelled line; a -compared file sets them beside the old treasurer's records.`,
          "",
        ]
      : []),
    `Settled ${usd(pack.totals.settledCents)} in ${pack.totals.settlements} settlement${pack.totals.settlements === 1 ? "" : "s"}. Fees ${usd(pack.totals.feesCents)}. ${pack.totals.notSettledCount} not settled, ${usd(pack.totals.notSettledCents)}.`,
    "",
  ].join("\r\n");
}

/** The file name: `hoa-<slug>-<YYYY-MM>-bookkeeper.zip`. */
export const packFileName = (slug: string | null | undefined, month: string) =>
  `hoa-${String(slug || "community").replace(/[^a-z0-9-]/gi, "-")}-${month}-bookkeeper.zip`;
