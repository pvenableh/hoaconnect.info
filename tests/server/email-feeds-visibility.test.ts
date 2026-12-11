/**
 * The two lists that show sent emails outside Communications: the public
 * landing teaser and the members' feed. Both ask for explicitly public emails
 * that went to everyone; the feed adds the ones that reached the caller.
 */
import { describe, it, expect, vi, beforeAll } from "vitest";

vi.mock("@directus/sdk", () => ({ readItems: (collection: string, query: any) => ({ collection, query }) }));

const asked: any[] = [];
const PUBLIC_TO_ALL = [{ recipient_filter: { _null: true } }, { recipient_filter: { _eq: "all" } }];
let session: any = { user: { id: "u" } };

beforeAll(() => {
  vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("getQuery", () => ({ slug: "lenox" }));
  vi.stubGlobal("getUserSession", async () => session);
  vi.stubGlobal("readItemsBatch", async () => ({ cn_org: [{ id: "org-a" }], cn_members: [{ id: "m-1" }], cn_recipients: [{ email: "e-mine" }] }));
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      if (op.collection === "hoa_organizations") return [{ id: "org-a", settings: { landing: { show_announcements: true } } }];
      asked.push(op.query.filter);
      return [];
    },
  }));
});

describe("lists of sent emails", () => {
  it("the landing teaser asks only for public emails that went to everyone", async () => {
    asked.length = 0;
    await ((await import("#core/server/api/hoa/announcements.get")).default as any)({});
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ status: { _eq: "sent" }, visibility: { _eq: "public" }, _or: PUBLIC_TO_ALL });
  });

  it("the members' feed asks for those, and the ones that reached the caller", async () => {
    asked.length = 0;
    await ((await import("#core/server/api/hoa/community-news.get")).default as any)({});
    expect(asked[0]._and).toContainEqual({
      _or: [{ _and: [{ visibility: { _eq: "public" } }, { _or: PUBLIC_TO_ALL }] }, { id: { _in: ["e-mine"] } }],
    });
  });

  it("the feed reads nothing for someone signed out", async () => {
    asked.length = 0;
    session = {};
    expect(await ((await import("#core/server/api/hoa/community-news.get")).default as any)({})).toEqual([]);
    expect(asked).toHaveLength(0);
  });
});
