/**
 * Derive the ledger from source rows, and plan what to save (docs/spec-fund-ledger.md §8, package L.2).
 *
 * `deriveLedger` is the pure half of the writer and of the rebuild: given a
 * community's money rows it returns the entry each event posts under the
 * current rules. `planPosting` compares that with what is stored and says what
 * to write: new entries, and for a source that changed, a reversal of the
 * stored entry and a re-post (spec §1 rule 5: entries are never edited).
 *
  * Covered here: L1–L3 (with G9), L4, L5, L7 (with L8, G9), L6, L14, L18, L20, L21.
 * Events whose inputs the money rows do not carry on their own (refunds,
 * disputes, payouts, unidentified money, loans, openings,
 * waivers, plans) are not derived yet; `skipped` counts them so a caller can
 * say so. A rule that hits a spec gap is listed in `gaps`, never guessed.
 *
 * Pure: no I/O, no clock.
 */
import { isCountedMoney } from "../../money/summary";
import { applyLockedMonths, laterDay, makeEntry, paymentRuleFor, placeInOpenMonth, reverseEntry, type DraftEntry, type DraftLine, type LedgerContext, type PaymentMethod, type BankRef } from "./draft";
import { postChargeDue, postL14CreditMemo, type ChargeRow } from "./rules-charges";
import { postPaymentReceived, postL6Deposit, type OwnerAllocation, type ReceivedPayment, type FundShare } from "./rules-money";
import { postL18ExpensePaid } from "./rules-spending";
import { postL20FundMove, postL21BankMove } from "./rules-funds";
import { makeLandedBank, type LandedRows } from "./landed-bank";

type Ref = string | { id?: unknown } | null | undefined;
const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);
/** Dollars (a number or numeric string) to whole cents. */
export const toCents = (v: unknown): number => Math.round(Number(v ?? 0) * 100) || 0;
const day = (v: string | null | undefined): string | null => (v ? String(v).slice(0, 10) : null);

export interface SrcCharge {
  id: string;
  status?: string | null;
  member?: Ref;
  unit?: Ref;
  fund?: Ref;
  amount?: unknown;
  due_date?: string | null;
  request_type?: string | null;
  origin?: string | null;
  source?: string | null;
}
export interface SrcTransaction {
  id: string;
  status?: string | null;
  method?: string | null;
  convenience_fee?: unknown;
  stripe_fee?: unknown;
  platform_fee?: unknown;
  livemode?: boolean | null;
  received_on?: string | null;
  date_created?: string | null;
  deposit?: Ref;
  unidentified?: boolean | null;
  origin?: string | null;
  metadata?: unknown;
  /** `bank_row:<bank row id>:<n>` on a payment recorded from a bank row (G4). */
  dedupe_key?: string | null;
  /** Call 43: the bank account a direct payment was first posted to; kept for good, so a setting change never moves it. */
  landed_bank_account?: Ref;
}
export interface SrcAllocation {
  id: string;
  kind: string;
  amount: unknown;
  date?: string | null;
  transaction?: Ref;
  payment_request?: Ref;
  fund?: Ref;
  member?: Ref;
}
export interface SrcExpense {
  id: string;
  status?: string | null;
  category?: string | null;
  fund?: Ref;
  amount?: unknown;
  paid_date?: string | null;
  /** The bank account it was paid from, when not the fund's own (L18, L19). */
  paid_at_bank?: Ref;
}
export interface SrcTransfer {
  id: string;
  status?: string | null;
  kind?: string | null;
  from_fund?: Ref;
  to_fund?: Ref;
  amount?: unknown;
  date?: string | null;
  from_account?: Ref;
  to_account?: Ref;
  is_loan?: boolean | null;
  repays?: Ref;
}
export interface SrcDeposit {
  id: string;
  status?: string | null;
  deposit_date?: string | null;
  closed_at?: string | null;
  bank_account?: Ref;
}

