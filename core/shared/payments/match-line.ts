/**
 * Whose payment an open bank inflow is (docs/spec-payment-options.md §3.5,
 * W.4). Pure. Suggestions only: nothing records itself, and `strong` only
 * pre-fills the record sheet a person confirms.
 *
 * Evidence, strongest first:
 *   name          a saved name on payments (`suggestParties`, the whole name)
 *   notice        an open "I've sent it" of the same cents, sent 2 days before
 *                 to 14 after, to this account or to none in particular
 *   unit_in_text  UNIT, APT or # followed by a known unit number
 *   memory        past rows of the same payee confirmed as one home, twice or more
 *   amount        exactly one household owes exactly that much here; never
 *                 enough alone
 *
 * Each row and each notice is in at most one suggestion (`mutualBest`).
 */
import { cents } from "../money/charge-corrections";
import { isOpenRow, mutualBest, refId, type FeedRow } from "../bank/pairing";
import { suggestParties, type PaymentNameFacts } from "../bank/payment-names";
import { payeeKey } from "../bank/payee-key";
import { daysBetween } from "./notices";

export type LineReason = "notice" | "name" | "unit_in_text" | "memory" | "amount";

export interface LineSuggestion {
  rowId: string;
  unitId: string | null;
  memberId: string | null;
  noticeId: string | null;
  reasons: LineReason[];
  strength: "strong" | "likely" | "pick";
  /** More than one home fits: they are listed and none is chosen. */
  others: Array<{ unitId: string; memberId: string | null }>;
}

export interface LineRow extends FeedRow {
  name?: string | null;
  merchant?: string | null;
  payee_key?: string | null;
}

export interface LineNotice {
  id: string;
  member: string | null;
  unit: string | null;
  cents: number;
  sent_on: string;
  /** The bank account of the notice's pay-to; null when it names none. */
  bankAccount: string | null;
}

export interface MatchLineContext {
  names: readonly PaymentNameFacts[];
  notices: readonly LineNotice[];
  units: ReadonlyArray<{ id: string; unit_number: string | null }>;
  /** Rows a person already confirmed as a home (`bank_transactions.unit`). */
  confirmed: ReadonlyArray<{ id: string; payee_key?: string | null; name?: string | null; merchant?: string | null; unit: string | null }>;
  /**
   * What each household owes, per account its charges are payable to (null:
   * no account in particular, so any). One entry per member, unit and account.
   */
  owed: ReadonlyArray<{ memberId: string; unitId: string | null; account: string | null; cents: number }>;
  /** Rows already in a deposit or transfer proposal. */
  taken?: ReadonlySet<string>;
}

/** The notice window of `noticeMatches`: received 2 days before it was sent to 14 after. */
export const NOTICE_BEFORE_DAYS = 2;
export const NOTICE_AFTER_DAYS = 14;
const inNoticeWindow = (sentOn: string, day: string) => {
  const d = daysBetween(sentOn, day);
  return d >= -NOTICE_BEFORE_DAYS && d <= NOTICE_AFTER_DAYS;
};

/** A card processor's payout, not a household's payment (matched under Payouts). */
const PAYOUT = /\bstripe\b/i;
export const looksLikePayout = (r: { name?: string | null; merchant?: string | null }) => PAYOUT.test(`${r.name ?? ""} ${r.merchant ?? ""}`);

