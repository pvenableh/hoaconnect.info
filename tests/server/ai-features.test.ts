/**
 * "Off means off" on the server (docs/spec-calm-shell.md 6b to 6d): every route
 * under core/server/api/ai checks its switch after its role gate, through
 * requireAiAccess (a person's surface, docs/plan-ai-access.md §3.3) or
 * requireFeature; requireFeature answers 403 "Feature off" with the state; the two crons
 * skip an org whose Notices feature is off.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const API = join(process.cwd(), "core/server/api/ai");
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
const FILES = walk(API).map((f) => relative(API, f).replace(/\\/g, "/"));

/** The gate each route calls: the AI surface for a person's route (§3.3), else the feature key (spec 6b). */
function expectedCall(rel: string): string {
  // Open at the end: a route that calls a model adds `{ spends: true }`.
  const surface = (name: string) => `requireAiAccess(event, "${name}", orgId`;
  const feature = (key: string) => `requireFeature(event, "${key}", orgId)`;
  if (rel.startsWith("director/")) return surface("director");
  if (rel === "notices/index.get.ts") return feature("attention"); // facts, not AI (§2.12)
  if (rel.startsWith("notices/") || rel.startsWith("actions/")) return surface("notices");
  if (rel === "draft.post.ts") return surface("draft");
  if (rel === "ask.post.ts") return surface("ask");
  if (rel === "autonomy.get.ts" || rel === "autonomy.post.ts" || rel.startsWith("credits")) return feature("ai");
  return surface("assistant"); // chat, conversations/**, messages, suggestions
}

const CRONS = ["notices/check.ts", "actions/expire-stale.ts"];
// The fallback for people without the assistant: no AI gate, its own seat check (§3.5).
const OPEN = ["prompts.get.ts"];
// A meeting's room needs only an admin or a seat, not the assistant (docs/spec-community-simple.md §5.1).
const ROOMS = ["director/sessions/index.get.ts", "director/sessions/index.post.ts", "director/sessions/[id]/index.get.ts", "director/sessions/[id]/index.post.ts"];
// The platform's own sweep of old history text (§2.19): no community's switch applies.
const PLATFORM = ["activity/expire.ts"];
// The role gate each non-cron route runs first (they read who is asking, then the feature).
const ROLE_GATES = ["requireOrgComposeAccess(", "if (!allowed)", "canViewLedger(viewer)"];

describe("routes under /api/ai", () => {
  it("covers all 43 files", () => expect(FILES).toHaveLength(43));

  for (const rel of FILES.filter((f) => !CRONS.includes(f) && !OPEN.includes(f) && !PLATFORM.includes(f) && !ROOMS.includes(f))) {
    it(`${rel} calls ${expectedCall(rel)} after its role gate`, () => {
      const src = readFileSync(join(API, rel), "utf8");
      const call = expectedCall(rel);
      expect(src, "gate line").toContain(call);
      const at = src.indexOf(call);
      const gate = Math.max(...ROLE_GATES.map((g) => src.lastIndexOf(g, at)));
      expect(gate, "a role gate comes before the AI check").toBeGreaterThan(-1);
    });
  }

  for (const rel of ROOMS) {
    it(`${rel} opens a room without the assistant`, () => {
      const src = readFileSync(join(API, rel), "utf8");
      expect(src).not.toContain("requireAiAccess(");
      expect(src).not.toContain("requireFeature(");
    });
  }

  for (const rel of CRONS) {
    it(`${rel} skips orgs with ai_notices off`, () => {
      const src = readFileSync(join(API, rel), "utf8");
      expect(src).toContain('featureIsOn(');
      expect(src).toContain('"ai_notices"');
      expect(src).toContain("readOrgsWithFeatures(");
    });
  }

  it("the sweep entry points keep their auth", () => {
    expect(readFileSync(join(API, "activity/expire.ts"), "utf8")).toContain("await requireCronOrAppAdmin(event)");
    expect(readFileSync(join(API, "notices/check.ts"), "utf8")).toContain("requireCronOrAppAdmin(event)");
    expect(readFileSync(join(API, "actions/expire-stale.ts"), "utf8")).toContain("cronSecretMatches(event)");
  });

  it("every director route is gated to admin or a seated board member", () => {
    for (const rel of FILES.filter((f) => f.startsWith("director/"))) {
      const src = readFileSync(join(API, rel), "utf8");
      expect(src, rel).toMatch(/isAdmin \|\| .*(isCallerActiveBoardMember|isActiveBoardMember)/);
      expect(src, rel).toContain("statusCode: 403");
    }
  });
});

// ── requireFeature itself ───────────────────────────────────────────────────

let orgRow: Record<string, any> | null;
let reads: any[];

