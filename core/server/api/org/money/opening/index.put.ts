/**
 * PUT /api/org/money/opening — { orgId, startDate, statementLines, fundLines,
 * fileIds, note } (package 4.11, docs/spec-payments-desk.md §21.2). Saves the
 * draft opening; 409 once the books are open (every change is then an
 * adjustment, D-74). Answers `openingPlan`, so the sheet's figures are the
 * server's. Admin or the Treasurer (money:bill); QuickBooks leads → 409. So
 * does a start on or before a month Past Years shares with owners.
 */
import { createItem, updateItem } from "@directus/sdk";
import { z } from "zod";
import { openingPlan, refusalWords, statementTotal, storedStatementLines, type FundLine, type StatementLine } from "#core/shared/money/opening";
import { booksOpen, openingFileIds, readOpening, refuseOpening, requireOpeningWrite } from "#core/server/utils/opening";
import { assertDocumentInOrg } from "#core/server/utils/unit-record-writes";
import { startMonthOf } from "#core/server/utils/financial-reports";
import { lockedMonthsOf } from "#core/shared/finance/month-sources";
import { monthSpans } from "#core/shared/bank/past-sharing";
import { postLedgerSafely } from "#core/server/utils/ledger-post";

const cents = z.number().int("Use whole cents.").min(-100_000_000_00).max(100_000_000_00);
const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the start date."),
    statementLines: z
      .array(
        z.object({
          bankAccountId: z.string().nullable().optional(),
          label: z.string().trim().min(1, "Name each bank account.").max(120),
          mask: z.string().trim().max(4).nullable().optional(),
          endingCents: cents,
          unclearedCents: cents.min(0).default(0),
          inTransitCents: cents.min(0).default(0),
        })
      )
      // The draft has no date column: the start is kept on each line.
      .min(1, "Name at least one bank account, so the start date is kept.")
      .max(20),
    fundLines: z.array(z.object({ fundId: z.string().min(1), cents })).max(100),
    fileIds: z.array(z.string().min(1)).max(10),
    note: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, startDate, fileIds } = parsed.data;
  const org = { organization: { _eq: orgId } };
  const ctx = await readOpening(orgId, {
    charges: { collection: "payment_requests", filter: { ...org, status: { _nin: ["paid", "canceled", "draft"] } }, fields: ["id", "status", "due_date", "request_type"], limit: -1 },
    allocations: { collection: "payment_allocations", filter: { ...org, kind: { _eq: "payment" } }, fields: ["id", "kind", "date", "transaction"], limit: -1 },
    expenses: { collection: "payment_expenses", filter: { ...org, status: { _eq: "paid" } }, fields: ["id", "status", "paid_date", "expense_date"], limit: -1 },
    transfers: { collection: "fund_transfers", filter: { ...org, status: { _eq: "done" } }, fields: ["id", "status", "date"], limit: -1 },
    pastYears: { collection: "past_years", filter: { ...org, shared_at: { _nnull: true }, unshared_at: { _null: true } }, fields: ["id", "year", "source", "shared_at", "unshared_at", "shared_through"], limit: -1 },
  });
  const who = await requireOpeningWrite(event, ctx);
  if (booksOpen(ctx)) refuseOpening(409, "The books are open. Change an opening through an opening adjustment.", "books_open");

  // Owners read Past Years up to the start: moving it back would take months from them unsaid.
  const oldStart = ctx.opening?.startDate ?? null;
  const sharedYears = (ctx.read.pastYears ?? []).map((y) => ({ y, months: lockedMonthsOf(y, startMonthOf(ctx.org), oldStart) }));
  const lost = sharedYears.flatMap((s) => s.months).filter((m) => m >= startDate.slice(0, 7));
  if (lost.length) {
    refuseOpening(409, `${monthSpans(lost)} ${lost.length > 1 ? "are" : "is"} shared from Past Years. Take ${lost.length > 1 ? "them" : "it"} back first.`, "month_shared");
  }
  // A year shared whole has no last month stored. A later start would add months nobody checked, so the last one is written first.
  const widened = oldStart ? sharedYears.filter((s) => s.y.source === "statements" && !s.y.shared_through && s.months.length && lockedMonthsOf(s.y, startMonthOf(ctx.org), startDate).length > s.months.length) : [];

  // A file not already on the draft must be one of the community's.
  const known = openingFileIds(ctx);
  for (const id of fileIds) if (!known.has(id)) await assertDocumentInOrg(orgId, id, who.userId, "That file isn't one of this community's.");

  const statementLines: StatementLine[] = parsed.data.statementLines.map((l) => ({
    bankAccountId: l.bankAccountId ?? null,
    label: l.label,
    mask: l.mask ? l.mask.slice(-4) : null,
    endingCents: l.endingCents,
    unclearedCents: l.unclearedCents,
    inTransitCents: l.inTransitCents,
  }));
  const fundLines: FundLine[] = parsed.data.fundLines.map((l) => ({ fundId: l.fundId, cents: l.cents }));
  const plan = openingPlan({ startDate, statementLines, fundLines, fileIds }, {
    funds: ctx.funds,
    charges: ctx.read.charges ?? [],
    allocations: ctx.read.allocations ?? [],
    expenses: ctx.read.expenses ?? [],
    transfers: ctx.read.transfers ?? [],
  });
  const row = {
    state: "draft",
    statement_lines: storedStatementLines(statementLines, startDate),
    statement_total: statementTotal(statementLines) / 100,
    fund_lines: fundLines,
    under_review_opening: plan.underReviewCents / 100,
    files: fileIds,
    note: parsed.data.note ?? null,
  };
  const d = getTypedDirectus();
  for (const s of widened) await d.request(updateItem("past_years" as any, s.y.id, { shared_through: s.months.at(-1) } as any));
  if (ctx.openingRow?.id) await d.request(updateItem("books_openings" as any, ctx.openingRow.id, row as any));
  else await d.request(createItem("books_openings" as any, { organization: orgId, created_by: who.userId, ...row } as any));

  const names = new Map(ctx.funds.map((f) => [String(f.id), f.name ?? "Fund"]));
  await postLedgerSafely(orgId);
  return {
    saved: true,
    ...plan,
    refusals: plan.refusals.map((r) => ({ reason: r.reason, ids: "ids" in r ? r.ids : [], words: refusalWords(r, startDate, names) })),
  };
});
