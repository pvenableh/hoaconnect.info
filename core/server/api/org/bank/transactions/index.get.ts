/**
 * GET /api/org/bank/transactions?orgId&account&match_kind&from&to&pending&page&limit
 * — the bank feed, newest first (docs/spec-bank-accounts.md §3, §4).
 *
 * Paged (`limit` 1 to 200, default 50; `hasMore` rather than a count). Filters
 * by account, `match_kind` (none, deposit, transfer, expense, ignored, payout, loan), a date
 * range (YYYY-MM-DD) and `pending` (true or false). Rows of hidden accounts
 * are left out of the feed.
 *
 * Uploaded statement rows and accounts kept from statements are never in the
 * feed (spec-past-books §3). A row dated before the books' start carries
 * `beforeStart: true`: it is the Past Years worksheet's, and the feed's
 * Record actions refuse it.
 *
 * `unit` or `vendor` keeps the rows a person confirmed as theirs. Each row
 * carries its `party`, or, when it has none, the `suggestions` from the names on
 * payments (§12) and the bank's own wording (`payee`). Before those records are
 * applied `names` is false and the feed reads as it did.
 *
 * A waiting money-out row also carries `payeeKey`, `payeeLabel` and `suggestion`
 * (with its strength and reason). Rows with one key and one expense suggestion form
 * `groups` (spec §7): label, count, reason, strength, `rowIds`; each row says its `groupKey`.
 * Money in, person rails and rows without a suggestion are never grouped.
 *
 * Who: admins and board seats with `money:read` (`canReadFeed`); an owner and
 * a `billing` manager get 403. 404 below Track; 409 before the schema.
 */
import { readItems } from "@directus/sdk";
import { isSchemaMissing } from "#core/server/bank/sync";
import { PARTY_FIELDS, PAYMENT_NAME_FIELDS, paymentNameFacts, partyOf, type Party } from "#core/server/utils/payment-names";
import { payeeOf, suggestParties } from "#core/shared/bank/payment-names";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { memoryFactsFor, memoryIndex, memorySpec, payeeGroups, type GroupRow } from "#core/server/utils/bank-learner";
import { draftOut } from "#core/server/utils/past-lines";
import { payeeOfRow, storedPayeeKey } from "#core/shared/bank/payee-key";
import { suggestLines } from "#core/shared/bank/row-lines";
import { cents } from "#core/shared/money/charge-corrections";
import {
  ACCOUNT_FIELDS, FEED_ONLY, TRANSACTION_FIELDS, bankGate, bankOrgId, booksStartFrom, booksStartSpecs, guardBank, isBeforeStart, isStatementsAccount, readBankRows, refuseBank, bankRefId, transactionOut,
} from "#core/server/utils/bank";

