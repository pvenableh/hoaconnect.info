/**
 * What a pay link may show and when it refuses (docs/spec-pay-link.md §3.4,
 * §3.6). Pure.
 *
 * `toPayLinkBill` is the only builder of the GET answer: every field is
 * copied by name from a typed input, so nothing else about the household
 * (name, email, phone, address, member or user id) can leave the route.
 */
import type { WaysToPay } from "../payments/ways";
import { featureOn } from "../finance/levels";
import { allBills, type BillBook, type BillState } from "./bills";
import type { Quote } from "./quote";

export type PayLinkBillState = "overdue" | "due" | "upcoming" | "on_its_way" | "covered";

export interface QuoteSummary {
  subtotalCents: number;
  creditUsedCents: number;
  feeCents: number;
  totalCents: number;
}

export interface PayLinkBillLine {
  chargeId: string;
  title: string;
  fundName: string;
  cents: number;
  payable: boolean;
}

export interface PayLinkBillEntry {
  key: string;
  title: string;
  unitLabel: string | null;
  dueDate: string | null;
  state: PayLinkBillState;
  ticked: boolean;
  lines: PayLinkBillLine[];
}

export interface PayLinkBalance {
  postedCents: number;
  onItsWayCents: number;
  creditCents: number;
  leftCents: number;
}

export interface PayLinkBill {
  community: { name: string; logoUrl: string | null; accent: string | null; slug: string };
  testMode: boolean;
  units: string[];
  bills: PayLinkBillEntry[];
  balance: PayLinkBalance;
  quotes: { us_bank_account: QuoteSummary | null; card: QuoteSummary | null };
  /** A way to pay that costs this home no fee at any amount (a state ban, the community pays). */
  feeFree: { us_bank_account: boolean; card: boolean };
  cardPercentBps: number;
  cardPaused: boolean;
  otherWays: string | null;
  connectAccountId: string;
  livemode: boolean;
  receiptOnFile: boolean;
  hasAccount: boolean;
  expiresAt: string;
  /** `?preview=1`: read only, payments turned off. */
  preview?: boolean;
  /** The household's ways to pay (spec-payment-options §5); absent while the flag is off. */
  ways?: WaysToPay;
  /** Pay-to account id → its code, inline: never a public file address. */
  waysQr?: Record<string, string>;
}

export const quoteSummary = (q: Quote | null): QuoteSummary | null =>
  q ? { subtotalCents: q.subtotalCents, creditUsedCents: q.creditUsedCents, feeCents: q.feeCents, totalCents: q.totalCents } : null;

/** A bill the page cannot take online (a mirrored charge) reads as due, with no payable line. */
const linkState = (s: BillState): PayLinkBillState => (s === "not_online" ? "due" : s);

export interface PayLinkBillInput {
  community: { name: string; logoUrl: string | null; accent: string | null; slug: string };
  testMode: boolean;
  units: string[];
  book: BillBook;
  /** Charge id → the fund's name, as the owner reads it. */
  fundNames: ReadonlyMap<string, string>;
  balance: PayLinkBalance;
  quotes: { us_bank_account: Quote | null; card: Quote | null };
  feeFree: { us_bank_account: boolean; card: boolean };
  cardPercentBps: number;
  cardPaused: boolean;
  otherWays: string | null;
  connectAccountId: string;
  livemode: boolean;
  receiptOnFile: boolean;
  hasAccount: boolean;
  expiresAt: string;
  ways?: WaysToPay;
}

export function toPayLinkBill(i: PayLinkBillInput): PayLinkBill {
  const ticked = new Set(i.book.defaultTicked);
  return {
    community: { name: String(i.community.name), logoUrl: i.community.logoUrl ?? null, accent: i.community.accent ?? null, slug: String(i.community.slug) },
    testMode: i.testMode === true,
    units: i.units.map(String),
    bills: allBills(i.book).map((b) => ({
      key: b.key,
      title: b.title,
      unitLabel: b.unitLabel,
      dueDate: b.dueDate,
      state: linkState(b.state),
      ticked: ticked.has(b.key) || (!!b.pinned && b.chargeIds.length > 0),
      lines: b.lines.map((l) => ({
        chargeId: l.chargeId,
        title: l.label,
        fundName: i.fundNames.get(l.chargeId) ?? "Operating",
        cents: l.owesCents,
        payable: l.payable,
      })),
    })),
    balance: {
      postedCents: i.balance.postedCents,
      onItsWayCents: i.balance.onItsWayCents,
      creditCents: i.balance.creditCents,
      leftCents: i.balance.leftCents,
    },
    quotes: { us_bank_account: quoteSummary(i.quotes.us_bank_account), card: quoteSummary(i.quotes.card) },
    feeFree: { us_bank_account: i.feeFree.us_bank_account === true, card: i.feeFree.card === true },
    cardPercentBps: i.cardPercentBps,
    cardPaused: i.cardPaused === true,
    otherWays: i.otherWays ?? null,
    connectAccountId: i.connectAccountId,
    livemode: i.livemode === true,
    receiptOnFile: i.receiptOnFile === true,
    hasAccount: i.hasAccount === true,
    expiresAt: i.expiresAt,
    ...(i.ways ? { ways: i.ways } : {}),
  };
}

