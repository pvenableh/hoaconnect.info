/**
 * POST /api/org/expenses/receipt — the receipt for an expense, before the
 * expense is saved. Multipart: `orgId`, `file` (a PDF or a photo, 4 MB at
 * most). Returns `{ id, filename, type }`; the expense form saves that id as
 * the expense's `receipt`.
 *
 * Filed in the community's Records › Expense receipts folder, marked as a
 * record's file (private-uploads.ts says why), not through
 * /api/directus/files/upload: a receipt is not a library document. The people who enter an expense:
 * money:enter (every board seat, an admin, a manager with the projects grant).
 */
import { storeExpenseReceipt } from "#core/server/utils/expense-receipts";

export default defineEventHandler(async (event) => {
  const { userId } = await requireAuthenticatedUser(event);
  const parts = (await readMultipartFormData(event)) ?? [];
  const orgId = parts.find((p) => p.name === "orgId")?.data.toString("utf8").trim() ?? "";
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  await requireMoneyEnter(event, orgId);
  await requireModule(event, orgId, "expenses");
  return storeExpenseReceipt(orgId, userId, parts.find((p) => p.name === "file" && p.filename));
});
