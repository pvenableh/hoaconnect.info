/**
 * The pay link a statement's block is drawn from (docs/spec-pay-link.md §8.2),
 * source `statement`. None when nothing is owed, when the home gets no link
 * (`issuePayLinks`), or when making one fails: a statement still downloads.
 */
import { issuePayLinks, type IssuedPayLink } from "#core/server/utils/pay-links";

export async function statementPayLinks(orgId: string, memberIds: string[]): Promise<Map<string, IssuedPayLink | null>> {
  if (!memberIds.length) return new Map();
  try {
    return await issuePayLinks(orgId, memberIds, "statement");
  } catch (e: any) {
    console.warn("[pay-link] no links for these statements", { orgId, message: e?.message ?? String(e) });
    return new Map();
  }
}

export async function statementPayLink(orgId: string, memberId: string, owedCents: number): Promise<IssuedPayLink | null> {
  if (!(owedCents > 0)) return null;
  return (await statementPayLinks(orgId, [memberId])).get(memberId) ?? null;
}
