/**
 * GET /api/org/bank/transactions?orgId&account&match_kind&from&to&pending&page&limit
 * — the bank feed, newest first (docs/spec-bank-accounts.md §3, §4).
 *
 * Paged (`limit` 1 to 200, default 50; `hasMore` rather than a count). Filters
 * by account, `match_kind` (none, deposit, transfer, expense, ignored), a date
 * range (YYYY-MM-DD) and `pending` (true or false). Rows of hidden accounts
 * are left out of the feed.
 *
 * Who: admins and board seats with `money:read` (`canReadFeed`); an owner and
 * a `billing` manager get 403. 404 below Track; 409 before the schema.
 */
import { TRANSACTION_FIELDS, bankGate, bankOrgId, readBankAccounts, readBankRows, refuseBank, bankRefId, transactionOut } from "#core/server/utils/bank";

const MATCH_KINDS = ["none", "deposit", "transfer", "expense", "ignored"] as const;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = await bankOrgId(event, q.orgId);
  await bankGate(event, orgId, "canReadFeed", "The bank feed");

  const accounts = (await readBankAccounts(orgId)).filter((a) => a.status !== "hidden");
  const filter: Record<string, unknown>[] = [{ organization: { _eq: orgId } }];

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
  const rows = await readBankRows("bank_transactions", {
    filter: { _and: filter },
    fields: [...TRANSACTION_FIELDS],
    sort: ["-date", "-id"],
    limit: limit + 1,
    offset: (page - 1) * limit,
  });
  const names = new Map(accounts.map((a) => [a.id, a.name ?? null]));
  return {
    transactions: rows.slice(0, limit).map((t) => ({ ...transactionOut(t), accountName: names.get(bankRefId(t.account) ?? "") ?? null })),
    page,
    limit,
    hasMore: rows.length > limit,
  };
});
