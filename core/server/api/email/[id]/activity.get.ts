import { aggregate, readItems } from "@directus/sdk";
import { numberOf, totalsFromGroups } from "#core/shared/email/activity-totals";
import type { HoaEmailActivity } from "#core/types/directus";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const id = getRouterParam(event, "id");
  const organizationId = String(getQuery(event).organizationId || "");

  if (!id) {
    throw createError({
      statusCode: 400,
      message: "Email ID is required",
    });
  }
  if (!organizationId) {
    throw createError({
      statusCode: 400,
      message: "organizationId is required",
    });
  }

  // Tenant isolation: only an admin / communications-manager of this org may
  // read its email activity, and results are hard-scoped to the org.
  await requireAreaWork(event, organizationId, "communications");

  try {
    const directus = getTypedDirectus();

    // Counted in Directus by people, never from the rows read below (H4): the old
    // version counted the newest 500 events, so a big send's numbers stopped growing.
    // Reads queue (~40ms each), so these four run one after another.
    const forEmail = { organization: { _eq: organizationId }, email_recipient: { email: { _eq: id } } };
    const failed = { stats: false, links: false, feed: false, noResult: false };
    const attempt = async <T>(key: keyof typeof failed, read: () => Promise<T>, fallback: T): Promise<T> => {
      try {
        return await read();
      } catch (error) {
        console.error(`Email activity (${key}) failed:`, error);
        failed[key] = true;
        return fallback;
      }
    };

    const groups = await attempt(
      "stats",
      () =>
        directus.request(
          aggregate(
            "hoa_email_activity" as any,
            {
              aggregate: { count: "*", countDistinct: ["email"] },
              groupBy: ["event"],
              query: { filter: forEmail, limit: -1 },
            } as any
          )
        ) as Promise<any[]>,
      [] as any[]
    );
    const totals = totalsFromGroups(groups);
    const eventsOf = (name: string) => numberOf(groups.find((g) => g.event === name)?.count);

    const links = await attempt(
      "links",
      () =>
        directus.request(
          aggregate(
            "hoa_email_activity" as any,
            {
              aggregate: { count: "*" },
              groupBy: ["clicked_url"],
              query: { filter: { ...forEmail, event: { _eq: "click" }, clicked_url: { _nnull: true } }, sort: ["-count"], limit: 10 },
            } as any
          )
        ) as Promise<any[]>,
      [] as any[]
    );

    const activity = await attempt(
      "feed",
      () =>
        directus.request(
          readItems("hoa_email_activity", {
            filter: forEmail,
            fields: [
              "id",
              "event",
              "email",
              "clicked_url",
              "event_timestamp",
              "date_created",
              { email_recipient: ["id", "recipient_name"] },
            ],
            // When it happened: an imported event was written long after.
            sort: ["-event_timestamp", "-date_created"],
            limit: 50,
          })
        ) as Promise<HoaEmailActivity[]>,
      [] as HoaEmailActivity[]
    );

    // "No result yet": its own number, from one distinct read; never counted as delivered or failed.
    const noResult = await attempt(
      "noResult",
      async () => {
        const rows = (await directus.request(
          aggregate(
            "hoa_email_recipients" as any,
            {
              aggregate: { countDistinct: ["member"] },
              query: { filter: { _and: [{ email: { _eq: id } }, { status: { _eq: "unknown" } }] } },
            } as any
          )
        )) as any[];
        return numberOf(rows?.[0]?.countDistinct);
      },
      null as number | null
    );

    return {
      success: true,
      failed,
      noResult,
      stats: {
        opens: eventsOf("open"),
        uniqueOpens: totals.opened,
        clicks: eventsOf("click"),
        uniqueClicks: totals.clicked,
        bounces: totals.bounced,
        delivered: totals.delivered,
        dropped: totals.dropped,
        spamReports: totals.spam,
        unsubscribes: totals.unsubscribed,
      },
      clickedUrls: links.map((l) => ({ url: String(l.clicked_url), count: numberOf(l.count) })),
      recentActivity: activity.map((a) => ({
        id: a.id,
        event: a.event,
        email: a.email,
        clickedUrl: a.clicked_url,
        timestamp: a.event_timestamp ? new Date(Number(a.event_timestamp) * 1000).toISOString() : a.date_created,
        recipientName: (a.email_recipient as any)?.recipient_name,
      })),
    };
  } catch (error: any) {
    console.error("Email activity fetch error:", error);
    if (error.statusCode) {
      throw error;
    }
    throw createError({
      statusCode: 500,
      message: error.message || "Failed to fetch email activity",
    });
  }
});
