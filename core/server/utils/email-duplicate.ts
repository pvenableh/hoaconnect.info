/**
 * A copy of an email, always a draft: the same words, design, class, attachments
 * and audience settings (who it is for, cc/bcc, visibility), and none of the send
 * state (status, schedule, recurrence, counters, run keys, recipient rows,
 * web slug). Nothing is sent: the admin opens it in the composer.
 */
import * as sdk from "@directus/sdk";
import { buildUniqueWebSlug } from "./email-branding";
import { createAs } from "./create-as";
import { CANVAS_FIELD } from "./email-canvas";
import { RESEND_DRAFT_SOURCE_FIELDS } from "./email-resend-draft";

const readItems = (collection: string, query: Record<string, unknown>) => (sdk as any).readItems(collection, query);

/** What the copy reads from the original. */
export const DUPLICATE_SOURCE_FIELDS = [
  ...RESEND_DRAFT_SOURCE_FIELDS,
  "recipient_filter",
  "recipient_ids",
  "visibility",
  "cc",
  "bcc",
] as const;

const idOf = (v: any) => (v && typeof v === "object" ? (v.id ?? null) : (v ?? null));

export function copySubject(subject: string | null | undefined): string {
  const s = (subject ?? "").trim();
  if (!s) return "Copy of untitled email";
  return /^copy of /i.test(s) ? s : `Copy of ${s}`;
}

export async function createEmailDuplicate(
  directus: { request: (op: any) => Promise<any> },
  email: Record<string, any>,
  organizationId: string,
  opts: { emailClass: boolean; canvas: boolean; userId?: string | null }
): Promise<{ id: string }> {
  const taken = new Set(
    (
      (await directus.request(
        readItems("hoa_emails", {
          filter: { organization: { _eq: organizationId }, web_slug: { _nnull: true } },
          fields: ["web_slug"],
          limit: -1,
        })
      )) as Array<{ web_slug?: string | null }>
    )
      .map((r) => r.web_slug)
      .filter(Boolean) as string[]
  );

  const attachments = (Array.isArray(email.attachments) ? email.attachments : [])
    .map((a: any) => idOf(a?.directus_files_id))
    .filter(Boolean)
    .map((fileId: string) => ({ directus_files_id: fileId }));

  const subject = copySubject(email.subject);
  const ids = Array.isArray(email.recipient_ids) && email.recipient_ids.length ? email.recipient_ids : null;

  return createAs<{ id: string }>(
    "hoa_emails",
    {
      organization: organizationId,
      subject,
      content: email.content ?? null,
      email_type: email.email_type,
      content_mode: email.content_mode ?? "visual",
      greeting: email.greeting ?? null,
      salutation: email.salutation ?? null,
      include_board_footer: email.include_board_footer ?? true,
      header_text: email.header_text ?? null,
      footer_image: idOf(email.footer_image),
      attachments,
      // Audience settings carry over.
      recipient_filter: email.recipient_filter ?? "all",
      recipient_ids: ids,
      visibility: email.visibility ?? "private",
      cc: email.cc?.length ? email.cc : null,
      bcc: email.bcc?.length ? email.bcc : null,
      // Send state does not.
      status: "draft",
      scheduled_at: null,
      next_run_at: null,
      recurrence_rule: "none",
      web_slug: buildUniqueWebSlug(subject, taken),
      ...(opts.emailClass && email.email_class ? { email_class: email.email_class } : {}),
      ...(opts.canvas && email[CANVAS_FIELD] ? { [CANVAS_FIELD]: email[CANVAS_FIELD] } : {}),
    },
    opts.userId ?? null,
    { client: directus }
  );
}
