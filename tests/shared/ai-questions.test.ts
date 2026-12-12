/**
 * The recorded question set (docs/plan-ai-access.md §3.6, P7): every question
 * runs through the same pure pieces the server runs (guided search's results,
 * the router, the answer cache's validity rule) against the demo community as
 * recorded in tests/fixtures/ai-demo-records.json.
 *
 * It pins the routing thresholds beside ASK_MIN_SCORE. If a change moves a row
 * off its route, fix the change or argue the row, not the threshold.
 */
import { describe, expect, it } from "vitest";
import questions from "../fixtures/ai-questions.json";
import records from "../fixtures/ai-demo-records.json";
import { searchResults } from "#core/shared/search/results";
import { AI_PASSAGE_LIMITS } from "#core/shared/search/passages";
import { readsGoverning, searchViewerFrom, type SearchViewer } from "#core/shared/search/viewer";
import { visibleTiersFor } from "#core/shared/ledger/visibility";
import { cacheEntryValid, normalizeQuestion, recordsAnswer, routeQuestion, tiersKey, type AiRoute } from "#core/shared/ai/route";
import type { Actor } from "#core/shared/permissions";

type Row = Record<string, any>;
interface Question {
  role: "owner" | "treasurer" | "secretary" | "manager" | "admin";
  surface: "ask" | "assistant";
  q: string;
  route: AiRoute;
  contains: string | null;
}

const MANAGER_GRANTS = { inquiries: true, violations: true, directory: true, documents: true, communications: true, feedback: true, projects: true, responsibilities: true };

/** The demo seats: Owen; Bea as treasurer and as secretary (no treasurer login exists); Max; the demo admin. */
const SEATS: Record<Question["role"], { persona: string | null; actors: Actor[]; residency: "owner" | "none"; grants?: Record<string, boolean> }> = {
  owner: { persona: "owner", actors: ["member"], residency: "owner" },
  treasurer: { persona: "board", actors: ["member", "board_treasurer"], residency: "owner" },
  secretary: { persona: "board", actors: ["member", "board_secretary"], residency: "owner" },
  manager: { persona: "manager", actors: ["member", "property_manager"], residency: "none", grants: MANAGER_GRANTS },
  admin: { persona: null, actors: ["admin", "member"], residency: "none" },
};

const now = new Date(records.recorded);
const personas = records.personas as Record<string, { userId: string; read: Record<string, Row[]> }>;

function seat(role: Question["role"]): { viewer: SearchViewer; read: Record<string, Row[]> } {
  const s = SEATS[role];
  const own = s.persona ? personas[s.persona]! : { userId: "demo-admin", read: {} as Record<string, Row[]> };
  const read = { ...(records.read as Record<string, Row[]>), ...own.read };
  const viewer = searchViewerFrom({
    userId: own.userId,
    actors: s.actors,
    residency: s.residency,
    grants: s.grants ?? null,
    sentToMe: (own.read.delivered ?? []).map((r) => String(r.email?.id ?? r.email)),
  });
  return { viewer, read };
}

const tiersOf = (viewer: SearchViewer) =>
  tiersKey({
    ledgerTiers: visibleTiersFor(viewer.ledger),
    governing: readsGoverning(viewer),
    staff: viewer.admin || viewer.ledger.isBoard || viewer.ledger.isManager,
  });

interface Ran {
  row: Question;
  route: AiRoute;
  why: string;
  /** What the person sees (answer, cached) or what the model is given (compose). */
  text: string;
}

/** Runs the set in order, as one server would: a compose answer is stored and served again while valid. */
function runSet(rows: readonly Question[]): Ran[] {
  const cache = new Map<string, { sources: unknown; text: string }>();
  return rows.map((row) => {
    const { viewer, read } = seat(row.role);
    const found = searchResults(row.q, read, viewer, now, AI_PASSAGE_LIMITS);
    const key = `${row.surface}|${tiersOf(viewer)}|${normalizeQuestion(row.q)}`;
    const current = found.passages.map((p) => ({ collection: p.collection, id: p.id, updated: p.updated }));
    const stored = cache.get(key);
    const cacheHit = !!stored && cacheEntryValid(stored.sources, current);
    const decision = routeQuestion({ question: row.q, answers: found.answers, passages: found.passages, cacheHit });

    const context = [
      ...found.answers.map((a) => `${a.title}: ${a.text}`),
      ...found.passages.map((p) => `${p.title} — ${p.text} (${p.citation})`),
    ].join("\n");
    let text = "";
    if (decision.route === "answer") {
      const out = recordsAnswer(decision.why, found.answers, found.passages);
      text = [out.text, ...out.citations.map((c) => `${c.title} ${c.label}`)].join("\n");
    } else if (decision.route === "cached") {
      text = stored!.text;
    } else if (decision.route === "compose") {
      text = context;
      // Only a passages-only answer is stored: a fact card is personal and live.
      if (!found.answers.length && current.length) cache.set(key, { sources: current, text });
    }
    if (process.env.AI_ROUTES_DEBUG) {
      const scores = found.passages.map((p) => `${p.kind}:${p.score.toFixed(1)} ${p.title.slice(0, 40)}`).join(" | ");
      console.log(`${row.route === decision.route ? "  " : "✗ "}${row.role} "${row.q}" → ${decision.route}/${decision.why} answers=${found.answers.length} ${scores}`);
    }
    return { row, route: decision.route, why: decision.why, text };
  });
}

const rows = questions.questions as Question[];
const ran = runSet(rows);

describe("the recorded question set", () => {
  it("has about sixty real-shaped questions across every seat", () => {
    expect(rows.length).toBeGreaterThanOrEqual(55);
    for (const role of Object.keys(SEATS)) expect(rows.filter((r) => r.role === role).length, role).toBeGreaterThanOrEqual(8);
  });

  it.each(ran.map((r, i) => [i + 1, r.row.role, r.row.q, r] as const))("#%i %s: %s", (_i, _role, _q, r) => {
    expect(`${r.route} (${r.why})`).toMatch(new RegExp(`^${r.row.route} `));
    if (r.row.contains) expect(r.text).toContain(r.row.contains);
  });

  it("answers at least half of it from the records, with no model call", () => {
    const free = ran.filter((r) => r.route === "answer" || r.route === "cached").length;
    expect(free / ran.length).toBeGreaterThanOrEqual(0.5);
  });

  it("never answers an owner with a board-only ledger entry", () => {
    for (const r of ran.filter((x) => x.row.role === "owner")) {
      expect(r.text).not.toMatch(/Billing run for|changed a \$/);
    }
  });
});
