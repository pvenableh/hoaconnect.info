/** What GET /api/org/money/ways-to-pay answers, and the sample bill its preview draws. */
import type { PaymentOptions, PayMethodKey, PaymentSetup } from "#core/shared/payments/options";
import { liveMethods } from "#core/shared/payments/options";
import type { PayToAccount } from "#core/shared/payments/pay-to";
import type { PaymentAccess } from "#core/shared/payments/access";
import type { LawPaymentRules } from "#core/shared/payments/florida";
import type { FeeExamples } from "#core/shared/payments/fee-examples";
import { waysToPay, type WaysToPay } from "#core/shared/payments/ways";

export interface PayToView extends PayToAccount {
  details_changed_at?: string | null;
  details_changed_by?: { first_name?: string | null; last_name?: string | null } | null;
}

export interface WaysSettings {
  setup: PaymentSetup;
  chosen: boolean;
  next: { to: PaymentSetup; start: string } | null;
  options: PaymentOptions;
  problems: Partial<Record<PayMethodKey, string>>;
  live: PayMethodKey[];
  payTo: PayToView[];
  funds: Array<{ id: string; name: string; kind: string | null; payTo: string | null }>;
  bankAccounts?: Array<{ id: string; name: string; mask: string | null }>;
  onlineReady: boolean;
  feePayer: "owner" | "community" | "owner_card";
  feeExamples: FeeExamples;
  instructions: string | null;
  rules: LawPaymentRules;
  lateFeeProblem: string | null;
  access: PaymentAccess;
}

export const SAMPLE_DUES_CENTS = 35_000;

/** What a member would see for these switches: $350.00 dues, and a charge for each fund with its own account. */
export function previewWays(s: WaysSettings, instructions: string | null): WaysToPay {
  const active = s.payTo.filter((a) => a.status !== "archived");
  const funds = s.funds.map((f) => ({ id: f.id, name: f.name, pay_to: f.payTo }));
  const live = liveMethods({ options: s.options, payTo: active, funds, onlineReady: s.onlineReady, quickbooksPayments: null });
  const op = s.funds.find((f) => f.kind === "operating");
  const own = s.funds.filter((f) => f !== op && f.payTo && active.some((a) => a.id === f.payTo));
  return waysToPay({
    options: s.options,
    setup: s.setup,
    live,
    charges: [
      { id: "sample", title: "Dues", cents: SAMPLE_DUES_CENTS, fundId: op?.id ?? null, unit: "4B" },
      ...own.map((f) => ({ id: `sample-${f.id}`, title: f.name, cents: 15_000, fundId: f.id, unit: "4B" })),
    ],
    funds,
    payTo: active,
    units: ["4B"],
    onlineUrl: live.includes("online") ? "#" : null,
    feeWords: s.feePayer === "community" ? "No fee to you" : "A processing fee is added",
    billUrl: "#",
    instructions,
    openNotices: [],
  });
}

export const changedLine = (a: PayToView, today = new Date()): string | null => {
  if (!a.details_changed_at) return null;
  const at = new Date(a.details_changed_at);
  if ((today.getTime() - at.getTime()) / 86_400_000 > 30) return null;
  const who = [a.details_changed_by?.first_name, a.details_changed_by?.last_name].filter(Boolean).join(" ");
  return `Changed ${at.toLocaleDateString("en-US", { month: "short", day: "numeric" })}${who ? ` by ${who}` : ""}`;
};
