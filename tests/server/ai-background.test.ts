/**
 * Background learning (docs/plan-ai-companion.md §3.9, §8): the ceiling, each
 * switch, the refusals on learned facts, a failed batch, nothing for a community
 * with AI off, and the wallet never debited. The model, the batch API and Directus
 * are stubbed: no paid call, no real batch, no email.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const src = (rel: string) => readFileSync(join(root, rel), "utf8");

// ── A small in-memory Directus ──────────────────────────────────────────────

type Row = Record<string, any>;
let tables: Record<string, Row[]>;
let log: Array<{ op: string; collection: string }>;
let clock: string;
let seq: number;

const matches = (row: Row, filter: any): boolean => {
  if (!filter) return true;
  return Object.entries(filter).every(([k, v]: [string, any]) => {
    if (k === "_and") return v.every((f: any) => matches(row, f));
    if (k === "_or") return v.some((f: any) => matches(row, f));
    const x = row[k];
    return Object.entries(v).every(([op, arg]: [string, any]) => {
      switch (op) {
        case "_eq": return String(x ?? "") === String(arg);
        case "_neq": return String(x ?? "") !== String(arg);
        case "_in": return (arg as any[]).map(String).includes(String(x));
        case "_gte": return String(x ?? "") >= String(arg);
        case "_null": return arg ? x == null : x != null;
        default: throw new Error(`filter op ${op} not stubbed`);
      }
    });
  });
};

let failOrgRead = false;
let failMemoryCreateOn = 0; // the nth memory create throws (1-based), once
let failBatchIdPatch = false;
let memoryCreates = 0;

const fakeDirectus = {
  request: async (op: any) => {
    if (failOrgRead && op.kind === "read" && op.collection === "hoa_organizations") throw new Error("org read down");
    if (op.kind === "create" && op.collection === "ai_memories" && ++memoryCreates === failMemoryCreateOn) throw new Error("memory write down");
    if (failBatchIdPatch && op.kind === "update" && op.collection === "ai_activity" && op.data?.why) throw new Error("patch down");
    log.push({ op: op.kind, collection: op.collection });
    const rows = (tables[op.collection] ??= []);
    if (op.kind === "read") {
      let out = rows.filter((r) => matches(r, op.query?.filter));
      const sort: string | undefined = op.query?.sort?.[0];
      if (sort) {
        const key = sort.replace(/^-/, "");
        out = [...out].sort((a, b) => (String(a[key]) < String(b[key]) ? -1 : 1) * (sort.startsWith("-") ? -1 : 1));
      }
      const limit = op.query?.limit;
      return (limit && limit > 0 ? out.slice(0, limit) : out).map((r) => ({ ...r }));
    }
    if (op.kind === "create") {
      const row = { id: `${op.collection}-${++seq}`, date_created: clock, ...op.data };
      rows.push(row);
      return { ...row };
    }
    if (op.kind === "update") {
      const row = rows.find((r) => String(r.id) === String(op.id));
      Object.assign(row!, op.data);
      return { ...row };
    }
    throw new Error("unknown op");
  },
};

const NOW = new Date("2026-12-17T12:00:00.000Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

let staff: string[];
let batches: Array<{ id: string; requests: Array<{ customId: string; prompt: string }> }>;
let batchStatus: Record<string, string>;
let batchResults: Record<string, any[] | Error>;
let canceled: string[];
let createFails: boolean;

const api = () => ({
  create: async (requests: any[]) => {
    if (createFails) throw new Error("batch API down");
    const b = { id: `batch_${batches.length + 1}`, requests };
    batches.push(b);
    batchStatus[b.id] = "in_progress";
    return { id: b.id };
  },
  get: async (id: string) => {
    if (!batchStatus[id]) throw new Error("not found");
    return { id, status: batchStatus[id] };
  },
  results: async (id: string) => {
    const r = batchResults[id];
    if (r instanceof Error) throw r;
    return r ?? [];
  },
  cancel: async (id: string) => void canceled.push(id),
});

const org = (over: Row = {}) => ({ id: "o1", name: "Test HOA", modules: {}, feature_locks: null, ai_memory_enabled: true, ai_background_enabled: true, ai_background_daily_cap: null, ...over });

/** A conversation with a user message and an assistant reply, the last at `minutesAgo`. */
function conversation(id: string, user: string | null, minutesAgo: number, context: any = null) {
  tables.ai_conversations.push({ id, organization: "o1", user, context });
  tables.ai_messages.push({ id: `${id}-m1`, organization: "o1", conversation: id, role: "user", content: "Our pool vendor is Blue Wave and the pool opens May 1.", date_created: ago(minutesAgo + 1) });
  tables.ai_messages.push({ id: `${id}-m2`, organization: "o1", conversation: id, role: "assistant", content: "Noted.", date_created: ago(minutesAgo) });
}