/** Unit numbers written in a description: "UNIT 4B", "APT 12", "#4B". Whole tokens only. */
export function unitsInText(text: string | null | undefined, units: MatchLineContext["units"]): string[] {
  const byNumber = new Map<string, string[]>();
  for (const u of units) {
    const n = String(u.unit_number ?? "").trim().toLowerCase();
    if (n) byNumber.set(n, [...(byNumber.get(n) ?? []), u.id]);
  }
  const out = new Set<string>();
  const re = /(?:\b(?:unit|apt)\.?\s*#?\s*|#\s*)([a-z0-9][a-z0-9-]*)(?![a-z0-9-])/gi;
  for (const m of String(text ?? "").matchAll(re)) for (const id of byNumber.get(m[1]!.toLowerCase()) ?? []) out.add(id);
  return [...out];
}

/** The home past rows of this payee were confirmed as: all one home, at least twice. */
function remembered(key: string, confirmed: MatchLineContext["confirmed"], skip: string): string | null {
  if (!key) return null;
  const homes = confirmed.filter((c) => c.id !== skip && c.unit && (c.payee_key || payeeKey(c)) === key).map((c) => c.unit!);
  return homes.length >= 2 && homes.every((h) => h === homes[0]) ? homes[0]! : null;
}

interface Facts {
  row: LineRow;
  cents: number;
  day: string;
  account: string | null;
  name: string[];
  text: string[];
  memory: string | null;
  amount: { unitId: string; memberId: string } | null;
  notices: LineNotice[];
}

export function suggestPayers(rows: readonly LineRow[], ctx: MatchLineContext): LineSuggestion[] {
  const unitIds = new Set(ctx.units.map((u) => u.id));
  const open = rows.filter((r) => isOpenRow(r) && cents(r.amount) > 0 && !ctx.taken?.has(String(r.id)) && !looksLikePayout(r));

  const facts: Facts[] = open.map((row) => {
    const c = cents(row.amount);
    const day = String(row.date ?? "").slice(0, 10);
    const account = refId(row.account);
    const name = suggestParties({ name: row.name, merchant: row.merchant, date: day }, ctx.names).filter((p) => p.kind === "unit" && unitIds.has(p.id)).map((p) => p.id);
    const text = unitsInText(`${row.name ?? ""} ${row.merchant ?? ""}`, ctx.units);
    const memory = remembered(row.payee_key || payeeKey(row), ctx.confirmed, String(row.id));
    const owing = ctx.owed.filter((o) => o.unitId && (o.account == null || o.account === account));
    const perHousehold = new Map<string, { cents: number; units: Set<string> }>();
    for (const o of owing) {
      const h = perHousehold.get(o.memberId) ?? { cents: 0, units: new Set<string>() };
      h.cents += o.cents;
      h.units.add(o.unitId!);
      perHousehold.set(o.memberId, h);
    }
    const exact = [...perHousehold].filter(([, h]) => h.cents === c && h.units.size === 1);
    const amount = exact.length === 1 ? { memberId: exact[0]![0], unitId: [...exact[0]![1].units][0]! } : null;
    const notices = ctx.notices.filter(
      (n) => n.unit && n.cents === c && inNoticeWindow(n.sent_on, day) && (n.bankAccount == null || n.bankAccount === account),
    );
    return { row, cents: c, day, account, name, text, memory, amount, notices };
  });

  // Which notice each row could be. Two of the same amount settle nothing unless the name or the unit picks one.
  const edges: Array<{ a: string; b: string; rank: number }> = [];
  for (const f of facts) {
    let list = f.notices;
    if (list.length > 1) list = list.filter((n) => f.name.includes(n.unit!) || f.text.includes(n.unit!));
    if (list.length !== 1) continue;
    edges.push({ a: String(f.row.id), b: list[0]!.id, rank: Math.abs(daysBetween(list[0]!.sent_on, f.day)) });
  }
  const noticeOf = new Map(mutualBest(edges).map((e) => [e.a, ctx.notices.find((n) => n.id === e.b)!]));

  const out: LineSuggestion[] = [];
  for (const f of facts) {
    const rowId = String(f.row.id);
    const notice = noticeOf.get(rowId) ?? null;
    const others = new Set<string>([...(notice ? [notice.unit!] : []), ...f.text, ...(f.memory ? [f.memory] : [])]);
    // A name shared by several homes counts for the one another kind points at.
    let name = f.name;
    if (name.length > 1) {
      const settled = name.filter((u) => others.has(u));
      if (settled.length === 1) name = settled;
    }
    const claims: Array<{ kind: LineReason; homes: string[] }> = [];
    if (name.length) claims.push({ kind: "name", homes: name });
    if (notice) claims.push({ kind: "notice", homes: [notice.unit!] });
    if (f.text.length) claims.push({ kind: "unit_in_text", homes: f.text });
    if (f.memory) claims.push({ kind: "memory", homes: [f.memory] });
    if (f.amount) claims.push({ kind: "amount", homes: [f.amount.unitId] });
    if (!claims.length) continue;

    const homes = [...new Set(claims.flatMap((c) => c.homes))];
    const ORDER: LineReason[] = ["name", "notice", "unit_in_text", "memory", "amount"];
    const reasons = ORDER.filter((k) => claims.some((c) => c.kind === k));
    const memberOf = (unitId: string) =>
      notice?.unit === unitId ? notice.member : f.amount?.unitId === unitId ? f.amount.memberId : null;

    if (homes.length > 1 || reasons.every((k) => k === "amount")) {
      // Conflicting homes, or only the amount: the choices, and no default.
      out.push({
        rowId, unitId: null, memberId: null, noticeId: null, reasons, strength: "pick",
        others: homes.map((u) => ({ unitId: u, memberId: memberOf(u) })),
      });
      continue;
    }
    const home = homes[0]!;
    const lead = reasons.includes("name") || reasons.includes("notice");
    out.push({
      rowId,
      unitId: home,
      memberId: memberOf(home),
      noticeId: notice?.id ?? null,
      reasons,
      strength: lead && reasons.length >= 2 ? "strong" : "likely",
      others: [],
    });
  }
  return out;
}
