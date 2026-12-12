/**
 * GET /api/org/ai-spend's reads in one request.
 *
 * The route checked the caller's standing, read (or provisioned) the wallet,
 * then read the window's debit rows: three requests in three rounds.
 * `aiSpendSpecs` names the wallet read (walletSpec, as /api/ai/credits reads
 * it) and the debit rows (the same filter, fields and sort) as one batch,
 * which rides with the caller's memberships (batchWithAccessSnapshot). Keys
 * are prefixed `sp_` so they can share a batch.
 */
import type { BatchSpec } from "./directus-graphql";
import { walletSpec } from "./ai-wallet";

export type AiSpendKey = "sp_wallet" | "sp_debits";

/** The debit rows' fields: the amount, what it was for, and the acting user. */
const DEBIT_FIELDS = ["credits", "feature", "model", "route", "date_created", "user.id", "user.first_name", "user.last_name", "user.email"];

/** The wallet and the debit rows since `since`, newest first. */
export function aiSpendSpecs(orgId: string, since: string): Record<AiSpendKey, BatchSpec> {
  return {
    sp_wallet: walletSpec(orgId),
    sp_debits: {
      collection: "ai_transactions",
      filter: { organization: { _eq: orgId }, type: { _eq: "debit" }, date_created: { _gte: since } },
      fields: DEBIT_FIELDS,
      sort: ["-date_created"],
      limit: -1,
    },
  };
}

export interface SpendUser {
  userId: string | null;
  name: string;
  email: string | null;
  credits: number;
  calls: number;
  /** Their questions the records answered, with no model call and no credits. */
  answered?: number;
}

export interface DebitRow {
  credits?: number | string | null;
  feature?: string | null;
  model?: string | null;
  /** How an ask or chat turn was answered (P7); null on other rows and older ones. */
  route?: string | null;
  user?: { id?: string; first_name?: string | null; last_name?: string | null; email?: string | null } | null;
}

const FREE = new Set(["answer", "cached"]);

/**
 * The debit rows as totals, per feature and per user (most credits first), and
 * how many questions the records answered with no model call. A records answer
 * (route "answer" or "cached") is a zero-credit row: it counts as a question and
 * as one of that person's records answers, not as a call or spend. Pure.
 */
export function spendTotals(rows: readonly DebitRow[]): {
  totals: { credits: number; calls: number };
  byFeature: Record<string, number>;
  users: SpendUser[];
  records: { answered: number; questions: number };
} {
  const byUser = new Map<string, SpendUser>();
  const byFeature: Record<string, number> = {};
  let totalCredits = 0;
  let totalCalls = 0;
  const records = { answered: 0, questions: 0 };

  const personOf = (u: DebitRow["user"]): SpendUser => {
    const key = u?.id || "unknown";
    let person = byUser.get(key);
    if (!person) {
      const name =
        [u?.first_name, u?.last_name].filter(Boolean).join(" ").trim() || u?.email || (u?.id ? "Unknown user" : "System");
      byUser.set(key, (person = { userId: u?.id ?? null, name, email: u?.email ?? null, credits: 0, calls: 0 }));
    }
    return person;
  };

  for (const r of rows) {
    if (r.route) records.questions += 1;
    if (r.route && FREE.has(r.route)) {
      records.answered += 1;
      const person = personOf(r.user);
      person.answered = (person.answered ?? 0) + 1;
      continue;
    }
    const credits = Math.max(0, Number(r.credits) || 0);
    totalCredits += credits;
    totalCalls += 1;

    const feature = r.feature || "other";
    byFeature[feature] = (byFeature[feature] || 0) + credits;

    const person = personOf(r.user);
    person.credits += credits;
    person.calls += 1;
  }

  const users = [...byUser.values()].sort((a, b) => b.credits - a.credits);
  return { totals: { credits: totalCredits, calls: totalCalls }, byFeature, users, records };
}
