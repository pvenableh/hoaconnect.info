/**
 * requireAiAccess through real routes (docs/plan-ai-access.md §4 P2).
 *
 * Real: the routes' role gates, the gate, the access snapshot, the feature
 * read and the resolver. Stubbed: Directus and the model. Every refusal must
 * happen before a model is asked for.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItem: (collection: string, id: string, query?: unknown) => ({ op: "readOne", collection, id, query }),
  readItems: (collection: string, query?: unknown) => ({ op: "read", collection, query }),
  createItem: (collection: string, payload: unknown) => ({ op: "create", collection, payload }),
  updateItem: (collection: string, id: string, payload: unknown) => ({ op: "updateOne", collection, id, payload }),
}));

let modelAsked: number;
vi.mock("#core/server/utils/llm/provider", () => ({
  getLlmProvider: () => {
    modelAsked += 1;
    throw new Error("the model must not be reached");
  },
}));
vi.mock("#core/server/utils/llm/tools", () => ({ getActionTools: () => [] }));
vi.mock("#core/server/utils/ai-actions", () => ({ proposeAction: async () => ({}) }));
vi.mock("#core/server/utils/ai-notices", () => ({
  collectOrgNotices: async () => [],
  collectDirectorAgenda: async () => ({ groups: [], totalNotices: 0 }),
}));
vi.mock("#core/server/utils/ai-autonomy", () => ({ getOrgAutonomyTier: async () => 2 }));

const A = "org-a";
const B = "org-b";
const ME = "user-me";
const HOA_ADMIN = "r-hoa-admin";
const MEMBER = "r-member";

type Row = Record<string, any>;
let orgs: Record<string, Row>;
let memberships: Row[];
let orgReads: string[];
let snapshotReads: number;

const owner = (org: string, extra: Row = {}): Row => ({
  id: `m-${org}`,
  organization: org,
  status: "active",
  role: MEMBER,
  member_type: "owner",
  units: [],
  board_member_terms: [],
  ai_access: null,
  ...extra,
});
const boardMember = (org: string, extra: Row = {}) =>
  owner(org, { board_member_terms: [{ title: "treasurer", status: "published", term_start: null, term_end: null }], ...extra });

beforeEach(() => {
  vi.resetModules();
  modelAsked = 0;
  orgReads = [];
  snapshotReads = 0;
  orgs = { [A]: { modules: {}, feature_locks: null, ai_access: null }, [B]: { modules: {}, feature_locks: null, ai_access: null } };
  memberships = [owner(A)];

  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("readBody", async (e: any) => e?.__body ?? {});
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: ME, role: MEMBER } }));
  vi.stubGlobal("getUserSession", async () => ({ user: { id: ME, role: MEMBER } }));
  vi.stubGlobal("useRuntimeConfig", () => ({
    public: { directusRoleAppAdmin: "r-app-admin", directusRoleHoaAdmin: HOA_ADMIN, directusRolePropertyManager: "r-pm" },
  }));
  vi.stubGlobal("resolveOrgId", async ({ orgId }: any) => orgId);
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      if (op.collection === "hoa_organizations" && op.op === "readOne") {
        orgReads.push(op.id);
        return orgs[op.id];
      }
      if (op.collection === "hoa_organizations") return [{ name: "Sunrise" }];
      return [];
    },
  }));
  // The access snapshot's batch: the caller's own rows in the community named.
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    snapshotReads += 1;
    return Object.fromEntries(
      Object.entries(specs).map(([key, spec]) => [
        key,
        spec.collection === "hoa_members" ? memberships.filter((m) => m.organization === spec.filter.organization?._eq) : [],
      ]),
    );
  });
});

/** The gates the routes auto-import, as the real utils. */
async function loadGates() {
  const admin = await import("#core/server/utils/admin-auth");
  const board = await import("#core/server/utils/board-access");
  const manager = await import("#core/server/utils/manager-access");
  vi.stubGlobal("checkAdminAccess", admin.checkAdminAccess);
  vi.stubGlobal("checkMembership", admin.checkMembership);
  vi.stubGlobal("getBoardPosition", board.getBoardPosition);
  vi.stubGlobal("getManagerGrants", manager.getManagerGrants);
  vi.stubGlobal("resolveActors", board.resolveActors);
  vi.stubGlobal("requireOrgComposeAccess", (await import("#core/server/utils/anthropic")).requireOrgComposeAccess);
  const access = await import("#core/server/utils/ai-access");
  vi.stubGlobal("requireAiAccess", access.requireAiAccess);
  vi.stubGlobal("requireAuthenticatedUser", async () => ({ userId: ME }));
  vi.stubGlobal("accessSnapshot", (await import("#core/server/utils/access-snapshot")).accessSnapshot);
  vi.stubGlobal("activeBoardMemberFrom", (await import("#core/server/utils/access-snapshot")).activeBoardMemberFrom);
  vi.stubGlobal("batchWithAccessSnapshot", async () => null);
  vi.stubGlobal("getQuery", (e: any) => e?.__query ?? {});
  return access;
}

const ev = (body: Row = {}) => ({ context: {}, __body: body }) as any;
const ask = async () => (await import("#core/server/api/ai/ask.post")).default as any;
const chat = async () => (await import("#core/server/api/ai/chat.post")).default as any;

