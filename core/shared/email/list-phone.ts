/**
 * The Communications list on a phone (docs/plan-ux-rollout.md W9.3): each row's
 * meta line and status dot, and the body that takes a scheduled email back to
 * drafts (Unschedule) through POST /api/email/save.
 *
 * The list route returns no open counts (`hoa_emails` has none), so a sent row
 * shows how much of the send was delivered, from `delivered_count` and
 * `recipient_count`, which the list already reads.
 */
import { emailListDate, type DatedEmail } from "./list-order";

export interface PhoneListEmail extends DatedEmail {
  recipient_count?: number | null;
  delivered_count?: number | null;
  failed_count?: number | null;
}

export type EmailDotTone = "ok" | "warn" | "bad" | "neutral";

const DOTS: Record<string, { tone: EmailDotTone; label: string }> = {
  sent: { tone: "ok", label: "Sent" },
  scheduled: { tone: "neutral", label: "Scheduled" },
  draft: { tone: "neutral", label: "Draft" },
  sending: { tone: "warn", label: "Sending" },
  paused: { tone: "warn", label: "Paused" },
  failed: { tone: "bad", label: "Failed" },
};

/** The row's status as a dot and the word read out for it. */
export function emailStatusDot(status: string | null | undefined) {
  return DOTS[status || "draft"] ?? DOTS.draft!;
}

/** "96% delivered", or null when the email reached no one yet. */
export function deliveredRate(e: PhoneListEmail): string | null {
  const total = e.recipient_count || 0;
  if (!total) return null;
  const pct = Math.round(((e.delivered_count || 0) / total) * 100);
  return `${pct}% delivered`;
}

function shortDate(iso: string, now: Date, withTime: boolean): string {
  const d = new Date(iso);
  const opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
  if (d.getFullYear() !== now.getFullYear()) opts.year = "numeric";
  if (withTime) {
    opts.hour = "numeric";
    opts.minute = "2-digit";
  }
  return d.toLocaleString("en-US", opts);
}

/**
 * The meta line: when, then (sent) the delivered rate.
 * Sent "Sent Dec 3 · 96% delivered"; scheduled "Goes out Dec 14, 9:00 AM";
 * draft "Started Dec 1".
 */
export function emailPhoneMeta(e: PhoneListEmail, now = new Date()): string {
  const when = emailListDate(e);
  const status = e.status || "draft";
  if (status === "scheduled") return when ? `Goes out ${shortDate(when, now, true)}` : "Scheduled";
  if (status === "draft") return when ? `Started ${shortDate(when, now, false)}` : "Draft";
  const parts = [when ? `${status === "sent" ? "Sent" : emailStatusDot(status).label} ${shortDate(when, now, false)}` : emailStatusDot(status).label];
  const rate = deliveredRate(e);
  if (rate) parts.push(rate);
  if (e.failed_count) parts.push(`${e.failed_count} failed`);
  return parts.join(" · ");
}

/**
 * The save body that moves a scheduled email back to drafts, built from the
 * email as GET /api/email/:id returns it. The save route overwrites every
 * field it is given defaults for, so everything the read returns is passed
 * back; fields the read does not return today (content mode, header line,
 * footer image, cc, bcc, repeat) are passed through when present so the move
 * keeps them once the read does. `scheduledAt` is left out: the route clears
 * `scheduled_at` and `next_run_at` for a draft.
 */
export function unschedulePayload(email: Record<string, any>, organizationId: string) {
  const files = Array.isArray(email.attachments)
    ? email.attachments
        .map((a: any) => (a && typeof a.directus_files_id === "object" ? a.directus_files_id?.id : a?.directus_files_id))
        .filter((id: unknown): id is string => typeof id === "string" && !!id)
    : [];
  const has = (k: string) => email[k] !== undefined;
  return {
    emailId: email.id as string,
    organizationId,
    subject: email.subject ?? "",
    content: email.content ?? "",
    emailType: email.email_type || "basic",
    status: "draft" as const,
    ...(email.greeting ? { greeting: email.greeting } : {}),
    ...(email.salutation ? { salutation: email.salutation } : {}),
    includeBoardFooter: email.include_board_footer !== false,
    recipientFilter: email.recipient_filter || "all",
    ...(Array.isArray(email.recipient_ids) && email.recipient_ids.length ? { recipientIds: email.recipient_ids } : {}),
    ...(files.length ? { attachmentIds: files } : {}),
    ...(email.visibility ? { visibility: email.visibility } : {}),
    ...(email.email_class ? { emailClass: email.email_class } : {}),
    ...(has("content_mode") ? { contentMode: email.content_mode === "mjml" ? "mjml" : "visual" } : {}),
    ...(has("header_text") ? { headerText: email.header_text } : {}),
    ...(has("footer_image") ? { footerImageId: typeof email.footer_image === "object" ? email.footer_image?.id ?? null : email.footer_image } : {}),
    ...(Array.isArray(email.cc) && email.cc.length ? { cc: email.cc } : {}),
    ...(Array.isArray(email.bcc) && email.bcc.length ? { bcc: email.bcc } : {}),
    ...(email.recurrence_rule ? { recurrenceRule: email.recurrence_rule } : {}),
    ...(email.recurrence_timezone ? { recurrenceTimeZone: email.recurrence_timezone } : {}),
  };
}
