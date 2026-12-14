/**
 * POST /api/org/setup/launch-kit — { orgId, intro?, subject?, signOff? }: make
 * the launch kit, or make it again (spec-payments-onboarding §4.5). Reads every
 * household, makes or keeps their pay links and stores the figures; the kit
 * before it is marked replaced. Nothing is sent and no file is stored.
 * Admin or the Treasurer.
 */
import { z } from "zod";
import { INTRO_MAX, SIGN_OFF_MAX, SUBJECT_MAX } from "#core/shared/money/launch-kit";
import { makeKit, readLaunch, requireLaunchWrite } from "#core/server/utils/launch-kit";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    intro: z.string().max(INTRO_MAX, `Keep the letter's opening under ${INTRO_MAX} characters.`).nullish(),
    subject: z.string().max(SUBJECT_MAX).nullish(),
    signOff: z.string().max(SIGN_OFF_MAX).nullish(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const ctx = await readLaunch(parsed.data.orgId);
  const who = await requireLaunchWrite(event, ctx);
  const kit = await makeKit(ctx, who.userId, parsed.data);
  return { id: kit.id };
});
