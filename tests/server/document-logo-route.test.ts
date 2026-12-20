// GET /api/org/brand/document-logo.png (docs/plan-branded-documents.md §3.3):
// members get the letterhead's mark, anyone else is refused, no mark is a 404.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { resetDocumentBrandCache } from "#core/server/utils/document-brand";

const png = (() => {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47]);
  new DataView(b.buffer).setUint32(16, 300);
  new DataView(b.buffer).setUint32(20, 100);
  return b;
})();

let settings: Record<string, unknown>;
let member: boolean;
let reads: number;
const headers: Record<string, string> = {};

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
vi.stubGlobal("getQuery", (e: any) => e.query);
vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
vi.stubGlobal("setHeader", (_e: unknown, k: string, v: string) => (headers[k] = v));
vi.stubGlobal("requireMembership", async () => {
  if (!member) throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
  return {};
});
vi.stubGlobal("getTypedDirectus", () => ({
  // The organization read answers the row; the asset read answers bytes.
  request: async () => (reads++ === 0 ? { id: "org-1", name: "Oak Court", settings } : png.buffer),
}));

const handler = (await import("#core/server/api/org/brand/document-logo.png.get")).default as (e: any) => Promise<Buffer>;
const call = () => handler({ query: { orgId: "org-1" } });

beforeEach(() => {
  settings = { logo: "file-logo" };
  member = true;
  reads = 0;
  for (const k of Object.keys(headers)) delete headers[k];
  resetDocumentBrandCache();
});

describe("document-logo.png", () => {
  it("answers a member the logo, privately cached", async () => {
    expect(new Uint8Array(await call())).toEqual(png);
    expect(headers).toEqual({ "Content-Type": "image/png", "Cache-Control": "private, max-age=3600", "X-Brand-Mark": "logo" });
  });

  it("falls back to the icon and says so", async () => {
    settings = { icon: "file-icon" };
    await call();
    expect(headers["X-Brand-Mark"]).toBe("icon");
  });

  it("refuses a non-member before reading anything", async () => {
    member = false;
    await expect(call()).rejects.toMatchObject({ statusCode: 403 });
    expect(reads).toBe(0);
  });

  it("is a 404 without a logo or an icon", async () => {
    settings = {};
    await expect(call()).rejects.toMatchObject({ statusCode: 404 });
  });
});