export interface DeriveInput {
  /** The Operating fund's id. */
  operatingFund: string;
  /** The community's local today (`YYYY-MM-DD`). */
  today: string;
  /** The community's Stripe mode, for `isCountedMoney`. */
  mode: "test" | "live" | null;
  /** `receives_payments` is a setting for today, never read to post (G4): changing it must not move history. */
  bankAccounts: ReadonlyArray<{ id: string; fund?: Ref; receives_payments?: boolean | null }>;
  charges: readonly SrcCharge[];
  transactions: readonly SrcTransaction[];
  allocations: readonly SrcAllocation[];
  expenses: readonly SrcExpense[];
  transfers: readonly SrcTransfer[];
  deposits: readonly SrcDeposit[];
  /** What says where each Zelle, ACH or wire landed (G4, landed-bank.ts). */
  landed?: LandedRows;
}

export interface DeriveResult {
  entries: DraftEntry[];
  /** Sources a rule could not post because the spec is silent (never guessed). */
  gaps: Array<{ rule: string; source: string; message: string }>;
  /** Counts of source rows left to later work, by reason. */
  skipped: Record<string, number>;
  /** Call 43: direct payments whose landed account is not stored yet (or differs), for the writer to save after posting. */
  landedStore?: Array<{ transaction: string; bank_account: string }>;
}

const METHODS = new Set<string>(["online", "check", "cash", "money_order", "zelle", "ach", "wire", "other"]);

/** What every derivation shares: the collector for entries, gaps and skips, and the lookups by id. */
export function makeDeriveBase(input: DeriveInput) {
  const ctx: LedgerContext = { operatingFund: input.operatingFund };
  const entries: DraftEntry[] = [];
  const gaps: DeriveResult["gaps"] = [];
  const skipped: Record<string, number> = {};
  const skip = (why: string) => (skipped[why] = (skipped[why] ?? 0) + 1);
  const guarded = (rule: string, source: string, make: () => DraftEntry | DraftEntry[] | null) => {
    try {
      const got = make();
      if (got) entries.push(...(Array.isArray(got) ? got : [got]));
    } catch (err) {
      gaps.push({ rule, source, message: err instanceof Error ? err.message : String(err) });
    }
  };

  const bankRef = (id: string | null): BankRef | null => {
    if (!id) return null;
    const b = input.bankAccounts.find((x) => x.id === id);
    return b ? { id: b.id, fund: idOf(b.fund) } : null;
  };
  const banks = [...input.bankAccounts].sort((a, b) => a.id.localeCompare(b.id));
  const ownBank = (fund: string): BankRef | null => {
    const mine = banks.find((b) => (idOf(b.fund) ?? input.operatingFund) === fund);
    if (mine) return { id: mine.id, fund: idOf(mine.fund) };
    const op = banks.find((b) => (idOf(b.fund) ?? input.operatingFund) === input.operatingFund);
    return op ? { id: op.id, fund: idOf(op.fund) } : null;
  };

  const chargeById = new Map(input.charges.map((c) => [c.id, c]));
  const allocsByTx = new Map<string, SrcAllocation[]>();
  for (const a of input.allocations) {
    const t = idOf(a.transaction);
    if (t) allocsByTx.set(t, [...(allocsByTx.get(t) ?? []), a]);
  }
  const landedOf = makeLandedBank({ operatingFund: input.operatingFund, bankAccounts: banks, deposits: input.deposits, landed: input.landed, bankRef, ownBank });
  /** G4: the bank account a direct payment landed in. Throws (a gap) when its record names one the ledger cannot use. */
  const landedStore = new Map<string, string>();
  const landedBank = (t: SrcTransaction): BankRef => {
    const bank = landedOf(t, (allocsByTx.get(t.id) ?? []).flatMap((a) => {
      const c = chargeById.get(idOf(a.payment_request) ?? "");
      return c ? [idOf(c.fund)] : [];
    }));
    if (idOf(t.landed_bank_account as Ref) !== bank.id) landedStore.set(t.id, bank.id);
    return bank;
  };
  /** The settled payments the core pass posted, with their counted allocations and received day (filled by `deriveLedger`). */
  const paymentEntries: Array<{ t: SrcTransaction; allocs: SrcAllocation[]; on: string }> = [];
  /**
   * Money first posted as unidentified and named later (L23), with the day it was named: from then on it credits its
   * charges, not from the day it was received. Filled by `deriveAll` before the core pass (`namedLaterDays`).
   */
  const namedLater = new Map<string, string>();
  /** Expenses the lender paid or added to a loan: L38 and L40 post them, never L18. Filled by `deriveAll` before the core pass. */
  const lenderPaid = new Set<string>();
  return { input, ctx, entries, gaps, skipped, skip, guarded, bankRef, ownBank, landedBank, landedStore, chargeById, allocsByTx, paymentEntries, namedLater, lenderPaid };
}
export type DeriveBase = ReturnType<typeof makeDeriveBase>;

