/**
 * GET /api/org/receivables/payments?orgId=&limit=&offset=&depositId=&method=&from=&to=
 * — offline and online payments (`needsName=1`: only the ones nobody has named,
 * spec-payments-desk §18.1; `needsName` in the answer counts them all), newest first, each with the allocation lines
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
 * Until the receivables schema is applied (RECEIVABLES_FIELDS unset) the
 * method, reference, received_on, recorded_by and deposit fields are not asked
 * for (Directus refuses a read naming a field it does not have) and read null:
 * a row with a `manual_` or `offline_` reference is an offline payment of
 * method `other`, any other row is online. The method filter then goes by that
 * reference, the date filter by the day the row was made, and a deposit
 * filter matches nothing.
 */
import { receivablesFieldsOn } from "#core/server/utils/allocations";
import { isOfflineMethod, isOfflinePayment, methodOf, OFFLINE_METHODS } from "#core/shared/receivables/record";
import { isUnidentified, reversedReason } from "#core/shared/money/unidentified";
import { needsNameOf, unidentifiedSpec } from "#core/server/utils/unidentified-read";

const ALLOCATION_CAP = 5000;
/** The references an offline payment was written under: `manual_<charge>` before Phase 3, `offline_<key>` since. */
const OFFLINE_PREFIXES = ["manual_", "offline_"];

const dayBetween = (from: string | null, to: string | null, fieldsOn: boolean) => {
  const range = (suffixFrom: string, suffixTo: string) => ({ ...(from ? { _gte: `${from}${suffixFrom}` } : {}), ...(to ? { _lte: `${to}${suffixTo}` } : {}) });
  if (!fieldsOn) return { date_created: range("T00:00:00.000Z", "T23:59:59.999Z") };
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

  const fieldsOn = receivablesFieldsOn();
  const and: Record<string, unknown>[] = [{ organization: { _eq: orgId } }, { status: { _in: ["succeeded", "refunded"] } }];
  // Before the schema: nothing sits in a deposit, and only `other` is an offline method.
  const needsName = queryText(q.needsName) === "1";
  const nothing = !fieldsOn && (needsName || !!depositId || (!!method && method !== "online" && method !== "other"));
  if (fieldsOn) {
    // One sent back before anyone named it needs none.
    if (needsName) and.push({ unidentified: { _eq: true } }, { status: { _eq: "succeeded" } });
    if (depositId) and.push({ deposit: { _eq: depositId } });
    if (method === "online") and.push({ _or: [{ method: { _null: true } }, { method: { _eq: "online" } }] });
    else if (method) and.push({ method: { _eq: method } });
  } else if (method === "online") {
    and.push({ _or: [{ stripe_payment_intent_id: { _null: true } }, { _and: OFFLINE_PREFIXES.map((p) => ({ stripe_payment_intent_id: { _nstarts_with: p } })) }] });
  } else if (method === "other") {
    and.push({ _or: OFFLINE_PREFIXES.map((p) => ({ stripe_payment_intent_id: { _starts_with: p } })) });
  }
  if (from || to) and.push(dayBetween(from, to, fieldsOn));
  if (nothing) and.push({ id: { _null: true } });

  const read = await readItemsBatch<string>({
    ...receivablesSpecs(orgId),
    payments: {
      collection: "payment_transactions",
      fields: [
        "id", "status", "amount", "date_created", "stripe_payment_intent_id", "notes",
        "member.id", "member.first_name", "member.last_name",
        ...(fieldsOn
          ? ["method", "reference", "received_on", "recorded_by", "unidentified", "metadata", "deposit.id", "deposit.status", "deposit.reference", "deposit.deposit_date"]
          : []),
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
    ...(fieldsOn ? { unnamed: unidentifiedSpec(orgId) } : {}),
  });
  await receivablesViewer(event, orgId, read);

  const funds = fundContext(read.funds ?? []);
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
      unidentified: isUnidentified(p),
      returned: p.status === "refunded" && reversedReason(p.metadata) === "returned",
      deposit: p.deposit && typeof p.deposit === "object"
        ? { id: String(p.deposit.id), status: p.deposit.status ?? null, reference: p.deposit.reference ?? null, depositDate: p.deposit.deposit_date ?? null }
        : null,
      allocations: lines.get(String(p.id)) ?? [],
    })),
    needsName: needsNameOf(read.unnamed),
    hasMore: rows.length > limit,
    limit,
    offset,
  };
});
