/**
 * POST /api/org/vendors/tidy — { orgId, name, vendor? | add? }: give every
 * expense that carries the typed name `name` (case, spacing and punctuation
 * aside) and no directory vendor a vendor: an existing one (`vendor`), or one
 * added now (`add: true`, named as typed). The typed text stays on the row as
 * what was typed (docs/plan-finance-dashboard.md §4a).
 *
 * One Community Ledger line, as any re-tag (board-visible). money:enter, then
 * the Expenses module. A retry assigns what is left.
 */
import { z } from "zod";
import { updateItems } from "@directus/sdk";
import { EXPENSE_CATEGORY_KEYS } from "#core/shared/finance/categories";
import { nameKey } from "#core/shared/bank/payment-names";
import { vendorLabel } from "#core/shared/finance/vendors";
import { buildExpensesTidiedEntry } from "#core/shared/ledger/entries";
import { ledgerActorFor } from "#core/server/utils/member-names";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    name: z.string().trim().min(1, "Choose a name to tidy.").max(255),
    vendor: z.string().uuid().optional(),
    add: z.boolean().optional(),
    default_category: z.enum(EXPENSE_CATEGORY_KEYS).nullable().optional(),
  })
  .strict()
  .refine((b) => !!b.vendor !== !!b.add, "Choose a vendor, or add this one.");

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, name, vendor, default_category } = parsed.data;
  const { userId } = await requireMoneyEnter(event, orgId);
  await requireModule(event, orgId, "expenses");

  const key = nameKey(name);
  if (!key) throw createError({ statusCode: 400, message: "Choose a name to tidy." });
  let chosen: { id: string; label: string };
  if (vendor) {
    chosen = await requireDirectoryVendor(orgId, vendor);
  } else {
    const { vendors } = await readDirectory(orgId);
    const same = vendors.find((v) => v.status !== "archived" && (nameKey(v.company) === key || nameKey(v.name) === key));
    const made = same ?? (await createDirectoryVendor(orgId, userId, { name, category: "other", default_category: default_category ?? null }));
    chosen = { id: String(made.id), label: vendorLabel(made) };
  }

  const read = (await readItemsBatch({
    expenses: {
      collection: "payment_expenses",
      fields: ["id", "vendor"],
      filter: { organization: { _eq: orgId }, vendor_ref: { _null: true }, vendor: { _nnull: true } },
      limit: -1,
    },
  })) as Record<string, any[]>;
  const ids = (read.expenses ?? []).filter((e) => nameKey(e.vendor) === key).map((e) => String(e.id));
  for (let i = 0; i < ids.length; i += 200) {
    await getTypedDirectus().request(updateItems("payment_expenses" as never, ids.slice(i, i + 200) as never, { vendor_ref: chosen.id } as never));
  }
  let recorded: boolean | null = null;
  if (ids.length) {
    try {
      await writeAuditEntry(
        buildExpensesTidiedEntry({
          organizationId: orgId,
          organizationName: await orgName(orgId),
          typed: name,
          vendorId: chosen.id,
          vendorName: chosen.label,
          expenseIds: ids,
          actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
          occurredAt: new Date().toISOString(),
        })
      );
      recorded = true;
    } catch (e) {
      console.error("[vendors/tidy] ledger write failed:", e);
      recorded = false;
    }
  }
  return { assigned: ids.length, vendor: chosen, recorded };
});
