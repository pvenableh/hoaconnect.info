/**
 * "Found in your records": cited passages (docs/plan-ai-access.md §3.4).
 *
 * Extractive only: each passage is a slice of the stored text with its citation
 * and date. Rows arrive already read for this community; the owning module's
 * visibility rule is applied here before anything is scored. Lexical only, so no
 * embedding call and no credits.
 *
 * Pure.
 */
import { askDate, embeddableLedgerText, ledgerCitation, scoreLedgerLexical, selectLedgerContext, type AskableEntry } from "../ai/ask";
import { visibilityFilter, filterVisible } from "../ledger/visibility";
import { descriptorFor } from "../ledger/events";
import { entriesForViewer } from "../ledger/owner-view";
import { visibleSnapshot } from "../governing/visibility";
import { searchProvisions } from "../governing/search";
import { formatCitation } from "../governing/citation";
import type { GovDocument, GovProvision } from "../governing/types";
import { featureIsOn } from "../features/feature-state";
import { anyFinanceOn } from "../finance/levels";
import { coverage, excerpt, plainText, recencyLift, searchTerms } from "./terms";
import { readsGoverning, type SearchViewer } from "./viewer";
import { mayReadEmail } from "./index";

type Row = Record<string, any>;

export type PassageKind = "provision" | "rule" | "ledger" | "document" | "announcement";

export interface Passage {
  kind: PassageKind;
  id: string;
  title: string;
  /** Verbatim from the record. */
  text: string;
  citation: string;
  date: string | null;
  /** Org-relative path. */
  to: string;
}

/** A passage with what the router and the answer cache need (§3.6). Server-side only. */
export interface ScoredPassage extends Passage {
  score: number;
  /** The collection the passage was read from. */
  collection: string;
  /** The row's last change: a cached answer citing it is stale once this moves. */
  updated: string | null;
}

const COLLECTION: Record<PassageKind, string> = {
  provision: "hoa_governing_provisions",
  rule: "hoa_governance",
  ledger: "org_audit_log",
  document: "hoa_documents",
  announcement: "hoa_emails",
};

export interface PassageSources {
  govDocuments?: Row[];
  provisions?: Row[];
  rules?: Row[];
  ledger?: Row[];
  /** Everyone's names here, to leave out of an owner's copy of the ledger. Never a passage. */
  memberNames?: Row[];
  documents?: Row[];
  announcements?: Row[];
}

/** Share of the query's words a passage must hold: both of two, two of three. */
export const PASSAGE_MIN_COVERAGE = 0.6;
export const MAX_PASSAGES = 5;
const MAX_PER_KIND = 2;

export interface PassageLimits {
  perKind: number;
  max: number;
}

/**
 * What the AI routes read (P7): a model wording an answer needs every matching
 * entry, not the two a person scans ("which documents were published?" named
 * two of three at the search page's cap).
 */
export const AI_PASSAGE_LIMITS: PassageLimits = { perKind: 5, max: 8 };

const dated = (label: string, date: string | null | undefined) => (date ? `${label} · ${askDate(date)}` : label);

export function buildPassages(
  q: string,
  sources: PassageSources,
  viewer: SearchViewer,
  org: Row | null | undefined,
  now = new Date(),
): Passage[] {
  return scorePassages(q, sources, viewer, org, now).map(
    ({ score: _score, collection: _collection, updated: _updated, ...p }) => p,
  );
}

/**
 * The passages with their scores, best first: coverage of the question's words
 * ×10, the heading's coverage ×3, a weight per kind, and a recency lift. A typed
 * citation scores 100.
 */
