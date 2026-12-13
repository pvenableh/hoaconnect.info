/**
 * POST /api/org/past-books/notes/:id/answer — { orgId, answer } (package
 * PB.7a). The board answers an owner's Something Looks Wrong note. The owner
 * reads the answer under that year on My account; nothing is emailed. The
 * answer changes no figure: a wrong label is fixed in the worksheet.
 *
 * Who: admins, the Treasurer and the Secretary; payments or funds; not while QuickBooks
 * leads; not the demo.
 */
import { z } from "zod";
import { bankOrgId } from "#core/server/utils/bank";
import { answerNote } from "#core/server/utils/earlier-history";

const body = z.object({ orgId: z.string().min(1), answer: z.string().max(4000) }).strict();

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: "Write the answer." });
  const orgId = await bankOrgId(event, parsed.data.orgId);
  const id = String(getRouterParam(event, "id") || "");
  if (!id) throw createError({ statusCode: 400, message: "Choose a note." });
  return answerNote(event, orgId, id, parsed.data.answer);
});
