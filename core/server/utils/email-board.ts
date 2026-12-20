/**
 * The one board loader for every email path (send, queue job, test send,
 * composer preview, View in Browser). Reads the org's terms and hands them to
 * the pure `selectBoardAsOf`.
 */
import * as sdk from "@directus/sdk";
import { selectBoardAsOf, type BoardTerm, type EmailBoardMember } from "#core/shared/email/board";

type DirectusLike = { request: (r: any) => Promise<any> };

/** The date the board is read for: sent date, else scheduled date, else now. */
export function emailBoardDate(email: { sent_at?: string | null; scheduled_at?: string | null } | null | undefined): string {
  return (email?.sent_at || email?.scheduled_at || new Date().toISOString()).slice(0, 10);
}

/** The terms read behind a board, for a caller folding it into its own batched read; hand the rows to `boardFromRows`. */
export function boardSpec(orgId: string) {
  return {
    collection: "hoa_board_members",
    filter: {
      hoa_member: { organization: { _eq: orgId } },
      status: { _in: ["published", "archived"] },
    },
    fields: ["id", "status", "sort", "title", "icon", "term_start", "term_end", "hoa_member.id", "hoa_member.first_name", "hoa_member.last_name"],
    sort: ["sort"],
    limit: -1,
  };
}

/** The board in office on `asOf`, from `boardSpec` rows. */
export function boardFromRows(rows: readonly any[] | null | undefined, asOf: string | Date = new Date()): EmailBoardMember[] {
  const terms: BoardTerm[] = (rows || [])
    .filter((r) => r.hoa_member)
    .map((r) => ({
      id: String(r.id),
      status: r.status,
      sort: r.sort,
      title: r.title,
      icon: r.icon,
      term_start: r.term_start,
      term_end: r.term_end,
      personId: r.hoa_member.id ? String(r.hoa_member.id) : null,
      name: `${r.hoa_member.first_name || ""} ${r.hoa_member.last_name || ""}`.trim(),
    }));
  return selectBoardAsOf(terms, asOf);
}

export async function loadEmailBoard(
  client: DirectusLike,
  orgId: string,
  asOf: string | Date = new Date()
): Promise<EmailBoardMember[]> {
  const { collection, ...query } = boardSpec(orgId);
  return boardFromRows((await client.request((sdk.readItems as any)(collection, query))) as any[], asOf);
}
