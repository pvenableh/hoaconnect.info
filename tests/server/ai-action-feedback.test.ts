/**
 * Skip reasons and edit diffs on `ai_actions.feedback`.
 * The feedback route takes a reason only for a card the signed-in person
 * skipped, in their own community; the edit route records what changed against
 * what was first proposed. Nothing here calls a model or sends mail.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItem: (collection: string, id: string, query?: unknown) => ({ op: "readOne", collection, id, query }),
  updateItem: (collection: string, id: string, payload: unknown) => ({ op: "updateOne", collection, id, payload }),
}));

const HOME = "org-home";
const OTHER = "org-other";
const ME = "user-me";
const THEM = "user-them";

let rows: any[];
let writes: any[];
let access: string[];
let aiDenied: boolean;

function skipped(extra: Record<string, any> = {}) {
  return { id: "a1", organization: HOME, status: "rejected", approved_by: ME, error_message: null, feedback: null, ...extra };
}

async function call(path: string, id: string, body: any) {
  const mod =
    path === "feedback"
      ? await import("#core/server/api/ai/actions/[id]/feedback.post")
      : await import("#core/server/api/ai/actions/[id]/edit.post");
  return mod.default({ __body: body, __params: { id } });
}

beforeEach(() => {
  vi.resetModules();
  rows = [];
  writes = [];
  access = [HOME];
  aiDenied = false;
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("getRouterParam", (e: any, k: string) => e.__params?.[k]);
  vi.stubGlobal("readBody", async (e: any) => e.__body);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: ME } }));
  vi.stubGlobal("requireOrgComposeAccess", async (_e: any, orgId: string) => {
    if (!access.includes(orgId)) throw Object.assign(new Error("no"), { statusCode: 403 });
  });
  vi.stubGlobal("requireAiAccess", async () => {
    if (aiDenied) throw Object.assign(new Error("off"), { statusCode: 403 });
  });
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (d: any) => {
      if (d.op === "readOne") return rows.find((r) => r.id === d.id) ?? null;
      writes.push(d);
      const row = rows.find((r) => r.id === d.id);
      if (row) Object.assign(row, d.payload);
      return row;
    },
  }));
});

describe("POST /api/ai/actions/:id/feedback", () => {
  it("stores the reason on a card the person skipped", async () => {
    rows = [skipped()];
    const res = await call("feedback", "a1", { orgId: HOME, reason: "not_needed" });
    expect(res.feedback).toEqual({ edits: [], reason: "not_needed" });
    expect(writes).toHaveLength(1);
    expect(rows[0].feedback.reason).toBe("not_needed");
  });
  it("keeps edits already recorded and takes a short note", async () => {
    rows = [skipped({ feedback: { edits: [{ field: "a", from: "1", to: "2" }] } })];
    await call("feedback", "a1", { orgId: HOME, reason: "not_now", note: "  after   the vote " });
    expect(rows[0].feedback).toEqual({ edits: [{ field: "a", from: "1", to: "2" }], reason: "not_now", note: "after the vote" });
  });
  it("takes a note on its own", async () => {
    rows = [skipped()];
    const res = await call("feedback", "a1", { orgId: HOME, note: "Wrong building" });
    expect(res.feedback.note).toBe("Wrong building");
    expect(res.feedback.reason).toBeUndefined();
  });
  it("refuses a reason that is not one of the four, and an empty body", async () => {
    rows = [skipped()];
    await expect(call("feedback", "a1", { orgId: HOME, reason: "rude" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(call("feedback", "a1", { orgId: HOME })).rejects.toMatchObject({ statusCode: 400 });
    await expect(call("feedback", "a1", { reason: "not_now" })).rejects.toMatchObject({ statusCode: 400 });
    expect(writes).toEqual([]);
  });
  it("takes a reason only for a skipped card", async () => {
    for (const status of ["pending", "executed", "failed", "approved"]) {
      rows = [skipped({ status })];
      await expect(call("feedback", "a1", { orgId: HOME, reason: "not_now" })).rejects.toMatchObject({ statusCode: 409 });
    }
    expect(writes).toEqual([]);
  });
  it("refuses a card the expiry sweep closed", async () => {
    rows = [skipped({ approved_by: null, error_message: "auto-expired after 14 days" })];
    await expect(call("feedback", "a1", { orgId: HOME, reason: "not_now" })).rejects.toMatchObject({ statusCode: 409 });
  });
  it("refuses someone other than the person who skipped it", async () => {
    rows = [skipped({ approved_by: THEM })];
    await expect(call("feedback", "a1", { orgId: HOME, reason: "not_now" })).rejects.toMatchObject({ statusCode: 403 });
    rows = [skipped({ approved_by: { id: THEM } })];
    await expect(call("feedback", "a1", { orgId: HOME, reason: "not_now" })).rejects.toMatchObject({ statusCode: 403 });
    expect(writes).toEqual([]);
  });
  it("answers 404 for a card in another community, and 403 without access", async () => {
    rows = [skipped({ organization: OTHER })];
    await expect(call("feedback", "a1", { orgId: HOME, reason: "not_now" })).rejects.toMatchObject({ statusCode: 404 });
    await expect(call("feedback", "a1", { orgId: OTHER, reason: "not_now" })).rejects.toMatchObject({ statusCode: 403 });
    await expect(call("feedback", "missing", { orgId: HOME, reason: "not_now" })).rejects.toMatchObject({ statusCode: 404 });
    rows = [skipped()];
    aiDenied = true;
    await expect(call("feedback", "a1", { orgId: HOME, reason: "not_now" })).rejects.toMatchObject({ statusCode: 403 });
    expect(writes).toEqual([]);
  });
});

describe("POST /api/ai/actions/:id/edit records the diff", () => {
  const pending = (extra: Record<string, any> = {}) => ({
    id: "a1",
    organization: HOME,
    status: "pending",
    action_type: "schedule_meeting",
    payload: { title: "Roof visit", meeting_date: "2026-12-20T10:00:00", agenda: "Bids" },
    feedback: null,
    ...extra,
  });
  beforeEach(() => {
    vi.stubGlobal("buildProposalDisplay", () => null);
  });

  it("stores what changed, from the first proposal", async () => {
    rows = [pending()];
    await call("edit", "a1", { orgId: HOME, payload: { title: "Roof visit", meeting_date: "2026-12-20T14:00:00", agenda: "Bids" } });
    expect(rows[0].feedback.edits).toEqual([{ field: "meeting_date", from: "2026-12-20T10:00:00", to: "2026-12-20T14:00:00" }]);
    // A second edit of the same field keeps the original "from".
    await call("edit", "a1", { orgId: HOME, payload: { title: "Roof visit", meeting_date: "2026-12-21T09:00:00", agenda: "Bids" } });
    expect(rows[0].feedback.edits).toEqual([{ field: "meeting_date", from: "2026-12-20T10:00:00", to: "2026-12-21T09:00:00" }]);
  });
  it("drops a field put back as it was, and keeps a reason already there", async () => {
    rows = [pending({ feedback: { note: "n" } })];
    await call("edit", "a1", { orgId: HOME, payload: { title: "X", meeting_date: "2026-12-20T10:00:00", agenda: "Bids" } });
    await call("edit", "a1", { orgId: HOME, payload: { title: "Roof visit", meeting_date: "2026-12-20T10:00:00", agenda: "Bids" } });
    expect(rows[0].feedback).toEqual({ note: "n", edits: [] });
  });
  it("still refuses a card that is not pending", async () => {
    rows = [pending({ status: "executed" })];
    await expect(call("edit", "a1", { orgId: HOME, payload: { title: "Z" } })).rejects.toMatchObject({ statusCode: 409 });
  });
});
