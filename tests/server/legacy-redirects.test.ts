// The old-link middleware and the pieces it leans on: who it leaves alone, the
// asset host rules, and the map surviving a reconnect.
import { describe, it, expect, vi, beforeEach } from "vitest";

const ID = "0a1b2c3d-1111-2222-3333-444455556666";
const DOC = "0a1b2c3d-9999-2222-3333-444455556666";
const redirects = { paths: { "/corporation": "/c/governing" }, asset_hosts: ["admin.old.test", "cdn.other.test"], assets: [ID, DOC], documents: [DOC] };
const org = { id: "org-1", slug: "c", name: "C", custom_domain: "old.test", domain_config: { redirects } };

let verified: Array<typeof org>;
let writes: any[];
let body: Record<string, unknown>;
let session: { user?: { id: string } };

const request = vi.fn(async (cmd: any) => {
  const { path, params, method, body: sent } = cmd();
  if (method === "PATCH") return writes.push({ path, data: JSON.parse(sent) });
  const wanted: string[] = params.filter.custom_domain._in ?? [params.filter.custom_domain._eq];
  return verified.filter((o) => wanted.includes(o.custom_domain));
});

vi.stubGlobal("getTypedDirectus", () => ({ request }));
vi.stubGlobal("getUserSession", async () => session);
vi.stubGlobal("getRouterParam", (event: any) => event.id);
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
vi.stubGlobal("useRuntimeConfig", () => ({ public: { mainDomain: "app.platform.com", directus: { url: "https://cms.platform.com/" } } }));
vi.stubGlobal("getRequestHost", (event: any) => event.host);
vi.stubGlobal("sendRedirect", (event: any, location: string, status: number) => {
  event.status = status;
  event.location = location;
  return "";
});
vi.stubGlobal("setResponseStatus", (event: any, status: number) => (event.status = status));
vi.stubGlobal("setResponseHeader", () => {});
vi.stubGlobal("createError", (e: { message?: string; statusMessage?: string }) => Object.assign(new Error(e.message ?? e.statusMessage), e));
vi.stubGlobal("readBody", async () => body);
vi.stubGlobal("checkAdminAccess", async () => ({ isAdmin: true }));

const middleware = (await import("#core/server/middleware/legacy-redirects")).default as unknown as (e: any) => Promise<unknown>;
const connect = (await import("#core/server/api/domains/connect.post")).default as unknown as (e: any) => Promise<unknown>;
const { invalidateHostCache, resolveOrgForHost } = await import("#core/server/utils/host-resolver");

const fileRoute = (await import("#core/server/routes/files/[id].get")).default as unknown as (e: any) => Promise<unknown>;

async function openFile(id: string) {
  const event: any = { id };
  await fileRoute(event);
  return event;
}

async function hit(host: string, path: string, method = "GET") {
  const event: any = { host, path, method };
  event.body = await middleware(event);
  return event;
}

beforeEach(() => {
  invalidateHostCache();
  request.mockClear();
  verified = [org];
  writes = [];
});

describe("a community's own domain", () => {
  it("redirects a mapped path with a 302, GET and HEAD", async () => {
    expect(await hit("old.test", "/corporation?a=1")).toMatchObject({ status: 302, location: "/c/governing?a=1" });
    expect(await hit("www.old.test:443", "/Corporation/", "HEAD")).toMatchObject({ status: 302, location: "/c/governing" });
  });

  it("does nothing on no match, other methods, /api and /_nuxt", async () => {
    for (const [path, method] of [["/other", "GET"], ["/corporation", "POST"], ["/api/x", "GET"], ["/_nuxt/a.js", "GET"]] as const) {
      expect((await hit("old.test", path, method)).status).toBeUndefined();
    }
  });

  it("leaves platform hosts untouched without a lookup", async () => {
    for (const host of ["app.platform.com", "c.app.platform.com", "localhost:3000", "x.localhost"]) {
      expect((await hit(host, "/corporation")).status).toBeUndefined();
    }
    expect(request).not.toHaveBeenCalled();
  });

  it("leaves an unverified domain untouched", async () => {
    verified = [];
    expect((await hit("old.test", "/corporation")).status).toBeUndefined();
    expect((await hit("admin.old.test", `/assets/${ID}`)).status).toBeUndefined();
  });

  it("never hands the map to resolveOrgForHost's callers (by-domain)", async () => {
    expect(await resolveOrgForHost("old.test")).toStrictEqual({ id: "org-1", slug: "c", name: "C" });
  });
});

describe("an asset host", () => {
  it("sends a listed file to Directus, as the original", async () => {
    expect(await hit("admin.old.test", `/assets/${ID}?key=small`)).toMatchObject({
      status: 302,
      location: `https://cms.platform.com/assets/${ID}`,
    });
  });

  it("sends a document to the community's own domain, which asks for sign-in", async () => {
    const event = await hit("admin.old.test", `/assets/${DOC}/minutes.pdf?download`);
    expect(event).toMatchObject({ status: 302, location: `https://old.test/files/${DOC}` });

    session = {};
    expect(await openFile(DOC)).toMatchObject({ status: 302, location: `/auth/login?redirect=%2Ffiles%2F${DOC}` });
    session = { user: { id: "u" } };
    expect(await openFile(DOC)).toMatchObject({ status: 302, location: `/api/directus/assets/${DOC}` });
    await expect(openFile("../items")).rejects.toThrow("File not found");
  });

  it("treats a map without documents as before", async () => {
    verified = [{ ...org, domain_config: { redirects: { ...redirects, documents: undefined } as any } }];
    expect((await hit("admin.old.test", `/assets/${DOC}`)).location).toBe(`https://cms.platform.com/assets/${DOC}`);
  });

  it.each(["/assets/ffffffff-1111-2222-3333-444455556666", "/", "/items/people", "/corporation"])("answers 410 for %s", async (path) => {
    const event = await hit("admin.old.test", path);
    expect(event).toMatchObject({ status: 410, body: "This file moved. Sign in at old.test" });
    expect(event.location).toBeUndefined();
  });

  it("must be listed", async () => {
    expect((await hit("mail.old.test", "/")).status).toBeUndefined();
  });

  it("must sit under the listing org's own domain", async () => {
    expect((await hit("cdn.other.test", `/assets/${ID}`)).status).toBeUndefined();
  });
});

describe("reconnect", () => {
  it("keeps the map for the same domain", async () => {
    body = { organizationId: "org-1", domain: "old.test" };
    await connect({});
    expect(writes[0].data.domain_config.redirects).toEqual(redirects);
    expect(writes[0].data.domain_config.status).toBe("pending");
  });

  it("drops it for a different domain", async () => {
    body = { organizationId: "org-1", domain: "new.test" };
    await connect({});
    expect(writes[0].data.domain_config.redirects).toBeUndefined();
  });
});