const ok = (id: string, object: any, usage = { input_tokens: 2000, output_tokens: 200 }) => ({ customId: `bg-${id}`, object, usage });
const GOOD = { recap: "Talked about the pool vendor and its opening date.", facts: [{ fact: "The pool vendor is Blue Wave.", kind: "fact", about_type: "vendor", about_label: "Blue Wave", money: false }] };

beforeEach(() => {
  vi.resetModules();
  tables = { hoa_organizations: [org()], ai_conversations: [], ai_messages: [], ai_activity: [], ai_memories: [], ai_person_profiles: [], ai_wallets: [], ai_transactions: [] };
  log = [];
  clock = NOW.toISOString();
  seq = 0;
  staff = ["u1", "u2", "u3"];
  batches = [];
  batchStatus = {};
  batchResults = {};
  canceled = [];
  createFails = false;
  failOrgRead = false;
  failMemoryCreateOn = 0;
  failBatchIdPatch = false;
  memoryCreates = 0;
  vi.doMock("@directus/sdk", () => {
    const op = (kind: string) => (collection: string, a: any, b?: any) =>
      kind === "read" ? { kind, collection, query: a } : kind === "create" ? { kind, collection, data: a } : { kind, collection, id: a, data: b };
    return { readItems: op("read"), readItem: op("read"), createItem: op("create"), updateItem: op("update") };
  });
  vi.doMock("#core/server/utils/channel-enrollment", () => ({ getOrgChannelEnrollees: async () => staff.map((user) => ({ user, hoa_member: null })) }));
  vi.stubGlobal("getTypedDirectus", () => fakeDirectus);
});

const wasWalletTouched = () => log.some((l) => l.collection === "ai_wallets" || l.collection === "ai_transactions");

// ── The rule, pure ──────────────────────────────────────────────────────────

describe("the ceiling and the switches (pure)", () => {
  it("empty is 40 credits per active staff member; a number is its own; 0 stops", async () => {
    const { backgroundDailyCap, verdictOf } = await import("#core/shared/ai/background");
    expect(backgroundDailyCap(null, 3)).toBe(120);
    expect(backgroundDailyCap("", 3)).toBe(120);
    expect(backgroundDailyCap(undefined, 5)).toBe(200);
    expect(backgroundDailyCap(15, 3)).toBe(15);
    expect(backgroundDailyCap("25", 3)).toBe(25);
    expect(backgroundDailyCap(0, 3)).toBe(0);
    expect(verdictOf({ off: null, cap: 0, spentToday: 0 })).toMatchObject({ allowed: false, why: "ceiling" });
  });

  it("is reached at the cap, not past it", async () => {
    const { verdictOf } = await import("#core/shared/ai/background");
    expect(verdictOf({ off: null, cap: 100, spentToday: 99 })).toMatchObject({ allowed: true, left: 1 });
    expect(verdictOf({ off: null, cap: 100, spentToday: 100 })).toMatchObject({ allowed: false, why: "ceiling", left: 0 });
  });

  it("each switch turns it off, and unset reads as on", async () => {
    const { switchOff } = await import("#core/shared/ai/background");
    expect(switchOff(org())).toBeNull();
    expect(switchOff({ id: "o1", modules: {} })).toBeNull();
    expect(switchOff(org({ modules: { ai: false } }))).toBe("ai_off");
    expect(switchOff(org({ modules: { ai_ask: false } }))).toBe("ai_off");
    expect(switchOff(org({ ai_memory_enabled: false }))).toBe("memory_off");
    expect(switchOff(org({ ai_background_enabled: false }))).toBe("background_off");
  });
});

