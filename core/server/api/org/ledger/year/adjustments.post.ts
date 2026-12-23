/**
 * POST /api/org/ledger/year/adjustments — { orgId, adjustment } or { orgId, csv }
 *
 * Enter a year-end adjustment by hand, or load several from a file (docs/spec-month-close.md §5; package C.3).
 * It waits for a second person to approve it. Amounts in dollars at the edge, whole cents inside. A file with any
 * failing row writes nothing and lists every failing row. Needs "Approve adjusting entries".
 */
import { z } from "zod";
import { parseAdjustingCsv, type AdjustingInput } from "#core/shared/ledger/close/adjusting";
import { loadYearFacts, proposeAdjusting, ensureYear } from "#core/server/utils/year-close";
import { closeRefusalToHttp, requireCloseContext, ledgerDirectus } from "#core/server/utils/month-close-route";

const dollars = z.number().min(0).max(100_000_000).optional();
const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    adjustment: z
      .object({
        date: z.string().date("Use a date like 2026-12-31."),
        memo: z.string().trim().max(300).nullable().optional(),
        reference: z.string().trim().max(60).nullable().optional(),
        reverse_next_year: z.boolean().optional(),
        lines: z.array(z.object({ fund: z.string().min(1), account: z.string().min(1), debit: dollars, credit: dollars, counter_fund: z.string().nullable().optional() })).min(2).max(100),
      })
      .optional(),
    csv: z.string().max(500_000).optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, adjustment, csv } = parsed.data;
  if (!adjustment && !csv) throw createError({ statusCode: 400, message: "Enter an adjustment or load a file." });
  const ctx = await requireCloseContext(event, orgId);
  const client = ledgerDirectus();
  try {
    if (adjustment) {
      const input: AdjustingInput = { ...adjustment, date: adjustment.date as string, lines: adjustment.lines.map((l) => ({ fund: l.fund, account: l.account, counter_fund: l.counter_fund ?? null, debit_cents: Math.round((l.debit ?? 0) * 100), credit_cents: Math.round((l.credit ?? 0) * 100) })) };
      return { approvals: [(await proposeAdjusting(client, ctx, input)).approval] };
    }
    const facts = await loadYearFacts(client, orgId);
    // The file may hold entries for the current year only; the first row's date picks the year.
    const firstDate = /\d{4}-\d{2}-\d{2}/.exec(csv!)?.[0] ?? ctx.today;
    const year = await ensureYear(client, ctx, facts, firstDate);
    const loaded = parseAdjustingCsv(csv!, new Map(facts.funds.map((f) => [f.name.toLowerCase(), f.id])), { fundIds: new Set(facts.funds.map((f) => f.id)), fiscalYear: { starts_on: year.starts_on, ends_on: year.ends_on, closed: year.state === "closed" } });
    if (loaded.problems.length) throw createError({ statusCode: 400, message: "The file was not loaded. Fix these rows and try again.", data: { problems: loaded.problems } });
    const approvals: string[] = [];
    for (const e of loaded.entries) approvals.push((await proposeAdjusting(client, ctx, e)).approval);
    return { approvals };
  } catch (e) {
    closeRefusalToHttp(e);
  }
});
