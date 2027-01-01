/**
 * PATCH /api/org/expenses/[id] — change an expense (money:enter).
 *
 * Body: { orgId, patch }. What may change depends on its status
 * (editPlan, core/shared/expenses/expense-writes.ts):
 *   draft                         anything
 *   submitted, nobody decided     anything; a change to the amount, vendor or
 *                                 title changes the open round in place, and
 *                                 the editor can no longer decide it
 *   submitted with a decision,    anything; a change to the amount, vendor or
 *   approved, rejected            title supersedes the round and opens a new
 *                                 one that the editor cannot decide, and the
 *                                 expense goes back to submitted
 *   paid                          category, vendor, notes, receipt and the months it covers: a re-tag
 *                                 writes one Ledger line and opens no round
 *   void                          nothing
 * Status never changes here except through a new round. The row must be the
 * community's; a `vendor_ref` one of its directory's vendors (it sets `vendor` to
 * the vendor's name; typed text alone is refused); a project must be one of its, a new receipt one of its files,
 * and a fund moved to must be one of its open ones (an expense keeps a fund
 * that has since closed; it just cannot be moved into one).
 */
import { readItems, updateItem } from "@directus/sdk";
import { editPlan, patchExpenseBody, RETAG_FIELDS } from "#core/shared/expenses/expense-writes";
import { expenseCategoryLabel } from "#core/shared/finance/categories";
import { buildExpenseRetaggedEntry } from "#core/shared/ledger/entries";
import { ledgerActorFor } from "#core/server/utils/member-names";
import { assertProjectInOrg } from "#core/server/utils/responsibilities";
import { requireCoversFields } from "#core/server/utils/finance-rows";
import { assertReceiptInOrg } from "#core/server/utils/expense-receipts";

const asId = (v: unknown): string | null =>
  typeof v === "string" ? v : ((v as { id?: unknown } | null)?.id as string | undefined) ?? null;

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const id = String(getRouterParam(event, "id") || "");
  const parsed = patchExpenseBody.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, patch } = parsed.data;

  const viewer = await requireMoneyEnter(event, orgId);
  await requireModule(event, orgId, "expenses");
  const row = await loadExpense(orgId, id);

  await requireExpenseAction(orgId, row, viewer, "edit");
  // `fund` and the months it covers are not in the approval subject fields; read them only when the patch names one.
  const covers = patch.covers_from !== undefined ? requireCoversFields() : [];
  const extra = [...(patch.fund === undefined ? [] : ["fund"]), ...covers];
  const more = extra.length
    ? (((await getTypedDirectus().request(
        readItems("payment_expenses" as never, { filter: { id: { _eq: id }, organization: { _eq: orgId } } as never, fields: extra as never, limit: 1 })
      )) ?? []) as any[])[0]
    : null;
  const fund = asId(more?.fund);
  const current = { ...row, project: asId(row.project), receipt: asId(row.receipt), vendor_ref: asId(row.vendor_ref), fund, covers_from: more?.covers_from ?? null, covers_to: more?.covers_to ?? null };
  // The vendor is a directory vendor; `vendor` is its name. A vendor the row already has is left as it is.
  const tagged = { ...patch } as Record<string, unknown>;
  let vendorName: string | null | undefined;
  if (tagged.vendor_ref !== undefined && tagged.vendor_ref !== current.vendor_ref) {
    vendorName = tagged.vendor_ref ? (await requireDirectoryVendor(orgId, String(tagged.vendor_ref))).label : null;
    tagged.vendor = vendorName;
  } else if (tagged.vendor !== undefined && String(tagged.vendor ?? "").trim() !== String(row.vendor ?? "").trim()) {
    throw createError({ statusCode: 400, message: "Choose the vendor from the directory, or add it as a new vendor.", data: { reason: "vendor_not_in_directory" } });
  } else {
    delete tagged.vendor;
  }
  const round = row.approval ? (await loadApprovals(orgId, { id: { _eq: asId(row.approval) } }))[0] ?? null : null;
  const decided = round ? (await loadDecisions([round.id])).get(round.id)?.length ?? 0 : 0;
  const plan = editPlan(row.status, current, tagged, decided);
  if (plan.refusal) throw createError({ statusCode: 400, message: plan.refusal });
  if (!plan.changed.length) return numericMoney([row as object], ["amount"])[0];

  await assertProjectInOrg(orgId, patch.project);
  if (plan.changed.includes("fund") && patch.fund) await resolveFund(orgId, patch.fund, undefined, await fundsOnFor(event, orgId));
  // The receipt it already has is its own; only a new one is checked.
  if (patch.receipt && patch.receipt !== asId(row.receipt)) await assertReceiptInOrg(orgId, patch.receipt, viewer.userId);

  const changes = Object.fromEntries(plan.changed.map((k) => [k, tagged[k]]));
  const updated = await getTypedDirectus().request(updateItem("payment_expenses" as never, id, changes as never));
  await postLedgerFor(orgId);

  if (row.status === "paid" && plan.changed.some((k) => (RETAG_FIELDS as readonly string[]).includes(k))) {
    // Labels, not money: one Ledger line, no new round (docs/plan-finance-dashboard.md §4a).
    const entry = buildExpenseRetaggedEntry({
      organizationId: orgId,
      organizationName: await orgName(orgId),
      expense: { ...expenseSubject(row), vendor: row.vendor ?? null },
      categoryFrom: expenseCategoryLabel(row.category),
      categoryTo: expenseCategoryLabel(("category" in changes ? changes.category : row.category) as string | null),
      vendorFrom: row.vendor ?? null,
      vendorTo: ("vendor" in changes ? (changes.vendor as string | null) : row.vendor) ?? null,
      actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
      occurredAt: new Date().toISOString(),
    });
    let recorded = true;
    if (entry) {
      try {
        await writeAuditEntry(entry);
      } catch (e) {
        console.error("[expenses/patch] ledger write failed:", e);
        recorded = false;
      }
    }
    return { ...numericMoney([updated as object], ["amount"])[0], recorded };
  }

  if (plan.amendsRound && round) {
    await amendRound(orgId, round, viewer.userId);
    return numericMoney([updated as object], ["amount"])[0];
  }
  if (plan.newRound) {
    const now = new Date().toISOString();
    await startSpendRound({
      orgId,
      expense: { ...row, ...changes },
      // The round is still the original asker's; the editor is excluded as its reshaper.
      requestedBy: round?.requested_by ?? asId(row.entered_by) ?? viewer.userId,
      reshapedBy: viewer.userId,
      now,
      origin: await safeRequestOrigin(event).catch(() => null),
    });
    return { ...numericMoney([updated as object], ["amount"])[0], status: "submitted" };
  }
  return numericMoney([updated as object], ["amount"])[0];
});