describe("what learned facts may keep (pure)", () => {
  it("keeps a community fact and a recap, at most 3 facts", async () => {
    const { screenLearned } = await import("#core/shared/ai/background");
    const facts = Array.from({ length: 5 }, (_, i) => ({ fact: `Fact ${i}`, kind: "fact", about_type: "community", about_label: null, money: false }));
    const r = screenLearned({ recap: "Two lines.", facts });
    expect(r.recap).toBe("Two lines.");
    expect(r.facts).toHaveLength(3);
  });

  it("refuses anything about a resident, however the model says it", async () => {
    const { screenLearned } = await import("#core/shared/ai/background");
    const r = screenLearned({
      recap: "ok",
      facts: [
        { fact: "Mrs. Lee pays late.", kind: "fact", about_type: "member", about_label: "Mrs. Lee", money: true },
        { fact: "Unit 4B has a dog.", kind: "fact", about_type: "community", about_label: null, money: false },
        { fact: "The owner of the house prefers email.", kind: "preference", about_type: "household", about_label: null, money: false },
        { fact: "The pool vendor is Blue Wave.", kind: "fact", about_type: "vendor", about_label: "Blue Wave", money: false },
      ],
    });
    expect(r.facts.map((f) => f.fact)).toEqual(["The pool vendor is Blue Wave."]);
    expect(r.refused).toBe(3);
  });

  it("drops a fact the model flagged as money", async () => {
    const { screenLearned } = await import("#core/shared/ai/background");
    const r = screenLearned({ recap: "r", facts: [{ fact: "Dues rise 5 percent.", kind: "decision", about_type: "community", about_label: null, money: true }] });
    expect(r.facts).toEqual([]);
    expect(r.refused).toBe(1);
  });

  it("refuses a secret, in a fact or in the recap", async () => {
    const { screenLearned } = await import("#core/shared/ai/background");
    const r = screenLearned({
      recap: "The gate code is 4412 for the pool.",
      facts: [
        { fact: "The alarm password is hunter2.", kind: "fact", about_type: "community", about_label: null, money: false },
        { fact: "Routing number is 021000021.", kind: "fact", about_type: "vendor", about_label: null, money: true },
        { fact: "Board meets on the second Tuesday.", kind: "fact", about_type: "meeting", about_label: null, money: false },
      ],
    });
    expect(r.recap).toBeNull();
    expect(r.facts.map((f) => f.fact)).toEqual(["Board meets on the second Tuesday."]);
  });

  it("survives a bad shape", async () => {
    const { screenLearned } = await import("#core/shared/ai/background");
    expect(screenLearned(null)).toEqual({ recap: null, facts: [], refused: 0 });
    expect(screenLearned({ recap: 5, facts: "no" })).toMatchObject({ facts: [] });
  });
});

// ── The guard ───────────────────────────────────────────────────────────────