export function deriveLedger(input: DeriveInput, base: DeriveBase = makeDeriveBase(input)): DeriveResult {
  const { ctx, entries, gaps, skipped, skip, guarded, bankRef, ownBank, landedBank, chargeById, allocsByTx, paymentEntries, namedLater, lenderPaid } = base;

  /** Counted payment/credit allocations of a transaction. */
  const countedAllocs = (t: SrcTransaction) =>
    (allocsByTx.get(t.id) ?? []).filter((a) => (a.kind === "payment" || a.kind === "credit") && isCountedMoney({ transaction: t as never }, input.mode));
  const receivedOn = (t: SrcTransaction, a: SrcAllocation[]) => day(t.received_on) ?? day(a[0]?.date) ?? day(t.date_created);

  // G9: what was paid on a charge before its due day.
  const aheadByCharge = new Map<string, number>();
  for (const t of input.transactions) {
    // An old online payment carries no method: Stripe took it (`method` was added later).
    const method = String(t.method ?? "online");
    if (method === "credit_memo") {
      // L14: a credit given to a household; no cash. Dated the day it was given (its allocations' day).
      const memo = (allocsByTx.get(t.id) ?? []).filter((a) => a.kind === "payment" || a.kind === "credit");
      const on = day(t.received_on) ?? day(memo[0]?.date) ?? day(t.date_created);
      if (!memo.length || !on || (t.origin ?? "app") !== "app") continue;
      // G9: a memo given before the charge falls due credits 2100 with the charge (L14), so L1 must move it.
      for (const a of memo) {
        const c = chargeById.get(idOf(a.payment_request) ?? "");
        if (a.kind === "payment" && c?.due_date && on < day(c.due_date)!) aheadByCharge.set(c.id, (aheadByCharge.get(c.id) ?? 0) + toCents(a.amount));
      }
      guarded("L14", `payment_transactions/${t.id}`, () =>
        postL14CreditMemo(
          { id: t.id, decided_on: on },
          memo.map((a) => {
            const c = chargeById.get(idOf(a.payment_request) ?? "");
            return {
              kind: a.kind as "payment" | "credit",
              fund: idOf(a.fund),
              amount_cents: toCents(a.amount),
              member: idOf(a.member) ?? idOf(c?.member) ?? "",
              charge: c?.id ?? null,
              unit: idOf(c?.unit),
              charge_due_posted: c?.source === "plan" || c?.source === "opening" ? true : c?.due_date ? on >= day(c.due_date)! : undefined,
            };
          }),
          ctx,
        ),
      );
      continue;
    }
    if (!METHODS.has(method)) continue;
    if ((t.origin ?? "app") !== "app") continue; // mirrored from QuickBooks: no ledger (§5)
    if (t.unidentified) {
      skip("unidentified money (L23)");
      continue;
    }
    const allocs = countedAllocs(t);
    if (!allocs.length) continue;
    const on = receivedOn(t, allocs);
    if (!on) continue;
    paymentEntries.push({ t, allocs, on });
    // Named after the due day (L23), it was never held ahead on the charge: the naming itself credits 1100.
    const creditedOn = namedLater.get(t.id) ?? on;
    for (const a of allocs) {
      const c = chargeById.get(idOf(a.payment_request) ?? "");
      if (a.kind === "payment" && c?.due_date && creditedOn < day(c.due_date)!) aheadByCharge.set(c.id, (aheadByCharge.get(c.id) ?? 0) + toCents(a.amount));
    }
  }

  // G9 also counts credit applied to a charge, and takes off a refund, dated before the charge fell due.
  for (const a of input.allocations) {
    if (a.kind !== "credit_applied" && a.kind !== "refund") continue;
    // A returned payment (`fail:`) or a lost dispute (`dispute:`) is not money that was ever held ahead (L12, L13); a row of a
    // payment the ledger does not count or did not make (QuickBooks mirror) is not either.
    const ref = (a as { refund_ref?: string | null }).refund_ref ?? "";
    if (ref.startsWith("fail:") || ref.startsWith("dispute:")) continue;
    const owner = input.transactions.find((t) => t.id === idOf(a.transaction as Ref));
    if (owner && (owner.origin ?? "app") !== "app") continue;
    const c = chargeById.get(idOf(a.payment_request) ?? "");
    const d = day(a.date);
    if (c?.due_date && d && d < day(c.due_date)!) aheadByCharge.set(c.id, (aheadByCharge.get(c.id) ?? 0) + toCents(a.amount));
  }

  // L1–L3
  for (const c of input.charges) {
    if (!c.due_date || !c.member) continue;
    const row: ChargeRow = {
      id: c.id,
      fund: idOf(c.fund),
      member: idOf(c.member)!,
      unit: idOf(c.unit),
      request_type: (c.request_type ?? "other") as ChargeRow["request_type"],
      amount_cents: toCents(c.amount),
      due_date: day(c.due_date)!,
      status: c.status,
      origin: c.origin,
      source: c.source,
    };
    // A charge that has not fallen due has not posted (§5); `today` is the community's day.
    if (row.due_date > input.today) continue;
    guarded("L1", `payment_requests/${c.id}`, () => postChargeDue(row, ctx, { paidAheadCents: aheadByCharge.get(c.id) ?? 0 }));
  }

  // L4 / L5 / L7 (+ L8, G9)
  for (const { t, allocs, on } of paymentEntries) {
    const method = String(t.method ?? "online") as PaymentMethod;
    const owner: OwnerAllocation[] = allocs.map((a) => {
      const c = chargeById.get(idOf(a.payment_request) ?? "");
      return {
        id: a.id,
        kind: a.kind as "payment" | "credit",
        fund: idOf(a.fund),
        amount_cents: toCents(a.amount),
        member: idOf(a.member) ?? idOf(c?.member) ?? "",
        charge: c?.id ?? null,
        unit: idOf(c?.unit),
        charge_due_posted: c?.source === "plan" || c?.source === "opening" ? true : c?.due_date ? on >= day(c.due_date)! : undefined,
      };
    });
    const tx: ReceivedPayment = {
      id: t.id,
      method,
      received_on: on,
      convenience_fee_cents: toCents(t.convenience_fee),
      stripe_fee_cents: toCents(t.stripe_fee),
      platform_fee_cents: toCents(t.platform_fee),
    };
    const direct = method === "zelle" || method === "ach" || method === "wire" || method === "other";
    guarded(method === "online" ? "L4" : direct ? "L7" : "L5", `payment_transactions/${t.id}`, () => postPaymentReceived(tx, owner, ctx, { landedBank: direct ? landedBank(t) : null }));
  }

  // L6: a closed deposit goes to its bank, by the funds of the payments in it that waited in 1050 (check, cash, money
  // order). A Zelle, ACH or wire recorded from a bank row also sits in a deposit, but its L7 already put it in the bank;
  // so did the L23 of money named later.
  for (const d of input.deposits) {
    const bank = bankRef(idOf(d.bank_account));
    if (d.status !== "closed" || !bank) continue;
    const byFund = new Map<string, number>();
    for (const { t, allocs } of paymentEntries) {
      if (idOf(t.deposit) !== d.id || namedLater.has(t.id) || paymentRuleFor(String(t.method ?? "online") as PaymentMethod) !== "L5") continue;
      for (const a of allocs) {
        const f = idOf(a.fund) ?? input.operatingFund;
        byFund.set(f, (byFund.get(f) ?? 0) + toCents(a.amount));
      }
    }
    const shares: FundShare[] = [...byFund].map(([fund, amount_cents]) => ({ fund, amount_cents }));
    const closedOn = day(d.closed_at) ?? day(d.deposit_date);
    if (!shares.length || !closedOn) continue;
    guarded("L6", `payment_deposits/${d.id}`, () => postL6Deposit({ id: d.id, closed_on: closedOn, bank }, shares, ctx));
  }

  // L18
  for (const e of input.expenses) {
    if (e.status !== "paid" || !e.paid_date || lenderPaid.has(e.id)) continue;
    const fund = idOf(e.fund) ?? input.operatingFund;
    guarded("L18", `payment_expenses/${e.id}`, () => {
      const bank = bankRef(idOf(e.paid_at_bank) ?? null) ?? ownBank(fund);
      if (!bank) throw new Error("no bank account to pay the expense from");
      return postL18ExpensePaid({ id: e.id, paid_date: day(e.paid_date)!, category: e.category ?? null, fund, amount_cents: toCents(e.amount) }, bank, ctx);
    });
  }

  // L20 / L21
  for (const t of input.transfers) {
    if (t.status !== "done" || !t.date) continue;
    if (t.is_loan || t.repays) continue; // L22, derived by the bank group (derive-bank.ts)
    const from = bankRef(idOf(t.from_account));
    const to = bankRef(idOf(t.to_account));
    if (t.kind === "bank_move") {
      if (!from || !to) continue;
      guarded("L21", `fund_transfers/${t.id}`, () =>
        postL21BankMove({ id: t.id, done_on: day(t.date)!, fund: idOf(t.from_fund), amount_cents: toCents(t.amount), from_bank: from, to_bank: to }, ctx),
      );
    } else {
      guarded("L20", `fund_transfers/${t.id}`, () =>
        postL20FundMove(
          { id: t.id, done_on: day(t.date)!, from_fund: idOf(t.from_fund), to_fund: idOf(t.to_fund), amount_cents: toCents(t.amount), from_bank: from, to_bank: to, money_moved: !!(from && to) },
          ctx,
        ),
      );
    }
  }

  return { entries, gaps, skipped, landedStore: landedStoreOf(base) };
}