/**
 * The balance lines from the open charges: posted (before credit), what is
 * on its way, held credit, and what is left after both.
 */
export function payLinkBalance(charges: Array<{ id: string; remainingCents: number }>, onTheirWay: ReadonlySet<string>, creditCents: number): PayLinkBalance {
  const postedCents = charges.reduce((s, c) => s + c.remainingCents, 0);
  const onItsWayCents = charges.reduce((s, c) => s + (onTheirWay.has(c.id) ? c.remainingCents : 0), 0);
  return { postedCents, onItsWayCents, creditCents, leftCents: Math.max(0, postedCents - onItsWayCents - creditCents) };
}

// ── Refusals (§3.4 rows 3–6) ─────────────────────────────────────────────────

export interface PayLinkRefusal {
  statusCode: number;
  reason: "invalid" | "expired" | "links_off" | "module_off";
  /** What the server log says (never shown): finer than `reason`. */
  log: string;
}

export interface PayLinkRowFacts {
  revoked_at?: string | null;
  expires_at?: string | null;
}

/**
 * Rows 3 to 6 of §3.4, from the link row and the org's `modules`: no row or
 * revoked (404 `invalid`, D-111: told apart only in the log), an expiry that
 * disagrees with the token's (404 `invalid`, logged `malformed`), expired
 * (410), links switched off (410 `links_off`), Records level or payments off
 * (404 `module_off`).
 */
export function payLinkGate(input: { row: PayLinkRowFacts | null; tokenExp: number; modules: unknown; now: Date }): PayLinkRefusal | null {
  const { row } = input;
  if (!row) return { statusCode: 404, reason: "invalid", log: "unknown" };
  if (row.revoked_at) return { statusCode: 404, reason: "invalid", log: "revoked" };
  const rowExp = row.expires_at ? Math.floor(new Date(row.expires_at).getTime() / 1000) : NaN;
  if (!Number.isFinite(rowExp) || rowExp !== input.tokenExp) return { statusCode: 404, reason: "invalid", log: "malformed_expiry" };
  if (Math.floor(input.now.getTime() / 1000) >= rowExp) return { statusCode: 410, reason: "expired", log: "expired" };
  if (!featureOn(input.modules, "pay_links")) return { statusCode: 410, reason: "links_off", log: "switched_off" };
  if (!featureOn(input.modules, "payments")) return { statusCode: 404, reason: "module_off", log: "module_off" };
  return null;
}

/** An expired, unrevoked link can ask for a new one for 365 days (§2.6). */
export function canResend(row: PayLinkRowFacts | null, now: Date): boolean {
  if (!row || row.revoked_at || !row.expires_at) return false;
  const exp = new Date(row.expires_at).getTime();
  return Number.isFinite(exp) && now.getTime() - exp < 365 * 86_400_000;
}

// ── Card testing (D-110, §3.3) ───────────────────────────────────────────────

export const LINK_MIN_AMOUNT_CENTS = 1000;
export const CARD_FAILURES_MAX = 3;
const DAY_MS = 86_400_000;

/**
 * The least a different amount from a link may be: $10.00, or the smallest
 * open line when that is more, capped at the whole amount due.
 */
export function linkAmountFloorCents(openLineCents: number[], dueCents: number): number {
  const smallest = openLineCents.filter((c) => c > 0).reduce((m, c) => Math.min(m, c), Infinity);
  const floor = Math.max(LINK_MIN_AMOUNT_CENTS, Number.isFinite(smallest) ? smallest : 0);
  return Math.min(floor, Math.max(0, dueCents));
}

/** The failures of the last 24 hours, from the row's `card_failures`. */
export function recentCardFailures(raw: unknown, now: Date): Array<{ at: string }> {
  if (!Array.isArray(raw)) return [];
  return raw.filter((f): f is { at: string } => {
    const at = f && typeof f === "object" ? new Date(String((f as { at?: unknown }).at)).getTime() : NaN;
    return Number.isFinite(at) && now.getTime() - at < DAY_MS;
  });
}

export const cardPausedFor = (raw: unknown, now: Date): boolean => recentCardFailures(raw, now).length >= CARD_FAILURES_MAX;
