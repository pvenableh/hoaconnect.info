/**
 * Shapes and small helpers the Bank components share (docs/spec-bank-accounts.md
 * §4, §6). The shapes are what the routes under /api/org/bank answer; money is
 * dollars on the wire.
 *
 * Before `pnpm create:bank` is applied the routes answer 409 `bank_not_available`
 * (and 404 below the Track level): `bankOff` names that state so every page says
 * it calmly instead of showing an error.
 */
import { failureReason } from "#core/shared/failure-reason";

export { centsMoney, errorOf, fdate, money } from "~/components/Receivables/receivables";

export interface BankConnection {
  id: string;
  provider: string | null;
  label: string | null;
  status: string | null;
  institution: string | null;
  last_ok_at: string | null;
  last_error: string | null;
  last_synced_at: string | null;
  /** The day the bank's consent ends (Stripe), when it is ending. */
  deactivates_on?: string | null;
  /** Ids of accounts that stopped updating while the bank's others still sync. */
  stopped?: string[];
  /** Connected, with no rows in from the bank yet. */
  awaiting_rows?: boolean;
}

export interface BankAccount {
  id: string;
  connection: string | null;
  name: string | null;
  mask: string | null;
  subtype: string | null;
  fund: string | null;
  fundName?: string | null;
  owner_visible: boolean;
  receives_payments: boolean;
  status: "active" | "hidden" | "disconnected";
  balance_current: number | null;
  balance_available: number | null;
  balance_at: string | null;
  trend?: Array<{ date: string; balance: number }>;
}

export interface OwnerBankAccount {
  id: string;
  name: string | null;
  mask: string | null;
  subtype: string | null;
  balance_current: number | null;
  balance_at: string | null;
  trend: Array<{ date: string; balance: number }>;
}

export interface FundVsBankRow {
  fundId: string;
  fundName: string | null;
  fund: number;
  bank: number;
  difference: number;
}

export interface AccountsAnswer {
  view: "books" | "owner";
  /** Books view: Connect adds the sample bank (the demo community, or no Plaid keys on the server). */
  sampleBank?: boolean;
  connections?: BankConnection[];
  accounts: Array<BankAccount | OwnerBankAccount>;
  fundVsBank?: FundVsBankRow[];
  /** The opening under review (4.11): part of the bank balance not yet in a fund. */
  openingUnderReview?: { startDate: string; amount: number } | null;
  /** Money nobody has named yet (spec-payments-desk §18.1): in the bank, in no fund. */
  unidentified?: { count: number; amount: number } | null;
}

export interface BankRow {
  id: string;
  account: string | null;
  accountName?: string | null;
  date: string | null;
  amount: number | null;
  name?: string | null;
  merchant?: string | null;
  category_hint?: string | null;
  pending?: boolean;
  removed_at?: string | null;
  match_kind?: "none" | "deposit" | "transfer" | "expense" | "ignored" | "payout" | "loan";
  payout?: string | null;
  /** Dated before the books' start: Past Years', with no Record actions. */
  beforeStart?: boolean;
  /** A deposit of one payment: who paid and for which home. */
  recorded?: { name: string; unit: string | null } | null;
  note?: string | null;
  /** The unit or vendor a person confirmed (§12). Absent before those records exist on the server. */
  party?: BankParty | null;
  /** Who the bank's wording names, without the references. */
  payee?: string | null;
  suggestions?: Array<BankParty & { name: string }>;
  /** A waiting money-out row (bank learner §7): its payee, what memory or the pack suggests, and the group it is in. */
  payeeKey?: string;
  payeeLabel?: string;
  suggestion?: { kind: string; category?: string | null; suggestedReason?: string | null; strength?: string | null } | null;
  groupKey?: string;
}

export interface BankParty {
  kind: "unit" | "vendor";
  id: string;
  label: string;
}

/** A name a unit or vendor goes by at the bank (§12). */
export interface PaymentName {
  id: string;
  party: BankParty | null;
  name: string;
  holds_title: boolean;
  start_date: string | null;
  end_date: string | null;
  added_by: string | null;
  added_at: string | null;
  ended_by: string | null;
  ended_at: string | null;
}

export interface TransferProposal {
  out: BankRow;
  in: BankRow;
  amount: number;
  days: number;
  fromFund: { id: string | null; name: string | null };
  toFund: { id: string | null; name: string | null };
  sameFund: boolean;
  /** The transfer already recorded that confirming links to. */
  recorded: string | null;
  /** With none recorded, the likely answer to what the money was (K-1). */
  likelyKind: "fund_move" | "bank_move" | null;
}

export interface DepositProposal {
  transaction: BankRow;
  deposit: { id: string; depositDate: string; reference: string | null; bankTotal: number | null; total: number };
  on: "bank_total" | "payments_total";
  days: number;
}

export interface ExpenseProposal {
  transaction: BankRow;
  candidates: Array<{ id: string; title: string | null; vendor: string | null; amount: number | null; date: string | null; days: number }>;
}

/** Whose payment an open inflow could be (docs/spec-payment-options.md §3.5, W.4). */
export interface PayerProposal {
  rowId: string;
  unitId: string | null;
  memberId: string | null;
  noticeId: string | null;
  reasons: Array<"notice" | "name" | "unit_in_text" | "memory" | "amount">;
  strength: "strong" | "likely" | "pick";
  others: Array<{ unitId: string; memberId: string | null; unitLabel: string | null }>;
  transaction: BankRow;
  unitLabel: string | null;
  notice: { id: string; amount: number; sentOn: string; method: string } | null;
  method: "check" | "ach" | "zelle";
  reference: string;
}

