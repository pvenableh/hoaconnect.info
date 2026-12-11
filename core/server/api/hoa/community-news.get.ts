// server/api/hoa/community-news.get.ts
//
// The sent emails a MEMBER is allowed to see, for the resident dashboard and the
// Building feed.
//
// The rule, stated once and enforced here:
//
//     visibility = 'public'   OR   the member is one of its recipients
//
// This has to be a server route rather than a client-side Directus filter. The
// HOA Member policy cannot read `hoa_emails` or `hoa_email_recipients` at all —
// only HOA Admin and Property Manager can — so a member's own token would get
// nothing. More importantly, a filter the CLIENT sends is a filter the client
// can change; the whole point of the rule is that a resident cannot see a notice
// written for another unit. So it runs with the service token, and the caller's
// identity comes from their session, not from a query parameter.
//
// Fails closed at every step: no session, not a member of this org, or any
// lookup error all return an empty list rather than falling back to "show
// everything".
import { readItems } from "@directus/sdk";
import type { HoaOrganization } from "#core/types/directus";
import { communityNewsAudience, communityNewsSpecs, type CommunityNewsAudience } from "#core/server/utils/community-news-reads";

export interface CommunityNewsItem {
  id: string;
  subject: string;
  subtitle: string | null;
  sent_at: string | null;
  urgent: boolean;
  /** Present when the email has a public web view to link to. */
  web_slug: string | null;
  /** True when this one reached the member personally rather than the community. */
  personal: boolean;
}

export default defineEventHandler(async (event): Promise<CommunityNewsItem[]> => {
  const { slug, limit } = getQuery(event);
  if (!slug) throw createError({ statusCode: 400, message: "slug is required" });

  const session = await getUserSession(event);
  const userId = session?.user?.id;
  if (!userId) return [];

  const directus = getTypedDirectus();

  try {
    const who = await audienceFor(directus, String(userId), slug);
    if (!who) return [];
    const { orgId, personalIds } = who;

    // Explicitly 'public', never merely "not private". A row with no visibility
    // set predates the field and stays out of the feed until someone says
    // otherwise — the failure mode of forgetting is then invisibility, not a
    // leak. New emails are saved private unless the sender chose public. One
    // sent to a narrower audience is never public (email-web-access.ts).
    const audience: any[] = [
      {
        _and: [
          { visibility: { _eq: "public" } },
          { _or: [{ recipient_filter: { _null: true } }, { recipient_filter: { _eq: "all" } }] },
        ],
      },
    ];
    if (personalIds.length) audience.push({ id: { _in: personalIds } });

    const n = Math.min(Number(limit) || 20, 50);
    const rows = await directus.request(
      readItems("hoa_emails", {
        filter: {
          _and: [
            { organization: { _eq: orgId } },
            { status: { _eq: "sent" } },
            { _or: audience },
          ],
        } as any,
        fields: ["id", "subject", "subtitle", "sent_at", "urgent", "web_slug"],
        sort: ["-sent_at"],
        limit: n,
      })
    );

    const personal = new Set(personalIds);
    return (rows || []).map((e: any) => ({
      id: String(e.id),
      subject: e.subject,
      subtitle: e.subtitle ?? null,
      sent_at: e.sent_at ?? null,
      urgent: e.urgent === true,
      web_slug: e.web_slug ?? null,
      personal: personal.has(String(e.id)),
    }));
  } catch (error: any) {
    console.error("[community-news] lookup failed:", error?.message || error);
    return [];
  }
});

/**
 * The community and the emails that reached the caller there; null when the
 * slug names no community or the caller has no active membership in it.
 * One request (community-news-reads.ts); a slug two communities share, a
 * second membership there, a repeated slug parameter or a failed batch
 * reads one by one as before.
 */
async function audienceFor(
  directus: ReturnType<typeof getTypedDirectus>,
  userId: string,
  slug: unknown
): Promise<CommunityNewsAudience | null> {
  if (typeof slug === "string") {
    try {
      const who = communityNewsAudience(await readItemsBatch(communityNewsSpecs(userId, slug)));
      if (who) return who === "none" ? null : who;
    } catch (error: any) {
      console.warn("[community-news] batch failed; reading one by one:", error?.message || error);
    }
  }

  const orgs = await directus.request(
    readItems("hoa_organizations", {
      filter: {
        slug: { _eq: slug as string },
        status: {
          _in: ["active", "published"] as string[] as NonNullable<HoaOrganization["status"]>[],
        },
      },
      fields: ["id"],
      limit: 1,
    })
  );
  const orgId = (orgs?.[0] as any)?.id;
  if (!orgId) return null;

  // Membership is the gate. A signed-in user who does not belong to this
  // community gets nothing, public or otherwise.
  const members = await directus.request(
    readItems("hoa_members", {
      filter: {
        user: { _eq: userId },
        organization: { _eq: orgId },
        status: { _eq: "active" },
      },
      fields: ["id"],
      limit: 1,
    })
  );
  const memberId = (members?.[0] as any)?.id;
  if (!memberId) return null;

  // Which emails reached this member personally.
  const recipientRows = await directus.request(
    readItems("hoa_email_recipients", {
      filter: { member: { _eq: memberId } },
      fields: ["email"],
      limit: -1,
    })
  );
  const personalIds = Array.from(
    new Set(
      (recipientRows || [])
        .map((r: any) => (typeof r.email === "object" ? r.email?.id : r.email))
        .filter(Boolean)
    )
  ) as string[];
  return { orgId, personalIds };
}