describe("requireAiAccess on the routes", () => {
  it("an owner outside the ask audience gets 403 and no model call", async () => {
    orgs[A]!.ai_access = { v: 1, audiences: { ask: ["board"] } };
    await loadGates();
    await expect((await ask())(ev({ orgId: A, question: "What are the dues?" }))).rejects.toMatchObject({
      statusCode: 403,
      data: { ai: "ask", why: "not_in_audience" },
    });
    expect(modelAsked).toBe(0);
  });

  it("a denied board member cannot chat", async () => {
    memberships = [boardMember(A, { ai_access: { "*": "deny" } })];
    await loadGates();
    await expect((await chat())(ev({ orgId: A, message: "Draft a notice" }))).rejects.toMatchObject({
      statusCode: 403,
      data: { ai: "assistant", why: "denied" },
    });
    expect(modelAsked).toBe(0);
  });

  it("an owner allowed everything still cannot reach chat: the role gate refuses first", async () => {
    memberships = [owner(A, { ai_access: { "*": "allow" } })];
    orgs[A]!.ai_access = { v: 1, audiences: { assistant: ["everyone"] } };
    const { requireAiAccess } = await loadGates();
    await expect((await chat())(ev({ orgId: A, message: "Draft a notice" }))).rejects.toMatchObject({
      statusCode: 403,
      message: "Not authorized for this organization",
    });
    expect(orgReads).toEqual([]); // no AI setting was even read
    await expect(requireAiAccess(ev(), "assistant", A)).rejects.toMatchObject({ data: { ai: "assistant", why: "role" } });
    await expect(requireAiAccess(ev(), "ask", A)).resolves.toBeUndefined();
    expect(modelAsked).toBe(0);
  });

  it("a feature that is off says so", async () => {
    orgs[A]!.modules = { ai_ask: false };
    await loadGates();
    await expect((await ask())(ev({ orgId: A, question: "Dues?" }))).rejects.toMatchObject({
      statusCode: 403,
      statusMessage: "Feature off",
      data: { ai: "ask", why: "feature_off" },
    });
  });

  it("one community's policy and override never answer for another", async () => {
    orgs[A]!.ai_access = { v: 1, audiences: { ask: [] } };
    memberships = [owner(A), owner(B)];
    const { requireAiAccess } = await loadGates();
    // The same request, so a per-request cache keyed wrongly would show.
    const event = ev();
    await expect(requireAiAccess(event, "ask", A)).rejects.toMatchObject({ data: { why: "not_in_audience" } });
    await expect(requireAiAccess(event, "ask", B)).resolves.toBeUndefined();

    memberships = [owner(A, { ai_access: { ask: "allow" } }), owner(B, { ai_access: { ask: "deny" } })];
    const next = ev();
    await expect(requireAiAccess(next, "ask", B)).rejects.toMatchObject({ data: { why: "denied" } });
    await expect(requireAiAccess(next, "ask", A)).resolves.toBeUndefined();
  });

  it("adds no read: one community read and the role gate's own snapshot", async () => {
    memberships = [boardMember(A)];
    const { requireAiAccess, aiAllowedFor } = await loadGates();
    const event = ev();
    await (globalThis as any).requireOrgComposeAccess(event, A);
    const before = snapshotReads;
    await requireAiAccess(event, "assistant", A);
    await expect(aiAllowedFor(event, A)).resolves.toEqual({ ask: true, assistant: true, draft: true, notices: true, director: true });
    expect(snapshotReads).toBe(before);
    expect(orgReads).toEqual([A]);
  });
});

/** Today's access, kept with nothing set (§2.5): the action queue and the notices list. */
describe("a null policy", () => {
  const load = async (path: "actions/index.get" | "notices/index.get") =>
    (path === "actions/index.get"
      ? await import("#core/server/api/ai/actions/index.get")
      : await import("#core/server/api/ai/notices/index.get")
    ).default as any;
  const get = () => ({ context: {}, __query: { orgId: A } }) as any;
  const manager = () => owner(A, { role: "r-pm", member_type: null, is_manager: true, manager_permissions: {} });

  it.each([
    ["a board member", () => boardMember(A)],
    ["a manager", manager],
  ])("%s keeps the action queue", async (who, row) => {
    memberships = [row()];
    const { aiAllowedFor } = await loadGates();
    await expect((await load("actions/index.get"))(get())).resolves.toBeDefined();
    await expect(aiAllowedFor(get(), A)).resolves.toMatchObject({ notices: true, director: who === "a board member" });
  });

  it("a board member keeps the notices list", async () => {
    memberships = [boardMember(A)];
    await loadGates();
    await expect((await load("notices/index.get"))(get())).resolves.toMatchObject({ notices: [] });
  });

  it("the notices list still refuses a manager at its own role gate", async () => {
    memberships = [manager()];
    await loadGates();
    await expect((await load("notices/index.get"))(get())).rejects.toMatchObject({ message: "Admin or board access required" });
  });

  it("an owner reaches neither", async () => {
    await loadGates();
    for (const path of ["actions/index.get", "notices/index.get"] as const) {
      await expect((await load(path))(get()), path).rejects.toMatchObject({ statusCode: 403 });
    }
  });
});

describe("a null policy and the Director", () => {
  const rooms = async () => (await import("#core/server/api/ai/director/sessions/index.get")).default as any;
  const get = () => ({ context: {}, __query: { orgId: A } }) as any;

  it("a seated board member keeps it", async () => {
    memberships = [boardMember(A)];
    await loadGates();
    const enrollment = await import("#core/server/utils/channel-enrollment");
    vi.stubGlobal("isCallerActiveBoardMember", enrollment.isCallerActiveBoardMember);
    await expect((await rooms())(get())).resolves.toBeDefined();
  });

  it("a manager and an owner still do not", async () => {
    for (const row of [owner(A, { role: "r-pm", is_manager: true, manager_permissions: {} }), owner(A)]) {
      memberships = [row];
      const { requireAiAccess } = await loadGates();
      await expect(requireAiAccess(get(), "director", A)).rejects.toMatchObject({ data: { why: "role" } });
    }
  });
});
