/**
 * Input tokens for the recorded question set, before and after "algorithm
 * first" (docs/plan-ai-access.md P7), through the assistant (chat) and Ask.
 *
 *   pnpm measure:ai-tokens
 *
 * Counts only: every prompt goes to the provider's token counter
 * (messages.countTokens), which buys no completion and spends no credits. No
 * embedding call is made: document retrieval (Voyage) is left out of both
 * sides, and Ask's ledger retrieval uses its lexical path on both sides.
 *
 * The questions and the demo community's rows come from the recorded set
 * (tests/fixtures/ai-questions.json, ai-demo-records.json), routed by the same
 * pure pieces the server runs. The community profile and brand block are read
 * live from Directus (read-only), since both prompts carry them.
 *
 *   before  chat: chat prompt (actions on) + the old org block (profile, brand,
 *                 six recent emails, documents, rules, meetings) + every action
 *                 tool + the question, fast tier.
 *           Ask:  the Ask prompt + the lexical ledger block, standard tier; a
 *                 question the ledger cannot answer is refused with no call (0).
 *   after   answer / cached: 0. compose: fast tier, profile + found records only.
 *           reason: today's turn with the profile and the found records; tools
 *           only for an action; Ask as before when the lexical match is weak.
 */
import Anthropic from "@anthropic-ai/sdk";
import { createDirectus, rest, staticToken } from "@directus/sdk";
import questionsFile from "../tests/fixtures/ai-questions.json" with { type: "json" };
import records from "../tests/fixtures/ai-demo-records.json" with { type: "json" };
import { MODEL_TIERS } from "../core/shared/ai/credits";
import {
  ASK_MIN_SCORE,
  ROUTE_LEXICAL_FLOOR,
  buildAskSystemPrompt,
  buildLedgerBlock,
  embeddableLedgerText,
  relevantCount,
  scoreLedgerLexical,
  selectLedgerContext,
  type AskableEntry,
} from "../core/shared/ai/ask";
import { cacheEntryValid, normalizeQuestion, routeQuestion, toolsForTurn, type AiRoute } from "../core/shared/ai/route";
import { filterVisible, visibleTiersFor } from "../core/shared/ledger/visibility";
import { AI_PASSAGE_LIMITS } from "../core/shared/search/passages";
import { searchResults } from "../core/shared/search/results";
import { readsGoverning, searchViewerFrom, type SearchViewer } from "../core/shared/search/viewer";
import type { Actor } from "../core/shared/permissions";

type Row = Record<string, any>;
interface Question {
  role: "owner" | "treasurer" | "secretary" | "manager" | "admin";
  surface: "ask" | "assistant";
  q: string;
  route: AiRoute;
}

const { DIRECTUS_URL, DIRECTUS_STATIC_TOKEN, ANTHROPIC_API_KEY } = process.env;
if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN || !ANTHROPIC_API_KEY) {
  console.error("Missing DIRECTUS_URL, DIRECTUS_STATIC_TOKEN or ANTHROPIC_API_KEY.");
  process.exit(1);
}
// The server utils read Directus through this Nuxt auto-import.
const directus = createDirectus(DIRECTUS_URL).with(staticToken(DIRECTUS_STATIC_TOKEN)).with(rest());
(globalThis as any).getTypedDirectus = () => directus;

const { gatherOrgContext } = await import("../core/server/utils/ai-context");
const { chatSystemPrompt } = await import("../core/server/utils/anthropic");
const { getActionTools } = await import("../core/server/utils/llm/tools");
const { buildSystemBlocks } = await import("../core/server/utils/llm/build");
const { recordsBlock } = await import("../core/server/utils/ai-routing");

const anthropic = new Anthropic({ apiKey: ANTHROPIC_API_KEY });
const read = records.read as Record<string, Row[]>;
const org = read.org![0]!;
const now = new Date(records.recorded);

