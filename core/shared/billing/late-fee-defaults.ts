/**
 * The one late-fee default (docs/spec-payments-exact.md §5). The settings form
 * and the billing worker both read it, so a community that never touched a
 * field is shown, and charged, the same thing. Pure: no Directus, no clock.
 */
export interface LateFeePolicyFields {
  late_fee_enabled?: boolean | null;
  late_fee_amount?: number | string | null;
  /** "greater_of": the larger of `late_fee_amount` (dollars) and `late_fee_percent` of the installment (§19.2). */
  late_fee_kind?: "flat" | "percent" | "greater_of" | null;
  /** The percent part of "greater of"; read only with that kind. */
  late_fee_percent?: number | string | null;
  late_fee_repeat?: "once" | "monthly" | null;
  late_fee_cap?: number | string | null;
  payment_grace_period_days?: number | null;
}

export const LATE_FEE_DEFAULTS = {
  graceDays: 15,
  kind: "flat",
  repeat: "once",
  /** No cap. */
  cap: null,
} as const satisfies { graceDays: number; kind: LateFeeKind; repeat: "once" | "monthly"; cap: number | null };

export type LateFeeKind = "flat" | "percent" | "greater_of";
const KINDS: readonly LateFeeKind[] = ["flat", "percent", "greater_of"];

export interface LateFeeSettings {
  enabled: boolean;
  /** Flat dollars; a percent for `percent`; the flat part for `greater_of`. */
  amount: number;
  kind: LateFeeKind;
  /** `greater_of`'s percent of the installment; null otherwise. */
  percent: number | null;
  repeat: "once" | "monthly";
  cap: number | null;
  graceDays: number;
}

/** What a community row means: its saved values, the default where it saved nothing. A saved 0 stays 0. */
export function lateFeeSettingsOf(org: LateFeePolicyFields): LateFeeSettings {
  const cap = org.late_fee_cap == null || org.late_fee_cap === "" ? LATE_FEE_DEFAULTS.cap : Number(org.late_fee_cap);
  return {
    enabled: !!org.late_fee_enabled,
    amount: Number(org.late_fee_amount ?? 0),
    kind: KINDS.includes(org.late_fee_kind as LateFeeKind) ? (org.late_fee_kind as LateFeeKind) : LATE_FEE_DEFAULTS.kind,
    percent: org.late_fee_kind === "greater_of" && org.late_fee_percent != null && org.late_fee_percent !== "" ? Number(org.late_fee_percent) : null,
    repeat: org.late_fee_repeat ?? LATE_FEE_DEFAULTS.repeat,
    cap: cap != null && cap > 0 ? cap : null,
    graceDays: org.payment_grace_period_days ?? LATE_FEE_DEFAULTS.graceDays,
  };
}

/** The shape the engine's `lateFeesToApply` takes. */
export function lateFeePolicyOf(org: LateFeePolicyFields) {
  const s = lateFeeSettingsOf(org);
  return { enabled: s.enabled, amount: s.amount, kind: s.kind, percent: s.percent, repeat: s.repeat, cap: s.cap, grace_days: s.graceDays };
}

function money(n: number): string {
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}

function pct(n: number): string {
  return `${Number.isInteger(n) ? n : Number(n.toFixed(2))}%`;
}

/**
 * "A $25 fee is added 15 days after the due date, once." With `greater_of`:
 * "The greater of $25 or 5% of the installment is added 15 days after the due
 * date, once."
 */
export function lateFeeSentence(s: Pick<LateFeeSettings, "amount" | "kind" | "repeat" | "cap" | "graceDays"> & { percent?: number | null }): string {
  const amount = Number(s.amount);
  const percent = Number(s.percent ?? 0);
  const greater = s.kind === "greater_of";
  if (!(amount > 0) && !(greater && percent > 0)) return "Enter an amount to see how the fee works.";
  const days = Math.max(0, Math.floor(s.graceDays));
  const fee = greater
    ? `The greater of ${money(amount)} or ${pct(percent)} of the installment`
    : s.kind === "percent"
      ? `A ${pct(amount)} fee, of what is still owed,`
      : `A ${money(amount)} fee`;
  const when = days === 0 ? "on the day after the due date" : `${days} ${days === 1 ? "day" : "days"} after the due date`;
  const how = s.repeat === "monthly" ? "and again each month it is still unpaid" : "once";
  const cap = s.cap != null && s.cap > 0 ? `, up to ${money(s.cap)} in fees per charge` : "";
  return `${fee} is added ${when}, ${how}${cap}.`;
}