const MATCH_KINDS = ["none", "deposit", "transfer", "expense", "ignored", "payout", "loan"] as const;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = await bankOrgId(event, q.orgId);
  await bankGate(event, orgId, "canReadFeed", "The bank feed");

  // One request: the accounts and the books' start.
  const first = (await guardBank(() =>
    readItemsBatch({
      accounts: { collection: "bank_accounts", fields: [...ACCOUNT_FIELDS], filter: { organization: { _eq: orgId } }, sort: ["sort", "name"], limit: -1 },
      ...booksStartSpecs(orgId),
      // The payee memory rides in this batch: one more spec, no more requests (spec §6.3).
      memory: memorySpec(orgId),
      // Whether a row can be recorded for a loan at all.
      loans: { collection: "hoa_loans", fields: ["id"], filter: { organization: { _eq: orgId }, status: { _neq: "removed" } }, limit: 1 },
    } as any),
  )) as Record<string, any[]>;
  const start = booksStartFrom(first);
  const accounts = (first.accounts ?? []).filter((a) => a.status !== "hidden" && !isStatementsAccount(a));
  const filter: Record<string, unknown>[] = [{ organization: { _eq: orgId } }, FEED_ONLY];

  const account = typeof q.account === "string" ? q.account : "";
  if (account) {
    if (!accounts.some((a) => a.id === account)) refuseBank(404, "not_found");
    filter.push({ account: { _eq: account } });
  } else {
    filter.push({ account: { _in: accounts.map((a) => a.id) } });
  }
  if (q.match_kind !== undefined && q.match_kind !== "") {
    if (!(MATCH_KINDS as readonly unknown[]).includes(q.match_kind)) refuseBank(400, "bad_filter", { filter: "match_kind" });
    filter.push({ match_kind: { _eq: q.match_kind } });
  }
  for (const [key, op] of [["from", "_gte"], ["to", "_lte"]] as const) {
    const v = q[key];
    if (v === undefined || v === "") continue;
    if (typeof v !== "string" || !DAY.test(v)) refuseBank(400, "bad_filter", { filter: key });
    filter.push({ date: { [op]: v } });
  }
  if (q.pending !== undefined && q.pending !== "") {
    if (q.pending !== "true" && q.pending !== "false") refuseBank(400, "bad_filter", { filter: "pending" });
    filter.push({ pending: { _eq: q.pending === "true" } });
  }

  const limit = Math.min(Math.max(Math.floor(Number(q.limit)) || 50, 1), 200);
  const page = Math.max(Math.floor(Number(q.page)) || 1, 1);
  // No bank connected yet: Directus refuses an empty `_in`.
  if (!accounts.length) return { transactions: [], groups: [], names: true, page, limit, hasMore: false };

  const byParty = (["unit", "vendor"] as const).find((k) => typeof q[k] === "string" && q[k]);
  if (byParty) filter.push({ [byParty]: { _eq: q[byParty] } });

  const query = { filter: { _and: filter }, fields: [...TRANSACTION_FIELDS], sort: ["-date", "-id"], limit: limit + 1, offset: (page - 1) * limit };
  // The names on payments came after the feed: without them the feed still reads.
  const d = getTypedDirectus();
  const withNames = await Promise.all([
    d.request(readItems("bank_transactions" as any, { ...query, fields: [...TRANSACTION_FIELDS, ...PARTY_FIELDS] } as any)),
    d.request(readItems("payment_names" as any, { filter: { organization: { _eq: orgId } }, fields: [...PAYMENT_NAME_FIELDS], limit: -1 } as any)),
  ]).catch((e) => {
    if (isSchemaMissing(e)) return null;
    throw e;
  });
  const rows = (withNames?.[0] ?? (await readBankRows("bank_transactions", query))) as Array<Record<string, any>>;
  const saved = (withNames?.[1] ?? []) as Array<Record<string, any>>;
  const facts = saved.map(paymentNameFacts);
  const labels = new Map(saved.map(partyOf).filter((p): p is Party => !!p).map((p) => [`${p.kind}:${p.id}`, p.label]));
  const partyOut = (t: Record<string, any>) => {
    if (!withNames) return {};
    const party = partyOf(t);
    const suggestions = party || t.removed_at ? [] : suggestParties({ name: t.name, merchant: t.merchant, date: t.date }, facts);
    return { party, payee: payeeOf(t.name) ?? payeeOf(t.merchant), suggestions: suggestions.map((s) => ({ ...s, label: labels.get(`${s.kind}:${s.id}`) ?? s.name })) };
  };
  // A row matched to a deposit of one payment says who paid ("Recorded · Jane Smith · Unit 4B").
  const depositIds = rows.slice(0, limit).filter((t) => t.match_kind === "deposit").map((t) => bankRefId(t.deposit)).filter((v): v is string => !!v);
  const paid = depositIds.length
    ? ((await d
        .request(
          readItems("payment_transactions" as any, {
            filter: { organization: { _eq: orgId }, deposit: { _in: depositIds } },
            fields: ["deposit", "status", "unidentified", "member.first_name", "member.last_name", "unit.unit_number"],
            limit: -1,
          } as any),
        )
        .catch((e) => {
          if (isSchemaMissing(e)) return [];
          throw e;
        })) as Array<Record<string, any>>)
    : [];
  const recordedOut = (t: Record<string, any>) => {
    const mine = t.match_kind === "deposit" ? paid.filter((p) => bankRefId(p.deposit) === bankRefId(t.deposit)) : [];
    if (mine.length !== 1) return {};
    const p = mine[0]!;
    const name = p.unidentified === true ? (p.status === "refunded" ? "Never named" : "Needs a name") : [p.member?.first_name, p.member?.last_name].filter(Boolean).join(" ");
    return name ? { recorded: { name, unit: p.unit?.unit_number ? `Unit ${p.unit.unit_number}` : null } } : {};
  };
  const names = new Map(accounts.map((a) => [a.id, a.name ?? null]));
  // A waiting row (not matched, not pending, in the feed's books) carries its payee and what memory suggests.
  const memory = memoryIndex(first.memory);
  const now = new Date();
  const groupRows: GroupRow[] = [];
  const learnerOut = (t: Record<string, any>) => {
    if ((t.match_kind ?? "none") !== "none" || t.pending === true || t.removed_at || isBeforeStart(t, start)) return {};
    const payee = { key: storedPayeeKey(t), label: payeeOfRow(t).label };
    const [best] = suggestLines({ amountCents: cents(t.amount) }, memoryFactsFor(memory, { amount: t.amount, payeeKey: payee.key, name: t.name, merchant: t.merchant }, now));
    const suggestion = best ? draftOut(best) : null;
    groupRows.push({ id: String(t.id), amount: t.amount, payeeKey: payee.key, payeeLabel: payee.label, rail: payeeOfRow(t).rail, suggestion });
    return { payeeKey: payee.key, payeeLabel: payee.label, suggestion };
  };
  const out = rows.slice(0, limit).map((t) => ({ ...transactionOut(t), accountName: names.get(bankRefId(t.account) ?? "") ?? null, beforeStart: isBeforeStart(t, start), ...partyOut(t), ...recordedOut(t), ...learnerOut(t) }));
  const groups = payeeGroups(groupRows);
  const grouped = new Map(groups.flatMap((g) => g.rowIds.map((id) => [id, g.key] as const)));
  return {
    transactions: out.map((t: any) => (grouped.has(t.id) ? { ...t, groupKey: grouped.get(t.id) } : t)),
    groups,
    names: !!withNames,
    hasLoans: !!first.loans?.length,
    page,
    limit,
    hasMore: rows.length > limit,
  };
});