// ── Seats (as tests/shared/ai-questions.test.ts seats them) ──────────────────
const MANAGER_GRANTS = { inquiries: true, violations: true, directory: true, documents: true, communications: true, feedback: true, projects: true, responsibilities: true };
const SEATS: Record<Question["role"], { persona: string | null; actors: Actor[]; residency: "owner" | "none"; grants?: Record<string, boolean>; label: string }> = {
  owner: { persona: "owner", actors: ["member"], residency: "owner", label: "a member" },
  treasurer: { persona: "board", actors: ["member", "board_treasurer"], residency: "owner", label: "a board member" },
  secretary: { persona: "board", actors: ["member", "board_secretary"], residency: "owner", label: "a board member" },
  manager: { persona: "manager", actors: ["member", "property_manager"], residency: "none", grants: MANAGER_GRANTS, label: "a property manager" },
  admin: { persona: null, actors: ["admin", "member"], residency: "none", label: "an administrator" },
};
const personas = records.personas as Record<string, { userId: string; read: Record<string, Row[]> }>;
function seat(role: Question["role"]): { viewer: SearchViewer; read: Record<string, Row[]> } {
  const s = SEATS[role];
  const own = s.persona ? personas[s.persona]! : { userId: "demo-admin", read: {} as Record<string, Row[]> };
  return {
    read: { ...read, ...own.read },
    viewer: searchViewerFrom({ userId: own.userId, actors: s.actors, residency: s.residency, grants: s.grants ?? null }),
  };
}

// ── The old org block: the profile plus the four recent-content lists ─────────
const clip = (s: unknown, max: number) => {
  const t = String(s ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};
async function legacyOrgContext(profile: string): Promise<string> {
  const { readItems } = await import("@directus/sdk");
  const scoped = { organization: { _eq: org.id } };
  const lines: string[] = [];
  const emails = (await directus.request(readItems("hoa_emails" as any, { filter: { ...scoped, status: { _eq: "sent" } }, fields: ["subject", "sent_at"], sort: ["-sent_at"], limit: 6 } as any))) as Row[];
  if (emails.length) lines.push("", "Recent communications:", ...emails.map((e) => `- ${clip(e.subject, 100)}${e.sent_at ? ` (${String(e.sent_at).slice(0, 10)})` : ""}`));
  const docs = ((await directus.request(readItems("hoa_documents" as any, { filter: { ...scoped, status: { _eq: "published" } }, fields: ["title"], sort: ["-date_published"], limit: 6 } as any))) as Row[]).filter((d) => d.title);
  if (docs.length) lines.push("", "Documents on file:", ...docs.map((d) => `- ${clip(d.title, 100)}`));
  const rules = (await directus.request(readItems("hoa_governance" as any, { filter: { ...scoped, status: { _eq: "published" } }, fields: ["title", "section_number", "summary"], sort: ["section_number", "sort", "title"], limit: 6 } as any))) as Row[];
  if (rules.length) {
    lines.push("", "Governing rules (titles only — full text via document search):");
    for (const r of rules) lines.push(`- ${r.section_number ? `${r.section_number} ` : ""}${clip(r.title, 80)}${r.summary ? ` — ${clip(r.summary, 100)}` : ""}`);
  }
  const meetings = (await directus.request(readItems("hoa_meetings" as any, { filter: { ...scoped, is_published: { _eq: true } }, fields: ["title", "status", "meeting_date"], sort: ["-meeting_date"], limit: 6 } as any))) as Row[];
  if (meetings.length) lines.push("", "Recent & upcoming meetings:", ...meetings.map((m) => `- ${clip(m.title, 80)}${m.meeting_date ? ` (${String(m.meeting_date).slice(0, 10)})` : ""}${m.status ? ` [${m.status}]` : ""}`));
  // The old block had these lists between the profile lines and the brand block.
  const [head, ...rest] = profile.split("\n\n");
  return [head, lines.join("\n").trim(), ...rest].filter(Boolean).join("\n\n");
}

// ── Counting ─────────────────────────────────────────────────────────────────
async function count(model: string, system: { text: string; cache?: boolean }[], question: string, tools: any[]): Promise<number> {
  const res = await anthropic.messages.countTokens({
    model,
    system: buildSystemBlocks(system) as any,
    messages: [{ role: "user", content: question }],
    ...(tools.length ? { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema })) } : {}),
  });
  return res.input_tokens;
}

/** Ask's ledger block on the lexical path, and whether the ledger can answer at all. */
function lexicalLedger(viewer: SearchViewer, question: string) {
  const ledger = filterVisible([...(read.p_ledger_owners ?? []), ...(read.p_ledger_board ?? [])] as any[], viewer.ledger) as AskableEntry[];
  const scored = ledger.map((entry) => ({ entry, score: scoreLedgerLexical(embeddableLedgerText(entry), question) }));
  return { block: buildLedgerBlock(selectLedgerContext(scored)), relevant: relevantCount(scored, ASK_MIN_SCORE) };
}

