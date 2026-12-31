/**
 * GET /api/org/past-books/questions?orgId[&closed=1] — questions about past
 * finances (docs/plan-finance-open-questions.md §9): those the caller may see,
 * with their rows' facts, what waits for them and whether they may ask.
 *
 * Who: whoever reads Past Years sees all; a past books helper only the ones
 * put to them.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { listQuestions } from "#core/server/utils/past-questions";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  return listQuestions(event, await bankOrgId(event, query.orgId), { closed: query.closed === "1" });
});
