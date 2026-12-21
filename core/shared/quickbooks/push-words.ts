/**
 * The words for what is waiting to be written to QuickBooks, and for holds
 * (docs/spec-quickbooks-push.md §3.5, §3.6). Pure: the outbox stores a code,
 * the words are made on read. Times and fund names come in already written
 * out; nothing here reads a clock.
 */

/** Waits the planner makes (push.ts). */
export type PlanWaitReason = "customer_missing" | "account_missing" | "invoice_waiting" | "possible_duplicate" | "payout_unknown_items";
/** Waits the writer makes (Q.4) after QuickBooks answered, or did not. */
export type SendWaitReason = "closed_period" | "refused" | "quickbooks_down" | "rate_limited" | "sign_in";
export type WaitReason = PlanWaitReason | SendWaitReason;

export const PLAN_WAIT_REASONS: readonly PlanWaitReason[] = [
  "customer_missing",
  "account_missing",
  "invoice_waiting",
  "possible_duplicate",
  "payout_unknown_items",
];

export type HoldReason = "possible_duplicate" | "recorded_in_quickbooks" | "billed_in_quickbooks" | "changed_in_quickbooks" | "deleted_in_quickbooks";

export type AccountRole = "item" | "credit_item" | "class" | "location" | "receivable" | "clearing" | "fee" | "bank" | "undeposited";

/** A button on the waiting list. */
export type WayOut =
  | "match_customer"
  | "add_customer"
  | "choose_accounts"
  | "look_at_it"
  | "check_in_stripe"
  | "write_as_credit"
  | "reopen_in_quickbooks"
  | "try_again"
  | "connect_again";

export const WAY_OUT_WORDS: Record<WayOut, string> = {
  match_customer: "Match It",
  add_customer: "Add to QuickBooks",
  choose_accounts: "Choose Accounts",
  look_at_it: "Look at It",
  check_in_stripe: "Check in Stripe",
  write_as_credit: "Write as a Credit Dated Today",
  reopen_in_quickbooks: "Reopen in QuickBooks",
  try_again: "Try Again",
  connect_again: "Connect Again",
};

/** The question per account role, as the accounts screen and the waiting list ask it. */
export const ROLE_WORDS: Record<AccountRole, string> = {
  item: "Choose which QuickBooks item charges are billed as.",
  credit_item: "Choose which QuickBooks item credits are given as.",
  class: "Choose which QuickBooks class each fund uses.",
  location: "Choose which QuickBooks location each fund uses.",
  receivable: "Choose which QuickBooks account money sent back goes through.",
  clearing: "Choose which QuickBooks account online payments go to.",
  fee: "Choose which QuickBooks account processing fees go to.",
  bank: "Choose which QuickBooks bank account each fund uses.",
  undeposited: "Choose which QuickBooks account checks and cash wait in.",
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** `1200` → "$12.00". */
export function dollars(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.round(cents));
  const whole = Math.floor(abs / 100).toLocaleString("en-US");
  return `${sign}$${whole}.${String(abs % 100).padStart(2, "0")}`;
}

/** Plain text, one line, at most `max` characters (an ellipsis when cut). */
export function plainText(s: string, max = 200): string {
  const t = s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

export interface WaitWordsInput {
  reason: WaitReason | string;
  /**
   * customer_missing: the unit ("4B"). account_missing: a fund's name, or
   * several. payout_unknown_items: the cents, as digits. closed_period: the
   * month, `YYYY-MM`. refused: QuickBooks' message. quickbooks_down,
   * rate_limited: the next try, written out ("2:20 PM").
   */
  subject?: string | null;
  role?: AccountRole | null;
}

export interface WaitWords {
  words: string;
  wayOut: WayOut[];
}

export function waitWords(w: WaitWordsInput): WaitWords {
  const s = w.subject?.trim() || "";
  switch (w.reason) {
    case "customer_missing":
      return { words: s ? `Unit ${s} has no match in QuickBooks.` : "This household has no match in QuickBooks.", wayOut: ["match_customer", "add_customer"] };
    case "account_missing": {
      const base = ROLE_WORDS[w.role ?? "clearing"] ?? ROLE_WORDS.clearing;
      const words = s && (w.role === "bank" || w.role === "item") ? `${base.slice(0, -1)} (${s}).` : base;
      return { words, wayOut: ["choose_accounts"] };
    }
    case "invoice_waiting":
      return { words: "Waiting for its invoice to be written first.", wayOut: [] };
    case "possible_duplicate":
      return { words: "QuickBooks may already have this payment.", wayOut: ["look_at_it"] };
    case "payout_unknown_items": {
      const c = Number(s);
      return {
        words: Number.isFinite(c) && s ? `This payout has ${dollars(c)} we can't name.` : "This payout has money we can't name.",
        wayOut: ["check_in_stripe"],
      };
    }
    case "closed_period": {
      const m = /^(\d{4})-(\d{2})/.exec(s);
      const month = m ? MONTHS[Number(m[2]) - 1] : null;
      return {
        words: month ? `QuickBooks' books are closed for ${month}.` : "QuickBooks' books are closed for that month.",
        wayOut: ["write_as_credit", "reopen_in_quickbooks"],
      };
    }
    case "refused":
      return { words: s ? `QuickBooks refused this: ${plainText(s, 200)}` : "QuickBooks refused this.", wayOut: ["try_again"] };
    case "quickbooks_down":
    case "rate_limited":
      return { words: s ? `QuickBooks isn't answering. We'll try again at ${s}.` : "QuickBooks isn't answering. We'll try again soon.", wayOut: ["try_again"] };
    case "sign_in":
      return { words: "QuickBooks needs you to connect again. Nothing is lost.", wayOut: ["connect_again"] };
    default:
      return { words: "Waiting to be written to QuickBooks.", wayOut: [] };
  }
}

/** The sentence for a hold, and what a person may decide (holds.ts DECISIONS_FOR). */
export const HOLD_WORDS: Record<HoldReason, string> = {
  possible_duplicate: "QuickBooks may already have this payment.",
  recorded_in_quickbooks: "A payment was entered in QuickBooks, and HOA Connect records payments.",
  billed_in_quickbooks: "An invoice was made in QuickBooks, and HOA Connect sends the bills. It is not billed to the owner.",
  changed_in_quickbooks: "Something HOA Connect wrote was changed in QuickBooks.",
  deleted_in_quickbooks: "Something HOA Connect wrote was deleted or voided in QuickBooks.",
};

export const DECISION_WORDS = {
  same: "Same Payment",
  separate: "Two Payments",
  ignore: "Ignore",
  restore: "Write It Again",
} as const;

/** After "Same Payment" on a payment we already wrote: the person deletes theirs. */
export const deleteInQuickbooksWords = (docOrId: string): string => `Delete payment ${docOrId} in QuickBooks.`;
