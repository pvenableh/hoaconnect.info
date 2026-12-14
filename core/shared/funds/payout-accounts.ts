/**
 * Payout accounts: the bank accounts on a community's own Connect account
 * that each fund's money is paid out to (docs/spec-fund-routing.md §4.1, §5,
 * package 6.2a). Pure: what a Stripe bank account becomes in our row, when an
 * account may be removed, and when the operator may turn routed payouts on.
 *
 * Anything about what is owed comes from `planRoutes` (routing.ts); this
 * module never re-derives it.
 */
import { planRoutes, type PlanRoutesInput, type RouteAccount, type RouteFund } from "./routing";

export type PayoutAccountRowStatus = "pending" | "active" | "failing" | "removed";

/** The parts of a Stripe `bank_account` external account we keep. Never the account or routing number. */
export interface StripeBankAccountLike {
  id: string;
  object?: string | null;
  last4?: string | null;
  bank_name?: string | null;
  default_for_currency?: boolean | null;
  /** new / validated / verified / verification_failed / errored. */
  status?: string | null;
  currency?: string | null;
}

/**
 * Our status for Stripe's. `new`, `validated` and `verified` can all be paid
 * (Stripe sends payouts to a `new` account; it only verifies by micro-deposits
 * on request), so they read `active`. `verification_failed` and `errored` (a
 * payout bounced) read `failing`: nothing is routed there (D-175).
 * `pending` stays ours for a row Stripe has not answered about yet.
 */
export function statusOfStripeBank(status: string | null | undefined): PayoutAccountRowStatus {
  switch (String(status ?? "")) {
    case "verification_failed":
    case "errored":
      return "failing";
    case "new":
    case "validated":
    case "verified":
      return "active";
    default:
      return "pending";
  }
}

const FAILURE_WORDS: Record<string, string> = {
  verification_failed: "Stripe could not verify this account.",
  errored: "The bank refused the last payout to this account.",
};

/** The fields of a `payout_accounts` row that follow Stripe (create and update alike). */
export function payoutAccountFieldsOf(ba: StripeBankAccountLike): {
  stripe_external_account_id: string;
  last4: string | null;
  bank_name: string | null;
  is_default: boolean;
  status: PayoutAccountRowStatus;
  failure_message: string | null;
} {
  const status = statusOfStripeBank(ba.status);
  return {
    stripe_external_account_id: ba.id,
    last4: ba.last4 ? String(ba.last4).slice(-4) : null,
    bank_name: ba.bank_name ? String(ba.bank_name).slice(0, 120) : null,
    is_default: ba.default_for_currency === true,
    status,
    failure_message: status === "failing" ? (FAILURE_WORDS[String(ba.status)] ?? null) : null,
  };
}

/** A Stripe external account that is a USD bank account (cards are never payout accounts here). */
export const isUsdBankAccount = (ba: { object?: string | null; currency?: string | null } | null | undefined): boolean =>
  !!ba && ba.object === "bank_account" && (ba.currency == null || String(ba.currency).toLowerCase() === "usd");

/** "Reserve savings ••6789 (Truist)" — the board's words for an account. */
export function payoutAccountLabel(a: { last4?: string | null; bank_name?: string | null }, name?: string | null): string {
  const digits = a.last4 ? `••${a.last4}` : "";
  const head = [name || "Bank account", digits].filter(Boolean).join(" ");
  return a.bank_name ? `${head} (${a.bank_name})` : head;
}

/**
 * Labels that tell apart two accounts that would read the same (two Stripe
 * test banks are both "Bank account ••6789 (STRIPE TEST BANK)"; a real
 * community can have two accounts at one bank ending alike). Only a label
 * shared by two or more accounts changes: the default one says "default", the
 * others the day they were added, and any still alike their order ("#2").
 * Returns id → label, in the input's order.
 */
export function distinctPayoutLabels(
  rows: ReadonlyArray<{ id: string; label: string; isDefault?: boolean | null; dateCreated?: string | null }>
): Map<string, string> {
  const out = new Map(rows.map((r) => [r.id, r.label]));
  const groups = new Map<string, typeof rows[number][]>();
  for (const r of rows) groups.set(r.label, [...(groups.get(r.label) ?? []), r]);
  const added = (d?: string | null) => {
    const t = d ? Date.parse(String(d)) : NaN;
    return Number.isFinite(t) ? new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : null;
  };
  for (const [label, list] of groups) {
    if (list.length < 2) continue;
    const ordered = [...list].sort((a, b) => String(a.dateCreated ?? "").localeCompare(String(b.dateCreated ?? "")) || (a.id < b.id ? -1 : 1));
    // The bank's name they share tells nothing apart, and a picker cuts a label's end: drop it so
    // "· added Dec 14" shows (6.5's walk at 1280: the Reserve picker stopped at "(STRIPE TEST BANK").
    const base = label.replace(/ \([^()]*\)$/, "");
    const first = ordered.map((r) => [r.id, r.isDefault ? `${base} · default` : added(r.dateCreated) ? `${base} · added ${added(r.dateCreated)}` : base] as const);
    const seen = new Map<string, number>();
    for (const [, l] of first) seen.set(l, (seen.get(l) ?? 0) + 1);
    const n = new Map<string, number>();
    for (const [id, l] of first) {
      if ((seen.get(l) ?? 0) < 2) {
        out.set(id, l);
        continue;
      }
      const k = (n.get(l) ?? 0) + 1;
      n.set(l, k);
      out.set(id, `${l} #${k}`);
    }
  }
  return out;
}