export function scorePassages(
  q: string,
  sources: PassageSources,
  viewer: SearchViewer,
  org: Row | null | undefined,
  now = new Date(),
  limits: PassageLimits = { perKind: MAX_PER_KIND, max: MAX_PASSAGES },
): ScoredPassage[] {
  if (!viewer.active && !viewer.admin) return [];
  const terms = searchTerms(q);
  if (!terms.length) return [];
  const found: Array<Passage & { score: number; updated: string | null }> = [];
  const changed = (r: Row, fallback: string | null) => r.date_updated ?? r.date_created ?? fallback;

  const add = (p: Passage, heading: string, body: string, weight: number, updated: string | null) => {
    const cov = coverage(`${heading} ${body}`, terms);
    if (cov < PASSAGE_MIN_COVERAGE) return;
    found.push({ ...p, updated, score: cov * 10 + coverage(heading, terms) * 3 + weight + recencyLift(p.date, now) });
  };

  if (featureIsOn(org, "governing") && readsGoverning(viewer) && sources.govDocuments && sources.provisions) {
    // What a member may read, for everyone: a draft is not quoted as the rule.
    const snapshot = visibleSnapshot(
      { documents: sources.govDocuments as GovDocument[], provisions: sources.provisions as GovProvision[], links: [], flags: [], sources: [], pages: [] },
      false,
    );
    const documents = new Map(snapshot.documents.map((d) => [d.id, d]));
    // A typed citation ("By-Law 3.5") is its own match, whatever its words.
    const cited = new Set(
      searchProvisions(snapshot, q).filter((h) => h.matched === "citation").map((h) => h.provision.id),
    );
    for (const p of snapshot.provisions) {
      const d = documents.get(p.document)!;
      const heading = `${p.heading ?? ""} ${p.citation ?? ""}`;
      const passage: Passage = {
        kind: "provision",
        id: p.id,
        title: p.heading || d.title || "Document",
        text: excerpt(p.text, terms),
        citation: formatCitation(p, d),
        date: (d as Row).recorded_on ?? null,
        to: `/governing/provisions/${encodeURIComponent(p.id)}`,
      };
      const updated = changed(p as Row, null);
      if (cited.has(p.id)) found.push({ ...passage, updated, score: 100 });
      else add(passage, heading, p.text ?? "", 1.5, updated);
    }
  }

  if (featureIsOn(org, "rules")) {
    for (const r of sources.rules ?? []) {
      if (r.status !== "published") continue;
      const heading = [r.section_number, r.title].filter(Boolean).join(" ");
      const date = r.effective_date ?? r.date_updated ?? r.date_created ?? null;
      add(
        {
          kind: "rule",
          id: String(r.id),
          title: r.title || "Rule",
          text: excerpt(r.content || r.summary, terms),
          citation: dated(r.section_number ? `Rules §${r.section_number}` : "Rules", date),
          date,
          to: "/rules",
        },
        heading,
        plainText(`${r.summary ?? ""} ${r.content ?? ""}`),
        1.5,
        changed(r, date),
      );
    }
  }

  // As /api/org/ledger: with every money surface off, residents see no ledger;
  // admins and board seats keep the permanent record.
  const ledgerShown = viewer.ledger.isAdmin || viewer.ledger.isBoard || anyFinanceOn((org as any)?.modules);
  if (ledgerShown && visibilityFilter(viewer.ledger)) {
    // Before scoring, so a search for an owner who was paid finds nothing to say.
    const entries = entriesForViewer(filterVisible((sources.ledger ?? []) as Array<AskableEntry & { visibility?: unknown }>, viewer.ledger), viewer.ledger, sources.memberNames);
    const question = terms.join(" ");
    const scored = entries.map((entry) => {
      const text = embeddableLedgerText(entry);
      // Both must reach: the Ask scorer gives half credit for a shared four letters.
      const held = coverage(text, terms);
      return { entry, score: held >= PASSAGE_MIN_COVERAGE ? Math.max(held, scoreLedgerLexical(text, question)) : 0 };
    });
    // No recency floor: a passage is shown only for what it says.
    const picked = selectLedgerContext(scored, { topK: limits.perKind, minScore: PASSAGE_MIN_COVERAGE, recencyFloor: 0 });
    for (const e of picked) {
      found.push({
        kind: "ledger",
        id: e.id,
        title: descriptorFor(e.event_type).label,
        text: excerpt(e.summary, terms),
        citation: ledgerCitation(e),
        date: e.occurred_at,
        to: `/ledger#entry-${e.id}`,
        // Ledger entries are append-only: the entry is its own version.
        updated: e.occurred_at,
        score: (scored.find((s) => s.entry.id === e.id)?.score ?? 0) * 10 + 0.5 + recencyLift(e.occurred_at, now),
      });
    }
  }

  if (featureIsOn(org, "documents")) {
    for (const d of sources.documents ?? []) {
      if (d.status !== "published") continue;
      add(
        {
          kind: "document",
          id: String(d.id),
          title: d.title || "Document",
          text: d.title || "Document",
          citation: dated("Documents", d.date_published),
          date: d.date_published ?? null,
          to: `/documents/${encodeURIComponent(String(d.id))}`,
        },
        d.title ?? "",
        "",
        0.25,
        changed(d, d.date_published ?? null),
      );
    }
  }

  if (featureIsOn(org, "email")) {
    for (const a of sources.announcements ?? []) {
      if (!mayReadEmail(a, viewer)) continue;
      add(
        {
          kind: "announcement",
          id: String(a.id),
          title: a.subject || "Announcement",
          text: excerpt(a.content || a.subject, terms),
          citation: dated("Announcement", a.sent_at),
          date: a.sent_at ?? null,
          to: `/announcements/email/${encodeURIComponent(String(a.web_slug || a.id))}`,
        },
        a.subject ?? "",
        plainText(a.content),
        0.5,
        changed(a, a.sent_at ?? null),
      );
    }
  }

  const perKind = new Map<PassageKind, number>();
  return found
    .sort((a, b) => b.score - a.score)
    .filter((p) => {
      const n = perKind.get(p.kind) ?? 0;
      perKind.set(p.kind, n + 1);
      return n < limits.perKind;
    })
    .slice(0, limits.max)
    .map((p) => ({ ...p, collection: COLLECTION[p.kind] }));
}
