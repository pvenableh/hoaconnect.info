/**
 * POST /api/org/past-books/years/:year/share — { orgId, through, was }
 * (docs/spec-finance-year-parts.md §4). Shares a statements year with owners
 * through a month, or extends or shortens what they see: `through` is the last
 * month they will see, `was` the last one they saw when the person looked
 * (null: none). A reference-ledger year with rows is shared whole, with
 * { orgId } alone. Each owner sees their own home's months on My account, only
 * for the days they owned it. Nothing is sent: no email, no notice.
 * A Community Ledger line for the board. Rows not labelled do not stop it:
 * they are a warning, and each may be labelled once afterwards.
 *
 *   400 through_required / was_required / bad_month / shared_whole
 *   409 sharing_changed    `was` is no longer what owners see
 *   409 month_not_ended / does_not_add_up   the first month not ready
 *   409 after_start / before_first / no_rows / no_start / no_start_date
 *
 * Who: admins, the Treasurer and the Secretary; payments or funds; not while QuickBooks
 * leads; not the demo.
 */
import { z } from "zod";
import { bankOrgId } from "#core/server/utils/bank";
import { reportYear } from "#core/server/utils/past-report";
import { setShared } from "#core/server/utils/earlier-history";

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const body = z.object({ orgId: z.string().min(1), through: month.optional(), was: month.nullable().optional() }).strict();

export default defineEventHandler(async (event) => {
  const year = reportYear(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: "Send orgId, and the months as 2027-02." });
  const orgId = await bankOrgId(event, parsed.data.orgId);
  return setShared(event, orgId, year, true, { through: parsed.data.through, was: parsed.data.was });
});
