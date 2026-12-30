/**
 * The read behind GET /api/email/list.
 *
 * All the community's emails, in one request: the route orders them by when
 * each went out or is due (core/shared/email/list-order.ts), which Directus
 * cannot sort on, then takes the tab's status, cuts the page, and counts both
 * the pages and the summary cards from the same rows.
 * Read once the caller has passed the route's access check (a refusal reads
 * nothing, email-read-gates.test.ts).
 */
import { sortEmailList, type DatedEmail } from "#core/shared/email/list-order";

export const EMAIL_LIST_FIELDS = [
  "id",
  "status",
  "subject",
  "email_type",
  "date_created",
  "sent_at",
  "scheduled_at",
  "recipient_count",
  "delivered_count",
  "failed_count",
] as const;

export function emailListFilter(orgId: string): Record<string, any> {
  return { organization: { _eq: orgId } };
}

/** `-date_created` only settles ties; the order shown is `emailListPage`'s. */
export function emailListQuery(filter: Record<string, any>) {
  return { filter, fields: [...EMAIL_LIST_FIELDS], sort: ["-date_created"], limit: -1 };
}

/** How many of the community's emails have each status the summary cards show. */
export interface EmailStatusCounts {
  sent: number;
  scheduled: number;
  draft: number;
  failed: number;
}

/**
 * One page of the emails (of one status, when asked) in list order, its
 * pagination, and the counts of every email whatever the status asked.
 */
export function emailListPage<T extends DatedEmail>(rows: readonly T[], page: number, limit: number, status?: string, search?: string) {
  const of = (s: string) => rows.filter((r) => r.status === s);
  const byStatus = status ? of(status) : rows;
  // Search narrows the page and its pagination; the counts stay the whole community's.
  const needle = (search ?? "").trim().toLowerCase();
  const shown = needle ? byStatus.filter((r) => String((r as any).subject ?? "").toLowerCase().includes(needle)) : byStatus;
  return {
    emails: sortEmailList(shown).slice((page - 1) * limit, page * limit),
    pagination: { page, limit, total: shown.length, totalPages: Math.ceil(shown.length / limit) },
    counts: {
      sent: of("sent").length,
      scheduled: of("scheduled").length,
      draft: of("draft").length,
      failed: of("failed").length,
    } satisfies EmailStatusCounts,
  };
}