/** Call 43: what to save on the payments, never for one that is a gap. */
export function landedStoreOf(base: DeriveBase): NonNullable<DeriveResult["landedStore"]> {
  const bad = new Set(base.gaps.map((g) => g.source));
  return [...base.landedStore].filter(([id]) => !bad.has(`payment_transactions/${id}`)).map(([transaction, bank_account]) => ({ transaction, bank_account }));
}

// ── Planning what to save ──────────────────────────────────────────────────

export interface StoredEntry {
  id: string;
  source_key: string;
  kind: string;
  period: string;
  /** `entry_date`, for the clearing-age rule (R-L8). */
  entry_date?: string | null;
  reverses?: string | null;
  lines: Array<Pick<DraftLine, "account" | "fund" | "amount_cents" | "bank_account" | "counter_fund" | "charge" | "member" | "loan">>;
}

/** The lines of an entry as one comparable string (order-free). */
export function lineSignature(lines: readonly Pick<DraftLine, "account" | "fund" | "amount_cents" | "bank_account" | "counter_fund" | "charge" | "member" | "loan">[]): string {
  return lines
    .map((l) => [l.fund, l.account, l.amount_cents, l.bank_account ?? "", l.counter_fund ?? "", l.charge ?? "", l.member ?? "", l.loan ?? ""].join("|"))
    .sort()
    .join("\n");
}

