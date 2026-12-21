/**
 * What Florida law fixes about payments (docs/spec-payment-options.md §3.6).
 * 718.116(3) and 720.3085(3); checked 2026-12-20, subsection letters unverified
 * until counsel answers. Pure.
 */
import { rulesLawOf, type GoverningLaw } from "../law/governing-law";

export interface LawPaymentRules {
  law: "fl_718" | "fl_720" | null;
  order: "interest_first" | null;
  lateFee: { flatCents: 2500; percent: 5; repeat: "once" } | null;
  maxInterest: 18 | null;
  ownerCardFeeOffered: boolean;
  checkedOn: "2026-12-20";
}

export function paymentRulesOf(org: Parameters<typeof rulesLawOf>[0]): LawPaymentRules {
  const law: GoverningLaw | null = rulesLawOf(org);
  const florida = law === "fl_718" || law === "fl_720";
  return {
    law: florida ? law : null,
    order: florida ? "interest_first" : null,
    lateFee: florida ? { flatCents: 2500, percent: 5, repeat: "once" } : null,
    maxInterest: florida ? 18 : null,
    ownerCardFeeOffered: !florida,
    checkedOn: "2026-12-20",
  };
}

export interface LateFeeDraft {
  enabled: boolean;
  kind: string | null;
  amount: number | null;
  percent: number | null;
  repeat: string | null;
}

const GREATER = "Florida allows at most the greater of $25 or 5% of each late installment.";

export function lateFeeRefusal(rules: LawPaymentRules, draft: LateFeeDraft): string | null {
  if (!draft.enabled || !rules.lateFee) return null;
  const amountCents = Math.round(Number(draft.amount ?? 0) * 100);
  const percent = Number(draft.percent ?? 0);
  const kind = draft.kind ?? "flat";
  if (kind === "flat" && amountCents > rules.lateFee.flatCents) {
    return "Florida allows the greater of $25 or 5% of each late installment. Choose “the greater of”.";
  }
  if (kind === "percent" && Number(draft.amount ?? 0) > rules.lateFee.percent) return GREATER;
  if (kind === "greater_of" && (amountCents > rules.lateFee.flatCents || percent > rules.lateFee.percent)) return GREATER;
  if (draft.repeat === "monthly") return "Florida allows one late fee for each late installment.";
  return null;
}

export function orderRefusal(rules: LawPaymentRules, order: string | null | undefined): string | null {
  if (!rules.order || order === rules.order) return null;
  return "Florida applies each payment to interest, then late fees, then collection costs, then the oldest dues.";
}
