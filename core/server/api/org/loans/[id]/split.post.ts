/** POST /api/org/loans/:id/split { orgId, rowIds?, interest? }: the preview; writes nothing. */
import { previewLoanSplit } from "#core/server/utils/loan-split";

export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) ?? {};
  return previewLoanSplit(event, getRouterParam(event, "id"), body);
});
