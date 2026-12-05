/**
 * GET /api/org/receivables/deposits?orgId=&status=&limit=&offset=
 * — the community's deposits, newest first, each with its count, summed total,
 * bank total and the difference (docs/spec-receivables.md §3, §4, Decided 1).
 * Receivables read, then the module check.
 *
 * One Directus request (readItemsBatch): the shared specs, the page of
 * deposits (one extra row says whether there is more) and the payments that
 * sit in any deposit of this community (capped, narrowed to the page here:
 * the page's ids are not known until it is read). Totals are summed from the
 * payments by `depositTotals`, never stored.
 *
 * `payment_deposits` exists only once the receivables schema is applied
 * (RECEIVABLES_FIELDS=1, as in payments/record.post.ts). Until then the
 * caller is checked and the answer is 409, with nothing read from the missing
 * collection.
 */
import { receivablesFieldsOn } from "#core/server/utils/allocations";
import { depositTotals } from "#core/shared/receivables/deposits";

const PAYMENT_CAP = 5000;
const STATUSES = ["open", "closed", "void"];

export default defineEventHandler(async (event) => {
  const { orgId } = await receivablesOrgId(event);
  const q = getQuery(event);
  const status = queryText(q.status);
  if (status && !STATUSES.includes(status)) throw createError({ statusCode: 400, message: `status must be one of ${STATUSES.join(", ")}.` });
  const limit = Math.min(Math.max(Math.floor(Number(q.limit)) || 50, 1), 200);
  const offset = Math.max(Math.floor(Number(q.offset)) || 0, 0);
  const on = receivablesFieldsOn();

  const read = await readItemsBatch<string>({
    ...receivablesSpecs(orgId),
    ...(on
      ? {
          deposits: {
            collection: "payment_deposits",
            fields: ["id", "status", "deposit_date", "bank_total", "reference", "notes", "opened_by", "closed_by", "closed_at", "date_created"],
            filter: { organization: { _eq: orgId }, ...(status ? { status: { _eq: status } } : {}) },
            sort: ["-date_created"],
            limit: limit + 1,
            offset,
          },
          payments: {
            collection: "payment_transactions",
            fields: ["id", "status", "amount", "deposit"],
            filter: { organization: { _eq: orgId }, deposit: { _nnull: true } },
            limit: PAYMENT_CAP,
          },
        }
      : {}),
  });
  await receivablesViewer(event, orgId, read);
  if (!on) throw createError({ statusCode: 409, message: "Deposits are not available yet in this community." });

  const rows = read.deposits as any[];
  const page = rows.slice(0, limit);
  const byDeposit = new Map<string, any[]>();
  for (const p of read.payments as any[]) {
    const id = idOf(p.deposit);
    if (id) byDeposit.set(id, [...(byDeposit.get(id) ?? []), p]);
  }

  return {
    deposits: page.map((d) => {
      const t = depositTotals(d, byDeposit.get(String(d.id)) ?? []);
      return {
        id: String(d.id),
        status: d.status ?? "open",
        depositDate: d.deposit_date ?? null,
        reference: d.reference ?? null,
        notes: d.notes ?? null,
        openedBy: idOf(d.opened_by),
        closedBy: idOf(d.closed_by),
        closedAt: d.closed_at ?? null,
        dateCreated: d.date_created ?? null,
        count: t.count,
        total: t.totalCents / 100,
        bankTotal: t.bankCents == null ? null : t.bankCents / 100,
        difference: t.differenceCents == null ? null : t.differenceCents / 100,
      };
    }),
    hasMore: rows.length > limit,
    limit,
    offset,
  };
});
