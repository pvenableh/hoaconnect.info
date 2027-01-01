/**
 * PATCH /api/org/money/budgets/[id] — { orgId, lines, reason?, changed_on?, typo? } replaces a
 * budget's lines (docs/plan-finance-dashboard.md §5a). An admin or the
 * Treasurer. A draft changes freely. An adopted budget needs a `reason`, and
 * the change writes `budget_changed` to the Community Ledger with the reason
 * and the old figures. Sending the figures it already has changes nothing.
 *
 * The budget also keeps the old figures under the day it changed (`changed_on`, today
 * by default; docs/spec-finance-dashboard.md §10), unless `typo` says this only fixes a
 * typing mistake.
 *
 * Save check: lines have no `date_updated`, so the budget row stands for them.
 * `expect: { date_updated }` answers 409 when the budget moved, and a write that
 * changes lines restamps the budget (one more write) so the next editor sees it.
 */
import { createItems, deleteItems, updateItem, updateItemsBatch } from "@directus/sdk";
import { z } from "zod";
import { budgetChanges, normalizeBudgetLines } from "#core/shared/finance/budget";
import { changeDateProblem, withVersion } from "#core/shared/finance/budget-versions";
import { EXPENSE_CATEGORY_KEYS, expenseCategoryLabel, INCOME_GROUPS } from "#core/shared/finance/categories";
import { buildBudgetChangedEntry } from "#core/shared/ledger/entries";
import { budgetById, budgetFundId, budgetOut, fundNameOf, ownersSeeFund, readBudgetContext, requireBudgetWriter, yearLabelOf } from "#core/server/utils/budgets";
import { requireAnyModule } from "#core/server/utils/addons";
import { assertUnchanged, noteSave } from "#core/server/utils/assert-unchanged";

const amount = z.number({ message: "Use a number." }).finite().min(0, "Use zero or more.").max(100_000_000);
const CATEGORIES = { expense: EXPENSE_CATEGORY_KEYS as readonly string[], income: INCOME_GROUPS.map((g) => g.key) as readonly string[] };

const line = z
  .object({
    kind: z.enum(["income", "expense"]),
    category: z.string(),
    amount,
    months: z.array(amount).length(12, "Give all twelve months.").nullable().optional(),
  })
  .strict()
  .refine((l) => CATEGORIES[l.kind].includes(l.category), "That category isn't on the list.");

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    lines: z.array(line).max(CATEGORIES.expense.length + CATEGORIES.income.length),
    reason: z.string().trim().max(300).optional(),
    /** The day an adopted budget changed; today by default (docs/spec-finance-dashboard.md §10). */
    changed_on: z.string().date("Use a date like 2026-11-18.").optional(),
    /** Only a typing mistake: the earlier figures are not kept as a budget of their own. */
    typo: z.boolean().optional(),
    /** The save-time check (docs/spec-presence.md §3): the budget's `date_updated` the editor loaded. */
    expect: z.object({ date_updated: z.string().nullable() }).strict().optional(),
  })
  .strict();

const labelOf = (kind: "income" | "expense", category: string) =>
  kind === "expense" ? expenseCategoryLabel(category) : (INCOME_GROUPS.find((g) => g.key === category)?.label ?? category);

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const id = String(getRouterParam(event, "id") || "");
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, reason, expect, typo } = parsed.data;

  const ctx = await readBudgetContext(event, orgId);
  requireBudgetWriter(ctx);
  await requireAnyModule(event, orgId, ["expenses", "financial_reports"]);
  const budget = budgetById(ctx, id);
  const current = budgetOut(ctx, budget);
  const next = normalizeBudgetLines(parsed.data.lines);
  const changes = budgetChanges(current.lines, next);
  if (!changes.length) return { budget: current, changed: 0, recorded: null, date_updated: current.dateUpdated };
  await assertUnchanged("budgets", id, expect ?? null);
  const adopted = current.state === "adopted";
  if (adopted && !reason) {
    throw createError({ statusCode: 400, message: "Say why the adopted budget is changing.", data: { reason: "reason_required" } });
  }

  const changedOn = adopted && !typo ? (parsed.data.changed_on ?? ctx.today) : null;
  let versions = current.versions;
  if (changedOn) {
    const problem = changeDateProblem(versions, changedOn, ctx.today);
    if (problem) throw createError({ statusCode: 400, message: problem });
    versions = withVersion(versions, { changed_on: changedOn, reason: reason!, lines: current.lines });
    // Before the lines: a failure here leaves the budget as it was.
    if (versions.length !== current.versions.length) {
      await getTypedDirectus().request(updateItem("budgets" as never, id as never, { earlier_versions: versions } as never));
    }
  }

  // Only the lines that differ are written: changed in place, new ones made, emptied ones removed.
  const rows = ctx.lines.filter((l) => String(l.budget?.id ?? l.budget) === id);
  const rowsOf = (key: string) => rows.filter((r) => `${r.kind}:${r.category}` === key);
  const creates: Record<string, unknown>[] = [];
  const updates: Record<string, unknown>[] = [];
  const removes: string[] = [];
  for (const c of changes) {
    const key = `${c.kind}:${c.category}`;
    const [row, ...extras] = rowsOf(key);
    removes.push(...extras.map((r) => String(r.id)));
    const is = next.find((l) => `${l.kind}:${l.category}` === key);
    if (!is) {
      if (row) removes.push(String(row.id));
    } else if (row) updates.push({ id: row.id, amount: is.amount, months: is.months });
    else creates.push({ ...is, organization: orgId, budget: id });
  }
  const directus = getTypedDirectus();
  if (creates.length) await directus.request(createItems("budget_lines" as never, creates as never));
  if (updates.length) await directus.request(updateItemsBatch("budget_lines" as never, updates as never));
  if (removes.length) await directus.request(deleteItems("budget_lines" as never, removes as never));
  // Restamp the budget: its `date_updated` is the lines' stamp too.
  const touched = (await directus
    .request(updateItem("budgets" as never, id as never, { state: current.state } as never, { fields: ["date_updated"] } as never))
    .catch(() => null)) as { date_updated?: string | null } | null;
  const dateUpdated = touched?.date_updated ?? current.dateUpdated;
  await noteSave(event, orgId, "budgets", id);

  let recorded: boolean | null = null;
  if (adopted) {
    const fundId = budgetFundId(ctx, budget);
    try {
      await writeAuditEntry(
        buildBudgetChangedEntry({
          organizationId: orgId,
          organizationName: ctx.org?.name ?? null,
          budgetId: id,
          yearLabel: yearLabelOf(ctx, current.year),
          fundName: fundNameOf(ctx, fundId),
          ownerVisible: ownersSeeFund(ctx, fundId),
          reason: reason!,
          changedOn: changedOn && changedOn !== ctx.today ? changedOn : null,
          changes: changes.map((c) => ({ ...c, label: labelOf(c.kind, c.category) })),
          actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
          occurredAt: new Date().toISOString(),
        })
      );
      recorded = true;
    } catch (e) {
      console.error("[budgets] ledger write failed:", e);
      recorded = false;
    }
  }
  return { budget: { ...current, lines: next, versions, dateUpdated }, changed: changes.length, recorded, date_updated: dateUpdated };
});
