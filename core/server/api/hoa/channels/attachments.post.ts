/**
 * POST /api/hoa/channels/attachments { ids }: the name, type and size of the
 * files on a channel message, for whoever may read it (attachmentDetails,
 * thread-files.ts). The files themselves open through the asset route.
 */
import { z } from "zod";
import { attachmentDetails } from "#core/server/utils/thread-files";

const Body = z.object({ ids: z.array(z.string().uuid()).max(50) });

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = Body.safeParse(await readBody(event));
  if (!parsed.success) throw createError({ statusCode: 400, message: "ids must be a list of file ids" });
  return await attachmentDetails(event, [...new Set(parsed.data.ids)]);
});
