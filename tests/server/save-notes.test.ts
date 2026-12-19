/**
 * Who the save check names (docs/spec-presence.md §3). Directus records a
 * route's write as the app token's user; such a route leaves a note of who
 * saved, and a 409 names that person — or nobody, never the token's user.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { saveNoteKey, saveNoteMatches } from "#core/shared/presence/rules";

const TOKEN = "token-user";
const STAMP = "2026-12-19T14:10:04.000Z";
let row: any;
let notes: any[];
let me: any;
const calls: any[] = [];

vi.mock("@directus/sdk", () => ({
  readItem: (collection: string, id: any, query: any) => ({ op: "readItem", collection, id, query }),
  readItems: (collection: string, query: any) => ({ op: "readItems", collection, query }),
  readMe: (query: any) => ({ op: "readMe", query }),
  updateItems: (collection: string, keys: any, data: any, query: any) => ({ op: "updateItems", collection, keys, data, query }),
  createItems: (collection: string, items: any[]) => ({ op: "createItems", collection, items }),
}));

const app = {
  request: vi.fn(async (op: any) => {
    calls.push(op);
    if (op.op === "readItem") return row;
    if (op.op === "readMe") {
      if (me instanceof Error) throw me;
      return me;
    }
    if (op.op === "readItems") return notes.filter((n) => n.presence_key === op.query.filter.presence_key._eq);
    if (op.op === "updateItems") {
      const keys: string[] = op.keys.filter.presence_key._in;
      const hit = notes.filter((n) => keys.includes(n.presence_key));
      for (const n of hit) Object.assign(n, op.data);
      return hit.map((n) => ({ presence_key: n.presence_key }));
    }
    if (op.op === "createItems") {
      notes.push(...op.items);
      return op.items;
    }
    return null;
  }),
};

async function mod() {
  vi.resetModules();
  return await import("#core/server/utils/assert-unchanged");
}
const conflict = async (m: Awaited<ReturnType<typeof mod>>) =>
  (await m.assertUnchanged("budgets", "b1", { date_updated: "2026-12-19T09:00:00Z" }).catch((e) => e)) as any;

beforeEach(() => {
  calls.length = 0;
  notes = [];
  me = { id: TOKEN };
  row = { date_updated: STAMP, user_updated: { id: TOKEN, first_name: "Peter", last_name: "Hoffman" } };
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("getTypedDirectus", () => app);
  vi.stubGlobal("getUserSession", async () => ({ user: { id: "avery" } }));
});

describe("who a 409 names", () => {
  it("the person Directus recorded, when that is not the app token", async () => {
    row.user_updated = { id: "dana", first_name: "Dana", last_name: "Lee" };
    const err = await conflict(await mod());
    expect(err.data).toEqual({ code: "changed", by: "Dana Lee", at: STAMP });
    expect(calls.some((c) => c.op === "readItems")).toBe(false);
  });

  it("the noted person, when the token wrote and the note is that save", async () => {
    notes.push({ presence_key: saveNoteKey("budgets", "b1"), beat_at: "2026-12-19T14:10:04.400Z", user: { first_name: "Avery", last_name: "Admin" } });
    const err = await conflict(await mod());
    expect(err.data.by).toBe("Avery Admin");
  });

  it("nobody, not the token's user, when there is no note", async () => {
    const err = await conflict(await mod());
    expect(err.statusCode).toBe(409);
    expect(err.data.by).toBeNull();
  });

  it("nobody when the note is from an older save", async () => {
    notes.push({ presence_key: saveNoteKey("budgets", "b1"), beat_at: "2026-12-19T13:00:00.000Z", user: { first_name: "Avery", last_name: "Admin" } });
    const err = await conflict(await mod());
    expect(err.data.by).toBeNull();
  });

  it("the recorded name as before when the token's user can't be read", async () => {
    me = new Error("down");
    const err = await conflict(await mod());
    expect(err.data.by).toBe("Peter Hoffman");
  });

  it("reads the token's user once per process", async () => {
    const m = await mod();
    await conflict(m);
    await conflict(m);
    expect(calls.filter((c) => c.op === "readMe")).toHaveLength(1);
  });
});

describe("noteSave", () => {
  it("files one note per record under a collection presence never reads, then updates it in place", async () => {
    const m = await mod();
    await m.noteSave({} as any, "org1", "payment_schedules", ["s1", "s2", "s1", null]);
    expect(notes.map((n) => [n.presence_key, n.target_collection, n.target_id, n.user, n.organization])).toEqual([
      ["saved|payment_schedules|s1", "saved:payment_schedules", "s1", "avery", "org1"],
      ["saved|payment_schedules|s2", "saved:payment_schedules", "s2", "avery", "org1"],
    ]);
    vi.stubGlobal("getUserSession", async () => ({ user: { id: "dana" } }));
    calls.length = 0;
    await m.noteSave({} as any, "org1", "payment_schedules", "s1");
    expect(calls.map((c) => c.op)).toEqual(["updateItems"]);
    expect(notes.find((n) => n.target_id === "s1").user).toBe("dana");
  });

  it("writes nothing without a signed-in person, and never throws", async () => {
    const m = await mod();
    vi.stubGlobal("getUserSession", async () => null);
    await m.noteSave({} as any, "org1", "budgets", "b1");
    vi.stubGlobal("getUserSession", async () => {
      throw new Error("no session");
    });
    await expect(m.noteSave({} as any, "org1", "budgets", "b1")).resolves.toBeUndefined();
    expect(calls).toHaveLength(0);
  });
});

describe("saveNoteMatches", () => {
  it("takes a note written just after the save, not one from long before", () => {
    expect(saveNoteMatches("2026-12-19T14:10:05Z", STAMP)).toBe(true);
    expect(saveNoteMatches("2026-12-19T14:09:00Z", STAMP)).toBe(false);
    expect(saveNoteMatches(null, STAMP)).toBe(false);
  });
});
