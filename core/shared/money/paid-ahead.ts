/**
 * Paid ahead before the start (package PB.A, docs/plan-past-books-worksheet.md
 * §2.4a; docs/spec-payments-desk.md §21.5 "They paid ahead"). Pure, in cents.
 *
 * Money that arrived before the start date for months on or after it is
 * already in the opening bank balance. It goes live as 4.11's credit on each
 * home: the Treasurer pastes or types the list (home, amount, note), the whole
 * list goes to the board as ONE `opening` approval, and each approved line is
 * posted as an `owner` opening adjustment with a negative amount (a credit
 * memo held in Operating). The billing worker applies it to the home's first
 * live charges in the community's apply order, at the live rate.
 *
 * No schema beyond 4.11's: the lines are ordinary `opening_adjustments` rows
 * that share one `money_approvals` row, and that approval's `lines` JSON says
 * it is a paid-ahead batch and carries the notice hold:
 *
 *   { paidAhead: true, hold: boolean, items: [{ adjustmentId, memberId, unitId, cents }] }
 *
 * While `hold` is on, no new-bill notice goes to a listed home until that
 * home's line posts (the worker stamps the charge `posted_notice_held` and
 * tells it once the credit is on, never before).
 */
import { responsibleLink } from "../billing/split";
import type { BillableLink } from "../billing/engine";
import { longDay, usd, type AdjustmentRecord } from "./opening";

// ── Shapes ─────────────────────────────────────────────────────────────────

/** A home the list can name: a unit with a current owner, who receives the credit. */
export interface PaidAheadHome {
  unitId: string;
  /** "12", as the community writes it. */
  unitNumber: string;
  /** "Unit 12". */
  label: string;
  memberId: string;
  household: string | null;
}

/** One line as the Treasurer entered it. */
export interface PaidAheadEntry {
  /** What was typed for the home: "12", "Unit 12", "#12". */
  home: string;
  /** Dollars as typed, or cents once read. */
  amount: string;
  note: string;
}

/** A line read against the homes. */
export interface PaidAheadLine {
  row: number;
  home: string;
  unitId: string | null;
  label: string | null;
  memberId: string | null;
  household: string | null;
  cents: number | null;
  note: string;
  problem: string | null;
}

export interface PaidAheadBatchItem {
  adjustmentId: string;
  memberId: string | null;
  unitId: string | null;
  cents: number;
  /** A brought-forward line's fund (PB.7b: one line per fund a home is behind in). */
  fundId?: string | null;
}

/** A `money_approvals.lines` value that marks a paid-ahead batch. */
export interface PaidAheadBatch {
  paidAhead: true;
  hold: boolean;
  items: PaidAheadBatchItem[];
}

// ── Homes ──────────────────────────────────────────────────────────────────

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

