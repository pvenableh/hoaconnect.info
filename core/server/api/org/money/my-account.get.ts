/**
 * GET /api/org/money/my-account?orgId=&year=&from=&to=&unitId=&fundId=&payer= —
 * the caller's own ledger (docs/spec-payments-owner.md §5.1): lines, running
 * balance, opening and closing, built by `buildStatement`, plus waivers, bank
 * payments on their way and autopay events. `from` and `to` are the period
 * statement's; without them the year (this one by default, to today).
 *
 * `payLink=1` (the statement download) also answers `payLink` for the
 * caller's own household when something is owed (spec-pay-link §8.2).
 *
 * A representative passes `payer` (an owner whose billing they manage) and
 * gets only the managed unit's lines. Module `payments`, not `receivables`, so
 * an owner has it while their community takes payments.
 */
import { accountOf, readAccount } from "#core/server/utils/my-account";
import { statementPayLink } from "#core/server/utils/statement-pay-link";

export default defineEventHandler(async (event) => {
  await requireAuthenticatedUser(event);
  const q = getQuery(event);
  const orgId = String(q.orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const { memberId } = (await requireMembership(event, orgId)) as { memberId?: string | null };
  await requireModule(event, orgId, "payments");
  if (!memberId) throw createError({ statusCode: 403, message: "Members of this community only." });

  const year = queryText(q.year);
  if (year && !/^\d{4}$/.test(year)) throw createError({ statusCode: 400, message: "year must be a year, like 2026." });
  const from = queryDay(q.from, "from");
  const to = queryDay(q.to, "to");
  const today = todayDay();
  if (from && from > (to ?? today)) throw createError({ statusCode: 400, message: "from is after to." });

  const payer = queryId(q.payer, "payer");
  const data = await readAccount(orgId, String(memberId), payer);
  const account = accountOf(data, { year: year ? Number(year) : null, from, to, unitId: queryId(q.unitId, "unitId"), fundId: queryId(q.fundId, "fundId") }, today);
  // A representative gets no link: an owner is reached only by their own (D-101).
  if (queryText(q.payLink) !== "1" || (payer && payer !== memberId)) return account;
  return { ...account, payLink: await statementPayLink(orgId, String(memberId), account.balance?.leftCents ?? 0) };
});
