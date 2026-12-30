/**
 * Did a failed press of Send maybe send anyway?
 *
 * A refusal (4xx) wrote nothing, so Send can be pressed again. No answer at all
 * (connection lost), or a 5xx, can come after the send was recorded, and the
 * cron then carries it on: pressing again would email everyone twice. The
 * exception is a 5xx whose own message says nothing went out.
 */
export function mayHaveSent(err: any): boolean {
  const status = Number(err?.statusCode ?? err?.status ?? err?.response?.status);
  if (status >= 400 && status < 500) return status === 408;
  return !/nothing (was sent|went out)/i.test(String(err?.data?.message ?? ""));
}
