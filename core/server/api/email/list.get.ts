import { readItems } from "@directus/sdk";
import { emailListFilter, emailListPage, emailListQuery } from "#core/server/utils/email-list-reads";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const query = getQuery(event);

  const organizationId = query.organizationId as string;
  const status = query.status as string | undefined;
  const search = typeof query.search === "string" ? query.search.slice(0, 200) : undefined;
  const page = parseInt(query.page as string) || 1;
  const limit = parseInt(query.limit as string) || 20;

  if (!organizationId) {
    throw createError({
      statusCode: 400,
      message: "organizationId is required",
    });
  }

  // The same gate as sending. Until 2026-11-12 any signed-in user could list
  // any community's emails (subjects, dates, counts) by its id.
  await requireAreaWork(event, organizationId, "communications");

  const filter = emailListFilter(organizationId);

  // After the gate: a refusal reads nothing (email-list-reads.ts).
  try {
    const rows = await getTypedDirectus().request(readItems("hoa_emails", emailListQuery(filter) as any));

    return { success: true, ...emailListPage(rows as any[], page, limit, status, search) };
  } catch (error: any) {
    console.error("Email list error:", error);
    throw createError({
      statusCode: 500,
      message: error.message || "Failed to fetch emails",
    });
  }
});
