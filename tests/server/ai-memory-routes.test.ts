/**
 * /api/ai/memories (docs/plan-ai-companion.md §3.2): the review page's list,
 * the scope switch, forget, and the two switches, against an in-memory Directus.
 * No model, no mail.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query?: unknown) => ({ op: "read", collection, query }),
  createItem: (collection: string, payload: unknown) => ({ op: "create", collection, payload }),
  updateItem: (collection: string, id: string, payload: unknown) => ({ op: "updateOne", collection, id, payload }),
  updateItems: (collection: string, ids: string[], payload: unknown) => ({ op: "updateMany", collection, ids, payload }),
}));

const HOME = "org-home";
const ME = "user-me";
let db: Record<string, any[]>;
let actorsOf: Record<string, string[]>;
let gated: string[];
let failUpdateMany = false;

const mem = (o: Record<string, any>) => ({ organization: HOME, user: null, kind: "fact", status: "active", money: false, taught_by: "user-other", date_created: "2026-12-01T00:00:00Z", ...o });

function matches(r: any, filter: any): boolean {
  return Object.entries(filter ?? {}).every(([k, c]: [string, any]) => {
    if (k === "_or") return c.some((x: any) => matches(r, x));
    if (c?._null !== undefined) return (r[k] == null) === c._null;
    if (c?._eq !== undefined) return String(r[k]) === String(c._eq);
    return true;
  });
}

beforeEach(() => {
  vi.resetModules();
  gated = [];
  failUpdateMany = false;
  actorsOf = { [ME]: ["member"] };
  db = {
    hoa_organizations: [{ id: HOME }],
    ai_person_profiles: [],
    ai_memories: [
      mem({ id: "1", fact: "The pool opens May 1." }),
      mem({ id: "2", fact: "Quote for the roof is 40k.", money: true }),
      mem({ id: "3", fact: "Call me Pete.", user: ME, taught_by: ME }),
      mem({ id: "4", fact: "Someone else's.", user: "user-other" }),
      mem({ id: "5", fact: "Mine, taught just now.", taught_by: ME, date_created: new Date().toISOString() }),
      mem({ id: "6", fact: "Old and forgotten.", status: "forgotten" }),
    ],
  };
  let seq = 100;
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("getRouterParam", (e: any, k: string) => e.__params?.[k]);
  vi.stubGlobal("getQuery", (e: any) => e.__query ?? {});
  vi.stubGlobal("readBody", async (e: any) => e.__body ?? {});
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("requireUserSession", async (e: any) => ({ user: { id: e.__user ?? ME } }));
  vi.stubGlobal("requireOrgComposeAccess", async (e: any, orgId: string) => {
    gated.push("role");
    if (orgId !== HOME) throw Object.assign(new Error("no"), { statusCode: 403 });
    return actorsOf[e.__user ?? ME] ?? ["member"];
  });
  vi.stubGlobal("requireAiAccess", async (_e: any, surface: string) => {
    gated.push(`ai:${surface}`);
  });
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (d: any) => {
      const all = (db[d.collection] ||= []);
      if (d.op === "read") return all.filter((r) => matches(r, d.query?.filter)).slice(0, d.query?.limit ?? 1000);
      if (d.op === "create") {
        const row = { id: `new-${++seq}`, ...d.payload };
        all.push(row);
        return row;
      }
      if (d.op === "updateMany") {
        if (failUpdateMany) throw new Error("boom");
        for (const r of all) if (d.ids.map(String).includes(String(r.id))) Object.assign(r, d.payload);
        return;
      }
      const row = all.find((r) => String(r.id) === String(d.id));
      if (row) Object.assign(row, d.payload);
      return row;
    },
  }));
});

const LOADERS: Record<string, () => Promise<any>> = {
  "index.get": () => import("#core/server/api/ai/memories/index.get"),
  "[id].patch": () => import("#core/server/api/ai/memories/[id].patch"),
  "[id].delete": () => import("#core/server/api/ai/memories/[id].delete"),
  "settings.patch": () => import("#core/server/api/ai/memories/settings.patch"),
};
const load = async (rel: string) => (await LOADERS[rel]!()).default as any;
const ev = (o: Record<string, any>) => ({ __user: ME, ...o });
const get = async (e: any = {}) => (await load("index.get"))(ev({ __query: { orgId: HOME }, ...e }));

describe("GET /api/ai/memories", () => {
  it("runs the role gate then the assistant gate", async () => {
    await get();
    expect(gated).toEqual(["role", "ai:assistant"]);
  });

  it("lists the board's and the person's own, grouped, without forgotten rows or another person's", async () => {
    actorsOf[ME] = ["admin", "member"];
    const out = await get();
    expect(out.board.map((m: any) => m.id).sort()).toEqual(["1", "2", "5"]);
    expect(out.mine.map((m: any) => m.id)).toEqual(["3"]);
    expect(out.board.find((m: any) => m.id === "1")).toMatchObject({ scope: "board", text: "The pool opens May 1.", canForget: true, canShare: false });
    expect(out.mine[0]).toMatchObject({ scope: "me", canShare: true, canForget: true });
  });

  it("keeps money memories from a role that does not see money", async () => {
    const out = await get();
    expect(out.board.map((m: any) => m.id)).not.toContain("2");
  });

  it("still lists while a switch is off, and says which is off", async () => {
    db.hoa_organizations[0]!.ai_memory_enabled = false;
    const out = await get();
    expect(out.switches).toEqual({ community: false, person: true });
    expect(out.board.map((m: any) => m.id).sort()).toEqual(["1", "5"]);
    expect(out.mine.map((m: any) => m.id)).toEqual(["3"]);
    db.hoa_organizations[0]!.ai_memory_enabled = true;
    db.ai_person_profiles = [{ id: "p", user: ME, organization: HOME, memory_enabled: false }];
    const again = await get();
    expect(again.switches).toEqual({ community: true, person: false });
    expect(again.mine).toHaveLength(1);
  });

  it("says whether the staff assistant's audience includes management, and marks what was learned overnight", async () => {
    expect((await get()).managementReads).toBe(true);
    db.hoa_organizations[0]!.ai_access = { v: 1, audiences: { assistant: ["board"] } };
    expect((await get()).managementReads).toBe(false);
    db.ai_memories[0]!.learned_via = "nightly";
    expect((await get()).board.find((m: any) => m.id === "1")).toMatchObject({ learnedVia: "nightly", reviewedAt: null });
  });

  it("stamps the person's own learned notes as seen after answering, and still shows them as new", async () => {
    db.ai_memories.push(mem({ id: "7", fact: "Learned.", user: ME, learned_via: "nightly", reviewed_at: null }));
    db.ai_memories.push(mem({ id: "8", fact: "Seen.", user: ME, learned_via: "recap", reviewed_at: "2026-12-02T00:00:00Z" }));
    const out = await get();
    expect(out.mine.find((m: any) => m.id === "7")).toMatchObject({ learnedVia: "nightly", reviewedAt: null });
    expect(db.ai_memories.find((r) => r.id === "7")!.reviewed_at).toBeTruthy();
    expect(db.ai_memories.find((r) => r.id === "8")!.reviewed_at).toBe("2026-12-02T00:00:00Z");
    expect(db.ai_memories.find((r) => r.id === "3")!.reviewed_at).toBeUndefined();
    expect((await get()).mine.find((m: any) => m.id === "7")!.reviewedAt).toBeTruthy();
  });

  it("answers even when stamping the learned notes fails", async () => {
    db.ai_memories.push(mem({ id: "7", fact: "Learned.", user: ME, learned_via: "recap", reviewed_at: null }));
    failUpdateMany = true;
    const out = await get();
    expect(out.mine.map((m: any) => m.id)).toContain("7");
  });

  it("shows the background settings to an admin only", async () => {
    expect((await get()).background).toBeUndefined();
    actorsOf[ME] = ["admin", "member"];
    expect((await get()).background).toEqual({ enabled: true, cap: null });
  });

  it("needs an orgId and refuses another community", async () => {
    await expect((await load("index.get"))(ev({ __query: {} }))).rejects.toMatchObject({ statusCode: 400 });
    await expect((await load("index.get"))(ev({ __query: { orgId: "other" } }))).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("DELETE /api/ai/memories/:id (forget)", () => {
  const del = async (id: string, user = ME) => (await load("[id].delete"))(ev({ __user: user, __params: { id }, __query: { orgId: HOME } }));

  it("forgets the person's own and keeps the row", async () => {
    expect(await del("3")).toEqual({ id: "3", forgotten: true });
    expect(db.ai_memories.find((r) => r.id === "3")).toMatchObject({ status: "forgotten", forgotten_by: ME });
  });

  it("refuses a plain member forgetting a board memory", async () => {
    await expect(del("1")).rejects.toMatchObject({ statusCode: 403 });
    expect(db.ai_memories.find((r) => r.id === "1")!.status).toBe("active");
  });

  it("lets an officer, an admin, or the teacher within a day forget a board memory", async () => {
    actorsOf[ME] = ["member", "board_president"];
    await del("1");
    expect(db.ai_memories.find((r) => r.id === "1")!.status).toBe("forgotten");
    actorsOf[ME] = ["admin", "member"];
    await del("2");
    expect(db.ai_memories.find((r) => r.id === "2")!.status).toBe("forgotten");
    actorsOf[ME] = ["member"];
    await del("5"); // taught by ME just now
    expect(db.ai_memories.find((r) => r.id === "5")!.status).toBe("forgotten");
  });

  it("answers 404 for another person's memory, a money one they can't read, or a missing one", async () => {
    await expect(del("4")).rejects.toMatchObject({ statusCode: 404 });
    await expect(del("2")).rejects.toMatchObject({ statusCode: 404 });
    await expect(del("999")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("still forgets while memory is off", async () => {
    db.hoa_organizations[0]!.ai_memory_enabled = false;
    await del("3");
    expect(db.ai_memories.find((r) => r.id === "3")!.status).toBe("forgotten");
  });
});

describe("PATCH /api/ai/memories/:id (scope)", () => {
  const patch = async (id: string, scope: string, user = ME) => (await load("[id].patch"))(ev({ __user: user, __params: { id }, __body: { orgId: HOME, scope } }));

  it("Keep This to Me: the teacher of a board memory", async () => {
    const out = await patch("5", "me");
    expect(db.ai_memories.find((r) => r.id === "5")!.user).toBe(ME);
    expect(out.memory).toMatchObject({ id: "5", scope: "me" });
  });

  it("Share With the Board: the owner of a personal memory", async () => {
    await patch("3", "board");
    expect(db.ai_memories.find((r) => r.id === "3")!.user).toBeNull();
  });

  it("refuses anyone else", async () => {
    await expect(patch("1", "me")).rejects.toMatchObject({ statusCode: 403 }); // taught by someone else
    await expect(patch("4", "board")).rejects.toMatchObject({ statusCode: 404 }); // not theirs to see
  });

  it("needs a scope, and still switches scope while memory is off", async () => {
    await expect(patch("3", "everyone")).rejects.toMatchObject({ statusCode: 400 });
    db.ai_person_profiles = [{ id: "p", user: ME, organization: HOME, memory_enabled: false }];
    await patch("3", "board");
    expect(db.ai_memories.find((r) => r.id === "3")!.user).toBeNull();
  });
});

describe("Undo", () => {
  const del = async (id: string) => (await load("[id].delete"))(ev({ __params: { id }, __query: { orgId: HOME } }));

  it("brings back the memory a forgotten correction replaced", async () => {
    db.ai_memories.push(mem({ id: "20", fact: "Pool opens May 1.", status: "superseded", superseded_by: "21", taught_by: ME }));
    db.ai_memories.push(mem({ id: "21", fact: "Pool opens May 15.", taught_by: ME, date_created: new Date().toISOString() }));
    await del("21");
    expect(db.ai_memories.find((r) => r.id === "21")!.status).toBe("forgotten");
    expect(db.ai_memories.find((r) => r.id === "20")).toMatchObject({ status: "active", superseded_by: null });
  });

  it("marks a repeat as already remembered, so its receipt has no Undo to misfire", async () => {
    const { rememberMemory } = await import("#core/server/utils/ai-memory");
    const known = db.ai_memories.filter((r) => r.id === "1").map((r) => ({ ...r, id: "1" }));
    const res = await rememberMemory({ orgId: HOME, userId: ME, actors: ["admin"], on: true, known: known as any }, { fact: "The pool opens May 1.", scope: "board" });
    expect(res.receipt).toMatchObject({ id: "1", existing: true });
    expect(db.ai_memories.filter((r) => r.fact === "The pool opens May 1.")).toHaveLength(1);
  });
});

describe("Keep This to Me follows the forget window", () => {
  const patch = async (id: string, scope: string) => (await load("[id].patch"))(ev({ __params: { id }, __body: { orgId: HOME, scope } }));
  it("refuses the teacher after 24 hours, allows them inside it, and allows an officer", async () => {
    db.ai_memories.push(mem({ id: "9", fact: "Old lesson.", taught_by: ME, date_created: "2026-01-01T00:00:00Z" }));
    await expect(patch("9", "me")).rejects.toMatchObject({ statusCode: 403 });
    expect((await patch("5", "me")).memory.scope).toBe("me");
    actorsOf[ME] = ["member", "board_secretary"];
    expect((await patch("9", "me")).memory.scope).toBe("me");
  });
});

describe("PATCH /api/ai/memories/settings", () => {
  const set = async (body: Record<string, any>, user = ME) => (await load("settings.patch"))(ev({ __user: user, __body: { orgId: HOME, ...body } }));

  it("turns the person's switch off and on, making their profile row if they have none", async () => {
    expect(await set({ person: false })).toEqual({ switches: { community: true, person: false } });
    expect(db.ai_person_profiles).toEqual([expect.objectContaining({ user: ME, organization: HOME, memory_enabled: false })]);
    expect(await set({ person: true })).toEqual({ switches: { community: true, person: true } });
    expect(db.ai_person_profiles).toHaveLength(1);
  });

  it("lets only an admin turn the community's switch", async () => {
    await expect(set({ community: false })).rejects.toMatchObject({ statusCode: 403 });
    actorsOf[ME] = ["admin", "member"];
    expect(await set({ community: false })).toMatchObject({ switches: { community: false, person: true } });
    expect(db.hoa_organizations[0]!.ai_memory_enabled).toBe(false);
  });

  it("saves the background switch and daily ceiling for an admin only, and checks the ceiling", async () => {
    await expect(set({ background: false })).rejects.toMatchObject({ statusCode: 403 });
    await expect(set({ backgroundCap: 50 })).rejects.toMatchObject({ statusCode: 403 });
    actorsOf[ME] = ["admin", "member"];
    expect(await set({ background: false, backgroundCap: "120" })).toMatchObject({ background: { enabled: false, cap: 120 } });
    expect(db.hoa_organizations[0]).toMatchObject({ ai_background_enabled: false, ai_background_daily_cap: 120 });
    expect(await set({ backgroundCap: "" })).toMatchObject({ background: { cap: null } });
    expect(await set({ backgroundCap: 0 })).toMatchObject({ background: { cap: 0 } });
    for (const bad of [-1, 100001, 1.5, "abc"]) await expect(set({ backgroundCap: bad })).rejects.toMatchObject({ statusCode: 400 });
    expect(db.hoa_organizations[0]!.ai_background_daily_cap).toBe(0);
  });

  it("needs one of the two", async () => {
    await expect(set({})).rejects.toMatchObject({ statusCode: 400 });
  });
});