/** `L1:payment_requests:abc` and its revisions `…~1`, `…~2`. */
const baseKeyOf = (key: string) => key.replace(/~\d+$/, "");
const revisionNo = (key: string) => Number(/~(\d+)$/.exec(key)?.[1] ?? 0);
/** The day a stored entry counts from. */
const dayOf = (s: Pick<StoredEntry, "entry_date" | "period">) => (s.entry_date ? String(s.entry_date).slice(0, 10) : `${s.period}-01`);

/** Rules one source can move between when it is corrected: a charge's type (L17), a payment's method (L36), a transfer's kind. */
const SAME_EVENT: Record<string, string> = { L1: "charge", L2: "charge", L3: "charge", L4: "payment", L5: "payment", L7: "payment", L20: "transfer", L21: "transfer", L22: "transfer" };
/** One event of one source, whichever rule posts it now: its entry, its corrections and (by the key they name) its reversals. */
const eventOf = (key: string): string => {
  const base = baseKeyOf(/^rev:(.+):\d+$/.exec(key)?.[1] ?? key);
  const at = base.indexOf(":");
  return `${SAME_EVENT[base.slice(0, at)] ?? base.slice(0, at)}${base.slice(at)}`;
};

/** G10: do two versions of a Stripe payment (L4) differ only in Stripe's fee (Dr `5080`, Cr `1060` in Operating)? */
function onlyFeeDiffers(rule: string, a: StoredEntry["lines"], b: StoredEntry["lines"]): boolean {
  if (rule !== "L4") return false;
  const feeFund = [...a, ...b].find((l) => l.account === "5080")?.fund;
  if (!feeFund) return false;
  const isFee = (l: StoredEntry["lines"][number]) => l.fund === feeFund && (l.account === "5080" || l.account === "1060");
  const total = (ls: StoredEntry["lines"]) => ls.filter(isFee).reduce((s, l) => s + l.amount_cents, 0);
  return total(a) === total(b) && lineSignature(a.filter((l) => !isFee(l))) === lineSignature(b.filter((l) => !isFee(l)));
}

