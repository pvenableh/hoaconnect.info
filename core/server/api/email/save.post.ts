import { updateItem, readItem, readItems } from "@directus/sdk";
import type { EmailType } from "../../utils/email-templates-mjml";
import { resolveEmailClass } from "#core/shared/email/email-class";
import { checkSendCompliance } from "#core/shared/email/unsubscribe";
import { emailComplianceSchema } from "../../utils/email-compliance";
import { emailPhase4Schema } from "../../utils/email-send-health";
import { isRecurrenceRule, validTimeZone, type RecurrenceRule } from "#core/shared/email/recurrence";
import { assertEmailFilesInOrg } from "#core/server/utils/org-files";
import { createAs } from "#core/server/utils/create-as";
import { PUBLIC_NEEDS_EVERYONE, emailVisibilityOf, mayBePublic } from "#core/shared/email/visibility";
import { assertUnchanged, noteSave, type ExpectedStamp } from "#core/server/utils/assert-unchanged";
import { CANVAS_FIELD, hasCanvasField } from "#core/server/utils/email-canvas";
import { readCanvas } from "#core/shared/email/canvas";
import { storedSubject } from "#core/shared/email/draft";

interface SaveEmailBody {
  emailId?: string;
  organizationId: string;
  subject: string;
  content: string;
  emailType: EmailType;
  contentMode?: "visual" | "mjml";
  greeting?: string;
  salutation?: string;
  includeBoardFooter?: boolean;
  status?: "draft" | "scheduled";
  scheduledAt?: string;
  recurrenceRule?: RecurrenceRule;
  /** The composer's IANA zone; recurrence follows its wall clock (Phase 4). */
  recurrenceTimeZone?: string | null;
  recipientFilter?: "all" | "owners" | "tenants" | "custom";
  recipientIds?: string[];
  attachmentIds?: string[];
  headerText?: string | null;
  footerImageId?: string | null;
  cc?: string[];
  bcc?: string[];
  /** essential | community — defaults from emailType; a newsletter can't be essential. */
  emailClass?: string;
  /** public only when someone chose it, and only to all members; anything else is private. */
  visibility?: string;
  /** The save-time check (docs/spec-presence.md §3): the draft's `date_updated` the composer loaded. */
  expect?: ExpectedStamp | null;
  /** The block builder's canvas (core/shared/email/canvas.ts). Left out, the stored one is cleared: `content` no longer comes from it. */
  canvas?: unknown;
  /**
   * The composer saving by itself. It may store an unfinished draft (no subject
   * or no content yet), only ever writes a draft, and never touches the status
   * or the schedule, so it can't pull back an email scheduled or sent elsewhere.
   */
  autosave?: boolean;
}

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const body = await readBody<SaveEmailBody>(event);

  const {
    emailId,
    organizationId,
    subject: requestedSubject,
    content: requestedContent,
    emailType,
    contentMode = "visual",
    greeting,
    salutation,
    includeBoardFooter = true,
    status: requestedStatus = "draft",
    scheduledAt,
    recurrenceRule: requestedRule = "none",
    recurrenceTimeZone,
    recipientFilter = "all",
    recipientIds,
    attachmentIds,
    headerText,
    footerImageId,
    cc,
    bcc,
    emailClass: requestedClass,
    visibility: requestedVisibility,
    expect,
    canvas,
  } = body;
  const autosave = body.autosave === true;
  const status = autosave ? "draft" : requestedStatus;
  const subject = autosave ? storedSubject(requestedSubject) : requestedSubject;
  const content = autosave ? (requestedContent ?? "") : requestedContent;

  if (!isRecurrenceRule(requestedRule)) {
    throw createError({ statusCode: 400, message: `Unknown repeat: ${String(requestedRule)}` });
  }
  const recurrenceRule = requestedRule;

  // Validation
  if (!organizationId || !subject || (!content && !autosave) || !emailType) {
    throw createError({
      statusCode: 400,
      message: "Missing required fields: organizationId, subject, content, emailType",
    });
  }

  // Authorize: the same gate as send.post.ts. A saved email with status
  // "scheduled" is sent by the cron to the whole org, so saving one is sending
  // one; this route previously required only a session — any session, any org.
  await requireAreaWork(event, organizationId, "communications");

  // A newsletter can't be essential, saved or sent.
  const classResolution = resolveEmailClass(emailType, requestedClass);
  if (classResolution.ok === false) {
    throw createError({ statusCode: 400, message: classResolution.message, data: { code: classResolution.code } });
  }

  const visibility = emailVisibilityOf(requestedVisibility);
  if (visibility === "public" && !mayBePublic(recipientFilter)) {
    throw createError({ statusCode: 400, message: PUBLIC_NEEDS_EVERYONE, data: { code: "public_needs_everyone" } });
  }

  // A saved email is sent later (the cron, a recurrence) from what is stored
  // here: every file it names must be this community's (org-files.ts) before
  // it is written. Until 2026-11-12 any file id was stored.
  await assertEmailFilesInOrg(organizationId, {
    attachmentIds,
    content,
    footerImageId,
    directusUrl: useRuntimeConfig().directus.url as string,
  });

  try {
    const directus = getTypedDirectus();

    // Scheduling is sending later: refuse now what the cron would refuse then
    // (community mail from an org with no postal address), while the admin is
    // still on the page. Drafts are saved either way.
    if (status === "scheduled") {
      const org = (await directus.request(
        readItem("hoa_organizations", organizationId, {
          fields: ["id", "name", "street_address", "city", "state", "zip"],
        })
      )) as any;
      const compliance = checkSendCompliance({ emailType, requestedClass, org: org || {} });
      if (compliance.ok === false) {
        throw createError({ statusCode: compliance.statusCode, message: compliance.message, data: { code: compliance.code } });
      }
    }
    const schema = await emailComplianceSchema(directus);

    // Format attachments for M2M relationship
    const attachmentsData = attachmentIds && attachmentIds.length > 0 ? attachmentIds.map((fileId) => ({ directus_files_id: fileId })) : [];

    // Resolve a friendly web_slug so drafts are shareable with a pretty URL.
    // Reuse an existing one; otherwise derive it from the subject, unique per org.
    let webSlug: string | null = null;
    if (emailId) {
      const existing = (await directus.request(readItem("hoa_emails", emailId, { fields: ["web_slug"] }))) as { web_slug?: string | null };
      webSlug = existing?.web_slug || null;
    }
    // Not from an autosave: the slug is kept once made, and a subject still being
    // typed would leave "po" for good. The first press of Save, Schedule or Send makes it.
    if (!webSlug && !autosave) {
      const slugRows = (await directus.request(
        readItems("hoa_emails", {
          filter: {
            organization: { _eq: organizationId },
            web_slug: { _nnull: true },
            ...(emailId ? { id: { _neq: emailId } } : {}),
          },
          fields: ["web_slug"],
          limit: -1,
        })
      )) as Array<{ web_slug?: string | null }>;
      const taken = new Set(slugRows.map((r) => r.web_slug).filter(Boolean) as string[]);
      webSlug = buildUniqueWebSlug(subject, taken);
    }

    const emailData = {
      organization: organizationId,
      subject,
      content,
      email_type: emailType,
      content_mode: contentMode,
      greeting: greeting || null,
      salutation: salutation || null,
      include_board_footer: includeBoardFooter,
      status,
      scheduled_at: scheduledAt || null,
      recurrence_rule: recurrenceRule,
      // Only once the field exists (pnpm add:email-send-queue, Phase 4).
      ...((await emailPhase4Schema(directus).catch(() => false))
        ? { recurrence_timezone: recurrenceRule !== "none" ? validTimeZone(recurrenceTimeZone) : null }
        : {}),
      recipient_filter: recipientFilter,
      recipient_ids: recipientIds && recipientIds.length > 0 ? recipientIds : null,
      next_run_at: status === "scheduled" ? scheduledAt || null : null,
      attachments: attachmentsData,
      header_text: headerText || null,
      footer_image: footerImageId || null,
      cc: cc?.length ? cc : null,
      bcc: bcc?.length ? bcc : null,
      web_slug: webSlug,
      // Always written: the column's own default is public.
      visibility,
      ...(schema.emailClass ? { email_class: classResolution.emailClass } : {}),
      ...((await hasCanvasField(directus, "hoa_emails")) ? { [CANVAS_FIELD]: contentMode === "mjml" ? readCanvas(canvas) : null } : {}),
    };

    let email;
    if (emailId) {
      // Verify the email exists and belongs to this organization
      const existingEmail = await directus.request(
        readItem("hoa_emails", emailId, {
          fields: ["id", "organization", "status", ...(autosave ? [{ attachments: ["directus_files_id"] } as any] : [])],
        })
      );

      if (!existingEmail) {
        throw createError({
          statusCode: 404,
          message: "Email not found",
        });
      }

      if (existingEmail.organization !== organizationId) {
        throw createError({
          statusCode: 403,
          message: "Email does not belong to this organization",
        });
      }

      if (autosave && existingEmail.status !== "draft") {
        throw createError({
          statusCode: 409,
          message: "This email is no longer a draft, so your latest changes were not saved.",
          data: { code: "not_a_draft" },
        });
      }

      // A send in flight (or paused mid-send): its rows are delivered from this content.
      if (existingEmail.status === "sending" || existingEmail.status === "paused") {
        throw createError({
          statusCode: 409,
          message: "This email is being sent; it can't be edited until the send finishes.",
          data: { code: "send_in_progress" },
        });
      }

      // Only allow updating drafts or scheduled emails
      if (existingEmail.status !== "draft" && existingEmail.status !== "scheduled") {
        throw createError({
          statusCode: 400,
          message: "Cannot update sent or sending emails",
        });
      }

      const data: Record<string, any> = { ...emailData };
      if (autosave) {
        for (const key of ["status", "scheduled_at", "next_run_at", "recurrence_rule", "recurrence_timezone", "web_slug"]) delete data[key];
        if (footerImageId === undefined) delete data.footer_image;
        // Writing the list replaces every junction row; a save every few seconds only does it for a real change.
        const stored = ((existingEmail as any).attachments ?? []).map((a: any) => a?.directus_files_id?.id ?? a?.directus_files_id);
        if (JSON.stringify([...stored].sort()) === JSON.stringify([...(attachmentIds ?? [])].sort())) delete data.attachments;
      }

      // Someone else saved this draft since it was opened: ask before writing over it.
      await assertUnchanged("hoa_emails", emailId, expect ?? null);

      email = await directus.request(
        updateItem("hoa_emails", emailId, data as any, { fields: ["id", "status", "subject", "date_updated"] })
      );
      await noteSave(event, organizationId, "hoa_emails", emailId);
    } else {
      email = await createAs("hoa_emails", emailData as Record<string, unknown>, (session.user as { id?: string } | undefined)?.id ?? null);
    }

    return {
      success: true,
      email: {
        id: email.id,
        status: email.status,
        subject: email.subject,
        date_updated: (email as { date_updated?: string | null }).date_updated ?? null,
      },
      // useSaveGuard restamps from a top-level `date_updated`.
      date_updated: (email as { date_updated?: string | null }).date_updated ?? null,
    };
  } catch (error: any) {
    console.error("Email save error:", error);
    if (error.statusCode) {
      throw error;
    }
    throw createError({
      statusCode: 500,
      message: error.message || "Failed to save email",
    });
  }
});