// ── Remove ──────────────────────────────────────────────────────────────────

export type RemovalRefusal = "removed" | "default" | "mapped" | "owed";

export const REMOVAL_MESSAGE: Record<RemovalRefusal, string> = {
  removed: "That account was already removed.",
  default: "This is where Stripe sends payouts by default. Make another account the default first.",
  mapped: "A fund's money still goes to this account. Send those funds somewhere else first.",
  owed: "Money is still owed to this account. Wait until it has been paid out.",
};

/**
 * Whether an account may be removed (§5: only when no fund maps to it and
 * nothing is owed to it; never the default). `owedCents` is
 * `planRoutes(...).owedByAccount[id]` with `availableCents: Infinity`; a
 * negative (a carried refund) counts as owed too: it nets against this
 * account's next collections.
 */
export function removalRefusal(input: {
  account: { id: string; status?: string | null; is_default?: boolean | null };
  /** Funds (any status) whose `payout_account` is this account. */
  mappedFundIds: readonly string[];
  owedCents: number;
}): RemovalRefusal | null {
  if (input.account.status === "removed") return "removed";
  if (input.account.is_default) return "default";
  // Owed first: owed follows the map, so an account routing owes has a fund on it,
  // and "wait until it is paid out" is the useful answer then.
  if (Math.trunc(input.owedCents) !== 0) return "owed";
  if (input.mappedFundIds.length) return "mapped";
  return null;
}

// ── The operator switch ─────────────────────────────────────────────────────

export type SwitchRefusal =
  | { code: "no_connect_account" }
  | { code: "live_mode" }
  | { code: "no_default_account" }
  | { code: "unmapped_fund"; fundIds: string[] }
  | { code: "account_not_active"; fundIds: string[] }
  | { code: "still_owed"; cents: number };

/**
 * Whether every active fund has an active account to go to (§5): each
 * non-Operating active fund names one, and the account it names (or, for
 * Operating left unmapped, the default) is `active`. The unmapped list is
 * `planRoutes`' own (`unmapped` with no money in), so the switch and the daily
 * job agree on what "unmapped" means.
 */
export function routingOnRefusal(input: {
  operatingFundId: string;
  funds: RouteFund[];
  accounts: RouteAccount[];
}): SwitchRefusal | null {
  const live = input.accounts.filter((a) => a.status !== "removed");
  const def = live.find((a) => a.isDefault) ?? null;
  const plan = planRoutes({
    operatingFundId: input.operatingFundId,
    funds: input.funds,
    accounts: input.accounts,
    payments: [],
    allocations: [],
    availableCents: 0,
    today: "1970-01-01",
  });
  const active = input.funds.filter((f) => (f.status ?? "active") !== "closed");
  const unmapped = plan.unmapped.filter((id) => active.some((f) => f.id === id));
  if (unmapped.length) return { code: "unmapped_fund", fundIds: unmapped };
  const byId = new Map(live.map((a) => [a.id, a]));
  const notActive: string[] = [];
  for (const f of active) {
    const acc = f.payoutAccountId ? byId.get(f.payoutAccountId) : def;
    if (!acc) {
      if (f.id === input.operatingFundId) return { code: "no_default_account" };
      notActive.push(f.id);
    } else if (acc.status !== "active") notActive.push(f.id);
  }
  if (!def) return { code: "no_default_account" };
  if (notActive.length) return { code: "account_not_active", fundIds: notActive.sort() };
  return null;
}

/**
 * Back to the sweep (§5: "after a last run pays what is owed"): refused while
 * routed payouts still owe any account money that is available now.
 */
export function routingOffRefusal(input: PlanRoutesInput | null): SwitchRefusal | null {
  if (!input) return null;
  const plan = planRoutes({ ...input, availableCents: Number.POSITIVE_INFINITY });
  const cents = Object.values(plan.owedByAccount).reduce((s, c) => s + Math.max(0, c), 0);
  return cents > 0 ? { code: "still_owed", cents } : null;
}

/** Dollars (Directus decimals) to integer cents. */
export const toCents = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
