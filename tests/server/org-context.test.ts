/**
 * Which community a request is about: what the request names beats the
 * session's selection, which can lag behind the page on screen.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getOrgContext, requireOrgId } = await import("#core/server/utils/org-context");

let session: Record<string, unknown> | null;

beforeEach(() => {
  session = { selectedOrgId: "org-stale" };
  vi.stubGlobal("getQuery", (e: any) => e?.__query ?? {});
  vi.stubGlobal("getUserSession", async () => session);
  vi.stubGlobal("getTypedDirectus", () => ({ request: async () => [{ id: "org-lenox" }] }));
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
});

const ev = (query: Record<string, string> = {}) => ({ __query: query }) as any;

describe("getOrgContext", () => {
  it("takes the orgId the request names over the session's", async () => {
    expect(await requireOrgId(ev({ orgId: "org-lenox" }))).toBe("org-lenox");
  });

  it("resolves a named slug over the session's selection", async () => {
    expect(await getOrgContext(ev({ slug: "1033-lenox" }))).toMatchObject({ orgId: "org-lenox", source: "query" });
  });

  it("never falls back to the session when the named slug is nobody's", async () => {
    vi.stubGlobal("getTypedDirectus", () => ({ request: async () => [] }));
    await expect(requireOrgId(ev({ slug: "nope" }))).rejects.toMatchObject({ statusCode: 400 });
  });

  it("refuses a request that names nothing, whatever the session has saved", async () => {
    expect(await getOrgContext(ev())).toMatchObject({ orgId: null, source: "none" });
    await expect(requireOrgId(ev())).rejects.toMatchObject({ statusCode: 400 });
  });
});
