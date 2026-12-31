/**
 * Group C of the derivation: the opening entry and what changes the receivable
 * outside an ordinary charge or payment. L15 (waived), L16 / L17 (cancel and
 * correct: state-derived, nothing written here), L27 (payment plan), L28 (the
 * opening entry), L29 (an opening balance corrected later), L35 (interest taken
 * back). docs/spec-fund-ledger.md §4.
 *
 * Everything here is derived from CURRENT STATE. A cancelled or corrected
 * charge posts no entry of its own: the core pass derives its L1 from the row as
 * it is now (nothing for a cancelled charge, the new facts for a corrected one),
 * and `planPosting` writes the reversal and the re-post.
 *
 * What the group needs beyond the core rows is in `OpeningRows`. Pure: no I/O.
 */
import { localIsoDate, orgTimeZone } from "../../org-timezone";
import { adjustmentOf, fundOpeningNow, lineCash, openingOf, type AdjustmentRecord } from "../../money/opening";
import { toCents, type DeriveBase, type SrcCharge } from "./derive";
import { fundOf, sourceKey, type DraftEntry, type DraftLine } from "./draft";
import { postChargeDue, postL15Waive, postL27PaymentPlan, postL35InterestTakenBack, type ChargeRow, type PlanChargePart } from "./rules-charges";
import { postL28Opening, postL29OpeningCorrection, type OpeningCorrectionLine, type OpeningInput } from "./rules-books";
import { loansAtStart, type LoanRows } from "./derive-loans";
import { postL29LoanOpening } from "./rules-loans";
import { assertValidEntry } from "./validate";

type Ref = string | { id?: unknown } | null | undefined;
const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);
const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);

/** A `payment_requests` row of `source` opening or plan: what `SrcCharge` lacks to tie it to its adjustment or plan. */
export interface OpeningSourceCharge extends SrcCharge {
  source_id?: Ref;
  dedupe_key?: string | null;
  metadata?: unknown;
}

export interface OpeningRows {
  /** `hoa_organizations.timezone`: the day a timestamp (`decided_at`, `posted_at`) falls on. */
  timezone?: string | null;
  /** `hoa_organizations.books_start_date`. */
  booksStartDate?: string | null;
  /** The community's `books_openings` row (raw): `id, state, statement_lines, statement_total, fund_lines, under_review_opening`. */
  opening?: Record<string, unknown> | null;
  /** `finance_funds`: `id, status, opening_balance, opening_balance_date, date_created`. */
  funds?: ReadonlyArray<{ id: string; status?: string | null; opening_balance?: unknown; opening_balance_date?: string | null; date_created?: string | null }>;
  /** `opening_adjustments` (raw rows; `adjustmentOf` reads them). */
  adjustments?: ReadonlyArray<Record<string, unknown>>;
  /** `money_approvals` of kind `waive`, `plan` and `opening`: `id, kind, state, charge, amount, decided_at`. */
  approvals?: ReadonlyArray<{ id: string; kind?: string | null; state?: string | null; charge?: Ref; amount?: unknown; decided_at?: string | null }>;
  /** `payment_plans`: `id, member, unit, approval, approved_at, moved, installments`. */
  plans?: ReadonlyArray<{ id: string; member?: Ref; unit?: Ref; approval?: Ref; approved_at?: string | null; moved?: unknown }>;
  /** `payment_requests` with `source` opening or plan (these are left out of the core pass). */
  sourceCharges?: readonly OpeningSourceCharge[];
  /** `payment_transactions` whose `stripe_payment_intent_id` starts `opening_` or `interest_back_`. */
  memos?: ReadonlyArray<{
    id: string;
    member?: Ref;
    amount?: unknown;
    status?: string | null;
    stripe_payment_intent_id?: string | null;
    received_on?: string | null;
    date_created?: string | null;
  }>;
  /** Mid-year start: the year to date from the old books (no stored source yet), signed, debit positive. */
  yearToDate?: OpeningInput["year_to_date"];
  /** The stored year to date could not be read (`books_openings.year_to_date`); L28 is then a gap, not an entry without it. */
  yearToDateError?: string;
  /** `books_openings.opened_at`: a loan recorded after it corrects the opening (L29); one recorded by then is in it (L28). */
  openedAt?: string | null;
}

interface Cut {
  /** The whole charge was taken off (it is cancelled). Explicit cuts lowered the charge's `amount`. */
  whole: boolean;
  cents: number;
}

const ruleOfType = (t: string | null | undefined): "L1" | "L2" | "L3" => (t === "monthly_dues" ? "L1" : t === "assessment" ? "L2" : "L3");