/** "Unit 12" / "#12" / " 12 " → "12", lower case, for matching. */
export const homeKey = (s: string): string =>
  String(s ?? "")
    .trim()
    .replace(/^(unit|home|lot|apt\.?|apartment|#)\s*/i, "")
    .replace(/^#/, "")
    .trim()
    .toLowerCase();

/**
 * Every unit with an owner on `onDay` (a link started on or before it and not
 * ended before it), the owner who pays it (`responsibleLink`, as billing picks
 * the primary payer), sorted by unit number.
 */
export function paidAheadHomes(
  links: ReadonlyArray<{
    member_id?: unknown;
    unit_id?: unknown;
    member_type?: string | null;
    start_date?: string | null;
    end_date?: string | null;
    ownership_percentage?: unknown;
    is_primary_unit?: boolean | null;
    status?: string | null;
  }>,
  units: ReadonlyArray<{ id: unknown; unit_number?: unknown }>,
  households: ReadonlyMap<string, string | null>,
  onDay: string,
): PaidAheadHome[] {
  const byUnit = new Map<string, BillableLink[]>();
  for (const l of links) {
    if ((l.member_type ?? "owner") !== "owner" || l.status === "archived") continue;
    const unit = idOf(l.unit_id);
    const member = idOf(l.member_id);
    if (!unit || !member) continue;
    if (l.end_date && String(l.end_date).slice(0, 10) < onDay) continue;
    // A buyer whose ownership starts after the day is not the owner on it (5.2: a seller's debt stays the seller's).
    if (l.start_date && String(l.start_date).slice(0, 10) > onDay) continue;
    const list = byUnit.get(unit) ?? [];
    list.push({
      member,
      unit,
      start_date: l.start_date ?? null,
      end_date: l.end_date ?? null,
      ownership_percentage: l.ownership_percentage == null ? null : Number(l.ownership_percentage),
      is_primary_unit: l.is_primary_unit ?? null,
      member_type: "owner",
    } as BillableLink);
    byUnit.set(unit, list);
  }
  const homes: PaidAheadHome[] = [];
  for (const u of units) {
    const unitId = idOf(u.id);
    const own = unitId ? byUnit.get(unitId) : undefined;
    if (!unitId || !own?.length) continue;
    const memberId = responsibleLink(own).member;
    const unitNumber = String(u.unit_number ?? "").trim();
    homes.push({ unitId, unitNumber, label: unitNumber ? `Unit ${unitNumber}` : "A home", memberId, household: households.get(memberId) ?? null });
  }
  return homes.sort((a, b) => a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true }));
}

// ── Reading the list ───────────────────────────────────────────────────────

/** "$1,234.50", "1234.5" → cents; null when it is not money. */
export function centsOf(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) : null;
  const s = String(v ?? "").replace(/[$,\s]/g, "");
  if (!/^-?\d+(\.\d{0,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

const AMOUNT = /^\$?\s*-?[\d,]+(\.\d{1,2})?$/;

/**
 * Pasted rows → entries. A row is `home, amount, note` separated by tabs (a
 * spreadsheet), or by commas / semicolons; an amount may carry its own
 * thousands comma ("12, 1,200.00, Q1") when the row is tab-free, so the amount
 * is read as the money-shaped run after the home. A header row ("Home",
 * "Amount") and blank rows are skipped.
 */
export function parsePaidAheadPaste(text: string): PaidAheadEntry[] {
  const out: PaidAheadEntry[] = [];
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let home: string;
    let amount: string;
    let note: string;
    if (line.includes("\t")) {
      const [h = "", a = "", ...rest] = line.split("\t");
      home = h;
      amount = a;
      note = rest.join(" ");
    } else {
      const m = /^\s*([^,;]+?)\s*[,;]\s*(\$?\s*-?\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\$?\s*-?\d+(?:\.\d{1,2})?)\s*(?:[,;]\s*(.*))?$/.exec(line);
      if (m) {
        home = m[1]!;
        amount = m[2]!;
        note = m[3] ?? "";
      } else {
        const [h = "", a = "", ...rest] = line.split(/[,;]/);
        home = h;
        amount = a;
        note = rest.join(",");
      }
    }
    home = home.trim();
    amount = amount.trim();
    note = note.trim();
    if (!out.length && !AMOUNT.test(amount) && /home|unit|lot|amount/i.test(`${home} ${amount}`)) continue;
    out.push({ home, amount, note });
  }
  return out;
}

/**
 * The entries read against the homes, each with its problem or null: an
 * unknown home, no amount, a home twice in the list, or a home that already
 * has a paid-ahead credit waiting for the board.
 */
export function readPaidAheadLines(
  entries: ReadonlyArray<PaidAheadEntry | { home: string; amount: string | number; note?: string | null; unitId?: string | null }>,
  homes: readonly PaidAheadHome[],
  waiting: ReadonlySet<string> = new Set(),
): PaidAheadLine[] {
  const byKey = new Map(homes.map((h) => [homeKey(h.unitNumber), h]));
  const byId = new Map(homes.map((h) => [h.unitId, h]));
  const seen = new Map<string, number>();
  return entries.map((e, i) => {
    const unitId = "unitId" in e ? (e.unitId ?? null) : null;
    const home = (unitId && byId.get(unitId)) || byKey.get(homeKey(e.home)) || null;
    const cents = centsOf(e.amount);
    let problem: string | null = null;
    if (!String(e.home ?? "").trim() && !unitId) problem = "Name the home.";
    else if (!home) problem = `No home ${String(e.home).trim() || "by that name"} with an owner.`;
    else if (cents == null) problem = "Enter the amount, like 420.00.";
    else if (cents <= 0) problem = "The amount must be more than $0.00.";
    else if (seen.has(home.unitId)) problem = `${home.label} is already on line ${seen.get(home.unitId)! + 1}.`;
    else if (waiting.has(home.unitId)) problem = `${home.label} already has a paid-ahead credit waiting for the board.`;
    if (home && !seen.has(home.unitId)) seen.set(home.unitId, i);
    return {
      row: i + 1,
      home: String(e.home ?? "").trim() || home?.unitNumber || "",
      unitId: home?.unitId ?? null,
      label: home?.label ?? null,
      memberId: home?.memberId ?? null,
      household: home?.household ?? null,
      cents,
      note: String(e.note ?? "").trim().slice(0, 500),
      problem,
    };
  });
}

export const paidAheadTotal = (lines: ReadonlyArray<{ cents: number | null }>): number => lines.reduce((s, l) => s + (l.cents ?? 0), 0);

// ── Words ──────────────────────────────────────────────────────────────────

const homes = (n: number) => `${n} ${n === 1 ? "home" : "homes"}`;

/** "Post paid-ahead credits for 34 homes, $14,280.00 (paid before Jan 1, 2027)". */
export function paidAheadPhrase(count: number, cents: number, startDate: string | null): string {
  return `Post paid-ahead credits for ${homes(count)}, ${usd(cents)}${startDate ? ` (paid before ${longDay(startDate)})` : ""}`;
}

/** The reason on each line, which the owner sees on their credit. */
export function paidAheadReason(startDate: string, note: string): string {
  const base = `Paid before ${longDay(startDate)} for dues from ${longDay(startDate)}`;
  return note.trim() ? `${base}: ${note.trim()}` : base;
}

/** "Paid ahead for 2027: $14,280.00, 34 homes". */
export function paidAheadSummary(startDate: string, count: number, cents: number): string {
  return `Paid ahead for ${startDate.slice(0, 4)}: ${usd(cents)}, ${homes(count)}`;
}

// ── The batch on its approval ──────────────────────────────────────────────

/**
 * PB.7 generalises the batch (docs/spec-past-books.md §9): an approval's
 * `lines` is `{ batch: "paid_ahead" | "brought_forward", hold?, items }`.
 * PB.A's `{ paidAhead: true, … }` reads as `batch: "paid_ahead"`. An item's
 * `cents` is always positive: the credit of a paid-ahead line, what a home
 * owes for a brought-forward one (assessments and fees together).
 */
export type OpeningBatchKind = "paid_ahead" | "brought_forward";

export interface OpeningBatch {
  batch: OpeningBatchKind;
  hold: boolean;
  items: PaidAheadBatchItem[];
}

/** Any opening batch an approval's `lines` carries, or null when it is not one. */
export function openingBatchOf(v: unknown): OpeningBatch | null {
  let o: unknown = v;
  if (typeof o === "string") {
    try {
      o = JSON.parse(o);
    } catch {
      return null;
    }
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const rec = o as { paidAhead?: unknown; batch?: unknown; hold?: unknown; items?: unknown };
  const kind: OpeningBatchKind | null =
    rec.batch === "paid_ahead" || rec.batch === "brought_forward" ? rec.batch : rec.paidAhead === true ? "paid_ahead" : null;
  if (!kind) return null;
  const items = Array.isArray(rec.items) ? (rec.items as Array<Record<string, unknown>>) : [];
  return {
    batch: kind,
    hold: kind === "paid_ahead" && rec.hold === true,
    items: items
      .filter((x) => x && typeof x === "object" && x.adjustmentId)
      .map((x) => ({
        adjustmentId: String(x.adjustmentId),
        memberId: idOf(x.memberId),
        unitId: idOf(x.unitId),
        cents: Math.round(Number(x.cents) || 0),
        ...(x.fundId ? { fundId: idOf(x.fundId) } : {}),
      })),
  };
}

/** The paid-ahead batch an approval's `lines` carries (`paidAhead: true` or `batch: "paid_ahead"`), or null. */
export function paidAheadBatchOf(v: unknown): PaidAheadBatch | null {
  const b = openingBatchOf(v);
  return b?.batch === "paid_ahead" ? { paidAhead: true, hold: b.hold, items: b.items } : null;
}

export const batchTotal = (b: { items: ReadonlyArray<{ cents: number }> }): number => b.items.reduce((s, i) => s + i.cents, 0);

/** The homes a batch names: a brought-forward home behind in two funds has two items (PB.7b). */
export const batchHomes = (b: { items: ReadonlyArray<{ adjustmentId: string; unitId: string | null }> }): number =>
  new Set(b.items.map((i) => i.unitId ?? `line:${i.adjustmentId}`)).size;

/** An item's adjustment amount, signed as `opening_adjustments.amount` (+ fees): a credit is negative. */
export const batchItemAmount = (b: Pick<OpeningBatch, "batch">, item: { cents: number }): number => (b.batch === "paid_ahead" ? -item.cents : item.cents);

/** The approval's amount in cents: the items' adjustment amounts added up. */
export const batchAmount = (b: OpeningBatch): number => b.items.reduce((s, i) => s + batchItemAmount(b, i), 0);

/** "Bring forward balances for 5 homes, $2,140.00 (owed before Jan 1, 2027)". */
export function broughtForwardPhrase(count: number, cents: number, startDate: string | null): string {
  return `Bring forward balances for ${homes(count)}, ${usd(cents)}${startDate ? ` (owed before ${longDay(startDate)})` : ""}`;
}

/** The batch's phrase, whichever kind it is. */
export function batchPhrase(b: OpeningBatch, startDate: string | null): string {
  return b.batch === "paid_ahead" ? paidAheadPhrase(b.items.length, batchTotal(b), startDate) : broughtForwardPhrase(batchHomes(b), batchTotal(b), startDate);
}

/** Is this adjustment a paid-ahead line (a credit, on a home)? */
export const isPaidAheadLine = (a: Pick<AdjustmentRecord, "kind" | "amountCents">): boolean => a.kind === "owner" && a.amountCents < 0;

// ── The notice hold (worker) ───────────────────────────────────────────────

/** `member|unit`; a line with no unit holds every charge of the member. */
export const holdKey = (member: unknown, unit: unknown): string => `${idOf(member) ?? ""}|${idOf(unit) ?? ""}`;

/**
 * The homes whose new-bill notices are held: lines still `proposed` of a batch
 * whose hold is on. Reads `opening_adjustments` rows with `approval.lines`
 * nested (the worker's one read). A line that posted, or a batch rejected or
 * withdrawn, releases its home.
 */
export function heldHomes(
  rows: ReadonlyArray<{ kind?: unknown; status?: unknown; amount?: unknown; member?: unknown; unit?: unknown; approval?: unknown }>,
): Set<string> {
  const held = new Set<string>();
  for (const r of rows) {
    if (r.kind !== "owner" || r.status !== "proposed" || !(Number(r.amount) < 0)) continue;
    const ap = r.approval && typeof r.approval === "object" ? (r.approval as { lines?: unknown }) : null;
    const batch = paidAheadBatchOf(ap?.lines);
    if (batch?.hold) held.add(holdKey(r.member, r.unit));
  }
  return held;
}

/** Is this charge's home held? */
export function isHeldCharge(c: { member?: unknown; unit?: unknown }, held: ReadonlySet<string>): boolean {
  if (!held.size) return false;
  return held.has(holdKey(c.member, c.unit)) || held.has(holdKey(c.member, null));
}
