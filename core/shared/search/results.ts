/**
 * Quick answers and scored passages from guided search's reads, keyed as
 * core/server/utils/search-reads.ts names them (`org`, `f_*`, `p_*`). Shared by
 * runGuidedSearch and the recorded question set, so the suite routes exactly
 * what the server routes.
 *
 * Pure.
 */
import { mayReadEmail } from "./index";
import { matchIntents, resolveAnswers, type Answer, type FactKey, type SearchFacts } from "./intents";
import { scorePassages, type PassageLimits, type ScoredPassage } from "./passages";
import type { SearchViewer } from "./viewer";

type Row = Record<string, any>;

export function searchResults(
  q: string,
  read: Record<string, Row[] | undefined>,
  viewer: SearchViewer,
  now: Date,
  limits?: PassageLimits,
): { org: Row | null; answers: Answer[]; passages: ScoredPassage[] } {
  const org = read.org?.[0] ? { ...read.org[0] } : null;
  const facts: SearchFacts = { org };
  for (const intent of matchIntents(q)) {
    for (const key of intent.reads) if (read[`f_${key}`]) facts[key as FactKey] = read[`f_${key}`];
  }
  if (facts.announcements) facts.announcements = facts.announcements.filter((a) => mayReadEmail(a, viewer));
  if (org && read.f_lead?.length) org.quickbooks_lead = true;

  const answers = resolveAnswers(q, facts, viewer, now);
  const passages = scorePassages(
    q,
    {
      govDocuments: read.p_gov_documents,
      provisions: read.p_provisions,
      rules: read.p_rules,
      ledger: [...(read.p_ledger_owners ?? []), ...(read.p_ledger_board ?? [])],
      memberNames: read.p_member_names,
      documents: read.p_documents,
      announcements: read.p_emails,
    },
    viewer,
    org,
    now,
    limits,
  );
  return { org, answers, passages };
}
