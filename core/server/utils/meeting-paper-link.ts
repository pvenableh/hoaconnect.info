/**
 * The link in a meeting paper's email that opens it without signing in: most
 * members of a community have no HOA Connect account, and the email is theirs too.
 *
 * The address is the credential, as a pay link's is (docs/spec-pay-link.md §2.2):
 * the same signed token (core/shared/billing/pay-link-token.ts) under its own
 * version byte, so neither opens the other. It names one paper and an expiry, and
 * nothing else. It opens the PDF as posted now, and nothing more of the app:
 * `mayOpenByLink` is asked again on every click, so unpublishing the meeting or
 * narrowing it to the board closes links already sent.
 *
 * A board-only meeting never gets one: its papers stay behind sign-in.
 */
import { isTokenError, signPayToken, verifyPayToken } from "#core/shared/billing/pay-link-token";
import { appOrigin, payLinkKeysFromConfig } from "./pay-links";

export const PAPER_LINK_VERSION = 0x03;
export const PAPER_LINK_TTL_DAYS = 180;
export const PAPER_LINK_PATH = "/files/paper";

export const isBoardOnly = (audience: unknown): boolean => String(audience ?? "").replace(/\s+/g, "_").toLowerCase() === "board_members";

/** The link, or null where links are off (no PAY_LINK_SECRET) or the meeting is the board's own. */
export function paperLinkUrl(paperId: string, meeting: { target_audience?: unknown }, now = new Date()): string | null {
  const key = payLinkKeysFromConfig()[0];
  if (!key || isBoardOnly(meeting.target_audience)) return null;
  const exp = Math.floor(now.getTime() / 1000) + PAPER_LINK_TTL_DAYS * 86_400;
  return `${appOrigin()}${PAPER_LINK_PATH}/${signPayToken({ linkId: paperId, exp }, key, PAPER_LINK_VERSION)}`;
}

/** The paper a token names, whether it has run out, or null for a token we did not make. */
export function readPaperLink(token: string, now = new Date()): { paperId: string; expired: boolean } | null {
  const r = verifyPayToken(token, payLinkKeysFromConfig(), now, PAPER_LINK_VERSION);
  if (!isTokenError(r)) return { paperId: r.linkId, expired: false };
  return r.error === "expired" && r.linkId ? { paperId: r.linkId, expired: true } : null;
}

/** Posted, on a published meeting that is not the board's alone. */
export function mayOpenByLink(paper: Record<string, any> | null | undefined, meeting: Record<string, any> | null | undefined): boolean {
  return !!paper && !!meeting && paper.posted_blocks != null && (paper.status === "posted" || paper.status === "approved") && meeting.is_published === true && !isBoardOnly(meeting.target_audience);
}