beforeEach(async () => {
  vi.resetModules();
  reads = [];
  orgRow = { modules: {}, feature_locks: null };
  vi.doMock("@directus/sdk", () => ({
    readItem: (collection: string, id: string, query: any) => ({ collection, id, query }),
    readItems: (collection: string, query: any) => ({ collection, query }),
  }));
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage || o.message), o));
  vi.stubGlobal("getRouterParam", () => undefined);
  vi.stubGlobal("getQuery", (e: any) => e?.__query ?? {});
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      reads.push(op);
      return orgRow;
    },
  }));
});

const ev = (query: Record<string, string> = { orgId: "o1" }) => ({ context: {}, __query: query }) as any;

describe("requireFeature", () => {
  it("passes when the feature is on and reads the org once per request", async () => {
    const { requireFeature } = await import("#core/server/utils/features");
    const e = ev();
    await requireFeature(e, "ai_ask");
    await requireFeature(e, "ai_notices");
    await requireFeature(e, "ai", "o1");
    expect(reads).toHaveLength(1);
  });

  it("answers 403 Feature off with state off when the admin switched it off", async () => {
    orgRow = { modules: { ai_draft: false } };
    const { requireFeature } = await import("#core/server/utils/features");
    await expect(requireFeature(ev(), "ai_draft")).rejects.toMatchObject({
      statusCode: 403,
      statusMessage: "Feature off",
      data: { feature: "ai_draft", state: "off" },
    });
  });

  it("a master off refuses every child", async () => {
    orgRow = { modules: { ai: false } };
    const { requireFeature } = await import("#core/server/utils/features");
    for (const k of ["ai_ask", "ai_draft", "ai_notices", "ai_director", "ai"] as const) {
      await expect(requireFeature(ev(), k), k).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it("a lock refuses with the reason", async () => {
    orgRow = { modules: {}, feature_locks: { ai: { reason: "Not in your plan", locked_at: "2026-12-06T00:00:00Z" } } };
    const { requireFeature } = await import("#core/server/utils/features");
    await expect(requireFeature(ev(), "ai_ask")).rejects.toMatchObject({
      statusCode: 403,
      data: { feature: "ai_ask", state: "locked", reason: "Not in your plan" },
    });
  });

  it("fails closed: a failed read rejects, it never reads as no locks", async () => {
    vi.stubGlobal("getTypedDirectus", () => ({
      request: async () => {
        throw Object.assign(new Error("directus down"), { response: { status: 503 } });
      },
    }));
    const { requireFeature } = await import("#core/server/utils/features");
    await expect(requireFeature(ev(), "ai_ask")).rejects.toThrow("directus down");
  });

  it("400s without an org id", async () => {
    const { requireFeature } = await import("#core/server/utils/features");
    await expect(requireFeature(ev({}), "ai")).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("a real route with AI off", () => {
  it("credits.get: a wrong-role caller gets 403 first; the right role gets Feature off", async () => {
    orgRow = { modules: { ai: false } };
    let authorized = false;
    vi.stubGlobal("defineEventHandler", (fn: any) => fn);
    vi.stubGlobal("requireUserSession", async () => ({ user: { id: "me" } }));
    vi.stubGlobal("requireOrgComposeAccess", async () => {
      if (!authorized) throw Object.assign(new Error("Not authorized for this organization"), { statusCode: 403 });
      return ["admin"];
    });
    vi.stubGlobal("batchWithAccessSnapshot", async () => null);
    vi.stubGlobal("requireFeature", (await import("#core/server/utils/features")).requireFeature);
    const handler = (await import("#core/server/api/ai/credits.get")).default as any;
    await expect(handler(ev())).rejects.toMatchObject({ statusCode: 403, message: "Not authorized for this organization" });
    authorized = true;
    await expect(handler(ev())).rejects.toMatchObject({ statusCode: 403, statusMessage: "Feature off" });
  });
});

describe("crons", () => {
  it("readOrgsWithFeatures carries modules and feature_locks in the same read", async () => {
    orgRow = null;
    const { readOrgsWithFeatures } = await import("#core/server/utils/features");
    await readOrgsWithFeatures({}, ["id"]);
    expect(reads).toHaveLength(1);
    expect(reads[0].query.fields).toEqual(["id", "modules", "feature_locks"]);
  });
});

describe("AI call sites outside /api/ai", () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
  const cases: Array<[string, string]> = [
    ["core/server/api/email/ai-generate.post.ts", 'requireAiAccess(event, "draft", orgId'],
    ["core/server/api/landing/ai-generate.post.ts", 'requireAiAccess(event, "draft", orgId'],
    ["core/server/api/governing/documents/[id]/suggest-flags.post.ts", 'requireAiAccess(event, "draft", orgId'],
    ["core/server/api/governing/pages/[id]/ocr.post.ts", 'requireAiAccess(event, "draft", orgId'],
    ["core/server/api/org/ai-spend.get.ts", 'requireFeature(event, "ai", orgId)'],
  ];
  for (const [file, call] of cases) {
    it(`${file} calls ${call}`, () => expect(read(file)).toContain(call));
  }
});
