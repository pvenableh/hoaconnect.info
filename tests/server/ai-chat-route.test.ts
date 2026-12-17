/**
 * POST /api/ai/chat — the assistant panel's streaming turn.
 *
 * What can go wrong here costs money or crosses tenants, so that's what these
 * tests pin: who may chat in which community, refusing at a zero balance before
 * a token is bought, never resuming another community's conversation, metering
 * the summed usage of both tool rounds, and the "what the AI can see" switches
 * actually keeping a source out of the prompt. Tool calls must go through
 * proposeAction (the trust dial lives there), never run directly.
 *
 * The model, proposeAction and the context builders are stubbed; the handler
 * and its SSE framing are real.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { MODEL_TIERS } from "#core/shared/ai/credits";

vi.mock("@directus/sdk", () => ({
  readItem: (collection: string, id: string, query?: unknown) => ({ op: "readOne", collection, id, query }),
  readItems: (collection: string, query?: unknown) => ({ op: "read", collection, query }),
  readUser: (id: string, query?: unknown) => ({ op: "readUser", collection: "directus_users", id, query }),
  createItem: (collection: string, payload: unknown) => ({ op: "create", collection, payload }),
  updateItem: (collection: string, id: string, payload: unknown) => ({ op: "updateOne", collection, id, payload }),
}));

// ── The model ────────────────────────────────────────────────────────────────
type Turn = {
  text?: string;
  toolUses?: Array<{ id: string; name: string; input: Record<string, any> }>;
  usage?: Record<string, number>;
  fail?: string;
};
let turns: Turn[];
let llmCalls: any[];

vi.mock("#core/server/utils/llm/provider", () => ({
  getLlmProvider: () => ({
    stream(params: any) {
      llmCalls.push(params);
      const turn = turns.shift() ?? { text: "" };
      const content: any[] = [];
      if (turn.text) content.push({ type: "text", text: turn.text });
      for (const tu of turn.toolUses ?? []) content.push({ type: "tool_use", ...tu });
      return {
        async *[Symbol.asyncIterator]() {
          if (turn.fail) throw new Error(turn.fail);
          // Two deltas, so the client sees the text arrive in pieces.
          const text = turn.text ?? "";
          const half = Math.ceil(text.length / 2);
          for (const piece of [text.slice(0, half), text.slice(half)].filter(Boolean)) {
            yield { type: "content_block_delta", delta: { type: "text_delta", text: piece } };
          }
        },
        async finalMessage() {
          return {
            content,
            stop_reason: turn.toolUses?.length ? "tool_use" : "end_turn",
            usage: turn.usage ?? {
              input_tokens: 100,
              output_tokens: 50,
              cache_read_input_tokens: 0,
              cache_creation_input_tokens: 0,
            },
          };
        },
      };
    },
  }),
}));

const TOOLS = [{ name: "create_task" }];
const MEMORY_TOOLS = [{ name: "remember" }, { name: "forget" }];
vi.mock("#core/server/utils/llm/tools", () => ({
  getActionTools: () => TOOLS,
  getMemoryTools: () => MEMORY_TOOLS,
  isMemoryTool: (n: string) => n === "remember" || n === "forget",
}));

let proposals: any[];
vi.mock("#core/server/utils/ai-actions", () => ({
  proposeAction: async (name: string, input: any, ctx: any) => {
    proposals.push({ name, input, ctx });
    return { success: true, actionId: "act-1", status: "pending", summary: `Proposed ${name}` };
  },
}));

let autonomyReads: string[];
vi.mock("#core/server/utils/ai-autonomy", () => ({
  getOrgAutonomyTier: async (orgId: string) => {
    autonomyReads.push(orgId);
    return 2;
  },
}));

// ── Guided search (its own tests: ai-questions, search) ───────────────────────
// What the router sees, set per test. Extra reads (the conversation check and
// its history) are served from `rows` like any other read, in one request.
let searchFound: { answers: any[]; passages: any[] };
let searchCalls: any[];
let viewerActors: string[];
vi.mock("#core/server/utils/guided-search", async () => {
  const { searchViewerFrom } = await import("#core/shared/search/viewer");
  return {
    runGuidedSearch: async (_e: any, orgId: string, userId: string, q: string, opts: any) => {
      searchCalls.push({ orgId, userId, q, opts });
      const directus = (globalThis as any).getTypedDirectus();
      const extra: Record<string, any[]> = {};
      for (const [key, spec] of Object.entries<any>(opts?.extra ?? {})) {
        const { collection, ...query } = spec;
        extra[key] = await directus.request({ op: "read", collection, query, batched: true });
      }
      return {
        q,
        viewer: searchViewerFrom({ userId, actors: viewerActors as any }),
        actors: viewerActors,
        org: null,
        answers: searchFound.answers,
        passages: searchFound.passages,
        groups: [],
        extra,
      };
    },
  };
});

const FACT = { intent: "next_meeting", title: "December board meeting", text: "Thu, Dec 24, 2026, 1:00 PM · Lobby lounge.", to: "/meetings", date: "2026-12-24T18:00:00Z" };
const passage = (id: string, score: number) => ({
  kind: "ledger",
  id,
  title: "Expense recorded",
  text: `Entry ${id} text.`,
  citation: `Ledger · ${id}`,
  date: "2026-12-01T00:00:00Z",
  to: `/ledger#entry-${id}`,
  score,
  collection: "org_audit_log",
  updated: "2026-12-01T00:00:00Z",
});

// ── The world ────────────────────────────────────────────────────────────────
const HOME = "org-home";
const OTHER = "org-other";
const ME = "user-me";

type Op = { op: string; collection: string; [k: string]: any };
let ops: Op[];
let rows: Record<string, any[]>;
let composeOrgs: string[];
let balance: number;
let charges: any[];
let seq: number;
let ragConfigured: boolean;
let ragResult: { block: string } | null | Error;
let ragCalls: any[];
let dossierCalls: any[];
let orgContextCalls: string[];
let freeTurns: any[];

type Sse = { pushes: any[]; closed: Promise<void> };
let sse: Sse;

// A nested filter on a relation is matched against the related row.
const RELATIONS: Record<string, string> = { conversation: "ai_conversations" };
function matches(row: any, filter: any): boolean {
  if (!filter) return true;
  return Object.entries(filter).every(([field, cond]: [string, any]) => {
    if (field === "_or") return (cond as any[]).some((c) => matches(row, c));
    if (cond?._null !== undefined) return (row[field] == null) === cond._null;
    if (cond?._eq !== undefined) return String(row[field]) === String(cond._eq);
    if (cond && typeof cond === "object" && RELATIONS[field]) {
      const related = (rows[RELATIONS[field]!] ?? []).find((r) => String(r.id) === String(row[field]));
      return !!related && matches(related, cond);
    }
    return true;
  });
}

beforeEach(() => {
  vi.resetModules();
  ops = [];
  turns = [];
  llmCalls = [];
  proposals = [];
  autonomyReads = [];
  composeOrgs = [HOME];
  balance = 5000;
  charges = [];
  seq = 0;
  ragConfigured = false;
  ragResult = null;
  ragCalls = [];
  dossierCalls = [];
  orgContextCalls = [];
  freeTurns = [];
  searchFound = { answers: [], passages: [] };
  searchCalls = [];
  viewerActors = ["admin", "member"];
  rows = {
    hoa_organizations: [{ id: HOME, name: "Sunrise Commons" }],
    ai_conversations: [],
    ai_messages: [],
    ai_answer_cache: [],
  };

  vi.stubGlobal("defineEventHandler", (fn: any) => fn);

  vi.stubGlobal("requireAiAccess", async () => {}); // may use it; the gate itself is ai-access-routes.test.ts
  vi.stubGlobal("readBody", async (e: any) => e?.__body ?? {});
  vi.stubGlobal("setResponseStatus", (e: any, code: number) => {
    e.__status = code;
  });
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: ME } }));
  vi.stubGlobal("requireOrgComposeAccess", async (_e: any, orgId: string) => {
    if (!composeOrgs.includes(orgId)) {
      throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
    }
    return ["admin"];
  });
  vi.stubGlobal("getWalletSummary", async () => ({ balanceCredits: balance }));
  vi.stubGlobal("recordFreeTurn", async (opts: any) => {
    freeTurns.push(opts);
  });
  vi.stubGlobal("chargeForCompletion", async (opts: any) => {
    charges.push(opts);
    balance -= 7;
    return { credits: 7, balanceCredits: balance };
  });
  vi.stubGlobal("isRagConfigured", () => ragConfigured);
  vi.stubGlobal("retrieveRagContext", async (...args: any[]) => {
    ragCalls.push(args);
    if (ragResult instanceof Error) throw ragResult;
    return ragResult;
  });
  vi.stubGlobal("chatSystemPrompt", (o: any) => `SYSTEM for ${o.orgName} as ${o.actorLabel}`);
  vi.stubGlobal("getOrgContextCached", async (orgId: string) => {
    orgContextCalls.push(orgId);
    return `ORG CONTEXT ${orgId}`;
  });
  vi.stubGlobal("getEntityContext", async (o: any) => {
    dossierCalls.push(o);
    return `DOSSIER ${o.entityType} ${o.entityId}`;
  });

  let resolveClosed!: () => void;
  sse = { pushes: [], closed: new Promise<void>((r) => (resolveClosed = r)) };
  vi.stubGlobal("createEventStream", () => ({
    push: async (data: string) => {
      sse.pushes.push(JSON.parse(data));
    },
    close: async () => resolveClosed(),
    send: () => "SSE-RESPONSE",
  }));

  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (desc: Op) => {
      ops.push(desc);
      const all = (rows[desc.collection] ||= []);
      switch (desc.op) {
        case "readOne": {
          const row = all.find((r) => String(r.id) === String(desc.id));
          if (!row) throw new Error("not found");
          return row;
        }
        case "read": {
          let out = all.filter((r) => matches(r, desc.query?.filter));
          if (desc.query?.sort?.[0] === "-date_created") {
            out = [...out].sort((a, b) => String(b.date_created).localeCompare(String(a.date_created)));
          }
          return desc.query?.limit ? out.slice(0, desc.query.limit) : out;
        }
        case "readUser": {
          if (rows.__readUserFails) throw new Error("directus down");
          return all.find((r) => String(r.id) === String(desc.id)) ?? null;
        }
        case "create": {
          const created = { id: `new-${++seq}`, date_created: `2026-11-26T00:00:${String(seq).padStart(2, "0")}Z`, ...(desc.payload as any) };
          all.push(created);
          return created;
        }
        case "updateOne": {
          const row = all.find((r) => String(r.id) === String(desc.id));
          if (row) Object.assign(row, desc.payload);
          return row;
        }
        default:
          return null;
      }
    },
  }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const loadChat = async () => (await import("#core/server/api/ai/chat.post")).default as any;

/** Run a turn to the end of its stream; returns the SSE events. */
async function chat(body: Record<string, any>) {
  const handler = await loadChat();
  const event: any = { __body: { orgId: HOME, message: "When is the pool open?", ...body } };
  const out = await handler(event);
  await sse.closed;
  return { out, event, events: sse.pushes };
}

