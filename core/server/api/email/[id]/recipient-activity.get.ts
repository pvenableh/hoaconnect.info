/**
 * GET /api/email/:id/recipient-activity?organizationId=&recipientId= — one recipient's
 * timeline for one email (the detail page's drawer, H4): every event recorded for that
 * recipient row, oldest first. One read, hard-scoped to the organization and the email.
 */
import { readItems } from "@directus/sdk";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const id = getRouterParam(event, "id");
  const query = getQuery(event);
  const organizationId = String(query.organizationId || "");
  const recipientId = String(query.recipientId || "");
  if (!id) throw createError({ statusCode: 400, message: "Email ID is required" });
  if (!organizationId) throw createError({ statusCode: 400, message: "organizationId is required" });
  if (!recipientId) throw createError({ statusCode: 400, message: "recipientId is required" });

  await requireAreaWork(event, organizationId, "communications");

  try {
    const rows = (await getTypedDirectus().request(
      readItems("hoa_email_activity", {
        filter: {
          organization: { _eq: organizationId },
          email_recipient: { _and: [{ id: { _eq: recipientId } }, { email: { _eq: id } }] },
        },
        fields: ["id", "event", "clicked_url", "reason", "event_timestamp", "date_created"],
        sort: ["event_timestamp", "date_created"],
        limit: 200,
      })
    )) as any[];
    return {
      events: rows.map((a) => ({
        id: a.id,
        event: a.event as string,
        clickedUrl: (a.clicked_url as string | null) ?? null,
        reason: (a.reason as string | null) ?? null,
        timestamp: a.event_timestamp ? new Date(Number(a.event_timestamp) * 1000).toISOString() : (a.date_created as string | null),
      })),
    };
  } catch (error: any) {
    console.error("Recipient activity fetch error:", error);
    throw createError({ statusCode: 500, message: error.message || "Failed to fetch recipient activity" });
  }
});
