/**
 * GET /api/hoa/board-members is public, so a Directus failure must not hand
 * its detail (which can be SQL, as for a non-UUID orgId) to the caller.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query: any) => ({ op: "readItems", collection, query }),
}));

const SQL = 'select "hoa_board_members"."id" from "hoa_board_members" - invalid input syntax for type uuid: "not-a-uuid"';
let query: Record<string, string>;
let fail: unknown;

beforeEach(() => {
  query = {};
  fail = null;
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("getQuery", () => query);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async () => {
      if (fail) throw fail;
      return [];
    },
  }));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const handler = async () => (await import("#core/server/api/hoa/board-members.get")).default as any;

describe("board-members errors", () => {
  it("answers a Directus failure with a generic 500 and no Directus text", async () => {
    query = { orgId: "not-a-uuid" };
    // What SDK 27 throws: an Error named RequestError with Directus's errors[].
    fail = Object.assign(new Error(SQL), {
      name: "RequestError",
      errors: [{ message: SQL, extensions: { code: "INTERNAL_SERVER_ERROR" } }],
      response: { status: 500 },
    });
    const err: any = await (await handler())({}).catch((e: any) => e);
    expect(err).toMatchObject({ statusCode: 500, message: "Failed to fetch board members" });
    expect(JSON.stringify({ ...err, message: err.message })).not.toMatch(/select|uuid|hoa_board_members/);
  });

  it("keeps an h3 error's own status and message", async () => {
    query = { slug: "nowhere" };
    const err: any = await (await handler())({}).catch((e: any) => e);
    expect(err).toMatchObject({ statusCode: 404, message: "Organization not found" });
  });

  it("still answers 400 without slug or orgId", async () => {
    const err: any = await (await handler())({}).catch((e: any) => e);
    expect(err).toMatchObject({ statusCode: 400 });
  });

  it("returns the board when Directus answers", async () => {
    query = { orgId: "8628b141-4e01-4998-b084-9c2f50547d03" };
    const res = await (await handler())({});
    expect(res).toEqual({ organizationId: "8628b141-4e01-4998-b084-9c2f50547d03", boardMembers: [] });
  });
});
