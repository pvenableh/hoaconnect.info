/**
 * May the caller open a file an email carries? Exactly when they may open one
 * of the emails that carries it: a draft's is the senders', a sent one's
 * follows `mayViewSentEmail`. Null when no email carries it (another rule
 * decides). A lookup that fails opens nothing.
 */
import { readItems } from "@directus/sdk";
import type { H3Event } from "h3";
import { WEB_AUDIENCE_FIELDS, mayViewSentEmail } from "./email-web-access";

const EMAIL_FIELDS = ["id", "status", "organization", ...WEB_AUDIENCE_FIELDS] as const;

async function anyOpen(event: H3Event, emails: any[]): Promise<boolean | null> {
  if (!emails.length) return null;
  for (const email of emails) {
    const orgId = typeof email.organization === "object" ? email.organization?.id : email.organization;
    if (!orgId) continue;
    const open =
      email.status === "sent"
        ? await mayViewSentEmail(event, email, orgId)
        : await requireAreaWork(event, orgId, "communications").then(() => true, () => false);
    if (open) return true;
  }
  return false;
}

/** A file on an email's attachment list (hoa_emails_files). */
export async function mayOpenEmailAttachment(event: H3Event, fileId: string): Promise<boolean | null> {
  try {
    const links = (await getTypedDirectus().request(
      readItems("hoa_emails_files" as never, {
        filter: { directus_files_id: { _eq: fileId } },
        fields: EMAIL_FIELDS.map((f) => `hoa_emails_id.${f}`),
        limit: -1,
      } as never)
    )) as unknown as Array<{ hoa_emails_id?: any }>;
    return await anyOpen(event, (links ?? []).map((l) => l?.hoa_emails_id).filter((e) => e && typeof e === "object"));
  } catch {
    return false;
  }
}

/**
 * An old email's attachment: a link in its text, with no record naming the
 * file. Only for a file in `orgId`'s Email attachments folder: for any other,
 * a link in an email is not a right to the file.
 */
export async function mayOpenLinkedEmailFile(event: H3Event, fileId: string, orgId: string): Promise<boolean> {
  try {
    const emails = (await getTypedDirectus().request(
      readItems("hoa_emails", {
        filter: { organization: { _eq: orgId }, content: { _contains: fileId } } as any,
        fields: [...EMAIL_FIELDS] as any,
        limit: -1,
      })
    )) as any[];
    const open = await anyOpen(event, emails ?? []);
    // No email links it: the senders' alone.
    return open ?? (await requireAreaWork(event, orgId, "communications").then(() => true, () => false));
  } catch {
    return false;
  }
}
