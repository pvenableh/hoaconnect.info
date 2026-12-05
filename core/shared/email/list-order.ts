/**
 * The order of the Communications list, and the date each row shows.
 *
 * Not `date_created`: an imported email's is the day of the import, and a
 * scheduled one's is the day it was written. Directus cannot sort on "this
 * date, else that one", so the list route sorts what it read.
 */
export interface DatedEmail {
  status?: string | null;
  date_created?: string | null;
  sent_at?: string | null;
  scheduled_at?: string | null;
}

/**
 * When the email goes out (scheduled) or went out; a draft, and anything never
 * stamped, when it was written.
 */
export function emailListDate(email: DatedEmail): string | null {
  const when =
    email.status === "scheduled" ? email.scheduled_at : email.status === "draft" ? null : email.sent_at;
  return when || email.date_created || null;
}

/** Newest first, so what is scheduled ahead leads; undated last, ties kept in the order read. */
export function sortEmailList<T extends DatedEmail>(emails: readonly T[]): T[] {
  const at = (e: T) => Date.parse(emailListDate(e) ?? "") || 0;
  return [...emails].sort((a, b) => at(b) - at(a));
}
