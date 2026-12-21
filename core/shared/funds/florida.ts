/**
 * Florida's fund rules (docs/plan-payment-options.md §3.7), pure. They are
 * guard rails chosen by the community's own law (Chapter 718 or 720), never
 * legal advice; counsel questions C1 and C5 are still open.
 *
 * - Money leaves a reserve fund only with the owners' vote: its date and what
 *   was decided (718.112(2)(f); 720.303(6)(h)). A bank move is not money
 *   leaving a fund.
 * - Chapter 718: money in a fund tagged SIRS goes to no other use, vote or no
 *   vote (718.112(2)(f)). Another SIRS fund is not another use.
 * - A shared bank account is the board's choice; warn when it holds less than
 *   the reserves in it (718.111(14)).
 * - A special assessment states its purpose in a written notice and is used
 *   for that only; what is left is returned or credited (718.116(10)).
 *   Chapter 720 has a meeting-notice rule only: 14 days (720.303(2)(c)).
 */
import { rulesLawOf, type LawFields } from "../law/governing-law";

export type FloridaLaw = "fl_718" | "fl_720";

export function floridaLawOf(org: LawFields | null | undefined): FloridaLaw | null {
  const law = org ? rulesLawOf(org) : null;
  return law === "fl_718" || law === "fl_720" ? law : null;
}

export interface RuleFund {
  kind: string;
  sirs?: boolean | null;
}

export interface Vote {
  held_on: string;
  result: string;
}

export const needsVote = (law: FloridaLaw | null, from: RuleFund | null | undefined, kind: string): boolean =>
  !!law && from?.kind === "reserve" && kind !== "bank_move";

export const sirsBlocks = (law: FloridaLaw | null, from: RuleFund | null | undefined, to: RuleFund | null | undefined, kind: string): boolean =>
  law === "fl_718" && !!from?.sirs && !to?.sirs && kind !== "bank_move";

const cite = (law: FloridaLaw) => (law === "fl_718" ? "718.112(2)(f)" : "720.303(6)(h)");

export interface Refusal {
  statusCode: 400 | 422;
  reason: "sirs_reserve" | "vote_required" | "vote_date";
  message: string;
}

export function transferRefusal(input: {
  law: FloridaLaw | null;
  from: RuleFund | null | undefined;
  to: RuleFund | null | undefined;
  kind: string;
  vote?: Vote | null;
  today: string;
}): Refusal | null {
  const { law, from, to, kind, vote, today } = input;
  if (sirsBlocks(law, from, to, kind)) {
    return {
      statusCode: 422,
      reason: "sirs_reserve",
      message: "This fund holds structural-integrity reserve money, which Florida keeps for that work only (718.112(2)(f)). Ask your association's attorney.",
    };
  }
  if (!needsVote(law, from, kind)) return null;
  if (!vote) {
    return { statusCode: 422, reason: "vote_required", message: `Reserve money moves only after the owners' vote (${cite(law!)}). Give the vote's date and result.` };
  }
  if (vote.held_on > today) return { statusCode: 400, reason: "vote_date", message: "The vote's date has not happened yet." };
  return null;
}

export interface AssessmentNotice {
  sent_on: string;
  how: string;
  /** Chapter 720: the meeting that levies it. */
  meeting_on?: string | null;
}

/** Days from one YYYY-MM-DD to another. */
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export function noticeRefusal(law: FloridaLaw | null, notice: AssessmentNotice | null | undefined, today: string): string | null {
  if (!law) return null;
  if (!notice?.sent_on || !notice.how?.trim()) {
    return law === "fl_718"
      ? "Say when and how the written notice of the assessment's purpose was sent (718.116(10))."
      : "Say when and how the meeting notice naming the assessment was sent (720.303(2)(c)).";
  }
  if (notice.sent_on > today) return "The notice date has not happened yet.";
  if (law === "fl_720") {
    if (!notice.meeting_on) return "Give the date of the meeting that levies the assessment (720.303(2)(c)).";
    if (days(notice.sent_on, notice.meeting_on) < 14) return "Florida asks for at least 14 days' notice before that meeting (720.303(2)(c)).";
  }
  return null;
}

/** Null when the shared account covers its reserves, or its balance is unknown. */
export function sharedShortfall(accountCents: number | null, sharedCents: number[]): { accountCents: number; reserveCents: number } | null {
  const reserveCents = sharedCents.reduce((sum, c) => sum + Math.max(0, c), 0);
  if (accountCents == null || reserveCents <= 0 || accountCents >= reserveCents) return null;
  return { accountCents, reserveCents };
}

/** Chapter 718: a special assessment fund is not closed while money is left and nothing is decided for it. */
export function needsCloseOut(law: FloridaLaw | null, fund: { kind: string; close_out?: unknown }, balanceCents: number): boolean {
  return law === "fl_718" && fund.kind === "special_assessment" && balanceCents > 0 && !fund.close_out;
}
