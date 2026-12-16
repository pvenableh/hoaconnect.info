/**
 * GET /api/landing/gallery needs no sign-in, so it lists only the folder the
 * community saved for a gallery it shows: never the library itself, Records,
 * Uploads or another community's folder.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItems: (_c: string, q: any) => ({ op: "org", q }),
  readFolder: (id: string) => ({ op: "folder", id }),
  readFolders: (q: any) => ({ op: "folders", q }),
  readFiles: (q: any) => ({ op: "files", q }),
}));
const admin = vi.hoisted(() => ({ is: false, asked: [] as string[] }));
vi.mock("#core/server/utils/admin-auth", () => ({
  checkAdminAccess: async (_e: any, orgId: string) => {
    admin.asked.push(orgId);
    return { isAdmin: admin.is };
  },
}));

const FOLDERS: Record<string, { name: string; parent: string | null }> = {
  root: { name: "1033", parent: null },
  images: { name: "Images", parent: "root" },
  pool: { name: "Pool", parent: "images" },
  records: { name: "Records", parent: "root" },
  receipts: { name: "Expense receipts", parent: "records" },
  uploads: { name: "Uploads", parent: "root" },
  theirs: { name: "Images", parent: "other-root" },
  "other-root": { name: "Other", parent: null },
};
let org: any;
let filesAsked: any[] = [];
const request = async (r: any) => {
  if (r.op === "org") {
    if (!org) return [];
    // As Directus does: a relation named without its fields comes back as a bare id.
    const expanded = r.q.fields.some((f: any) => f === "settings.landing" || f?.settings?.includes?.("landing"));
    return [expanded ? org : { ...org, settings: "settings-id" }];
  }
  if (r.op === "folder") {
    if (!FOLDERS[r.id]) throw new Error("403");
    return { id: r.id, ...FOLDERS[r.id] };
  }
  if (r.op === "folders") {
    const parents: string[] = r.q.filter.parent._in;
    return Object.entries(FOLDERS).filter(([, f]) => f.parent && parents.includes(f.parent)).map(([id, f]) => ({ id, parent: f.parent }));
  }
  filesAsked.push(r.q);
  return [{ id: "photo", title: "Pool" }];
};

let get: (query: Record<string, string>) => Promise<{ images: any[] }>;
beforeAll(async () => {
  vi.stubGlobal("getTypedDirectus", () => ({ request }));
  vi.stubGlobal("defineEventHandler", (f: any) => f);
  vi.stubGlobal("defineCachedFunction", (f: any) => f);
  vi.stubGlobal("getQuery", (e: any) => e.query);
  const route = (await import("#core/server/api/landing/gallery.get")).default as any;
  get = (query) => route({ query });
});

const save = (gallery: any, enabled = true) => {
  org = { id: "org", folder: { id: "root" }, settings: { landing: { blocks: [{ id: "b_gallery", type: "gallery", enabled }], gallery } } };
};
beforeEach(() => {
  admin.is = false;
  admin.asked = [];
  filesAsked = [];
  save({ source: "folder", folder: "images", images: [] });
});

describe("a visitor", () => {
  it("sees the saved folder and the folders inside it, private files left out", async () => {
    expect((await get({ slug: "x", folder: "images" })).images).toHaveLength(1);
    expect(filesAsked[0].filter.folder._in).toEqual(["images", "pool"]);
    expect(JSON.stringify(filesAsked[0].filter)).toMatch(/governing-.*record-/);
    expect(admin.asked).toEqual([]);
  });
  it.each(["root", "records", "receipts", "uploads", "pool", "theirs", "nowhere"])("gets nothing by asking for %s", async (folder) => {
    expect((await get({ slug: "x", folder })).images).toEqual([]);
    expect(filesAsked).toEqual([]);
  });
  it.each([
    ["no folder was chosen", { source: "folder", folder: null, images: [] }, true],
    ["the photos are picked by hand", { source: "manual", folder: "images", images: [] }, true],
    ["there is no gallery", null, true],
    ["the section is hidden", { source: "folder", folder: "images", images: [] }, false],
    ["the library itself was saved", { source: "folder", folder: "root", images: [] }, true],
    ["a private folder was saved", { source: "folder", folder: "receipts", images: [] }, true],
  ])("gets nothing when %s", async (_why, gallery, enabled) => {
    save(gallery, enabled);
    expect((await get({ slug: "x" })).images).toEqual([]);
    expect((await get({ slug: "x", folder: "images" })).images).toEqual([]);
    expect(filesAsked).toEqual([]);
  });
});

describe("the closing's photo strip", () => {
  const contact = (look: string | undefined, enabled: boolean) => {
    org.settings.landing.blocks = [{ id: "b_contact", type: "contact", enabled, look }];
  };
  it("lists the saved folder while the closing is shown, with no gallery section", async () => {
    contact("closing", true);
    expect((await get({ slug: "x", folder: "images" })).images).toHaveLength(1);
    expect((await get({ slug: "x", folder: "pool" })).images).toEqual([]);
  });
  it.each([
    ["the closing is hidden", "closing", false],
    ["contact shows the map", undefined, true],
  ])("lists nothing when %s", async (_why, look, enabled) => {
    contact(look, enabled);
    expect((await get({ slug: "x", folder: "images" })).images).toEqual([]);
    expect(filesAsked).toEqual([]);
  });
});

describe("an admin of the community", () => {
  beforeEach(() => { admin.is = true; });
  it("previews a folder before saving it", async () => {
    expect((await get({ slug: "x", folder: "pool" })).images).toHaveLength(1);
    expect(admin.asked).toEqual(["org"]);
  });
  it.each(["root", "receipts", "uploads", "theirs"])("still gets nothing from %s", async (folder) => {
    expect((await get({ slug: "x", folder })).images).toEqual([]);
  });
});
