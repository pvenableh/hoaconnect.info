/**
 * The Approvals page's headline for each approval (docs/spec-money-approvals.md,
 * docs/spec-charge-corrections.md): what is being asked, in a line. Pure, so
 * the sentences are tested rather than read off a page.
 *
 *   "Waive $300.00 owed by Bob Diaz for March dues"
 *   "Waive $50.00 of $300.00 owed by Bob Diaz for March dues"
 *   "Waive $300.00 owed by Bob Diaz for March dues, and its late fees ($25.00)"
 *   "Move $300.00 for March dues from Bob Diaz to Carol Eve"
 *   "Void $2,400.00 to Acme Roofing for gutter repair"
 *   "Move $5,000.00 from Operating to Reserve: annual contribution"
 */
import { isBankMove } from "../funds/bank-move";

export type ApprovalSubject =
  | {
      /** A credit or a refund (4.4a): the server's phrase is the headline. */
      type: "credit" | "refund";
      phrase: string;
      amount: number | null;
    }
  | {
      /** A payment plan, or ending one (7.1b): the server's phrase is the headline. */
      type: "plan";
      phrase: string;
      amount: number | null;
    }
  | {
      /** An opening adjustment (4.11): its phrase is the headline. */
      type: "opening";
      phrase: string;
      amount: number | null;
      documentId?: string | null;
    }
  | {
      type: "transfer";
      transferKind?: string | null;
      from: string | null;
      to: string | null;
      amount: number | null;
      reason: string | null;
    }
  | {
      type: "expense";
      title: string;
      vendor: string | null;
      amount: number | null;
    }
  | {
      type: "charge";
      title: string;
      amount: number | null;
      amount_remaining: number | null;
      household: string | null;
      waive_amount?: number | null;
      late_fees?: number | null;
      move?: { from: string | null; to: string | null } | null;
    };

const currency = (v?: number | null) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v || 0);

export function approvalHeadline(kind: string, s: ApprovalSubject | null): string {
  if (s?.type === "opening" || s?.type === "credit" || s?.type === "refund" || s?.type === "plan") return s.phrase;
  if (!s && kind === "plan") return "A payment plan";
  if (!s && (kind === "credit" || kind === "refund")) return kind === "credit" ? "A credit" : "A refund";
  if (!s) return kind === "opening" ? "An opening adjustment" : kind === "transfer" ? "Move money between funds" : kind === "move" ? "Move a charge" : kind === "waive" ? "Waive a charge" : "An expense";
  if (s.type === "transfer") {
    const reason = s.reason?.trim();
    const [from, to] = [s.from ?? "a fund", s.to ?? "a fund"];
    // What it does is what the board decides (plan-payments-easy §15, K-1).
    const what = !s.transferKind
      ? `from ${from} to ${to}`
      : isBankMove({ kind: s.transferKind })
        ? `of ${to}'s own money from ${from}'s bank to ${to}'s`
        : `from ${from} to ${to}, as new money for ${to}`;
    return `Move ${currency(s.amount)} ${what}${reason ? `: ${reason}` : ""}`;
  }
  if (s.type === "charge") {
    const title = s.title || "an unnamed charge";
    if (kind === "move") {
      const from = s.move?.from ?? s.household;
      return `Move ${currency(s.amount)} for ${title}${from ? ` from ${from}` : ""}${s.move?.to ? ` to ${s.move.to}` : ""}`;
    }
    const owedBy = s.household ? ` owed by ${s.household}` : "";
    if (s.waive_amount != null) return `Waive ${currency(s.waive_amount)} of ${currency(s.amount)}${owedBy} for ${title}`;
    // A waiver gives up what is still owed: the remainder when part was paid.
    const owed = s.amount_remaining != null && s.amount != null && s.amount_remaining < s.amount ? ` (${currency(s.amount_remaining)} still owed)` : "";
    const fees = s.late_fees ? `, and its late fees (${currency(s.late_fees)})` : "";
    return `Waive ${currency(s.amount)}${owedBy} for ${title}${owed}${fees}`;
  }
  const vendor = "vendor" in s ? s.vendor : null;
  const what = `${currency(s.amount)}${vendor ? ` to ${vendor}` : ""} for ${("title" in s ? s.title : null) || "an unnamed expense"}`;
  return kind === "void" ? `Void ${what}` : what;
}

/** A waiver or move closes without a new round: its charge was settled first. */
export const closedOnCharge = (kind: string, state: string) => (kind === "waive" || kind === "move") && state === "superseded";