describe("the guard", () => {
  const spend = (credits: number, route = "done", when = NOW.toISOString(), orgId = "o1") =>
    tables.ai_activity.push({ id: `a${seq++}`, organization: orgId, surface: "background", route, credits, date_created: when });

  it("empty cap is 40 per active staff member, read from the staff count", async () => {
    const { backgroundVerdictFor } = await import("#core/server/utils/ai-background-guard");
    expect(await backgroundVerdictFor(org(), NOW)).toMatchObject({ allowed: true, cap: 120, left: 120 });
    staff = ["u1"];
    expect(await backgroundVerdictFor(org(), NOW)).toMatchObject({ cap: 40 });
  });

  it("reads a set cap without counting staff, and 0 stops without reading spend", async () => {
    const { backgroundVerdictFor } = await import("#core/server/utils/ai-background-guard");
    expect(await backgroundVerdictFor(org({ ai_background_daily_cap: 10 }), NOW)).toMatchObject({ allowed: true, cap: 10 });
    log = [];
    expect(await backgroundVerdictFor(org({ ai_background_daily_cap: 0 }), NOW)).toMatchObject({ allowed: false, why: "ceiling", cap: 0 });
    expect(log).toHaveLength(0);
  });

  it("stops at the ceiling, counting waiting and collected requests, not failed ones or yesterday's", async () => {
    const { backgroundVerdictFor } = await import("#core/server/utils/ai-background-guard");
    spend(50, "done");
    spend(60, "queued");
    spend(500, "failed");
    spend(500, "done", "2026-12-16T23:59:00.000Z");
    spend(500, "done", NOW.toISOString(), "o2");
    expect(await backgroundVerdictFor(org(), NOW)).toMatchObject({ allowed: true, spentToday: 110, left: 10 });
    spend(10, "done");
    expect(await backgroundVerdictFor(org(), NOW)).toMatchObject({ allowed: false, why: "ceiling", spentToday: 120 });
  });

  it.each([
    ["AI off", { modules: { ai: false } }, "ai_off"],
    ["the assistant off", { modules: { ai_ask: false } }, "ai_off"],
    ["memory off", { ai_memory_enabled: false }, "memory_off"],
    ["background off", { ai_background_enabled: false }, "background_off"],
    ["a demo community", { is_demo: true }, "demo"],
  ])("%s: not allowed, and nothing is read", async (_n, over, why) => {
    const { backgroundVerdictFor } = await import("#core/server/utils/ai-background-guard");
    expect(await backgroundVerdictFor(org(over as any), NOW)).toMatchObject({ allowed: false, why });
    expect(log).toHaveLength(0);
  });

  it("fails closed when the spend cannot be read", async () => {
    vi.stubGlobal("getTypedDirectus", () => ({ request: async () => { throw new Error("503"); } }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { backgroundVerdictFor } = await import("#core/server/utils/ai-background-guard");
    expect(await backgroundVerdictFor(org(), NOW)).toMatchObject({ allowed: false });
  });
});

// ── Sending ─────────────────────────────────────────────────────────────────

describe("sending a batch", () => {
  const send = async (o = org(), via: "recap" | "nightly" = "recap") => {
    const { sendForOrg } = await import("#core/server/utils/ai-memory-learn");
    return sendForOrg(o, via, { api: api() as any, now: NOW });
  };

  it("sends the conversations quiet for 45 minutes, and reserves their cost", async () => {
    conversation("c1", "u1", 50);
    conversation("c2", "u2", 10);
    const r = await send();
    expect(r).toMatchObject({ considered: 1, queued: 1 });
    expect(batches).toHaveLength(1);
    expect(batches[0].requests.map((x) => x.customId)).toEqual(["bg-c1"]);
    expect(tables.ai_activity).toHaveLength(1);
    expect(tables.ai_activity[0]).toMatchObject({ surface: "background", route: "queued", why: "batch_1", conversation: "c1", user: "u1", transaction: null, entity_type: "recap" });
    expect(tables.ai_activity[0].credits).toBeGreaterThan(0);
    expect(wasWalletTouched()).toBe(false);
  });

  it("does not send the same conversation twice, but does once it speaks again", async () => {
    conversation("c1", "u1", 50);
    await send();
    expect((await send()).queued).toBe(0);
    tables.ai_messages.push({ id: "late", organization: "o1", conversation: "c1", role: "user", content: "One more thing.", date_created: ago(46) });
    clock = ago(40); // a row made before that message does not count for it
    tables.ai_activity[0].date_created = ago(48);
    expect((await send()).queued).toBe(1);
  });

  it.each([
    ["AI off", { modules: { ai: false } }, "ai_off"],
    ["memory off", { ai_memory_enabled: false }, "memory_off"],
    ["background off", { ai_background_enabled: false }, "background_off"],
    ["a ceiling of 0", { ai_background_daily_cap: 0 }, "ceiling"],
    ["a demo community", { is_demo: true }, "demo"],
  ])("%s: no batch, no reads of conversations, no rows", async (_n, over, why) => {
    conversation("c1", "u1", 50);
    log = [];
    const r = await send(org(over as any));
    expect(r.skipped).toBe(why);
    expect(batches).toHaveLength(0);
    expect(tables.ai_activity).toHaveLength(0);
    expect(log.filter((l) => l.collection === "ai_messages" || l.collection === "ai_conversations")).toHaveLength(0);
  });

  it("leaves out a person whose own memory switch is off, and an ownerless conversation", async () => {
    conversation("c1", "u1", 50);
    conversation("c2", "u2", 50);
    conversation("c3", null, 50);
    tables.ai_person_profiles.push({ id: "p1", organization: "o1", user: "u1", memory_enabled: false });
    const r = await send();
    expect(batches[0].requests.map((x) => x.customId)).toEqual(["bg-c2"]);
    expect(r.left).toBe(2);
  });

  it("stops when the day's room is used up, mid-run", async () => {
    for (let i = 0; i < 6; i++) conversation(`c${i}`, "u1", 50 + i);
    const { reservationCredits } = await import("#core/server/utils/ai-memory-learn");
    const one = reservationCredits(400);
    const r = await send(org({ ai_background_daily_cap: one * 2 + 1 }));
    expect(r.queued).toBe(2);
    expect(r.left).toBe(4);
    // and the next run finds no room for another
    expect((await send(org({ ai_background_daily_cap: one * 2 + 1 }))).queued).toBe(0);
    expect((await send(org({ ai_background_daily_cap: one * 2 }))).skipped).toBe("ceiling");
  });

  it("a quiet pass leaves a conversation that failed twice; the nightly pass tries it once more", async () => {
    conversation("c1", "u1", 50);
    for (let i = 0; i < 2; i++) tables.ai_activity.push({ id: `f${i}`, organization: "o1", surface: "background", route: "failed", conversation: "c1", credits: 0, date_created: ago(30) });
    expect((await send(org(), "recap")).queued).toBe(0);
    expect((await send(org(), "nightly")).queued).toBe(1);
    expect(tables.ai_activity.at(-1)).toMatchObject({ entity_type: "nightly" });
  });

  it("a batch that cannot be created writes no rows", async () => {
    conversation("c1", "u1", 50);
    createFails = true;
    await expect(send()).rejects.toThrow("batch API down");
    // the reservation was written first; with no batch behind it, it is failed at 0
    expect(tables.ai_activity).toHaveLength(1);
    expect(tables.ai_activity[0]).toMatchObject({ route: "failed", credits: 0 });
  });

  it("the spend is recorded before the batch is created", async () => {
    conversation("c1", "u1", 50);
    let seenAtCreate = -1;
    const a = api();
    const create = a.create;
    a.create = async (r: any[]) => {
      seenAtCreate = tables.ai_activity.filter((x) => x.route === "queued").length;
      return create(r);
    };
    const { sendForOrg } = await import("#core/server/utils/ai-memory-learn");
    await sendForOrg(org(), "recap", { api: a as any, now: NOW });
    expect(seenAtCreate).toBe(1);
    expect(tables.ai_activity[0]).toMatchObject({ route: "queued", why: "batch_1" });
  });

  it("a batch whose id cannot be recorded is canceled and its rows failed", async () => {
    conversation("c1", "u1", 50);
    failBatchIdPatch = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(send()).rejects.toThrow("patch down");
    expect(canceled).toEqual(["batch_1"]);
    expect(tables.ai_activity[0]).toMatchObject({ route: "failed", credits: 0 });
  });

  it("leaves out a conversation about a resident's record, and money memories stay out of the prompt", async () => {
    conversation("c1", "u1", 50, { entityType: "violation", entityId: "v1", label: "Fence" });
    conversation("c2", "u1", 50);
    tables.ai_memories.push(
      { id: "m1", organization: "o1", user: "u1", status: "active", fact: "Reserve target is 90k.", money: true, date_created: ago(5) },
      { id: "m2", organization: "o1", user: "u1", status: "active", fact: "Board meets Tuesdays.", money: false, date_created: ago(6) },
    );
    await send();
    expect(batches[0].requests.map((x) => x.customId)).toEqual(["bg-c2"]);
    expect(batches[0].requests[0].prompt).toContain("Board meets Tuesdays.");
    expect(batches[0].requests[0].prompt).not.toContain("Reserve target");
  });

  it("the sweep stops starting communities once its deadline has passed", async () => {
    tables.hoa_organizations = [org({ id: "o1" }), org({ id: "o2" })];
    const { sweep } = await import("#core/server/utils/ai-memory-learn");
    const r = await sweep("recap", { api: api() as any, now: NOW, deadline: Date.now() - 1 });
    expect(r.results).toHaveLength(0);
  });

  it("the sweep skips an org whose AI is off before it reads anything of it", async () => {
    tables.hoa_organizations = [org({ id: "o1", modules: { ai: false } }), org({ id: "o2" })];
    conversation("c1", "u1", 50);
    const { sweep } = await import("#core/server/utils/ai-memory-learn");
    const r = await sweep("recap", { api: api() as any, now: NOW });
    expect(r.results.find((x) => x.organization === "o1")?.skipped).toBe("ai_off");
    expect(r.results.find((x) => x.organization === "o2")?.skipped).toBe("none_quiet");
    expect(batches).toHaveLength(0);
  });

  it("a dry run reports and writes nothing", async () => {
    conversation("c1", "u1", 50);
    const { sendForOrg } = await import("#core/server/utils/ai-memory-learn");
    const r = await sendForOrg(org(), "recap", { api: api() as any, now: NOW, dryRun: true });
    expect(r.queued).toBe(1);
    expect(batches).toHaveLength(0);
    expect(tables.ai_activity).toHaveLength(0);
  });
});

// ── Collecting ──────────────────────────────────────────────────────────────

describe("collecting a batch", () => {
  /** A queued row, as the sender leaves it, with its batch ended and answered. */
  const queue = (convId: string, user = "u1", via = "recap", batch = "b1", when = NOW.toISOString()) => {
    conversation(convId, user, 70);
    tables.ai_activity.push({ id: `q-${convId}`, organization: "o1", user, surface: "background", route: "queued", why: batch, entity_type: via, conversation: convId, credits: 5, date_created: when });
    batchStatus[batch] = "ended";
  };
  const run = async (extra: Row = {}) => {
    const { collect } = await import("#core/server/utils/ai-memory-learn");
    return collect({ api: api() as any, now: NOW, ...extra });
  };

  it("writes the recap and the facts as the person's own, unreviewed, written by the assistant", async () => {
    queue("c1", "u1", "recap");
    batchResults.b1 = [ok("c1", GOOD)];
    const r = await run();
    expect(r).toMatchObject({ applied: 1, failed: 0, memories: 2 });
    const [recap, fact] = tables.ai_memories;
    expect(recap).toMatchObject({ organization: "o1", user: "u1", kind: "recap", written_by: "assistant", learned_via: "recap", reviewed_at: null, status: "active", source_conversation: "c1", taught_by: "u1" });
    expect(fact).toMatchObject({ kind: "fact", fact: "The pool vendor is Blue Wave.", about_type: "vendor", about_label: "Blue Wave", money: false, learned_via: "recap", user: "u1", reviewed_at: null });
    // the row is closed with its real cost, and the wallet was never touched
    expect(tables.ai_activity[0]).toMatchObject({ route: "done", input_tokens: 2000, output_tokens: 200 });
    expect(tables.ai_activity[0].credits).toBeGreaterThan(0);
    expect(wasWalletTouched()).toBe(false);
  });

  it("the nightly pass writes learned_via nightly, and never a money fact", async () => {
    queue("c1", "u1", "nightly");
    batchResults.b1 = [ok("c1", { recap: "r", facts: [
      { fact: "The reserve study is due in March.", kind: "decision", about_type: "document", about_label: null, money: false },
      { fact: "The roof fund holds 40k.", kind: "fact", about_type: "community", about_label: null, money: true },
    ] })];
    await run();
    expect(tables.ai_memories.map((m) => [m.kind, m.learned_via, m.money])).toEqual([["recap", "nightly", false], ["decision", "nightly", false]]);
  });

  it("the resident and secret refusals hold on what a batch brings back", async () => {
    queue("c1");
    batchResults.b1 = [ok("c1", {
      recap: "Short recap.",
      facts: [
        { fact: "Mr. Ortiz in unit 12 complains a lot.", kind: "fact", about_type: "member", about_label: "Mr. Ortiz", money: false },
        { fact: "The gate code is 1234.", kind: "fact", about_type: "space", about_label: "Gate", money: false },
        { fact: "Lot 9 is behind on dues.", kind: "fact", about_type: "community", about_label: null, money: true },
        { fact: "The pool opens May 1.", kind: "fact", about_type: "space", about_label: "Pool", money: false },
      ],
    })];
    await run();
    expect(tables.ai_memories.map((m) => m.fact)).toEqual(["Short recap.", "The pool opens May 1."]);
  });

  it("does not write what is already remembered", async () => {
    queue("c1");
    tables.ai_memories.push({ id: "old", organization: "o1", user: null, status: "active", kind: "fact", fact: "the pool vendor is blue wave." });
    batchResults.b1 = [ok("c1", GOOD)];
    await run();
    expect(tables.ai_memories.map((m) => m.fact)).toEqual(["the pool vendor is blue wave.", GOOD.recap]);
  });

  it("a failed request writes nothing and is recorded as failed, costing nothing", async () => {
    queue("c1");
    batchResults.b1 = [{ customId: "bg-c1", object: null, usage: null, error: "errored: overloaded_error" }];
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await run();
    expect(r).toMatchObject({ failed: 1, applied: 0, memories: 0 });
    expect(tables.ai_memories).toHaveLength(0);
    expect(tables.ai_activity[0]).toMatchObject({ route: "failed", credits: 0 });
  });

  it("a request with no result at all is failed, not left hanging", async () => {
    queue("c1");
    batchResults.b1 = [];
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await run()).toMatchObject({ failed: 1 });
    expect(tables.ai_memories).toHaveLength(0);
  });

  it("a billed answer with no tool call is closed and counted, with nothing written", async () => {
    queue("c1");
    batchResults.b1 = [{ customId: "bg-c1", object: null, usage: { input_tokens: 2000, output_tokens: 50 }, error: "no tool call (max_tokens)" }];
    expect(await run()).toMatchObject({ dropped: 1, failed: 0 });
    expect(tables.ai_memories).toHaveLength(0);
    expect(tables.ai_activity[0].route).toBe("done");
    expect(tables.ai_activity[0].credits).toBeGreaterThan(0);
  });

  it("a malformed answer writes nothing junk", async () => {
    queue("c1");
    batchResults.b1 = [ok("c1", { recap: 42, facts: [{ fact: "", kind: "x" }, null, "str"] })];
    await run();
    expect(tables.ai_memories).toHaveLength(0);
  });

  it("a batch still running waits; one that never ends is canceled and dropped after 26 hours", async () => {
    queue("c1");
    batchStatus.b1 = "in_progress";
    expect(await run()).toMatchObject({ waiting: 1, failed: 0 });
    expect(tables.ai_activity[0].route).toBe("queued");

    tables.ai_activity[0].date_created = new Date(NOW.getTime() - 27 * 3600_000).toISOString();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await run()).toMatchObject({ failed: 1 });
    expect(canceled).toEqual(["b1"]);
    expect(tables.ai_activity[0]).toMatchObject({ route: "failed", credits: 0 });
  });

  it("a batch that cannot be read yet waits; unreadable results wait too, nothing written", async () => {
    queue("c1");
    batchResults.b1 = new Error("503");
    expect(await run()).toMatchObject({ waiting: 1 });
    delete batchStatus.b1; // the API does not know the batch
    expect(await run()).toMatchObject({ waiting: 1 });
    expect(tables.ai_memories).toHaveLength(0);
  });

  it("a person who turned memory off while it ran gets nothing written", async () => {
    queue("c1");
    batchResults.b1 = [ok("c1", GOOD)];
    tables.ai_person_profiles.push({ id: "p1", organization: "o1", user: "u1", memory_enabled: false });
    expect(await run()).toMatchObject({ dropped: 1, memories: 0 });
    expect(tables.ai_memories).toHaveLength(0);
  });

  it.each([
    ["AI off", { modules: { ai: false } }],
    ["memory off", { ai_memory_enabled: false }],
    ["background off", { ai_background_enabled: false }],
    ["marked as a demo", { is_demo: true }],
  ])("a community that turned %s while it ran gets nothing written", async (_n, over) => {
    queue("c1");
    batchResults.b1 = [ok("c1", GOOD)];
    tables.hoa_organizations = [org(over as any)];
    expect(await run()).toMatchObject({ dropped: 1, memories: 0 });
    expect(tables.ai_memories).toHaveLength(0);
  });

  it.each(["member", "household", "unit", "violation", "request"])("writes nothing for a conversation opened on a %s", async (entityType) => {
    queue("c1");
    tables.ai_conversations.find((c) => c.id === "c1")!.context = { entityType, entityId: "x1", label: "Someone" };
    batchResults.b1 = [ok("c1", GOOD)];
    expect(await run()).toMatchObject({ memories: 0 });
    expect(tables.ai_memories).toHaveLength(0);
  });

  it("a recap about a unit named in the context label is not kept", async () => {
    queue("c1");
    tables.ai_conversations.find((c) => c.id === "c1")!.context = { entityType: "vendor", entityId: "v1", label: "Unit 4B plumber" };
    batchResults.b1 = [ok("c1", { recap: "Talked it over.", facts: [] })];
    expect(await run()).toMatchObject({ memories: 0 });
  });

  it("one failed community read leaves every row queued, nothing dropped", async () => {
    queue("c1");
    batchResults.b1 = [ok("c1", GOOD)];
    failOrgRead = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await run()).toMatchObject({ waiting: 1, dropped: 0, applied: 0 });
    expect(tables.ai_activity[0].route).toBe("queued");
    failOrgRead = false;
    expect(await run()).toMatchObject({ applied: 1, memories: 2 });
  });

  it("a write that fails part way leaves the row queued, and the retry writes only the rest", async () => {
    queue("c1");
    batchResults.b1 = [ok("c1", GOOD)];
    failMemoryCreateOn = 2; // the recap lands, the fact does not
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await run()).toMatchObject({ applied: 0, left: 1 });
    expect(tables.ai_activity[0].route).toBe("queued");
    expect(tables.ai_memories).toHaveLength(1);
    expect(await run()).toMatchObject({ applied: 1, memories: 1 });
    expect(tables.ai_memories).toHaveLength(2);
  });

  it("a second poll does not write it twice", async () => {
    queue("c1");
    batchResults.b1 = [ok("c1", GOOD)];
    await run();
    const n = tables.ai_memories.length;
    expect(await run()).toMatchObject({ applied: 0 });
    expect(tables.ai_memories).toHaveLength(n);
  });

  it("one failed request does not stop the others in its batch", async () => {
    queue("c1");
    queue("c2", "u2");
    batchResults.b1 = [{ customId: "bg-c1", object: null, usage: null, error: "expired" }, ok("c2", GOOD)];
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await run();
    expect(r).toMatchObject({ failed: 1, applied: 1 });
    expect(tables.ai_memories.every((m) => m.user === "u2")).toBe(true);
  });

  it("a failed conversation is picked up again by the next quiet pass", async () => {
    queue("c1");
    batchResults.b1 = [{ customId: "bg-c1", object: null, usage: null, error: "expired" }];
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await run();
    clock = NOW.toISOString();
    const { sendForOrg } = await import("#core/server/utils/ai-memory-learn");
    // the failed row was made after the conversation's last message; it is not "handled"
    expect((await sendForOrg(org(), "recap", { api: api() as any, now: NOW })).queued).toBe(1);
  });
});

