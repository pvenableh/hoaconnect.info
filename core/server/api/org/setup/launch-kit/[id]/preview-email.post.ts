/**
 * POST /api/org/setup/launch-kit/[id]/preview-email { memberId } — Email Me
 * This Preview (spec-payments-onboarding §4.6): that household's email, sent to
 * the asker's own address only, subject "[Preview] …", its link opening the pay
 * page read only (`?preview=1`). While HOA Connect is private the asker must be
 * on `OUTBOUND_EMAIL_ONLY_TO` (403 `not_allowed_private`): this route checks the
 * list itself, because `sendgrid.ts` reports a held message as sent. Admin or
 * the Treasurer. Opening a preview marks the kit previewed.
 */
import { z } from "zod";
import { draftEmail, householdOf, launchForKit, stampPreviewed } from "#core/server/utils/launch-kit";
import { isOutboundAllowed, outboundAllowList, resolveSender, sendOrganizationEmail } from "#core/server/utils/sendgrid";

const body = z.object({ memberId: z.string().min(1) }).strict();

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

export default defineEventHandler(async (event) => {
  const { ctx, userId } = await launchForKit(event, String(getRouterParam(event, "id") ?? ""), "write");
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: "Pick a household to preview." });
  const household = householdOf(ctx, parsed.data.memberId);

  // The asker's own address: their member email, else their login's.
  const me = ctx.members.find((m) => idOf(m.user) === userId);
  const session = await requireUserSession(event);
  const to = String(me?.email || me?.user?.email || (session.user as { email?: unknown } | undefined)?.email || "").trim();
  if (!to) throw createError({ statusCode: 422, message: "Your profile has no email address to send the preview to.", data: { reason: "no_email" } });

  const allow = outboundAllowList();
  if (!isOutboundAllowed(to, allow)) {
    throw createError({
      statusCode: 403,
      message: `Previews go only to ${allow!.join(", ")} while HOA Connect is private.`,
      data: { reason: "not_allowed_private" },
    });
  }

  const draft = await draftEmail(ctx, household);
  const sender = resolveSender(ctx.org as any);
  await sendOrganizationEmail({
    to,
    toName: [me?.first_name, me?.last_name].filter(Boolean).join(" ") || undefined,
    subject: `[Preview] ${draft.subject}`,
    html: draft.html,
    text: `Preview of the launch email for ${household.names}. Open the HTML version to see it.`,
    fromName: sender.fromName,
    fromAddress: sender.fromAddress,
    replyTo: sender.replyTo,
    organizationId: ctx.orgId,
    customArgs: { launch_kit: String(ctx.kit!.id), preview: "1" },
  });
  await stampPreviewed(ctx.kit!.id, userId, ctx.now);
  return { ok: true, sentTo: to };
});
