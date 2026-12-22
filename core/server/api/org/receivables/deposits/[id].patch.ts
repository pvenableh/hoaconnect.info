/**
 * PATCH /api/org/receivables/deposits/[id]
 * (docs/spec-receivables.md §3, build step 7, Decided 1).
 *
 * Body `{ orgId, action: "close" | "void", ... }`:
 *
 * - `close` — `depositDate` (a real day; today when left out), `bankTotal`
 *   (dollars, optional: compared with the summed payments, never forced),
 *   `reference` (the slip, optional; keeps the open one's when left out).
 *   An open deposit with at least one payment only. Writes `deposit_closed`
 *   (board only, never names a household) with the count, the total from
 *   `depositTotals` and the bank's difference. A closed deposit takes no more
 *   payments (payments/record and PATCH payments/[id] check canAddToDeposit).
 * - `void` — an open deposit with no payments in it.
 *
 * Who: `canRecord`, decided before the module check. One batch reads the
 * shared specs, the deposit and its payments. Behind RECEIVABLES_FIELDS=1:
 * before the schema is applied the answer is 409 once the caller is known.
 */
import { updateItem } from "@directus/sdk";
import { receivablesFieldsOn } from "#core/server/utils/allocations";
import { ledgerActorFor } from "#core/server/utils/member-names";
import { buildDepositClosedEntry } from "#core/shared/ledger/entries";
import { canAddToDeposit, canVoidDeposit, depositTotals } from "#core/shared/receivables/deposits";
import { isCalendarDay } from "#core/shared/receivables/record";

const REFERENCE_MAX = 80;
const bad = (message: string) => createError({ statusCode: 400, message });

/** Dollars with at most two decimals, zero or more; else null. */
function bankCentsOf(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\s*\d+(\.\d{1,2})?\s*$/.test(v) ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < 0) return null;
  const c = Math.round(n * 100);
  return Math.abs(c - n * 100) < 1e-6 ? c : null;
}

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const body = (await readBody(event)) ?? {};
  const orgId = String(body.orgId ?? "").trim();
  if (!orgId) throw bad("orgId is required");
  if (!id) throw bad("id is required");
  const on = receivablesFieldsOn();

  const read = await readItemsBatch<string>({
    ...receivablesSpecs(orgId),
    ...(on
      ? {
          deposit: {
            collection: "payment_deposits",
            fields: ["id", "status", "deposit_date", "bank_total", "reference"],
            filter: { id: { _eq: id }, organization: { _eq: orgId } },
            limit: 1,
          },
          payments: {
            collection: "payment_transactions",
            fields: ["id", "status", "amount"],
            filter: { organization: { _eq: orgId }, deposit: { _eq: id } },
            limit: -1,
          },
        }
      : {}),
  });
  const { access } = await receivablesViewer(event, orgId, read);
  if (!access.canRecord) throw createError({ statusCode: 403, message: "Board, admin or billing access required to change a deposit" });
  if (!on) throw createError({ statusCode: 409, message: "Deposits are not available yet in this community." });

  const deposit = (read.deposit as any[])[0];
  if (!deposit) throw createError({ statusCode: 404, message: "No such deposit in this community." });
  const payments = read.payments as any[];
  const action = String(body.action ?? "");
  if (action !== "close" && action !== "void") throw bad('action must be "close" or "void"');
  if (!canAddToDeposit(deposit)) throw createError({ statusCode: 409, message: `That deposit is already ${deposit.status}.` });

  const directus = getTypedDirectus();
  const userId = String(session?.user?.id ?? "") || null;

  if (action === "void") {
    if (!canVoidDeposit(deposit, payments.length)) throw createError({ statusCode: 409, message: "Only an empty deposit can be voided." });
    await directus.request(updateItem("payment_deposits" as never, id, { status: "void" } as never));
    await postLedgerFor(orgId);
    return { deposit: { id, status: "void" } };
  }

  // ── close ────────────────────────────────────────────────────────────────
  const depositDate = body.depositDate == null || body.depositDate === "" ? todayDay() : String(body.depositDate);
  if (!isCalendarDay(depositDate)) throw bad("depositDate must be a day, like 2026-12-04.");
  // The latest calendar day anywhere (UTC+14), as the record route allows for the day received.
  if (depositDate > new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10)) throw bad("The deposit date can't be in the future.");
  let bankTotal: number | null = null;
  if (body.bankTotal != null && body.bankTotal !== "") {
    const c = bankCentsOf(body.bankTotal);
    if (c == null) throw bad("bankTotal must be dollars, zero or more, with at most two decimals.");
    bankTotal = c / 100;
  }
  if (body.reference != null && typeof body.reference !== "string") throw bad("reference must be text");
  const reference = typeof body.reference === "string" ? body.reference.trim() : String(deposit.reference ?? "");
  if (reference.length > REFERENCE_MAX) throw bad(`reference must be at most ${REFERENCE_MAX} characters`);
  if (!payments.length) throw createError({ statusCode: 409, message: "Nothing is in this deposit. Void it instead." });

  const totals = depositTotals({ bank_total: bankTotal }, payments);
  const closedAt = new Date().toISOString();
  await directus.request(
    updateItem("payment_deposits" as never, id, {
      status: "closed",
      deposit_date: depositDate,
      bank_total: bankTotal,
      reference: reference || null,
      closed_by: userId,
      closed_at: closedAt,
    } as never),
  );

  const actor = await ledgerActorFor(orgId, session?.user ?? {});
  const entry = buildDepositClosedEntry({
    organizationId: orgId,
    organizationName: null,
    deposit: { depositId: id, depositDate, reference: reference || null },
    totals,
    currency: "usd",
    actor,
    occurredAt: closedAt,
  });
  let recorded = false;
  let recordError: string | null = null;
  try {
    await writeAuditEntry(entry);
    recorded = true;
  } catch (e: any) {
    console.error("[deposits/close] audit write failed:", e);
    recordError = e?.message || "The deposit was closed but could not be recorded in the ledger.";
  }

  await postLedgerFor(orgId);
  return {
    deposit: {
      id,
      status: "closed",
      depositDate,
      reference: reference || null,
      count: totals.count,
      total: totals.totalCents / 100,
      bankTotal,
      difference: totals.differenceCents == null ? null : totals.differenceCents / 100,
    },
    recorded,
    recordError,
    summary: entry.summary,
  };
});