export interface MatchesAnswer {
  viewer: { books: boolean; canMatch: boolean; canMatchDeposits: boolean };
  transfers: TransferProposal[];
  deposits: DepositProposal[];
  expenses: ExpenseProposal[];
  payers?: PayerProposal[];
}

const codeOf = (e: unknown): { status: number | null; reason: string | null } => {
  const x = e as { statusCode?: number; status?: number; data?: { reason?: string; data?: { reason?: string } } };
  return { status: x?.statusCode ?? x?.status ?? null, reason: x?.data?.reason ?? x?.data?.data?.reason ?? null };
};

/**
 * Why the bank pages have nothing to show, when that is a state and not a
 * failure: `schema` (the bank records are not applied on this server yet) or
 * `level` (the community is below Track). Null for a real error.
 */
export function bankOff(e: unknown): "schema" | "level" | null {
  const { status, reason } = codeOf(e);
  if (status === 409 && (reason === "bank_not_available" || reason === null)) return "schema";
  if (status === 404) return "level";
  return null;
}

/** True when a refusal is the deposits schema (not the bank's) being off. */
export const depositsOff = (e: unknown): boolean => codeOf(e).reason === "deposits_not_available";

/** The reason code a route answered, if any. */
export const reasonOf = (e: unknown): string | null => codeOf(e).reason;

/** A fresh key so a retried connect cannot connect twice (8 to 80 of A-Z a-z 0-9 _ -). */
export function newClientKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `ck_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** "Operating checking ••1234". */
export const accountLabel = (a: { name: string | null; mask: string | null }): string => `${a.name ?? "Account"}${a.mask ? ` ••${a.mask}` : ""}`;

/** The text under a not-available state; one place so every page says the same thing. */
export const OFF_TEXT: Readonly<Record<"schema" | "level", { title: string; body: string }>> = Object.freeze({
  schema: {
    title: "Bank feeds aren't available yet",
    body: "This server hasn't been set up for bank feeds. Nothing is wrong with your community, and nothing you do here changes it. Check back soon.",
  },
  level: {
    title: "Bank feeds start at the Track level",
    body: "Switch your finance level to Track under Setup, then Features, to connect a bank.",
  },
});

/** "Updated 2 hours ago", from the last sync. */
export function updatedAgo(at: string, now: number = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(at)) / 60_000);
  if (!(minutes >= 1)) return "Updated just now";
  const [n, unit]: [number, Intl.RelativeTimeFormatUnit] =
    minutes < 60 ? [minutes, "minute"] : minutes < 1440 ? [Math.floor(minutes / 60), "hour"] : [Math.floor(minutes / 1440), "day"];
  return `Updated ${new Intl.RelativeTimeFormat("en-US").format(-n, unit)}`;
}

// ── Stripe's bank window ─────────────────────────────────────────────────────

/**
 * Opens Stripe's own window for a Financial Connections Session and answers the
 * Session's id, or null when it was closed with no account chosen. Stripe.js is
 * imported here, on the click: importing it loads Stripe's script.
 */
export async function openStripeBankWindow(publishableKey: string, clientSecret: string): Promise<string | null> {
  const { loadStripe } = await import("@stripe/stripe-js");
  const stripe = await loadStripe(publishableKey);
  if (!stripe) throw new Error("Stripe didn't load. Check your connection and try again.");
  const { financialConnectionsSession: session, error } = await stripe.collectFinancialConnectionsAccounts({ clientSecret });
  if (error) throw new Error(failureReason(error, "Stripe couldn't open the bank window. Try again."));
  return session?.accounts?.length ? session.id : null;
}

// ── Plaid Link ───────────────────────────────────────────────────────────────

/** The part of Plaid's browser object the pages use. */
export interface PlaidHandler {
  open: () => void;
  destroy: () => void;
}
export interface PlaidLinkConfig {
  token: string;
  receivedRedirectUri?: string;
  onSuccess: (publicToken: string, metadata: { institution?: { name?: string | null } | null }) => void;
  onExit?: (error: unknown) => void;
}
interface PlaidGlobal {
  create: (config: PlaidLinkConfig) => PlaidHandler;
}

export const PLAID_LINK_SRC = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";

let loading: Promise<PlaidGlobal> | null = null;

/**
 * Plaid's Link script, from Plaid's own CDN (Plaid requires it), loaded the
 * first time someone connects a real bank. Never on page load, never on the
 * sample bank, never when the server has no Plaid keys.
 */
export function loadPlaidLink(): Promise<PlaidGlobal> {
  const w = window as unknown as { Plaid?: PlaidGlobal };
  if (w.Plaid) return Promise.resolve(w.Plaid);
  loading ??= new Promise<PlaidGlobal>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = PLAID_LINK_SRC;
    s.async = true;
    s.onload = () => (w.Plaid ? resolve(w.Plaid) : reject(new Error("Plaid Link did not start.")));
    s.onerror = () => {
      loading = null;
      s.remove();
      reject(new Error("Couldn't reach Plaid. Check your connection and try again."));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/** What the OAuth return page needs to reopen Link (kept before Link opens). */
export const LINK_STORE_KEY = "hoaconnect:bank-link";
export interface StoredLink {
  orgId: string;
  linkToken: string;
  /** Where to go once the bank is connected (the settings page, org-relative path). */
  returnTo: string;
  clientKey: string;
}