export interface PostingPlan {
  /** Entries to save, in order. A reversal names the stored entry it undoes in `reverses_key`. */
  write: DraftEntry[];
  /** Sources whose stored entry sits in a locked month and now differs; nothing is written for them. */
  refused: Array<{ source_key: string; period: string }>;
}

/**
 * Compare derived entries with stored ones, by source key.
 *
 * - No stored entry: write the derived one, on its own date.
 * - Stored lines equal derived lines: nothing.
 * - They differ (or another rule now posts the same event): a correction. The
 *   stored entry is reversed and the derived one written under the next
 *   revision key (`<key>~n`), BOTH dated the edit day (spec L17, L19, L36), so
 *   the months before it keep what they said and no month counts both. When the
 *   stored entry is in a signed-off month, both are dated the first day of the
 *   earliest open month and name the month they correct (spec-month-close
 *   §3.2). Two exceptions: Stripe's fee learned late is dated the payment's date (G10),
 *   and the opening entry keeps the books start date (L28).
 * - A stored entry whose source no longer derives (not in `derived`) is
 *   reversed on the edit day when `reverseMissing` is set.
 * - A source that comes back after its entry was reversed is written on its
 *   own date, or on the edit day when that is before the reversal.
 *
 * `place` applies the lock (G8, `applyLockedMonths`) to everything written.
 */
