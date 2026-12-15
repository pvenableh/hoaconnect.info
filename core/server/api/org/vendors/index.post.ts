/**
 * POST /api/org/vendors — { orgId, name, default_category? }: add a vendor
 * from the expense form in one tap (docs/plan-finance-dashboard.md §4a). The
 * directory entry is a name and a usual expense category; the rest (contact,
 * trade, who sees it) can wait. A name the directory already has (as a
 * vendor or as one of its other names) answers with that vendor instead of
 * making a second one, so a double press adds one.
 *
 * money:enter, then the Expenses module.
 */
import { z } from "zod";
import { EXPENSE_CATEGORY_KEYS } from "#core/shared/finance/categories";
import { nameKey } from "#core/shared/bank/payment-names";
import { vendorLabel } from "#core/shared/finance/vendors";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    name: z.string().trim().min(1, "Name the vendor.").max(120),
    default_category: z.enum(EXPENSE_CATEGORY_KEYS).nullable().optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the vendor." });
  const { orgId, name, default_category } = parsed.data;
  const { userId } = await requireMoneyEnter(event, orgId);
  await requireModule(event, orgId, "expenses");

  const key = nameKey(name);
  if (!key) throw createError({ statusCode: 400, message: "Name the vendor." });
  const { vendors, names } = await readDirectory(orgId);
  const same = vendors.find(
    (v) => v.status !== "archived" && (nameKey(v.company) === key || nameKey(v.name) === key || names.some((n) => n.vendor === v.id && !n.end_date && nameKey(n.name) === key)),
  );
  if (same) return { vendor: { id: same.id, label: vendorLabel(same), default_category: same.default_category ?? null }, created: false };

  const made = await createDirectoryVendor(orgId, userId, { name, category: "other", default_category: default_category ?? null });
  return { vendor: { id: String(made.id), label: vendorLabel(made), default_category: made.default_category ?? null }, created: true };
});