// ── Who pays, and how it is wired ───────────────────────────────────────────

describe("the platform pays", () => {
  it("nothing in background learning imports or calls the wallet", () => {
    for (const f of ["core/server/utils/ai-background-guard.ts", "core/server/utils/ai-memory-learn.ts", "core/server/utils/llm/batch.ts", "core/shared/ai/background.ts", "core/server/api/cron/ai-memory-quiet.ts", "core/server/api/cron/ai-memory-nightly.ts", "core/server/api/cron/ai-batches.ts"]) {
      // Code only: the comments say, in words, that the wallet is not touched.
      const code = src(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      expect(code, f).not.toMatch(/ai-wallet|chargeForCompletion|ai_wallets|ai_transactions|getOrCreateWallet|ensurePlanAllowance/);
    }
  });

  it("the cron routes are authenticated, heartbeat-recorded and scheduled in vercel.json and the console", async () => {
    const vercel = JSON.parse(src("vercel.json")).crons as Array<{ path: string; schedule: string }>;
    const { OPS_JOBS } = await import("#core/shared/ops/jobs");
    for (const [file, key] of [["ai-memory-quiet", "ai-memory-quiet"], ["ai-memory-nightly", "ai-memory-nightly"], ["ai-batches", "ai-batches"]]) {
      const text = src(`core/server/api/cron/${file}.ts`);
      expect(text).toContain("requireCronOrAppAdmin(event)");
      expect(text).toContain(`"${key}"`);
      expect(file).not.toMatch(/\.post$/); // Vercel Cron sends GET
      const job = OPS_JOBS.find((j) => j.key === key)!;
      expect(vercel.find((c) => c.path === `/api/cron/${file}`)?.schedule).toBe(job.schedule);
      expect(job.source).toBe(`/api/cron/${file}`);
    }
  });

  it("the sweeps read each community's switches through the shared feature read", () => {
    const text = src("core/server/utils/ai-memory-learn.ts");
    expect(text).toContain("readOrgsWithFeatures(");
    expect(src("core/shared/ai/background.ts")).toContain('featureIsOn(org as any, "ai_ask")');
  });
});

describe("the batch helper", () => {
  it("forces one tool call on the fast model", async () => {
    const { toBatchParams, BATCH_MODEL } = await import("#core/server/utils/llm/batch");
    const p = toBatchParams({ customId: "bg-c1", prompt: "hi" });
    expect(p.custom_id).toBe("bg-c1");
    expect(p.params.model).toBe(BATCH_MODEL);
    expect(BATCH_MODEL).toBe("claude-haiku-4-5");
    expect(p.params.tool_choice).toEqual({ type: "tool", name: "save_recap" });
  });

  it("reads a result line: the tool input and usage, or why there is none", async () => {
    const { outcomeOf } = await import("#core/server/utils/llm/batch");
    const good = outcomeOf({ custom_id: "bg-1", result: { type: "succeeded", message: { usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: "tool_use", input: { recap: "r", facts: [] } }] } } });
    expect(good).toMatchObject({ object: { recap: "r" }, usage: { input_tokens: 10, output_tokens: 5 } });
    expect(outcomeOf({ custom_id: "bg-1", result: { type: "errored", error: { error: { type: "overloaded_error" } } } })).toMatchObject({ object: null, usage: null, error: "errored: overloaded_error" });
    expect(outcomeOf({ custom_id: "bg-1", result: { type: "expired" } })).toMatchObject({ object: null, error: "expired" });
    expect(outcomeOf({ custom_id: "bg-1", result: { type: "succeeded", message: { usage: {}, stop_reason: "max_tokens", content: [{ type: "text" }] } } })).toMatchObject({ object: null, error: "no tool call (max_tokens)" });
  });
});