export function planPosting(
  derived: readonly DraftEntry[],
  stored: readonly StoredEntry[],
  opts: { today: string; reverseMissing?: boolean; gapSources?: readonly string[]; place?: (e: DraftEntry) => DraftEntry },
): PostingPlan {
  const place = opts.place ?? ((e: DraftEntry) => e);
  const write: DraftEntry[] = [];
  const refused: PostingPlan["refused"] = [];

  // Per base key and per event: the stored entries, reversed or not.
  const groups = new Map<string, StoredEntry[]>();
  const byEvent = new Map<string, StoredEntry[]>();
  for (const s of stored) {
    if (s.kind === "adjusting" || s.kind === "closing" || s.kind === "reversal") continue;
    const base = baseKeyOf(s.source_key);
    groups.set(base, [...(groups.get(base) ?? []), s]);
    byEvent.set(eventOf(base), [...(byEvent.get(eventOf(base)) ?? []), s]);
  }
  const reversalOf = new Map(stored.filter((s) => s.reverses).map((s) => [s.reverses as string, s]));
  const activeOf = (base: string) =>
    (groups.get(base) ?? [])
      .filter((s) => !reversalOf.has(s.id))
      .sort((a, b) => revisionNo(b.source_key) - revisionNo(a.source_key))[0] ?? null;
  const nextRevision = (base: string) => Math.max(0, ...(groups.get(base) ?? []).map((s) => revisionNo(s.source_key))) + 1;
  const ruleOf = (key: string) => key.split(":")[0] as DraftEntry["rule"];
  /** The stored entry as a draft, with the source its key names (G6), so its reversal points at the same row. */
  const asDraftOf = (s: StoredEntry): DraftEntry =>
    makeEntry({ rule: ruleOf(s.source_key), source_collection: s.source_key.split(":")[1] ?? null, source_id: baseKeyOf(s.source_key).split(":")[2] ?? null, source_key: s.source_key, entry_date: dayOf(s) }, s.lines as DraftLine[]);
  const dated = (d: DraftEntry, date: string): DraftEntry => ({ ...d, entry_date: date, period: date.slice(0, 7) });

  const undone = new Set<string>();
  const undo = (active: StoredEntry, date: string) => {
    undone.add(active.id);
    write.push(place(reverseEntry(asDraftOf(active), date, nextRevision(baseKeyOf(active.source_key)))));
  };
  /** Is the stored entry in a signed-off month? Then `place` moves its own day. */
  const inLockedMonth = (s: StoredEntry) => place(asDraftOf(s)).entry_date !== dayOf(s);
  /** The edit day; never before the entry it corrects. */
  const editDay = (active: StoredEntry) => laterDay(opts.today, dayOf(active));

  const derivedBases = new Set(derived.map((d) => baseKeyOf(d.source_key)));
  for (const d of derived) {
    const base = baseKeyOf(d.source_key);
    const key = groups.has(base) ? `${base}~${nextRevision(base)}` : base;
    const siblings = byEvent.get(eventOf(base)) ?? [];
    // What stands for this event now: this key's entry, else one another rule posted and no longer derives.
    const active = activeOf(base) ?? siblings.find((s) => !reversalOf.has(s.id) && !derivedBases.has(baseKeyOf(s.source_key))) ?? null;
    if (!active) {
      // Never posted: its own date. Posted and since reversed (its source went away and came back): never before that reversal.
      const reversedOn = siblings.map((s) => dayOf(reversalOf.get(s.id)!)).sort().at(-1);
      const date = !reversedOn || d.entry_date >= reversedOn ? d.entry_date : laterDay(opts.today, reversedOn);
      write.push(place({ ...dated(d, date), source_key: key }));
      continue;
    }
    if (baseKeyOf(active.source_key) === base && lineSignature(active.lines) === lineSignature(d.lines)) continue;
    if (d.kind === "opening") {
      undo(active, dayOf(active));
      write.push(place({ ...d, source_key: key }));
      continue;
    }
    // Dated in the signed-off month, both halves are placed on the first day of the earliest open month, naming the month (G8).
    const date = inLockedMonth(active) || onlyFeeDiffers(d.rule, active.lines, d.lines) ? dayOf(active) : editDay(active);
    undo(active, date);
    write.push(place({ ...dated(d, date), source_key: key }));
  }
  if (opts.reverseMissing) {
    // A source whose derivation threw (a gap) is not a source that stopped deriving: its stored entry stays (R.1).
    const gapped = (opts.gapSources ?? []).map((g) => `:${g.replace("/", ":")}`);
    for (const [base] of groups) {
      if (derivedBases.has(base)) continue;
      if (gapped.some((g) => base.includes(g))) continue;
      const active = activeOf(base);
      if (active && !undone.has(active.id)) undo(active, editDay(active));
    }
  }
  return { write, refused };
}

// ── Rebuild ────────────────────────────────────────────────────────────────

export interface RebuildPlan {
  /** Stored entries to delete (open months only; never adjusting or closing), with their lines. */
  remove: string[];
  /** Entries to write, in order. A reversal of a kept entry names it in `reverses_key`. */
  write: DraftEntry[];
  /** Months the rebuild would have changed but cannot: the months and the sources. */
  refused: Array<{ period: string; source_key: string }>;
}

/**
 * The rebuild (spec §8): make the open months of the stored ledger equal what
 * the current rules derive, and touch nothing in a signed-off month. It works
 * event by event:
 *
 * - What stands already equals the derivation: kept as it is, corrections
 *   included. A correction is dated its edit day, which the money rows do not
 *   say, so re-deriving it on the original date would rewrite months already
 *   reported (and count twice beside a reversal left in the books).
 * - It differs, or its entries overlap (a reversal dated after the entry that
 *   replaced it): its open entries go and the derivation is written once, on
 *   its own date. When part of it is in a signed-off month, an overlap is
 *   dated again and a difference is refused: nothing at all is changed and the
 *   months are listed.
 * - Nothing derives it any more: a reversed one stays, a standing one goes.
 *
 * Running it on its own result plans nothing.
 */
