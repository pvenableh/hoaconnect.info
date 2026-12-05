/**
 * GET /api/org/receivables/payments?orgId=&limit=&offset=&depositId=&method=&from=&to=
 * — offline and online payments, newest first, each with the allocation lines
 * that say where it went (docs/spec-receivables.md §4). Receivables read, then
 * the module check. `method=online` reads rows with no method as online.
 *
 * One Directus request (readItemsBatch): the shared specs, the page of
 * transactions (one extra row says whether there is more), and the allocation
 * rows of the transactions the same filter matches (capped, newest first, then
 * narrowed to the page here: Directus has no allocations alias on a
 * transaction, and the page's ids are not known until it is read). The
 * deposit rides nested under each transaction, so no deposits read is made.
 *
 * Until the receivables schema is applied the method, reference, received_on
 * and deposit fields read null (a row with a `manual_` reference reads as an
 * offline payment of method `other`); filtering by them needs the schema.
 */
import { isOfflineMethod, isOfflinePayment, methodOf, OFFLINE_METHODS } from "#core/shared/receivables/record";

const ALLOCATION_CAP = 5000;

const dayBetween = (from: string | null, to: string | null) => {
  const range = (suffixFrom: string, suffixTo: string) => ({ ...(from ? { _gte: `${from}${suffixFrom}` } : {}), ...(to ? { _lte: `${to}${suffixTo}` } : {}) });
  return {
    _or: [
      { received_on: range("", "") },
      { _and: [{ received_on: { _null: true } }, { date_created: range("T00:00:00.000Z", "T23:59:59.999Z") }] },
    ],
  };
};

export default defineEventHandler(async (event) => {
  const { orgId } = await receivablesOrgId(event);
  const q = getQuery(event);
  const depositId = queryId(q.depositId, "depositId");
  const method = queryText(q.method);
  if (method && method !== "online" && !isOfflineMethod(method)) {
    throw createError({ statusCode: 400, message: `method must be online or one of ${OFFLINE_METHODS.join(", ")}.` });
  }
  const from = queryDay(q.from, "from");
  const to = queryDay(q.to, "to");
  const limit = Math.min(Math.max(Math.floor(Number(q.limit)) || 50, 1), 200);
  const offset = Math.max(Math.floor(Number(q.offset)) || 0, 0);

  const and: Record<string, unknown>[] = [{ organization: { _eq: orgId } }, { status: { _in: ["succeeded", "refunded"] } }];
  if (depositId) and.push({ deposit: { _eq: depositId } });
  if (method === "online") and.push({ _or: [{ method: { _null: true } }, { method: { _eq: "online" } }] });
  else if (method) and.push({ method: { _eq: method } });
  if (from || to) and.push(dayBetween(from, to));

  const read = await readItemsBatch({
    ...receivablesSpecs(orgId),
    payments: {
      collection: "payment_transactions",
      fields: [
        "id", "status", "amount", "date_created", "stripe_payment_intent_id", "notes", "method", "reference", "received_on", "recorded_by",
        "member.id", "member.first_name", "member.last_name",
        "deposit.id", "deposit.status", "deposit.reference", "deposit.deposit_date",
      ],
      filter: { _and: and },
      sort: ["-date_created"],
      limit: limit + 1,
      offset,
    },
    allocations: {
      collection: "payment_allocations",
      fields: ["id", "transaction", "payment_request", "fund", "kind", "amount", "date"],
      filter: { organization: { _eq: orgId }, transaction: { _and: and } },
      sort: ["-date"],
      limit: ALLOCATION_CAP,
    },
  });
  await receivablesViewer(event, orgId, read);

  const funds = fundContext(read.funds);
  const rows = read.payments as any[];
  const page = rows.slice(0, limit);
  const ids = new Set(page.map((p) => String(p.id)));
  const lines = new Map<string, any[]>();
  for (const a of read.allocations as any[]) {
    const tid = idOf(a.transaction);
    if (!tid || !ids.has(tid)) continue;
    const fundId = idOf(a.fund) ?? funds.operatingId;
    const list = lines.get(tid) ?? [];
    list.push({ id: String(a.id), kind: a.kind, chargeId: idOf(a.payment_request), fundId, fundName: funds.nameOf(fundId), amount: dollars(a.amount), date: a.date ?? null });
    lines.set(tid, list);
  }

  return {
    payments: page.map((p) => ({
      id: String(p.id),
      status: p.status ?? null,
      amount: dollars(p.amount),
      method: methodOf(p),
      offline: isOfflinePayment(p),
      reference: p.reference ?? null,
      receivedOn: p.received_on ?? (p.date_created ? String(p.date_created).slice(0, 10) : null),
      recordedBy: idOf(p.recorded_by),
      notes: p.notes ?? null,
      memberId: idOf(p.member),
      memberName: p.member ? memberName(p.member) : null,
      deposit: p.deposit && typeof p.deposit === "object"
        ? { id: String(p.deposit.id), status: p.deposit.status ?? null, reference: p.deposit.reference ?? null, depositDate: p.deposit.deposit_date ?? null }
        : null,
      allocations: lines.get(String(p.id)) ?? [],
    })),
    hasMore: rows.length > limit,
    limit,
    offset,
  };
});