async function main() {
  const profile = await gatherOrgContext(org.id);
  const legacy = await legacyOrgContext(profile);
  const tools = getActionTools();
  const fast = MODEL_TIERS.fast;
  const standard = MODEL_TIERS.standard;
  const rows = (questionsFile as { questions: Question[] }).questions;
  const cache = new Map<string, unknown>();

  type Line = { surface: string; q: string; route: AiRoute; before: number; after: number };
  const lines: Line[] = [];
  for (const row of rows) {
    const { viewer, read: seatRead } = seat(row.role);
    const found = searchResults(row.q, seatRead, viewer, now, AI_PASSAGE_LIMITS);
    const tiers = [...visibleTiersFor(viewer.ledger), readsGoverning(viewer) ? "gov" : ""].join(",");
    const key = `${row.surface}|${tiers}|${normalizeQuestion(row.q)}`;
    const current = found.passages.map((p) => ({ collection: p.collection, id: p.id, updated: p.updated }));
    const cacheHit = cache.has(key) && cacheEntryValid(cache.get(key), current);
    const { route } = routeQuestion({ question: row.q, answers: found.answers, passages: found.passages, cacheHit });
    const block = recordsBlock(found.answers, found.passages);
    const lexicalTop = found.passages.reduce((m, p) => Math.max(m, p.score), 0);
    let before = 0;
    let after = 0;

    if (row.surface === "assistant") {
      const label = SEATS[row.role].label;
      before = await count(fast, [{ text: chatSystemPrompt({ orgName: org.name, actorLabel: label, canPropose: true }) }, { text: legacy, cache: true }], row.q, tools);
      if (route === "compose" || route === "reason") {
        const toolsOn = toolsForTurn(row.q, []);
        const system = [{ text: chatSystemPrompt({ orgName: org.name, actorLabel: label, canPropose: toolsOn }) }, { text: profile, cache: true }];
        if (block) system.push({ text: block });
        after = await count(fast, system, row.q, toolsOn ? tools : []);
      }
    } else {
      const old = lexicalLedger(viewer, row.q);
      if (old.relevant > 0 && old.block) before = await count(standard, [{ text: buildAskSystemPrompt({ organizationName: org.name, blocks: [old.block] }) }], row.q, []);
      if (route === "compose") {
        after = await count(fast, [{ text: buildAskSystemPrompt({ organizationName: org.name, blocks: [block!] }) }], row.q, []);
      } else if (route === "reason") {
        if (lexicalTop >= ROUTE_LEXICAL_FLOOR && block) after = await count(standard, [{ text: buildAskSystemPrompt({ organizationName: org.name, blocks: [block] }) }], row.q, []);
        else if (old.relevant > 0 && old.block) after = before;
      }
    }
    if (route === "compose" && !found.answers.length && current.length) cache.set(key, current);
    lines.push({ surface: row.surface, q: row.q, route, before, after });
    console.log(`${row.surface.padEnd(9)} ${route.padEnd(7)} ${String(before).padStart(6)} → ${String(after).padStart(6)}  ${row.q}`);
  }

  const sum = (xs: Line[], k: "before" | "after") => xs.reduce((n, l) => n + l[k], 0);
  const pct = (a: number, b: number) => (b ? `${Math.round((1 - a / b) * 100)}%` : "n/a");
  const free = lines.filter((l) => l.route === "answer" || l.route === "cached");
  const rest = lines.filter((l) => l.route === "compose" || l.route === "reason");
  console.log("\nRoutes:", Object.fromEntries(["answer", "cached", "compose", "reason"].map((r) => [r, lines.filter((l) => l.route === r).length])));
  console.log(`Answered from the records: ${free.length} of ${lines.length} (${Math.round((free.length / lines.length) * 100)}%)`);
  for (const surface of ["assistant", "ask"]) {
    const s = lines.filter((l) => l.surface === surface);
    console.log(`${surface}: ${sum(s, "before")} → ${sum(s, "after")} input tokens (${pct(sum(s, "after"), sum(s, "before"))} fewer)`);
  }
  console.log(`The rest (compose + reason, ${rest.length}): ${sum(rest, "before")} → ${sum(rest, "after")} (${pct(sum(rest, "after"), sum(rest, "before"))} fewer)`);
  console.log(`Whole set: ${sum(lines, "before")} → ${sum(lines, "after")} (${pct(sum(lines, "after"), sum(lines, "before"))} fewer)`);
}

main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
