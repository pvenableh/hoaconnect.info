/**
 * Lessons from a person's decisions (docs/plan-ai-companion.md §3.3): stored on
 * `ai_person_profiles`, rebuilt when a person decides a card, forgotten by id,
 * and read back at most once per turn. The stored list, the two routes and the
 * block all run against an in-memory Directus; no model, no mail.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderLessonsBlock } from "#core/shared/ai/lessons";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query?: unknown) => ({ op: "read", collection, query }),
  createItem: (collection: string, payload: unknown) => ({ op: "create", collection, payload }),
  updateItem: (collection: string, id: string, payload: unknown) => ({ op: "updateOne", collection, id, payload }),
}));

const HOME = "org-home";
const ME = "user-me";
const THEM = "user-them";

let db: Record<string, any[]>;
let reads: string[];
let failProfileRead: boolean;

const skip = (n: number, type = "notify_board", reason: string | null = "not_needed", by = ME) => ({
  id: `a${by}${type}${n}`,
  organization: HOME,
  approved_by: by,
  action_type: type,
  status: "rejected",
  error_message: null,
  feedback: reason ? { edits: [], reason } : null,
  date_updated: `2026-12-${String(10 + n).padStart(2, "0")}T00:00:00Z`,
});

function filterRows(rows: any[], filter: any) {
  return rows.filter((r) =>
    Object.entries(filter ?? {}).every(([k, c]: [string, any]) => {
      if (c?._eq !== undefined) return String(r[k]) === String(c._eq);
      if (c?._in) return c._in.includes(r[k]);
      return true;
    })
  );
}

beforeEach(() => {
  vi.resetModules();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  db = { ai_actions: [], ai_person_profiles: [] };
  reads = [];
  failProfileRead = false;
  let seq = 0;
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("getRouterParam", (e: any, k: string) => e.__params?.[k]);
  vi.stubGlobal("getQuery", (e: any) => e.__query ?? {});
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("requireUserSession", async (e: any) => ({ user: { id: e.__user ?? ME } }));
  vi.stubGlobal("requireOrgComposeAccess", async (_e: any, orgId: string) => {
    if (orgId !== HOME) throw Object.assign(new Error("no"), { statusCode: 403 });
  });
  vi.stubGlobal("requireAiAccess", async () => {});
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (d: any) => {
      const all = (db[d.collection] ||= []);
      if (d.op === "read") {
        reads.push(d.collection);
        if (d.collection === "ai_person_profiles" && failProfileRead) throw new Error("directus down");
        return filterRows(all, d.query?.filter).slice(0, d.query?.limit ?? 1000);
      }
      if (d.op === "create") {
        const row = { id: `new-${++seq}`, ...d.payload };
        all.push(row);
        return row;
      }
      const row = all.find((r) => r.id === d.id);
      if (row) Object.assign(row, d.payload);
      return row;
    },
  }));
});

const util = () => import("#core/server/utils/ai-lessons");
const profiles = () => db.ai_person_profiles;

describe("the stored lessons", () => {
  it("builds from this person's decided cards and creates their one row", async () => {
    db.ai_actions = [skip(1), skip(2), skip(3), skip(1, "notify_board", "not_needed", THEM)];
    const { rebuildLessons, readLessons } = await util();
    const lessons = await rebuildLessons(ME, HOME);
    expect(lessons?.map((l) => l.id)).toEqual(["skip:notify_board:not_needed"]);
    expect(profiles()).toHaveLength(1);
    expect(profiles()[0]).toMatchObject({ user: ME, organization: HOME });
    expect(profiles()[0].date_built).toBeTruthy();
    expect((await readLessons(ME, HOME)).map((l) => l.text)[0]).toBe("You skipped 3 of the last 3 'Notify the board' proposals as not needed.");
    // Rebuilding again updates that row, not a second one.
    await rebuildLessons(ME, HOME);
    expect(profiles()).toHaveLength(1);
  });

  it("reads one row of the person's own: another person sees nothing", async () => {
    db.ai_actions = [skip(1), skip(2), skip(3)];
    const { rebuildLessons, readLessons } = await util();
    await rebuildLessons(ME, HOME);
    reads.length = 0;
    expect(await readLessons(ME, HOME)).toHaveLength(1);
    expect(reads).toEqual(["ai_person_profiles"]);
    expect(await readLessons(THEM, HOME)).toEqual([]);
  });

  it("a forgotten lesson leaves the next turn and stays out of every rebuild", async () => {
    db.ai_actions = [skip(1), skip(2), skip(3)];
    const { rebuildLessons, forgetLesson, readLessonsBlock } = await util();
    await rebuildLessons(ME, HOME);
    expect(await readLessonsBlock(ME, HOME)).toContain("skipped 3");
    expect(await forgetLesson(ME, HOME, "skip:notify_board:not_needed")).toBe(true);
    expect(await readLessonsBlock(ME, HOME)).toBeNull();
    // A fourth skip rebuilds the same id: still forgotten.
    db.ai_actions.push(skip(4));
    await rebuildLessons(ME, HOME);
    expect(await readLessonsBlock(ME, HOME)).toBeNull();
    expect(profiles()[0].sources.forgotten).toEqual(["skip:notify_board:not_needed"]);
  });

  it("filters a forgotten id at read even if the stored list still has it", async () => {
    const { visibleLessons } = await util();
    const row = { id: "p", lessons: [{ id: "skip:a:any", text: "A" }, { id: "skip:b:any", text: "B" }], sources: { forgotten: ["skip:a:any"] } };
    expect(visibleLessons(row).map((l) => l.id)).toEqual(["skip:b:any"]);
  });

  it("forgetting a lesson the person does not have changes nothing", async () => {
    const { forgetLesson } = await util();
    expect(await forgetLesson(ME, HOME, "skip:x:any")).toBe(false);
    expect(profiles()).toEqual([]);
  });

  it("never lets a failed rebuild throw, and a failed read is no lessons", async () => {
    db.ai_actions = [skip(1), skip(2), skip(3)];
    failProfileRead = true;
    const { rebuildLessons, readLessonsBlock } = await util();
    await expect(rebuildLessons(ME, HOME)).resolves.toBeNull();
    await expect(readLessonsBlock(ME, HOME)).resolves.toBeNull();
    expect(profiles()).toEqual([]);
  });

  it("bounds the decided cards it reads", async () => {
    db.ai_actions = [skip(1)];
    const { rebuildLessons, LESSON_ROWS } = await util();
    await rebuildLessons(ME, HOME);
    expect(LESSON_ROWS).toBeLessThanOrEqual(100);
  });
});

describe("the block", () => {
  it("names the rule that a record or the person's words win, and caps at 8", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ text: `Lesson ${i}` }));
    const block = renderLessonsBlock(many)!;
    expect(block).toContain("a record or the person's own words in this conversation still win over a lesson");
    expect(block.split("\n").filter((l) => l.startsWith("- "))).toHaveLength(8);
    expect(renderLessonsBlock([])).toBeNull();
  });
});

describe("owners' Ask the HOA", () => {
  it("never reads lessons", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("core/server/api/ai/ask.post.ts", "utf8").toLowerCase()).not.toContain("lesson");
  });
});

describe("GET /api/ai/lessons and DELETE /api/ai/lessons/:id", () => {
  const get = async (e: any) => (await import("#core/server/api/ai/lessons/index.get")).default(e);
  const del = async (e: any) => (await import("#core/server/api/ai/lessons/[id].delete")).default(e);

  it("lists only the signed-in person's own", async () => {
    db.ai_actions = [skip(1), skip(2), skip(3), skip(1, "send_email", "wrong_person", THEM), skip(2, "send_email", "wrong_person", THEM), skip(3, "send_email", "wrong_person", THEM)];
    const { rebuildLessons } = await util();
    await rebuildLessons(ME, HOME);
    await rebuildLessons(THEM, HOME);
    const mine = await get({ __query: { orgId: HOME } });
    expect(mine.lessons.map((l: any) => l.id)).toEqual(["skip:notify_board:not_needed"]);
    const theirs = await get({ __query: { orgId: HOME }, __user: THEM });
    expect(theirs.lessons.map((l: any) => l.id)).toEqual(["skip:send_email:wrong_person"]);
  });

  it("needs an orgId and a community the person may compose in", async () => {
    await expect(get({ __query: {} })).rejects.toMatchObject({ statusCode: 400 });
    await expect(get({ __query: { orgId: "org-other" } })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("forgets one of their own, and cannot forget someone else's", async () => {
    db.ai_actions = [skip(1), skip(2), skip(3)];
    const { rebuildLessons } = await util();
    await rebuildLessons(ME, HOME);
    const id = encodeURIComponent("skip:notify_board:not_needed");
    // Another person has no such lesson: 404 and mine is untouched.
    await expect(del({ __params: { id }, __query: { orgId: HOME }, __user: THEM })).rejects.toMatchObject({ statusCode: 404 });
    expect((await get({ __query: { orgId: HOME } })).lessons).toHaveLength(1);
    expect(await del({ __params: { id }, __query: { orgId: HOME } })).toEqual({ id, forgotten: true });
    expect((await get({ __query: { orgId: HOME } })).lessons).toEqual([]);
    await expect(del({ __params: { id }, __query: { orgId: HOME } })).rejects.toMatchObject({ statusCode: 404 });
  });
});