/**
 * The cents each charge had taken off by an applied waiver (`money_approvals` kind `waive`, state `approved`) or a
 * payment plan's `moved` list. L1 posts the gross: the amount now plus the explicit cuts.
 * Explicit cuts lowered `amount`; a whole cut cancelled the charge (its `amount` is unchanged).
 */
export function cutsByCharge(
  rows: Pick<OpeningRows, "approvals" | "plans" | "sourceCharges">,
  chargeById: ReadonlyMap<string, SrcCharge>,
): Map<string, Cut[]> {
  const out = new Map<string, Cut[]>();
  const add = (id: string, cut: Cut) => out.set(id, [...(out.get(id) ?? []), cut]);
  const look = (id: string) => rows.sourceCharges?.find((c) => c.id === id) ?? chargeById.get(id);
  for (const a of rows.approvals ?? []) {
    const charge = idOf(a.charge);
    if (a.kind !== "waive" || a.state !== "approved" || !charge) continue;
    if (a.amount != null && a.amount !== "") add(charge, { whole: false, cents: toCents(a.amount) });
    else add(charge, { whole: true, cents: toCents(look(charge)?.amount) });
  }
  for (const p of rows.plans ?? []) {
    if (!p.approved_at) continue;
    for (const m of movedOf(p.moved)) add(m.charge, { whole: look(m.charge)?.status === "canceled", cents: m.cents });
  }
  return out;
}

/** What each charge's L1 posts: the amount now plus what explicit cuts lowered it by. */
export function waivedCentsByCharge(cuts: ReadonlyMap<string, Cut[]>): Map<string, number> {
  return new Map([...cuts].map(([id, list]) => [id, list.filter((c) => !c.whole).reduce((s, c) => s + c.cents, 0)]));
}

interface Moved {
  charge: string;
  fund: string | null;
  cents: number;
}
function movedOf(v: unknown): Moved[] {
  const list = typeof v === "string" ? safeJson(v) : v;
  if (!Array.isArray(list)) return [];
  return list
    .map((m: Record<string, unknown>) => ({ charge: String(m?.charge ?? ""), fund: m?.fund ? String(m.fund) : null, cents: Math.round(Number(m?.cents ?? 0)) }))
    .filter((m) => m.charge && m.cents > 0);
}
function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return [];
  }
}

/**
 * R-L7's input: each fund's cash in the opening entry (`1000`, `1200`, `2200`
 * lines of entries of kind `opening`). Compare it to the fund's entered opening
 * (`books_openings.fund_lines` summed per fund; `finance_funds.opening_balance`
 * minus its posted fund adjustments).
 */
export function openingCashByFund(entries: ReadonlyArray<{ kind?: string; lines: ReadonlyArray<{ fund: string; account: string; amount_cents: number }> }>): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of entries) {
    if (e.kind !== "opening") continue;
    for (const l of e.lines) if (l.account === "1000" || l.account === "1200" || l.account === "2200") out.set(l.fund, (out.get(l.fund) ?? 0) + l.amount_cents);
  }
  return out;
}

