/**
 * A household's ways to pay from rows already read (docs/spec-payment-options.md
 * §3.3, §5): what it owes now, its open notices and, in setup D, the other
 * system's last balance. The bill pages, the pay link and the emails call this.
 * Pure.
 */
import { billsOf, type Bill, type BillCharge } from "../billing/bills";
import { chargePartOf, type ApplyOrder } from "../funds/allocate";
import { feeSettingsOf } from "../billing/fee-settings";
import { cents } from "../money/charge-corrections";
import { paymentRulesOf } from "./florida";
import { liveMethods, paymentOptionsOf, setupOf } from "./options";
import type { PayToAccount } from "./pay-to";
import { waysToPay, type WaysCharge, type WaysToPay } from "./ways";

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

export interface HouseholdRows {
  /** The hoa_organizations row, with ORG_PAYMENT_FIELDS. */
  org: Record<string, any>;
  payTo: any[];
  funds: any[];
  /** This household's payment_requests rows. */
  charges: any[];
  /** Ids of charges with a bank payment clearing. */
  onTheirWay?: ReadonlySet<string>;
  /** Charge id → what held credit covers of it, in cents. */
  covers?: ReadonlyMap<string, number>;
  order: ApplyOrder;
  units: ReadonlyArray<{ id: string; label: string; home?: boolean }>;
  /** This household's open payment_notices. */
  notices?: any[];
  /** This household's external_ledger balance rows (setup D). */
  balances?: any[];
}

export interface HouseholdOpts {
  today: string;
  /** "due" (the bill pages), "open" (a statement) or the charges a message names. */
  include?: "due" | "open" | readonly string[];
  /** The charge whose page this is: with nothing due, its own bill is what is shown. */
  charge?: string | null;
  billUrl: string;
  onlineUrl: string | null;
}

/** "Unit 4B" → "4B": the memo's `{unit}` is the number alone. */
const unitNumber = (label: string) => label.replace(/^unit\s+/i, "");

/**
 * What is due now: overdue and due bills with their fees, less credit; nothing on its way.
 * With nothing due, the bill to pay next (`charge`'s own, else the earliest), so a
 * household can always see where to send it before the day it is due.
 */
export function dueNow(rows: HouseholdRows, today: string, include: HouseholdOpts["include"] = "due", charge?: string | null): WaysCharge[] {
  const home = rows.units.find((u) => u.home) ?? (rows.units.length === 1 ? rows.units[0] : undefined);
  const labels = new Map(rows.units.map((u) => [u.id, u.label]));
  const fundOf = new Map<string, string | null>();
  const charges: BillCharge[] = rows.charges.map((c) => {
    const id = String(c.id);
    const unitId = idOf(c.unit);
    const amount = cents(c.amount);
    fundOf.set(id, idOf(c.fund) ?? idOf(rows.funds.find((f) => f.kind === "operating")));
    return {
      id,
      title: String(c.title ?? ""),
      requestType: c.request_type ?? null,
      balancePart: c.request_type === "balance_forward" ? (chargePartOf(c.metadata) === "fees" ? "fees" : "assessments") : null,
      fundId: idOf(c.fund),
      fundName: "",
      unitId,
      unitLabel: unitId ? (labels.get(unitId) ?? (c.unit?.unit_number ? `Unit ${c.unit.unit_number}` : "Unit")) : null,
      dueDate: c.due_date ?? null,
      remainingCents: Math.max(0, amount - cents(c.amount_paid)),
      creditCoversCents: rows.covers?.get(id) ?? 0,
      status: String(c.status ?? ""),
      payable: c.source !== "quickbooks",
      onItsWay: rows.onTheirWay?.has(id) === true,
      parentId: c.source_id ?? null,
      amountCents: amount,
    };
  });
  const book = billsOf(charges, { today, payerKey: "self", order: rows.order, creditCents: 0, home: home ? { id: home.id, label: home.label } : null });
  const bills = book.groups.flatMap((g) => g.bills);
  const ticked = new Set(include === "due" ? (book.defaultTicked.length ? book.defaultTicked : nextBills(bills, charge)) : bills.map((b) => b.key));
  const named = Array.isArray(include) ? new Set(include) : null;
  return bills
    .filter((b) => ticked.has(b.key))
    .flatMap((b) =>
      b.lines
        .filter((l) => l.payable && l.owesCents > 0 && (!named || named.has(l.chargeId)))
        .map((l) => ({
          id: l.chargeId,
          title: b.title,
          cents: l.owesCents,
          fundId: fundOf.get(l.chargeId) ?? null,
          unit: b.unitLabel ? unitNumber(b.unitLabel) : null,
        })),
    );
}

/** Keys of the bills to pay next: the one holding `charge`, else every one on the earliest day. */
function nextBills(bills: readonly Bill[], charge?: string | null): string[] {
  const open = bills.filter((b) => b.chargeIds.length && b.owesCents > 0);
  const own = charge ? open.filter((b) => b.chargeIds.includes(charge)) : [];
  if (own.length) return own.map((b) => b.key);
  const day = open.map((b) => b.dueDate ?? "").sort()[0];
  return open.filter((b) => (b.dueDate ?? "") === day).map((b) => b.key);
}

/** The other system's last balance for the household's homes: the latest day, summed. */
function importedBalance(balances: any[], from: string): WaysToPay["importedBalance"] {
  if (!balances.length) return undefined;
  const day = balances.map((r) => String(r.day).slice(0, 10)).sort().at(-1)!;
  const total = balances.filter((r) => String(r.day).slice(0, 10) === day).reduce((s, r) => s + cents(r.amount), 0);
  return { from, day, cents: total };
}

export function householdWays(rows: HouseholdRows, opts: HouseholdOpts): WaysToPay {
  const { org } = rows;
  const options = paymentOptionsOf(org);
  const { setup } = setupOf(org);
  const payTo: PayToAccount[] = rows.payTo.map((a) => ({ ...a, id: String(a.id), bank_account: idOf(a.bank_account), zelle_qr: idOf(a.zelle_qr) }));
  const funds = rows.funds.map((f) => ({ id: String(f.id), name: String(f.name ?? ""), kind: f.kind ?? null, pay_to: idOf(f.pay_to) }));
  const onlineReady = !!org.stripe_connect_account_id && org.connect_charges_enabled === true;
  const live = liveMethods({ options, payTo: payTo.filter((a) => a.status !== "archived"), funds, onlineReady, quickbooksPayments: null });
  const charges = dueNow(rows, opts.today, opts.include, opts.charge);
  const owedIds = new Set(charges.map((c) => c.id));
  const fee = feeSettingsOf(org);
  const feesOwed = rows.charges.some((c) => owedIds.has(String(c.id)) && ["late_fee", "interest", "collection_cost"].includes(String(c.request_type)));
  const ways = waysToPay({
    options,
    setup,
    live,
    charges,
    funds,
    payTo,
    units: rows.units.map((u) => unitNumber(u.label)),
    onlineUrl: live.includes("online") ? opts.onlineUrl : null,
    feeWords: fee.payer === "community" ? "No fee" : "A fee applies",
    billUrl: opts.billUrl,
    instructions: typeof org.payment_instructions === "string" ? org.payment_instructions : null,
    openNotices: (rows.notices ?? []).map((n) => ({ payTo: idOf(n.pay_to), cents: cents(n.amount) })),
    floridaFeesOwed: feesOwed && paymentRulesOf(org).order === "interest_first",
  });
  if (setup !== "other_system") return ways;
  const balance = importedBalance(rows.balances ?? [], options.external?.label || "your other system");
  return balance ? { ...ways, empty: false, importedBalance: balance } : ways;
}
