// Who may open a SENT email on the web. Its id is a UUID, but web_slug comes
// from the subject and can be guessed, so only an email that went to everyone
// and is public is open to anyone with a link. A private one, or one sent to
// owners, tenants or chosen members, takes a signed-in member of that audience,
// or someone who can send in the community's name.

import { readItems } from "@directus/sdk";
import type { H3Event } from "h3";
import { RESIDENCY_UNIT_FIELDS, residencyFor } from "#core/shared/members/residency";

export interface WebEmailAudience {
  visibility?: string | null;
  recipient_filter?: string | null;
  recipient_ids?: unknown;
}

export const WEB_AUDIENCE_FIELDS = ["visibility", "recipient_filter", "recipient_ids"] as const;

export const isRestrictedEmail = (email: WebEmailAudience): boolean =>
  email.visibility === "private" || (!!email.recipient_filter && email.recipient_filter !== "all");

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

export async function mayViewSentEmail(event: H3Event, email: WebEmailAudience, orgId: string): Promise<boolean> {
  if (!isRestrictedEmail(email)) return true;

  const session = await getUserSession(event);
  if (!session?.user?.id) return false;

  const members = (await getTypedDirectus().request(
    readItems("hoa_members", {
      filter: { organization: { _eq: orgId }, user: { _eq: session.user.id }, status: { _eq: "active" } },
      fields: ["id", "member_type", ...RESIDENCY_UNIT_FIELDS] as any,
      limit: -1,
    })
  )) as any[];

  const filter = email.recipient_filter || "all";
  const listed = idList(email.recipient_ids);
  const inAudience = members.some((m) => {
    if (filter === "all") return true;
    if (filter === "custom") return listed.includes(String(m.id));
    return residencyFor(m) === (filter === "owners" ? "owner" : "tenant");
  });
  if (inAudience) return true;

  return requireAreaWork(event, orgId, "communications").then(() => true, () => false);
}