export function deriveOpening(base: DeriveBase, rows: OpeningRows, loanRows: LoanRows = {}): void {
  const { input, ctx, entries, guarded, skip } = base;
  const tz = orgTimeZone({ timezone: rows.timezone });
  const localDay = (ts: string | null | undefined): string | null => (!ts ? null : String(ts).length <= 10 ? String(ts) : localIsoDate(tz, new Date(ts)));

  const sourceCharges = rows.sourceCharges ?? [];
  const chargeOf = (id: string): SrcCharge | undefined => sourceCharges.find((c) => c.id === id) ?? base.chargeById.get(id);
  const approvalById = new Map((rows.approvals ?? []).map((a) => [a.id, a]));
  const cuts = cutsByCharge(rows, base.chargeById);
  const explicit = waivedCentsByCharge(cuts);
  /** The charge as L1 / L27 / L29 see it: gross, before explicit cuts. */
  const grossOf = (c: SrcCharge) => toCents(c.amount) + (explicit.get(c.id) ?? 0);
  const chargeRow = (c: SrcCharge, cents: number): ChargeRow => ({
    id: c.id,
    fund: idOf(c.fund),
    member: idOf(c.member) ?? "",
    unit: idOf(c.unit),
    request_type: (c.request_type ?? "other") as ChargeRow["request_type"],
    amount_cents: cents,
    due_date: day(c.due_date) ?? "",
    status: c.status,
    origin: c.origin,
    source: c.source,
  });

  // The memo transactions of an opening credit or interest taken back are not credit memos to the household (L14, 4900):
  // the core pass posted them as such, so take those entries out and post the rules that own them.
  const memos = rows.memos ?? [];
  const memoIds = new Set(memos.map((m) => m.id));
  for (let i = entries.length - 1; i >= 0; i--) if (entries[i]!.rule === "L14" && memoIds.has(entries[i]!.source_id ?? "")) entries.splice(i, 1);

  // ── L1 at gross, for charges that had something taken off (L15, L27). ────────
  const coreHandled = (c: SrcCharge) =>
    c.status !== "draft" && (c.origin ?? "app") === "app" && c.source !== "opening" && c.source !== "plan" && c.request_type !== "balance_forward" && !!c.due_date && !!c.member;
  for (const [id, list] of cuts) {
    const c = chargeOf(id);
    if (!c || !coreHandled(c) || day(c.due_date)! > input.today) continue;
    const row = chargeRow(c, grossOf(c));
    if (c.status === "canceled") {
      // Taken off whole: the core pass skips a cancelled charge, but its L1 posted and L15 / L27 take it off.
      if (!list.some((x) => x.whole)) continue;
      guarded(ruleOfType(c.request_type), `payment_requests/${id}`, () => postChargeDue({ ...row, status: "active" }, ctx));
      continue;
    }
    const key = `${ruleOfType(c.request_type)}:payment_requests:${id}`;
    const at = entries.findIndex((e) => e.source_key === key);
    const cut = explicit.get(id) ?? 0;
    if (at < 0 || !cut) continue;
    const e = entries[at]!;
    const rec = e.lines.findIndex((l) => l.account === "1100" && l.charge === id && l.amount_cents > 0);
    const inc = e.lines.findIndex((l) => l.account !== "1100" && l.account !== "2100" && l.amount_cents < 0);
    // Already gross (the core pass applied it): leave it.
    if (rec < 0 || inc < 0 || e.lines[rec]!.amount_cents !== toCents(c.amount)) continue;
    entries[at] = { ...e, lines: e.lines.map((l, i) => (i === rec ? { ...l, amount_cents: l.amount_cents + cut } : i === inc ? { ...l, amount_cents: l.amount_cents - cut } : l)) };
  }

  // ── L15: a charge waived or written off. ─────────────────────────────────────
  for (const a of rows.approvals ?? []) {
    const chargeId = idOf(a.charge);
    if (a.kind !== "waive" || a.state !== "approved" || !chargeId) continue;
    const c = chargeOf(chargeId);
    if (!c) continue;
    if (c.status === "draft" || (c.origin ?? "app") !== "app" || !c.due_date || !c.member) continue;
    const decidedOn = localDay(a.decided_at);
    guarded("L15", `money_approvals/${a.id}`, () => {
      if (!decidedOn) throw new Error("the waiver has no decision day");
      const whole = a.amount == null || a.amount === "";
      if (whole && c.status !== "canceled") throw new Error("a whole waiver whose charge is not cancelled: the cut is unknown");
      const cut = whole ? toCents(c.amount) : toCents(a.amount);
      const entry = postL15Waive({ id: a.id, decided_on: decidedOn }, chargeRow(c, toCents(c.amount)), cut, ctx);
      // Dated when its L1 posts at the earliest: nothing before that, and nothing in the future.
      return entry.entry_date > input.today ? null : entry;
    });
  }

  // ── L27: charges moved into a payment plan. ──────────────────────────────────
  for (const p of rows.plans ?? []) {
    const moved = movedOf(p.moved);
    if (!p.approved_at || !moved.length) continue;
    const approval = approvalById.get(idOf(p.approval) ?? "");
    if (approval && approval.state !== "approved") continue;
    const member = idOf(p.member) ?? "";
    guarded("L27", `payment_plans/${p.id}`, () => {
      const decidedOn = localDay(approval?.decided_at ?? p.approved_at);
      if (!decidedOn) throw new Error("the plan has no decision day");
      const part = (id: string, fund: string | null, cents: number): PlanChargePart => {
        const c = chargeOf(id);
        return { charge: id, fund: fund ?? idOf(c?.fund), member: idOf(c?.member) ?? member, unit: idOf(c?.unit) ?? idOf(p.unit), amount_cents: cents };
      };
      const instalments = sourceCharges
        .filter((c) => c.source === "plan" && idOf(c.source_id) === p.id)
        .map((c) => {
          if (c.status === "canceled" && !cuts.get(c.id)?.some((x) => x.whole)) skip("plan instalment cancelled outside a waiver (spec silent)");
          return part(c.id, idOf(c.fund), grossOf(c));
        });
      if (!instalments.length) throw new Error("the plan has no instalment charges yet");
      return postL27PaymentPlan({ id: approval?.id ?? p.id, decided_on: decidedOn }, moved.map((m) => part(m.charge, m.fund, m.cents)), instalments, ctx);
    });
  }

  // ── L35: interest taken back from an owner (a memo `interest_back_<payment>`). ─
  for (const m of memos) {
    if (!String(m.stripe_payment_intent_id ?? "").startsWith("interest_back_") || m.status !== "succeeded") continue;
    guarded("L35", `payment_transactions/${m.id}`, () => {
      const on = day(m.received_on) ?? localDay(m.date_created);
      if (!on) throw new Error("the memo has no day");
      return postL35InterestTakenBack({ id: m.id, taken_back_on: on }, idOf(m.member) ?? "", toCents(m.amount), ctx);
    });
  }

  // ── L28 / L29: the opening entry, and what corrects it later. ────────────────
  const start = day(rows.booksStartDate);
  const rec = openingOf(rows.opening ?? null, start);
  if (!start || !rec || rec.state !== "open" || start > input.today) return;
  const adjustments = (rows.adjustments ?? []).map((r) => adjustmentOf(r)).filter((a) => a.status === "posted");
  const postedOn = (a: AdjustmentRecord) => localDay(approvalById.get(a.approvalId ?? "")?.decided_at ?? a.postedAt) ?? start;
  // Posted on or before the start: part of the opening entry. After it: a correction.
  const early = adjustments.filter((a) => postedOn(a) <= start);
  const later = adjustments.filter((a) => postedOn(a) > start);

  const owedAtStart = loansAtStart(base, loanRows, start);
  const recordedLater = (at: string | null | undefined) => {
    const opened = Date.parse(rows.openedAt ?? "");
    return !!at && !Number.isNaN(opened) && Date.parse(at) > opened;
  };
  const inOpening = owedAtStart.filter((l) => !recordedLater(l.loan.date_created));
  const loanFunds = new Set(inOpening.map((l) => fundOf(l.fund, ctx)));

  /** The opening charges an owner adjustment brought forward, by part. */
  const chargesOf = (a: AdjustmentRecord) => sourceCharges.filter((c) => c.source === "opening" && idOf(c.source_id) === a.id);
  /** Charges and credits of an owner adjustment, ready for either rule; a cancelled charge posts nothing. */
  const ownerParts = (a: AdjustmentRecord) => {
    if (a.kind !== "owner") return { charges: [], credits: [] };
    if (a.amountCents < 0) return { charges: [], credits: [{ member: a.memberId ?? "", fund: null, cents: -a.amountCents }] };
    const found = chargesOf(a);
    if (!found.length) throw new Error(`the balance brought forward by adjustment ${a.id} has no charge rows`);
    const live = found.filter((c) => {
      if (c.status !== "canceled" || cuts.get(c.id)?.some((x) => x.whole)) return true;
      skip("opening charge cancelled outside a waiver (spec silent)");
      return false;
    });
    return {
      charges: live.map((c) => ({ charge: c.id, fund: idOf(c.fund), member: idOf(c.member) ?? "", unit: idOf(c.unit), cents: grossOf(c) })),
      credits: [] as Array<{ member: string; fund: string | null; cents: number }>,
    };
  };

  guarded("L28", `books_openings/${rec.id ?? "opening"}`, () => {
    if (!rec.id) throw new Error("the opening has no id");
    if (rows.yearToDateError) throw new Error(`the year to date on the opening cannot be read: ${rows.yearToDateError}`);
    if (early.some((a) => a.kind === "statement")) throw new Error("a statement correction posted before the start: spec silent on which bank it changes");
    const banks = rec.statementLines.map((l) => {
      const bank = base.bankRef(l.bankAccountId);
      if (!bank) throw new Error(`statement line "${l.label}" names no bank account of this community`);
      return { bank, balance_cents: lineCash(l) };
    });
    const byId = new Map((rows.funds ?? []).map((f) => [f.id, f]));
    const openedDay = day(rec.openedAt) ?? start;
    const inBooks = (rows.funds ?? []).filter((f) => {
      if (loanFunds.has(f.id)) return true;
      if ((f.status ?? "active") !== "active" && (day(f.opening_balance_date) ?? "") < start) return false;
      const created = day(f.date_created);
      // A fund made after the opening opens at zero on its own day (books check rule 20(a)).
      return !(created && created > openedDay && created > start && !rec.fundLines.some((l) => l.fundId === f.id));
    });
    const funds = inBooks.map((f) => ({ id: f.id, opening_balance_cents: fundOpeningNow(f.id, rec, early) }));
    for (const l of rec.fundLines) if (!byId.has(l.fundId)) throw new Error(`the opening names fund ${l.fundId}, which is not this community's`);

    // Cash of each fund: its own banks, then G3 for a fund whose opening cash sits in another fund's bank.
    const heldBy = new Map<string, number>();
    for (const b of banks) heldBy.set(fundOf(b.bank.fund, ctx), (heldBy.get(fundOf(b.bank.fund, ctx)) ?? 0) + b.balance_cents);
    const totalBanks = banks.reduce((s, b) => s + b.balance_cents, 0);
    const totalFunds = funds.reduce((s, f) => s + f.opening_balance_cents, 0);
    if (totalBanks !== totalFunds)
      throw new Error(`the funds' openings (${totalFunds}) are not the bank statements (${totalBanks}): the opening under review is ${totalBanks - totalFunds}, and the spec does not say which fund holds it`);
    const need = funds.map((f) => ({ fund: f.id, cents: f.opening_balance_cents - (heldBy.get(f.id) ?? 0) })).sort((a, b) => a.fund.localeCompare(b.fund));
    const holders = [...new Set(banks.map((b) => fundOf(b.bank.fund, ctx)))]
      .sort()
      .map((fund) => ({ fund, avail: (heldBy.get(fund) ?? 0) - (funds.find((f) => f.id === fund)?.opening_balance_cents ?? 0), bank: banks.filter((b) => fundOf(b.bank.fund, ctx) === fund).sort((a, b) => a.bank.id.localeCompare(b.bank.id))[0]!.bank }))
      .filter((h) => h.avail > 0);
    const held_for: OpeningInput["held_for"][number][] = [];
    for (const n of need.filter((x) => x.cents > 0)) {
      let left = n.cents;
      for (const h of holders) {
        const t = Math.min(left, h.avail);
        if (t <= 0) continue;
        held_for.push({ bank: h.bank, fund: n.fund, cents: t });
        h.avail -= t;
        left -= t;
      }
      if (left) throw new Error(`fund ${n.fund} opens with ${left} more than any bank holds`);
    }

    const parts = early.map(ownerParts);
    // Nothing to open (every balance is zero, nobody owes or holds credit): there is no entry, as a zero opening is no event.
    if (!banks.some((b) => b.balance_cents) && !parts.some((p) => p.charges.length || p.credits.length) && !rows.yearToDate?.some((y) => y.cents) && !inOpening.length) {
      skip("opening entry with every balance zero");
      return null;
    }
    return postL28Opening(
      {
        id: rec.id,
        start_date: start,
        funds,
        banks,
        held_for,
        charges: parts.flatMap((p) => p.charges),
        credits: parts.flatMap((p) => p.credits),
        year_to_date: rows.yearToDate,
        loans: inOpening.map((l) => ({ loan: l.loan.id, fund: l.fund, cents: l.owed_cents })),
      },
      ctx,
    );
  });

  // L29: a loan recorded after the books opened.
  for (const l of owedAtStart) {
    if (inOpening.includes(l)) continue;
    guarded("L29", `hoa_loans/${l.loan.id}`, () => postL29LoanOpening({ id: l.loan.id, fund: l.fund, owed_cents: l.owed_cents }, start, ctx));
  }

  // L29: one entry per adjustment posted after the start (an owner's charge and its fees share it).
  for (const a of later) {
    guarded("L29", `opening_adjustments/${a.id}`, () => {
      if (a.kind === "fund") throw new Error("a fund adjustment moves cash from the opening under review, which no fund holds: spec silent");
      if (a.kind === "statement") throw new Error("a statement correction does not say which bank it changes: spec silent");
      const on = postedOn(a);
      const { charges, credits } = ownerParts(a);
      const changes: OpeningCorrectionLine[] = [
        ...charges.map((c) => ({ fund: c.fund, account: "1100" as const, amount_cents: c.cents, charge: c.charge, member: c.member, unit: c.unit })),
        ...credits.map((c) => ({ fund: c.fund, account: "2100" as const, amount_cents: -c.cents, member: c.member })),
      ];
      if (!changes.length) return null;
      const made = changes.map((change) => postL29OpeningCorrection({ id: a.id, decided_on: on, approval: a.approvalId }, change, ctx));
      const lines: DraftLine[] = made.flatMap((e) => e.lines);
      const merged: DraftEntry = { ...made[0]!, source_key: sourceKey("L29", "opening_adjustments", a.id), lines };
      return assertValidEntry(merged);
    });
  }
}