const created = (collection: string) => ops.filter((o) => o.op === "create" && o.collection === collection);

// ── Who may chat ─────────────────────────────────────────────────────────────

describe("POST /api/ai/chat — the gate", () => {
  it("needs an orgId and a message", async () => {
    const handler = await loadChat();
    await expect(handler({ __body: { message: "hi" } })).rejects.toMatchObject({ statusCode: 400 });
    await expect(handler({ __body: { orgId: HOME, message: "   " } })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("refuses a community the caller can't compose in, before reading the wallet or writing anything", async () => {
    const handler = await loadChat();
    await expect(handler({ __body: { orgId: OTHER, message: "hi" } })).rejects.toMatchObject({ statusCode: 403 });
    expect(ops).toEqual([]);
    expect(llmCalls).toEqual([]);
  });

  it("answers 402 at a zero balance without buying a token or opening a conversation", async () => {
    balance = 0;
    const handler = await loadChat();
    const event: any = { __body: { orgId: HOME, message: "hi" } };
    const out = await handler(event);
    expect(event.__status).toBe(402);
    expect(out).toEqual({ error: "insufficient_credits", balanceCredits: 0 });
    expect(llmCalls).toEqual([]);
    expect(created("ai_conversations")).toEqual([]);
  });
});

// ── A plain turn ─────────────────────────────────────────────────────────────

describe("POST /api/ai/chat — a turn", () => {
  it("streams meta, the text in deltas, then done with the charge", async () => {
    turns = [{ text: "Nine to nine, daily." }];
    const { out, events } = await chat({});
    expect(out).toBe("SSE-RESPONSE");
    expect(events[0]).toEqual({ type: "meta", conversationId: "new-1", route: "reason" });
    const text = events.filter((e) => e.type === "delta").map((e) => e.text).join("");
    expect(text).toBe("Nine to nine, daily.");
    expect(events.at(-1)).toEqual({ type: "done", credits: 7, balanceCredits: 4993, stop: "end_turn", route: "reason", source: "model" });
  });

  it("leaves one activity row for the operator, authored as the person who asked (P8)", async () => {
    turns = [{ text: "Nine to nine, daily." }];
    await chat({});
    expect(created("ai_activity").map((o) => o.payload)).toEqual([
      expect.objectContaining({ user: ME, surface: "assistant", route: "reason", conversation: "new-1", credits: 7, input_tokens: 100 }),
    ]);
  });

  it("opens a conversation in this community, titled from the message and scoped to the page", async () => {
    turns = [{ text: "ok" }];
    const long = "x".repeat(80);
    await chat({
      message: long,
      context: { entityType: "member", entityId: 42, label: "Dana Ruiz", route: "/home/admin/members/42" },
    });
    const [conv] = created("ai_conversations");
    expect(conv.payload).toMatchObject({
      organization: HOME,
      user: ME,
      title: `${"x".repeat(60)}…`,
      model: MODEL_TIERS.fast,
      context: { entityType: "member", entityId: "42", label: "Dana Ruiz", route: "/home/admin/members/42" },
    });
  });

  it("persists the user turn first and the assistant turn with the metered tokens", async () => {
    turns = [{ text: "Answer", usage: { input_tokens: 300, output_tokens: 40, cache_read_input_tokens: 9, cache_creation_input_tokens: 3 } }];
    await chat({});
    const msgs = created("ai_messages").map((o) => o.payload);
    expect(msgs[0]).toMatchObject({ organization: HOME, role: "user", content: "When is the pool open?" });
    expect(msgs[1]).toMatchObject({
      organization: HOME,
      role: "assistant",
      content: "Answer",
      model: MODEL_TIERS.fast,
      input_tokens: 300,
      output_tokens: 40,
      cache_read_tokens: 9,
      cache_write_tokens: 3,
    });
    expect(charges).toEqual([
      {
        orgId: HOME,
        userId: ME,
        model: MODEL_TIERS.fast,
        feature: "chat",
        route: "reason",
        usage: { input_tokens: 300, output_tokens: 40, cache_read_input_tokens: 9, cache_creation_input_tokens: 3 },
      },
    ]);
  });

  it("resumes this community's conversation and replays its history oldest first", async () => {
    rows.ai_conversations.push({ id: "c-1", organization: HOME, user: ME });
    rows.ai_messages.push(
      { id: "m1", organization: HOME, conversation: "c-1", role: "user", content: "First?", date_created: "2026-11-01T00:00:00Z" },
      { id: "m2", organization: HOME, conversation: "c-1", role: "assistant", content: "First.", date_created: "2026-11-01T00:00:01Z" },
      { id: "m3", organization: HOME, conversation: "c-1", role: "assistant", content: null, date_created: "2026-11-01T00:00:02Z" }
    );
    turns = [{ text: "Second." }];
    const { events } = await chat({ conversationId: "c-1", message: "Second?" });
    expect(events[0]).toEqual({ type: "meta", conversationId: "c-1", route: "reason" });
    expect(created("ai_conversations")).toEqual([]);
    expect(llmCalls[0].messages).toEqual([
      { role: "user", content: "First?" },
      { role: "assistant", content: "First." },
      { role: "user", content: "Second?" },
    ]);
  });

  it("starts fresh instead of resuming a colleague's conversation in the same community", async () => {
    rows.ai_conversations.push({ id: "c-theirs", organization: HOME, user: "user-colleague" });
    rows.ai_messages.push({ id: "m1", organization: HOME, conversation: "c-theirs", role: "user", content: "secret", date_created: "2026-11-01T00:00:00Z" });
    turns = [{ text: "ok" }];
    const { events } = await chat({ conversationId: "c-theirs" });
    expect(events[0].conversationId).not.toBe("c-theirs");
    expect(llmCalls[0].messages).toEqual([{ role: "user", content: "When is the pool open?" }]);
    expect(created("ai_messages").every((o) => o.payload.conversation !== "c-theirs")).toBe(true);
  });

  it("starts fresh instead of resuming another community's conversation", async () => {
    rows.ai_conversations.push({ id: "c-foreign", organization: OTHER });
    rows.ai_messages.push({ id: "m1", conversation: "c-foreign", role: "user", content: "secret", date_created: "2026-11-01T00:00:00Z" });
    turns = [{ text: "ok" }];
    const { events } = await chat({ conversationId: "c-foreign" });
    expect(events[0].conversationId).not.toBe("c-foreign");
    expect(created("ai_conversations")).toHaveLength(1);
    expect(llmCalls[0].messages).toEqual([{ role: "user", content: "When is the pool open?" }]);
    expect(created("ai_messages").every((o) => o.payload.conversation !== "c-foreign")).toBe(true);
  });

  it("reports a failed stream as an error event, closes it, and charges nothing", async () => {
    turns = [{ fail: "overloaded" }];
    const { events } = await chat({});
    expect(events.at(-1)).toEqual({ type: "error", message: "overloaded" });
    expect(charges).toEqual([]);
    // The user's turn is kept so the conversation can be retried.
    expect(created("ai_messages").map((o) => o.payload.role)).toEqual(["user"]);
  });
});

// ── Model tier ───────────────────────────────────────────────────────────────

describe("POST /api/ai/chat — model tier", () => {
  it("defaults to the fast tier without thinking", async () => {
    turns = [{ text: "ok" }];
    await chat({});
    expect(llmCalls[0]).toMatchObject({ model: MODEL_TIERS.fast, thinking: false, effort: undefined });
  });

  it("escalates a heavy turn to the standard tier with thinking", async () => {
    turns = [{ text: "ok" }];
    await chat({ heavy: true });
    expect(llmCalls[0]).toMatchObject({ model: MODEL_TIERS.standard, thinking: true, effort: "medium" });
  });

  it("lets the client's tier win over a light turn", async () => {
    turns = [{ text: "ok" }];
    await chat({ tier: "max", heavy: false });
    expect(llmCalls[0].model).toBe(MODEL_TIERS.max);
  });

  it("ignores a tier it doesn't know", async () => {
    turns = [{ text: "ok" }];
    await chat({ tier: "turbo" });
    expect(llmCalls[0].model).toBe(MODEL_TIERS.fast);
  });
});

// ── Grounding and the "what the AI can see" switches ─────────────────────────

describe("POST /api/ai/chat — grounding", () => {
  const systemTexts = () => llmCalls[0].system.map((b: any) => b.text);

  it("sends the chat prompt, then the cached org context", async () => {
    turns = [{ text: "ok" }];
    await chat({});
    expect(llmCalls[0].system).toEqual([
      { text: "SYSTEM for Sunrise Commons as an administrator" },
      { text: `ORG CONTEXT ${HOME}`, cache: true },
    ]);
  });

  it("appends retrieved passages after the cached block, without escalating the tier", async () => {
    ragConfigured = true;
    ragResult = { block: "PASSAGES: pool hours 9-9" };
    turns = [{ text: "ok" }];
    await chat({});
    expect(ragCalls).toEqual([[HOME, "When is the pool open?", ME, ["owners", "board"]]]);
    expect(systemTexts().at(-1)).toBe("PASSAGES: pool hours 9-9");
    expect(llmCalls[0].system.at(-1).cache).toBeUndefined();
    // P7: the tier follows the route, not the presence of documents.
    expect(llmCalls[0].model).toBe(MODEL_TIERS.fast);
  });

  it("skips the embedding search when term matching already found the passage", async () => {
    ragConfigured = true;
    ragResult = { block: "PASSAGES" };
    searchFound = { answers: [], passages: [passage("e1", 11.3), passage("e2", 11.2)] };
    turns = [{ text: "ok" }];
    await chat({ message: "Should we change the pool hours?" });
    expect(ragCalls).toEqual([]);
    expect(systemTexts().at(-1)).toContain("Entry e1 text. [Ledger · e1]");
  });

  it("answers without passages when retrieval fails", async () => {
    ragConfigured = true;
    ragResult = new Error("voyage down");
    turns = [{ text: "ok" }];
    const { events } = await chat({});
    expect(events.at(-1).type).toBe("done");
    expect(systemTexts()).toHaveLength(2);
    expect(llmCalls[0].model).toBe(MODEL_TIERS.fast);
  });

  it("never retrieves when documents are switched off", async () => {
    ragConfigured = true;
    ragResult = { block: "PASSAGES" };
    turns = [{ text: "ok" }];
    await chat({ excludedContext: ["documents"] });
    expect(ragCalls).toEqual([]);
    expect(systemTexts()).not.toContain("PASSAGES");
  });

  it("leaves the org context out when organization is switched off", async () => {
    turns = [{ text: "ok" }];
    await chat({ excludedContext: ["organization"] });
    expect(orgContextCalls).toEqual([]);
    expect(systemTexts()).toEqual(["SYSTEM for Sunrise Commons as an administrator"]);
  });

  it("carries the person's stored lessons after the cached block, with one added read", async () => {
    rows.ai_person_profiles = [
      { id: "p1", user: ME, organization: HOME, lessons: [{ id: "skip:notify_board:not_needed", text: "You skipped 3 of the last 4 'Notify the board' proposals as not needed." }], sources: {} },
      { id: "p2", user: "user-other", organization: HOME, lessons: [{ id: "x", text: "SOMEONE ELSE'S LESSON" }], sources: {} },
    ];
    turns = [{ text: "ok" }];
    await chat({});
    const system = llmCalls[0].system;
    const at = system.findIndex((b: any) => b.text.includes("LESSONS FROM THIS PERSON"));
    expect(at).toBeGreaterThan(system.findIndex((b: any) => b.cache));
    expect(system[at].cache).toBeUndefined();
    expect(system[at].text).toContain("a record or the person's own words in this conversation still win over a lesson");
    expect(system[at].text).toContain("skipped 3 of the last 4");
    expect(systemTexts().join("\n")).not.toContain("SOMEONE ELSE");
    // The one added read rides in the guided-search request, not a read of its own.
    expect(ops.filter((o) => o.collection === "ai_person_profiles")).toHaveLength(1);
    expect(ops.filter((o) => o.collection === "ai_person_profiles")[0]!.batched).toBe(true);
  });

  it("carries a lesson no longer once it is forgotten, and none at all when there are none", async () => {
    rows.ai_person_profiles = [
      { id: "p1", user: ME, organization: HOME, lessons: [{ id: "skip:a:any", text: "Forgotten lesson text." }], sources: { forgotten: ["skip:a:any"] } },
    ];
    turns = [{ text: "ok" }, { text: "ok" }];
    await chat({});
    expect(systemTexts().join("\n")).not.toContain("Forgotten lesson text.");
    expect(systemTexts().join("\n")).not.toContain("LESSONS FROM");
  });

  it("goes on without lessons when the stored list is unreadable", async () => {
    rows.ai_person_profiles = [{ id: "p1", user: ME, organization: HOME, lessons: "garbage" }];
    turns = [{ text: "ok" }];
    const { events } = await chat({});
    expect(events.at(-1).type).toBe("done");
    expect(systemTexts().join("\n")).not.toContain("LESSONS FROM");
  });

  it("adds the entity's dossier and a page hint to the user turn", async () => {
    turns = [{ text: "ok" }];
    await chat({ context: { entityType: "vendor", entityId: "v-9", label: "Acme Pools", summary: "Pool contractor" } });
    expect(dossierCalls).toEqual([{ orgId: HOME, entityType: "vendor", entityId: "v-9" }]);
    expect(systemTexts().at(-1)).toBe("DOSSIER vendor v-9");
    expect(llmCalls[0].messages.at(-1).content).toBe(
      "When is the pool open?\n\n[The user is currently viewing: Acme Pools (vendor v-9) — Pool contractor]"
    );
  });

  it("keeps the entity out of both the prompt and the hint when entity is switched off", async () => {
    turns = [{ text: "ok" }];
    await chat({
      excludedContext: ["entity"],
      context: { entityType: "vendor", entityId: "v-9", label: "Acme Pools" },
    });
    expect(dossierCalls).toEqual([]);
    expect(llmCalls[0].messages.at(-1).content).toBe("When is the pool open?");
    // The user's own message is still saved unchanged.
    expect(created("ai_messages")[0].payload.content).toBe("When is the pool open?");
  });

  it("brings a carried note in the user turn, even with entity switched off, and never in the system prompt", async () => {
    turns = [{ text: "ok" }];
    await chat({
      excludedContext: ["entity"],
      context: { entityType: "vendor", entityId: "v-9", label: "Acme Pools" },
      carry: 'Carried from an earlier chat; the person asked: "Who is the treasurer?".',
    });
    expect(llmCalls[0].messages.at(-1).content).toBe(
      'When is the pool open?\n\n[From the person\'s earlier chat, in their own words: Carried from an earlier chat; the person asked: "Who is the treasurer?".]'
    );
    expect(systemTexts().join("\n")).not.toContain("treasurer");
    expect(created("ai_messages")[0].payload.content).toBe("When is the pool open?");
  });

  it("bounds and cleans the carried note, and ignores it on an existing conversation", async () => {
    turns = [{ text: "ok" }];
    await chat({ carry: `x[y]\n${"z".repeat(900)}` });
    const sent = llmCalls[0].messages.at(-1).content as string;
    expect(sent).toContain("x(y) zzz");
    expect(sent.length).toBeLessThan(400);
    expect(sent).not.toContain("[y]");

    rows.ai_conversations.push({ id: "c-9", organization: HOME, user: ME });
    rows.ai_messages.push({ id: "m9", organization: HOME, conversation: "c-9", role: "user", content: "Earlier?", date_created: "2026-11-01T00:00:00Z" });
    turns = [{ text: "ok" }];
    llmCalls = [];
    await chat({ conversationId: "c-9", message: "Next?", carry: "Should not go." });
    expect(llmCalls[0].messages.at(-1).content).toBe("Next?");
  });

  it("ignores a carried note that is not text", async () => {
    turns = [{ text: "ok" }];
    await chat({ carry: { note: "x" } });
    expect(llmCalls[0].messages.at(-1).content).toBe("When is the pool open?");
  });

  it("keeps a plain route hint with entity switched off, since it names no record", async () => {
    turns = [{ text: "ok" }];
    await chat({ excludedContext: ["entity"], context: { route: "/home/calendar" } });
    expect(llmCalls[0].messages.at(-1).content).toBe(
      "When is the pool open?\n\n[The user is currently viewing: /home/calendar]"
    );
  });
});

// ── Proposed actions ─────────────────────────────────────────────────────────

describe("POST /api/ai/chat — proposed actions", () => {
  it("turns a tool call into a proposal, streams its card, and meters both rounds", async () => {
    turns = [
      {
        text: "I'll set that up.",
        toolUses: [{ id: "tu-1", name: "create_task", input: { title: "Call the pool company" } }],
        usage: { input_tokens: 200, output_tokens: 30, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      },
      { text: " Done — it's waiting for approval.", usage: { input_tokens: 260, output_tokens: 20, cache_read_input_tokens: 5, cache_creation_input_tokens: 0 } },
    ];
    const { events } = await chat({ message: "Create a task to call the pool company", context: { entityType: "request", entityId: "r-1" } });

    expect(proposals).toEqual([
      {
        name: "create_task",
        input: { title: "Call the pool company" },
        ctx: {
          orgId: HOME,
          userId: ME,
          conversationId: "new-1",
          entityType: "request",
          entityId: "r-1",
          autonomyTier: 2,
        },
      },
    ]);
    expect(events).toContainEqual({
      type: "action",
      action: { id: "act-1", actionType: "create_task", status: "pending", error: null },
    });

    // Round 2 carries the tool result back to the model.
    expect(llmCalls).toHaveLength(2);
    const toolResult = llmCalls[1].messages.at(-1).content[0];
    expect(toolResult).toMatchObject({ type: "tool_result", tool_use_id: "tu-1", is_error: false });
    expect(JSON.parse(toolResult.content)).toEqual({ success: true, summary: "Proposed create_task" });

    expect(charges[0].usage).toEqual({
      input_tokens: 460,
      output_tokens: 50,
      cache_read_input_tokens: 5,
      cache_creation_input_tokens: 0,
    });
    const assistant = created("ai_messages")[1].payload;
    expect(assistant.content).toBe("I'll set that up. Done — it's waiting for approval.");
    expect(events.at(-1)).toMatchObject({ type: "done", stop: "end_turn" });
  });

  it("offers no tools and reads no trust dial when the client opts out", async () => {
    turns = [{ text: "ok" }];
    await chat({ message: "Create a task to call the pool company", allowActions: false });
    expect(llmCalls[0].tools).toBeUndefined();
    expect(autonomyReads).toEqual([]);
  });

  it("offers no tools for a question", async () => {
    turns = [{ text: "ok" }];
    await chat({});
    expect(llmCalls[0].tools).toBeUndefined();
    expect(autonomyReads).toEqual([]);
  });

  it("keeps the tools for the rest of a conversation that asked for an action", async () => {
    rows.ai_conversations.push({ id: "c-1", organization: HOME, user: ME });
    rows.ai_messages.push(
      { id: "m1", organization: HOME, conversation: "c-1", role: "user", content: "Draft a notice about the pool", date_created: "2026-11-01T00:00:00Z" },
      { id: "m2", organization: HOME, conversation: "c-1", role: "assistant", content: "Queued.", date_created: "2026-11-01T00:00:01Z" },
    );
    turns = [{ text: "ok" }];
    await chat({ conversationId: "c-1", message: "Thanks. Who is the president?" });
    expect(llmCalls[0].tools).toEqual(TOOLS);
  });
});

// ── Algorithm first ──────────────────────────────────────────────────────────

describe("POST /api/ai/chat — algorithm first", () => {
  it("answers a stored fact as one delta and done: no model, no charge, persisted as records", async () => {
    searchFound = { answers: [FACT], passages: [] };
    const { events } = await chat({ message: "When is the next meeting?" });
    expect(llmCalls).toEqual([]);
    expect(charges).toEqual([]);
    expect(events.map((e) => e.type)).toEqual(["meta", "delta", "done"]);
    expect(events[0]).toMatchObject({ route: "answer" });
    expect(events[1].text).toBe(FACT.text);
    expect(events[2]).toMatchObject({ type: "done", credits: 0, route: "answer", source: "records" });
    expect(events[2].citations[0]).toMatchObject({ kind: "fact", label: FACT.title, to: "/meetings" });
    const assistant = created("ai_messages")[1].payload;
    expect(assistant).toMatchObject({ role: "assistant", content: FACT.text, model: "records" });
    expect(freeTurns).toEqual([{ orgId: HOME, userId: ME, feature: "chat", route: "answer" }]);
  });

  it("serves a records answer even with an empty wallet", async () => {
    balance = 0;
    searchFound = { answers: [FACT], passages: [] };
    const { events } = await chat({ message: "When is the next meeting?" });
    expect(events.at(-1)).toMatchObject({ type: "done", credits: 0 });
  });

  it("takes the full turn when the person asks for the assistant anyway", async () => {
    searchFound = { answers: [FACT], passages: [] };
    turns = [{ text: "The December board meeting is on the 24th." }];
    const { events } = await chat({ message: "When is the next meeting?", route: "reason" });
    expect(llmCalls).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({ type: "done", route: "reason", credits: 7 });
    expect(charges[0].route).toBe("reason");
  });

  it("always takes the full turn for an action, whatever was found", async () => {
    searchFound = { answers: [FACT], passages: [passage("e1", 14)] };
    turns = [{ text: "ok" }];
    const { events } = await chat({ message: "Draft a notice about the next meeting" });
    expect(events[0]).toMatchObject({ route: "reason" });
    expect(llmCalls[0].tools).toEqual(TOOLS);
  });

  it("composes found passages on the fast tier, then serves the stored answer while they are unchanged", async () => {
    searchFound = { answers: [], passages: [passage("e1", 11.3), passage("e2", 11.2)] };
    turns = [{ text: "Two payments: e1 and e2." }];
    const first = await chat({ message: "Summarize the utility payments" });
    expect(first.events[0]).toMatchObject({ route: "compose" });
    expect(llmCalls[0]).toMatchObject({ model: MODEL_TIERS.fast, thinking: false, maxTokens: 600 });
    expect(charges[0].route).toBe("compose");
    expect(created("ai_answer_cache")[0].payload).toMatchObject({ organization: HOME, surface: "assistant", answer: "Two payments: e1 and e2." });

    // Same question, a fresh conversation: served from the cache.
    sse.pushes.length = 0;
    let resolveClosed!: () => void;
    sse.closed = new Promise<void>((r) => (resolveClosed = r));
    vi.stubGlobal("createEventStream", () => ({
      push: async (data: string) => void sse.pushes.push(JSON.parse(data)),
      close: async () => resolveClosed(),
      send: () => "SSE-RESPONSE",
    }));
    const second = await chat({ message: "summarize the utility payments" });
    expect(llmCalls).toHaveLength(1);
    expect(second.events.at(-1)).toMatchObject({ type: "done", credits: 0, route: "cached", source: "records" });
    expect(second.events.find((e) => e.type === "delta").text).toBe("Two payments: e1 and e2.");
  });

  it("neither stores nor serves a cached answer while a record is in focus", async () => {
    searchFound = { answers: [], passages: [passage("e1", 11.3), passage("e2", 11.2)] };
    rows.ai_answer_cache.push({
      id: "cache-1",
      organization: HOME,
      question_hash: "ignored-by-this-stub",
      sources: [{ collection: "org_audit_log", id: "e1", updated: "2026-12-01T00:00:00Z" }, { collection: "org_audit_log", id: "e2", updated: "2026-12-01T00:00:00Z" }],
      answer: "Composed for someone else's record.",
      citations: [],
    });
    turns = [{ text: "About this vendor." }];
    const { events } = await chat({ message: "Summarize the utility payments", context: { entityType: "vendor", entityId: "v-1", label: "Acme" } });
    expect(events.at(-1)).not.toMatchObject({ route: "cached" });
    expect(llmCalls).toHaveLength(1);
    expect(created("ai_answer_cache")).toEqual([]);
  });

  it("does not serve a stored answer once a cited source has changed", async () => {
    searchFound = { answers: [], passages: [passage("e1", 11.3), passage("e2", 11.2)] };
    rows.ai_answer_cache.push({
      id: "cache-1",
      organization: HOME,
      question_hash: "ignored-by-this-stub",
      sources: [{ collection: "org_audit_log", id: "e1", updated: "2026-11-01T00:00:00Z" }],
      answer: "Stale.",
      citations: [],
    });
    turns = [{ text: "Fresh." }];
    const { events } = await chat({ message: "Summarize the utility payments" });
    expect(events[0]).toMatchObject({ route: "compose" });
    expect(llmCalls).toHaveLength(1);
  });

  it("replays history with older turns clipped and records answers as one line", async () => {
    rows.ai_conversations.push({ id: "c-1", organization: HOME, user: ME });
    rows.ai_messages.push(
      { id: "m1", organization: HOME, conversation: "c-1", role: "user", content: "When is the next meeting?", date_created: "2026-11-01T00:00:00Z" },
      { id: "m2", organization: HOME, conversation: "c-1", role: "assistant", content: "Thu, Dec 24.\nLobby lounge.", model: "records", date_created: "2026-11-01T00:00:01Z" },
    );
    turns = [{ text: "ok" }];
    await chat({ conversationId: "c-1", message: "Why is it in the lobby?" });
    expect(llmCalls[0].messages[1]).toEqual({ role: "assistant", content: "[From the records] Thu, Dec 24. Lobby lounge." });
  });

  it("reads the conversation and its history in the guided search request", async () => {
    turns = [{ text: "ok" }];
    await chat({ conversationId: "c-1" });
    expect(Object.keys(searchCalls[0].opts.extra)).toEqual(["org_name", "lessons", "memories", "conversation", "history"]);
    expect(ops.filter((o) => o.op === "read" && !o.batched)).toEqual([]);
  });
});


// ── How it talks (C9): the person's own dials, after the cached block ────────

describe("POST /api/ai/chat — manner", () => {
  const systemOf = () => llmCalls[0].system as Array<{ text: string; cache?: boolean }>;
  const settings = (assistant: Record<string, string> | undefined) => {
    rows.directus_users = [{ id: ME, app_prefs: assistant ? { assistant } : {} }];
  };
  /** Every setting of both dials, the stored default included. */
  const EVERY = [
    undefined,
    { warmth: "plain", depth: "full" },
    { warmth: "direct" },
    { warmth: "warm" },
    { depth: "short" },
    { warmth: "direct", depth: "short" },
    { warmth: "warm", depth: "short" },
  ];

  it("adds nothing for the defaults, and the prompt is today's", async () => {
    settings(undefined);
    turns = [{ text: "ok" }];
    await chat({});
    expect(systemOf()).toEqual([
      { text: "SYSTEM for Sunrise Commons as an administrator" },
      { text: `ORG CONTEXT ${HOME}`, cache: true },
    ]);
  });

  it("adds nothing when the settings cannot be read", async () => {
    rows.__readUserFails = [{}];
    turns = [{ text: "ok" }];
    const { events } = await chat({});
    expect(events.at(-1).type).toBe("done");
    expect(systemOf()).toHaveLength(2);
  });

  it("keeps the cached prefix byte-identical across every setting, and puts the manner after it", async () => {
    const prefixes: string[] = [];
    for (const setting of EVERY) {
      llmCalls = [];
      settings(setting as any);
      turns = [{ text: "ok" }];
      await chat({});
      const blocks = systemOf();
      const breakpoint = blocks.findIndex((b) => b.cache);
      prefixes.push(JSON.stringify(blocks.slice(0, breakpoint + 1)));
      // Nothing about the dials sits at or before the breakpoint.
      expect(blocks.slice(0, breakpoint + 1).map((b) => b.text).join("\n")).not.toMatch(/talk|Warmth|Length:/);
      expect(blocks.slice(breakpoint + 1).every((b) => !b.cache)).toBe(true);
      // A fresh stream for the next turn.
      let done!: () => void;
      sse = { pushes: [], closed: new Promise<void>((r) => (done = r)) };
      vi.stubGlobal("createEventStream", () => ({
        push: async (d: string) => void sse.pushes.push(JSON.parse(d)),
        close: async () => done(),
        send: () => "SSE-RESPONSE",
      }));
    }
    expect(new Set(prefixes).size).toBe(1);
  });

  it("states each dial's exact words once, last, and never lets them override the rules", async () => {
    settings({ warmth: "warm", depth: "short" });
    turns = [{ text: "ok" }];
    await chat({});
    const last = systemOf().at(-1)!;
    expect(last.cache).toBeUndefined();
    expect(last.text).toContain("Warmth: warm. Be kind and encouraging in tone");
    expect(last.text).toContain("Length: short. Straight to the answer");
    expect(last.text).toContain("changes tone and length only");
    expect(last.text).toContain("never changes the accuracy rules, the safety rules");
  });

  it("reads the person's own row, never anything the request says", async () => {
    settings({ depth: "short" });
    rows.directus_users!.push({ id: "someone-else", app_prefs: { assistant: { warmth: "direct" } } });
    turns = [{ text: "ok" }];
    await chat({ assistant: { warmth: "warm", depth: "full" }, manner: "warm" });
    expect(systemOf().at(-1)!.text).toContain("Length: short");
    expect(systemOf().at(-1)!.text).not.toContain("Warmth");
    expect(ops.filter((o) => o.op === "readUser").map((o) => o.id)).toEqual([ME]);
  });

  it("costs one read of the person's row on a model turn", async () => {
    settings({ depth: "short" });
    turns = [{ text: "ok" }];
    await chat({});
    expect(ops.filter((o) => o.op === "readUser")).toHaveLength(1);
  });
});


// ── What it remembers (C4): the block, the tools, the receipts ───────────────

describe("POST /api/ai/chat — memory", () => {
  const systemTexts = () => llmCalls[0].system.map((b: any) => b.text);
  const mem = (o: Record<string, any>) => ({ id: `mem-${++seq}`, organization: HOME, user: null, kind: "fact", status: "active", money: false, date_created: "2026-12-01T00:00:00Z", ...o });

  it("carries the board's memories and the person's own after the cached block, never someone else's", async () => {
    rows.ai_memories = [
      mem({ id: "1", fact: "The pool opens on May 1.", kind: "fact" }),
      mem({ id: "2", fact: "Always cc the manager on vendor invoices.", kind: "instruction" }),
      mem({ id: "3", fact: "Call me Pete.", user: ME }),
      mem({ id: "4", fact: "SOMEONE ELSE'S NOTE", user: "user-other" }),
      mem({ id: "5", fact: "A forgotten one.", status: "forgotten" }),
      mem({ id: "6", fact: "Recap of last week.", kind: "recap" }),
    ];
    turns = [{ text: "ok" }];
    await chat({});
    const system = llmCalls[0].system;
    const at = system.findIndex((b: any) => b.text.includes("WHAT YOU REMEMBER"));
    expect(at).toBeGreaterThan(system.findIndex((b: any) => b.cache));
    expect(system[at].cache).toBeUndefined();
    const text = system[at].text;
    expect(text.indexOf("[m2]")).toBeLessThan(text.indexOf("[m1]")); // standing first
    expect(text).toContain("[m3] Call me Pete.");
    for (const gone of ["SOMEONE ELSE", "forgotten one", "Recap of last week"]) expect(text).not.toContain(gone);
    // One added read, inside the guided-search request.
    expect(ops.filter((o) => o.collection === "ai_memories")).toHaveLength(1);
    expect(ops.filter((o) => o.collection === "ai_memories")[0]!.batched).toBe(true);
  });

  it("never stores a shared answer when the turn carries a person's memories, and never serves one to them", async () => {
    searchFound = { answers: [], passages: [passage("e1", 11.3), passage("e2", 11.2)] };
    rows.ai_memories = [mem({ id: "3", fact: "Call me Pete.", user: ME })];
    rows.ai_answer_cache.push({
      id: "cache-1",
      organization: HOME,
      question_hash: "ignored-by-this-stub",
      sources: [{ collection: "org_audit_log", id: "e1", updated: "2026-12-01T00:00:00Z" }, { collection: "org_audit_log", id: "e2", updated: "2026-12-01T00:00:00Z" }],
      answer: "Composed for someone else.",
      citations: [],
    });
    turns = [{ text: "Two payments, Pete." }];
    const { events } = await chat({ message: "Summarize the utility payments" });
    expect(events.at(-1)).not.toMatchObject({ route: "cached" });
    expect(llmCalls).toHaveLength(1);
    expect(created("ai_answer_cache")).toEqual([]);
  });

  it("sends a 'remember' message to the model even when a records answer or a stored answer would serve it", async () => {
    searchFound = { answers: [FACT], passages: [passage("e1", 14)] };
    turns = [{ text: "Noted." }];
    const { events } = await chat({ message: "Remember the next meeting is on the 24th" });
    expect(events[0]).toMatchObject({ route: "reason" });
    expect(llmCalls).toHaveLength(1);
    expect(llmCalls[0].tools).toEqual(MEMORY_TOOLS);
    // With memory off for the turn, it is an ordinary question again.
    sse.pushes.length = 0;
  });

  it("keeps the cached prefix byte-stable whatever is remembered", async () => {
    turns = [{ text: "ok" }, { text: "ok" }];
    await chat({});
    const bare = llmCalls[0].system.slice(0, llmCalls[0].system.findIndex((b: any) => b.cache) + 1);
    rows.ai_memories = [mem({ id: "1", fact: "The pool opens on May 1." })];
    await chat({});
    const withMemory = llmCalls[1].system.slice(0, llmCalls[1].system.findIndex((b: any) => b.cache) + 1);
    expect(withMemory).toEqual(bare);
    expect(llmCalls[1].system.at(-1).text).toContain("The pool opens on May 1.");
  });

  it("leaves the memory block, the record lines and the tools out when 'What it remembers' is switched off for the turn, prefix unchanged", async () => {
    rows.ai_memories = [mem({ id: "1", fact: "The pool opens on May 1." }), mem({ id: "2", fact: "Mine.", user: ME })];
    turns = [{ text: "ok" }, { text: "ok" }];
    await chat({ message: "Remember the pool opens May 1" });
    expect(systemTexts().join("\n")).toContain("WHAT YOU REMEMBER");
    await chat({ message: "Remember the pool opens May 1", excludedContext: ["memory"] });
    const off = llmCalls[1].system.map((b: any) => b.text).join("\n");
    expect(off).not.toContain("WHAT YOU REMEMBER");
    expect(off).not.toContain("The pool opens on May 1.");
    expect(llmCalls[1].tools).toBeUndefined();
    expect(created("ai_memories")).toEqual([]);
    const cut = (c: any) => c.system.slice(0, c.system.findIndex((b: any) => b.cache) + 1);
    expect(cut(llmCalls[1])).toEqual(cut(llmCalls[0]));
  });

  it("keeps a money memory from a role that does not see money", async () => {
    rows.ai_memories = [mem({ id: "1", fact: "The pool contractor quote is 24k.", money: true }), mem({ id: "2", fact: "The pool opens May 1." })];
    viewerActors = ["member"];
    turns = [{ text: "ok" }];
    await chat({});
    const text = systemTexts().join("\n");
    expect(text).toContain("The pool opens May 1.");
    expect(text).not.toContain("contractor quote");
  });

  it("reads and writes nothing while the community's switch is off", async () => {
    rows.hoa_organizations[0]!.ai_memory_enabled = false;
    rows.ai_memories = [mem({ id: "1", fact: "The pool opens on May 1." })];
    turns = [{ toolUses: [{ id: "t1", name: "remember", input: { fact: "x", kind: "fact", scope: "board" } }] }, { text: "ok" }];
    await chat({ message: "Remember the gate is blue" });
    expect(systemTexts().join("\n")).not.toContain("WHAT YOU REMEMBER");
    expect(llmCalls[0].tools).toBeUndefined();
    expect(created("ai_memories")).toEqual([]);
  });

  it("reads and writes nothing while the person's switch is off", async () => {
    rows.ai_person_profiles = [{ id: "p1", user: ME, organization: HOME, memory_enabled: false }];
    rows.ai_memories = [mem({ id: "1", fact: "The pool opens on May 1." })];
    turns = [{ text: "ok" }];
    await chat({ message: "Remember the pool opens May 1" });
    expect(systemTexts().join("\n")).not.toContain("WHAT YOU REMEMBER");
    expect(llmCalls[0].tools).toBeUndefined();
  });

  it("attaches remember and forget only when the message asks, and not on a records answer", async () => {
    turns = [{ text: "ok" }, { text: "ok" }, { text: "ok" }];
    await chat({ message: "When is the pool open?" });
    expect(llmCalls[0].tools).toBeUndefined();
    await chat({ message: "From now on, sign notices as the board" });
    expect(llmCalls[1].tools).toEqual(MEMORY_TOOLS);
    await chat({ message: "Never mention fines in a notice" });
    expect(llmCalls[2].tools).toEqual(MEMORY_TOOLS);
  });

  it("saves a memory at once and streams a receipt", async () => {
    turns = [
      { toolUses: [{ id: "t1", name: "remember", input: { fact: "Always cc the manager on vendor invoices.", kind: "instruction", scope: "board", money: false, about_type: "community", about_id: null, about_label: null, replaces: null } }] },
      { text: "Noted." },
    ];
    const { events } = await chat({ message: "Always cc the manager on vendor invoices" });
    const [row] = created("ai_memories");
    expect(row!.payload).toMatchObject({ organization: HOME, user: null, kind: "instruction", taught_by: ME, written_by: "assistant", learned_via: "chat", status: "active" });
    const receipt = events.find((e) => e.type === "memory");
    expect(receipt).toEqual({
      type: "memory",
      memory: { op: "remembered", id: "new-3", scope: "board", text: "Always cc the manager on vendor invoices.", kind: "instruction", aboutLabel: null, replacedId: null },
    });
    expect(created("ai_messages")[0]!.payload).toMatchObject({ role: "user" });
    expect(row!.payload.source_message).toBeTruthy();
  });

  it("refuses a resident and a secret with a reason the model can relay, and saves nothing", async () => {
    turns = [
      {
        toolUses: [
          { id: "t1", name: "remember", input: { fact: "Dana in unit 12 pays late.", kind: "fact", scope: "board", money: false, about_type: "resident", about_id: null, about_label: null, replaces: null } },
          { id: "t2", name: "remember", input: { fact: "The alarm password is hunter2.", kind: "fact", scope: "board", money: false, about_type: "community", about_id: null, about_label: null, replaces: null } },
        ],
      },
      { text: "I can't keep those." },
    ];
    const { events } = await chat({ message: "Remember these two things" });
    expect(created("ai_memories")).toEqual([]);
    expect(events.some((e) => e.type === "memory")).toBe(false);
    const results = llmCalls[1].messages.at(-1).content;
    expect(results.map((r: any) => r.is_error)).toEqual([true, true]);
    expect(results[0].content).toContain("member, a household or a unit");
    expect(results[1].content).toContain("password");
  });

  it("forgets one memory, keeping the row, and streams the receipt", async () => {
    rows.ai_memories = [mem({ id: "7", fact: "The pool opens on May 1." })];
    turns = [{ toolUses: [{ id: "t1", name: "forget", input: { id: "m7" } }] }, { text: "Forgotten." }];
    const { events } = await chat({ message: "Forget the pool date" });
    expect(rows.ai_memories[0]).toMatchObject({ status: "forgotten", forgotten_by: ME });
    expect(events.find((e) => e.type === "memory")!.memory).toMatchObject({ op: "forgotten", id: "7", scope: "board" });
  });

  it("rides a memory about the record in focus with its context, at most 8", async () => {
    rows.ai_memories = Array.from({ length: 10 }, (_, i) =>
      mem({ id: String(100 + i), fact: `Acme note ${i}.`, kind: "recap", about_type: "vendor", about_id: "v-9", date_created: `2026-12-0${(i % 9) + 1}T00:00:00Z` }),
    );
    rows.ai_memories.push(mem({ id: "200", fact: "About another vendor.", about_type: "vendor", about_id: "v-1" }));
    turns = [{ text: "ok" }];
    await chat({ context: { entityType: "vendor", entityId: "v-9", label: "Acme Pools" } });
    const block = systemTexts().find((t: string) => t.includes("WHAT YOU REMEMBER ABOUT THIS"));
    expect((block.match(/Earlier conversation/g) ?? []).length).toBe(8);
    expect(block).not.toContain("another vendor");
  });
});
