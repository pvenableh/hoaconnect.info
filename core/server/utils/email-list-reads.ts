/**
 * The read behind GET /api/email/list.
 *
 * Every email the filter names, in one request: the route orders them by when
 * each went out or is due (core/shared/email/list-order.ts), which Directus
 * cannot sort on, then cuts the page and counts them from the same rows.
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

/** The community's emails (optionally of one status) as the route filtered them. */
export function emailListFilter(orgId: string, status?: string): Record<string, any> {
  const filter: Record<string, any> = { organization: { _eq: orgId } };
  if (status) filter.status = { _eq: status };
  return filter;
}

/** `-date_created` only settles ties; the order shown is `emailListPage`'s. */
export function emailListQuery(filter: Record<string, any>) {
  return { filter, fields: [...EMAIL_LIST_FIELDS], sort: ["-date_created"], limit: -1 };
}

/** One page of the emails in list order, and the pagination for it. */
export function emailListPage<T extends DatedEmail>(rows: readonly T[], page: number, limit: number) {
  return {
    emails: sortEmailList(rows).slice((page - 1) * limit, page * limit),
    pagination: { page, limit, total: rows.length, totalPages: Math.ceil(rows.length / limit) },
  };
}