export function planRebuild(derived: readonly DraftEntry[], stored: readonly StoredEntry[], locked: ReadonlySet<string>): RebuildPlan {
  // A reversal of an adjusting or closing entry (the year close's next-year reversals) is never derived again: leave it.
  const protectedIds = new Set(stored.filter((s) => s.kind === "adjusting" || s.kind === "closing").map((s) => s.id));
  const rebuildable = (s: StoredEntry) => s.kind === "event" || s.kind === "opening" || (s.kind === "reversal" && !(s.reverses && protectedIds.has(s.reverses)));
  const events = new Map<string, { derived: DraftEntry[]; stored: StoredEntry[] }>();
  const at = (key: string) => {
    const k = eventOf(key);
    if (!events.has(k)) events.set(k, { derived: [], stored: [] });
    return events.get(k)!;
  };
  for (const d of derived) at(d.source_key).derived.push(d);
  for (const s of stored) if (rebuildable(s)) at(s.source_key).stored.push(s);

  const remove: string[] = [];
  const write: DraftEntry[] = [];
  const refused: RebuildPlan["refused"] = [];
  const placed = (e: DraftEntry): DraftEntry => ({ ...applyLockedMonths(e, locked), made_by: "rebuild" as const });

  for (const ev of events.values()) {
    const open = ev.stored.filter((s) => !locked.has(s.period));
    const shut = ev.stored.filter((s) => locked.has(s.period));
    const replace = () => {
      remove.push(...open.map((s) => s.id));
      write.push(...ev.derived.map(placed));
    };
    if (!ev.stored.length) {
      // Derived into a signed-off month with nothing stored for it: it would have to be written there.
      for (const d of ev.derived) if (locked.has(d.period)) refused.push({ period: d.period, source_key: d.source_key });
      replace();
      continue;
    }
    const reversals = new Map(ev.stored.filter((s) => s.kind === "reversal").map((s) => [/^rev:(.+):\d+$/.exec(s.source_key)?.[1] ?? "", s]));
    const posted = ev.stored.filter((s) => s.kind !== "reversal");
    const standing = posted.filter((s) => !reversals.has(s.source_key));
    if (!ev.derived.length) {
      if (standing.length && !shut.length) replace();
      continue;
    }
    const d = ev.derived[0]!;
    const standingFor = (x: DraftEntry) => standing.find((s) => baseKeyOf(s.source_key) === x.source_key);
    const same = standing.length === ev.derived.length && ev.derived.every((x) => lineSignature(standingFor(x)?.lines ?? []) === lineSignature(x.lines));
    if (!same) {
      if (shut.length) refused.push({ period: shut[0]!.period, source_key: d.source_key });
      replace();
      continue;
    }
    if (!reversals.size) {
      // Posted once, never corrected: it belongs on its own date (a source row's date can change with no line changing).
      const moved = ev.derived.some((x) => {
        const s = standingFor(x)!;
        return s.source_key !== x.source_key || (!!s.entry_date && dayOf(s) !== placed(x).entry_date);
      });
      if (!shut.length && moved) replace();
      continue;
    }
    // At most one of an event's entries may count on any day.
    const spans = posted
      .map((s) => ({ from: dayOf(s), to: reversals.has(s.source_key) ? dayOf(reversals.get(s.source_key)!) : "9999-12-31" }))
      .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
    const sound = spans.every((x, i) => x.from <= x.to && (i === 0 || spans[i - 1]!.to <= x.from));
    if (!shut.length) {
      // The opening entry is one entry on the books start date (R-L7 reads it as such): its corrections fold in.
      if (!sound || d.kind === "opening") replace();
    } else if (!sound) {
      // The signed-off part stays; what is open is written again against it, correctly dated.
      remove.push(...open.map((s) => s.id));
      const firstOpen = placeInOpenMonth(`${shut.map((s) => s.period).sort().at(-1)}-01`, locked).entry_date;
      write.push(...planPosting([d], shut, { today: firstOpen, place: placed }).write);
    }
  }
  return refused.length ? { remove: [], write: [], refused } : { remove, write, refused };
}
