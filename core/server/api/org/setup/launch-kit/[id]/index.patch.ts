/**
 * PATCH /api/org/setup/launch-kit/[id] — the letter's words. Changing them
 * means the letter must be previewed again. Admin or the Treasurer.
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { INTRO_MAX, SIGN_OFF_MAX, SUBJECT_MAX } from "#core/shared/money/launch-kit";
import { launchForKit } from "#core/server/utils/launch-kit";

const body = z
  .object({
    intro: z.string().max(INTRO_MAX, `Keep the letter's opening under ${INTRO_MAX} characters.`),
    subject: z.string().max(SUBJECT_MAX),
    signOff: z.string().max(SIGN_OFF_MAX),
  })
  .partial()
  .strict();

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "");
  const { ctx } = await launchForKit(event, id, "write");
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const b = parsed.data;
  await getTypedDirectus().request(
    updateItem("launch_kits" as never, ctx.kit!.id, {
      ...(b.intro !== undefined ? { intro: b.intro.trim() || null } : {}),
      ...(b.subject !== undefined ? { subject: b.subject.trim() || null } : {}),
      ...(b.signOff !== undefined ? { sign_off: b.signOff.trim() || null } : {}),
      previewed_at: null,
      previewed_by: null,
    } as never),
  );
  return { ok: true };
});
