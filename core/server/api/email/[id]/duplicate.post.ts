/**
 * POST /api/email/:id/duplicate — a copy of any email, as a draft.
 *
 * Sends nothing. Same gate as sending. The copy keeps the content, design,
 * class, attachments and audience settings, and has no schedule, recurrence,
 * counters or recipient rows (core/server/utils/email-duplicate.ts). Answers
 * `{ draftId }`; the admin opens it in the composer.
 */
import { readItem } from "@directus/sdk";
import { emailComplianceSchema } from "../../../utils/email-compliance";
import { CANVAS_FIELD, hasCanvasField } from "../../../utils/email-canvas";
import { DUPLICATE_SOURCE_FIELDS, createEmailDuplicate } from "../../../utils/email-duplicate";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const id = getRouterParam(event, "id");
  if (!id) throw createError({ statusCode: 400, message: "Email ID is required" });

  const directus = getTypedDirectus();
  const schema = await emailComplianceSchema(directus).catch(() => ({ members: false, emailClass: false }));
  const canvas = await hasCanvasField(directus, "hoa_emails").catch(() => false);
  const email = (await directus
    .request(
      readItem("hoa_emails", id, {
        fields: [
          "id",
          "organization",
          ...DUPLICATE_SOURCE_FIELDS,
          ...(schema.emailClass ? ["email_class"] : []),
          ...(canvas ? [CANVAS_FIELD] : []),
        ] as any,
      })
    )
    .catch(() => null)) as Record<string, any> | null;
  if (!email) throw createError({ statusCode: 404, message: "Email not found" });
  const organizationId = typeof email.organization === "object" ? email.organization?.id : email.organization;
  if (!organizationId) throw createError({ statusCode: 404, message: "Email not found" });
  await requireAreaWork(event, organizationId, "communications");

  const draft = await createEmailDuplicate(directus, email, organizationId, {
    emailClass: schema.emailClass,
    canvas,
    userId: (session.user as { id?: string } | undefined)?.id ?? null,
  });
  return { draftId: draft.id };
});
