/**
 * POST /api/org/money/opening/open — { orgId, clientKey } (package 4.11,
 * docs/spec-payments-desk.md §21.2, D-74). Opens the books from the saved
 * draft, without an approval: the figures are the bank's. Refusals as 409
 * (open charges due before the start, D-75) or 422; then, in this order:
 * every active fund's `opening_balance`/`opening_balance_date` (one batch),
 * the `books_openings` row (`state: open`, totals, `opened_at/by`), and last
 * `hoa_organizations.books_start_date`, the mark that the books are open.
 * Each write sets a value, so a replay after a partial failure finishes it;
 * a replay once open answers as the first did. One audit line.
 */
import { updateItem } from "@directus/sdk";
import * as sdk from "@directus/sdk";
import { z } from "zod";
import { buildBooksOpenedEntry } from "#core/shared/ledger/entries";
import { longDay, openingPlan, refusalWords, usd } from "#core/shared/money/opening";
import { booksOpen, readOpening, refuseOpening, requireOpeningWrite } from "#core/server/utils/opening";
import { postLedgerSafely } from "#core/server/utils/ledger-post";

const body = z.object({ orgId: z.string().min(1, "orgId is required"), clientKey: z.string().min(8).max(100) }).strict();

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId } = parsed.data;
  const org = { organization: { _eq: orgId } };
  const ctx = await readOpening(orgId, {
    charges: { collection: "payment_requests", filter: { ...org, status: { _nin: ["paid", "canceled", "draft"] } }, fields: ["id", "title", "status", "due_date", "request_type"], limit: -1 },
    allocations: { collection: "payment_allocations", filter: { ...org, kind: { _eq: "payment" } }, fields: ["id", "kind", "date", "transaction"], limit: -1 },
    expenses: { collection: "payment_expenses", filter: { ...org, status: { _eq: "paid" } }, fields: ["id", "status", "paid_date", "expense_date"], limit: -1 },
    transfers: { collection: "fund_transfers", filter: { ...org, status: { _eq: "done" } }, fields: ["id", "status", "date"], limit: -1 },
  });
  const who = await requireOpeningWrite(event, ctx);
  const opening = ctx.opening;
  if (!opening) refuseOpening(422, "Save the opening first.", "no_draft");
  if (booksOpen(ctx)) return { opened: true, replayed: true, startDate: ctx.org!.books_start_date };

  const startDate = opening.startDate;
  if (!startDate) refuseOpening(422, "Pick the start date.", "no_start");
  const plan = openingPlan(
    { startDate, statementLines: opening.statementLines, fundLines: opening.fundLines, fileIds: opening.fileIds },
    { funds: ctx.funds, charges: ctx.read.charges ?? [], allocations: ctx.read.allocations ?? [], expenses: ctx.read.expenses ?? [], transfers: ctx.read.transfers ?? [] }
  );
  if (plan.refusals.length) {
    const names = new Map(ctx.funds.map((f) => [String(f.id), f.name ?? "Fund"]));
    const first = plan.refusals[0]!;
    const status = first.reason === "charges_before_start" ? 409 : 422;
    refuseOpening(status, refusalWords(first, startDate, names), first.reason, { ids: "ids" in first ? first.ids : [] });
  }

  const d = getTypedDirectus();
  const now = new Date().toISOString();
  const fundRows = plan.fundOpenings.map((f) => ({ id: f.fundId, opening_balance: f.cents / 100, opening_balance_date: f.date }));
  if (fundRows.length) await d.request((sdk as any).updateItemsBatch("finance_funds", fundRows));
  await d.request(
    updateItem("books_openings" as any, opening.id!, {
      state: "open",
      statement_total: plan.statementTotalCents / 100,
      under_review_opening: plan.underReviewCents / 100,
      opened_at: now,
      opened_by: who.userId,
    } as any)
  );
  await d.request(updateItem("hoa_organizations" as any, orgId, { books_start_date: startDate } as any));

  try {
    await writeAuditEntry(
      buildBooksOpenedEntry({
        organizationId: orgId,
        organizationName: ctx.org?.name ?? null,
        summary: `Books opened on ${longDay(startDate)} at ${usd(plan.statementTotalCents)}; ${usd(plan.underReviewCents)} under review.`,
        startDate,
        statementTotal: plan.statementTotalCents / 100,
        underReview: plan.underReviewCents / 100,
        actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
        occurredAt: now,
      })
    );
  } catch (e) {
    console.error("[opening/open] ledger write failed:", e);
  }
  await postLedgerSafely(orgId);
  return { opened: true, replayed: false, startDate, statementTotalCents: plan.statementTotalCents, underReviewCents: plan.underReviewCents, fundOpenings: plan.fundOpenings };
});
