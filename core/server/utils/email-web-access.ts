// Who may open a SENT email on the web. Its id is a UUID, but web_slug comes
// from the subject and can be guessed, so only an email someone deliberately
// made public, sent to everyone, is open to anyone with a link. Every other
// one, a missing or unknown visibility included, takes a signed-in member it
// was sent to, or someone who can send in the community's name.
//
// "Sent to" is the delivery record (hoa_email_recipients), not
// `recipient_filter`: a notice to one unit can be stored with the filter `all`
// or none, and reading the filter would open it to every member. The filter
// decides only for an email with no delivery record at all, and then only when
// it names a narrower audience; otherwise such an email is the senders' alone.

import { readItems } from "@directus/sdk";
import type { H3Event } from "h3";
import { RESIDENCY_UNIT_FIELDS, residencyFor } from "#core/shared/members/residency";

export interface WebEmailAudience {
  id: string;
  visibility?: string | null;
  recipient_filter?: string | null;
  recipient_ids?: unknown;
}

export const WEB_AUDIENCE_FIELDS = ["visibility", "recipient_filter", "recipient_ids"] as const;

export const isRestrictedEmail = (email: Pick<WebEmailAudience, "visibility" | "recipient_filter">): boolean =>
  email.visibility !== "public" || (!!email.recipient_filter && email.recipient_filter !== "all");

const idList = (value: unknown): string[] => {
  let list = value;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      return [];
    }
  }
  return Array.isArray(list) ? list.map(String) : [];
};

export async function isSignedIn(event: H3Event): Promise<boolean> {
  return !!(await getUserSession(event))?.user?.id;
}

export async function mayViewSentEmail(event: H3Event, email: WebEmailAudience, orgId: string): Promise<boolean> {
  if (!isRestrictedEmail(email)) return true;

  const session = await getUserSession(event);
  if (!session?.user?.id) return false;

  const directus = getTypedDirectus();
  const members = (await directus.request(
    readItems("hoa_members", {
      filter: { organization: { _eq: orgId }, user: { _eq: session.user.id }, status: { _eq: "active" } },
      fields: ["id", "member_type", ...RESIDENCY_UNIT_FIELDS] as any,
      limit: -1,
    })
  )) as any[];

  if (members.length && (await wasSentTo(email, members))) return true;

  return requireAreaWork(event, orgId, "communications").then(() => true, () => false);
}

async function wasSentTo(email: WebEmailAudience, members: any[]): Promise<boolean> {
  const directus = getTypedDirectus();
  const delivered = async (filter: Record<string, unknown>) =>
    ((await directus.request(
      readItems("hoa_email_recipients", { filter: { email: { _eq: email.id }, ...filter } as any, fields: ["id"], limit: 1 })
    )) as unknown[]).length > 0;

  if (await delivered({ member: { _in: members.map((m) => m.id) } })) return true;

  const filter = email.recipient_filter;
  if (filter !== "owners" && filter !== "tenants" && filter !== "custom") return false;
  if (await delivered({})) return false;
  if (filter === "custom") {
    const listed = idList(email.recipient_ids);
    return members.some((m) => listed.includes(String(m.id)));
  }
  return members.some((m) => residencyFor(m) === (filter === "owners" ? "owner" : "tenant"));
}
