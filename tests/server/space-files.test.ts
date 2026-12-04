/**
 * A floor plan's image (docs/spec-spaces.md, "Maps"): stored as a record file
 * (`record-space-map`, Records › Spaces) under a neutral name, its long edge
 * capped at 2400, its pixels saved on the map, counted toward storage, the
 * old image deleted and its bytes given back. Served through the asset proxy
 * only to whoever runs spaces and to a current occupant of a unit with a
 * space on that map; a file no map names, to no one.
 * Against the in-memory community (__fixtures__/spaces-db.ts).
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FILE, ORG, WHO, ev, spacesDb, stubSpaceGlobals, type SpaceState } from "./__fixtures__/spaces-db";
import { DIRECT_OWNERS } from "#core/server/utils/file-owner";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/spaces-db")).sdkMock());
const asked: string[] = [];
const other = (name: string) => async () => {
  asked.push(name);
  return null;
};
vi.mock("#core/server/utils/governing-sources", () => ({ mayOpenGoverningSourceFile: other("governing") }));
vi.mock("#core/server/utils/lease-documents", () => ({ mayOpenLeaseDocument: other("lease") }));
vi.mock("#core/server/utils/expense-receipts", () => ({ mayOpenExpenseReceipt: other("receipt") }));
vi.mock("#core/server/utils/meeting-audience", () => ({ mayOpenMeetingFile: other("meeting"), MEETING_COMMENT_FIELDS: ["id"] }));
vi.mock("#core/server/utils/presentation-access", () => ({ mayOpenPresentationSlide: other("slide") }));
vi.mock("#core/server/utils/decision-files", () => ({ mayOpenDecisionFile: other("decision") }));
vi.mock("#core/server/utils/idea-files", () => ({ mayOpenIdeaFile: other("idea") }));
vi.mock("#core/server/utils/asset-stream", () => ({ streamDirectusFile: async (_e: unknown, file: { id: string }) => ({ streamed: file.id }) }));
// Images are capped and re-encoded with sharp in the app; here they pass through, and the cap asked for is recorded.
const optimizeCalls: any[] = [];
vi.mock("#core/server/utils/image-optimize", () => ({
  optimizeImageBuffer: async (bytes: Buffer, type: string, filename: string, opts: unknown) => {
    optimizeCalls.push({ type, filename, opts });
    return { bytes, filename };
  },
  imageDimensions: async () => ({ width: 2400, height: 1600 }),
}));

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PDF = Buffer.from("%PDF-1.7\n%test");

type Handler = (e: any) => Promise<any>;
const state: SpaceState = { who: WHO.admin, db: spacesDb(), storage: {}, requests: [] };
let asset: Handler, upload: Handler;

beforeAll(async () => {
  stubSpaceGlobals(state);
  vi.stubGlobal("isDataExportArchive", async () => false);
  vi.stubGlobal("fileOwnerOrgIds", async () => new Set<string>());
  asset = (await import("#core/server/api/directus/assets/[id].get")).default as Handler;
  upload = (await import("#core/server/api/org/spaces/maps/[id]/image.post")).default as Handler;
});

beforeEach(() => {
  state.db = spacesDb();
  state.who = WHO.admin;
  state.storage = {};
  state.requests = [];
  asked.length = 0;
  optimizeCalls.length = 0;
});

const open = (id: string) => asset(ev({ params: { id } }));
const served = (id: string, who: string) => expect(open(id), who).resolves.toEqual({ streamed: id });
const refused = (id: string, who: string) => expect(open(id), who).rejects.toMatchObject({ statusCode: 403 });
const parts = (data: Buffer, filename = "Unit 101 Olga's garage scan.jpg") => [
  { name: "orgId", data: Buffer.from(ORG) },
  { name: "file", filename, type: "image/jpeg", data },
];
const put = (mapId: string, data = JPEG, filename?: string) => upload(ev({ params: { id: mapId }, parts: parts(data, filename) }));
const map = (id: string) => state.db.hoa_space_maps!.find((m) => m.id === id);

describe("a floor plan through the asset proxy", () => {
  it("whoever runs spaces, and the current occupants of a unit with a space on that map", async () => {
    for (const [name, who] of Object.entries({ admin: WHO.admin, board: WHO.board, helper: WHO.helper, owner: WHO.owner, neighbour: WHO.neighbour, tenant: WHO.tenant })) {
      state.who = who;
      await served(FILE.plan, name);
    }
  });

  it("no one else: a unit on another map only, a past tenant, a member with no unit, a pending member, an outsider", async () => {
    for (const [name, who] of Object.entries({ side: WHO.side, pastTenant: WHO.pastTenant, plain: WHO.plain, pending: WHO.pending, outsider: WHO.outsider })) {
      state.who = who;
      await refused(FILE.plan, name);
    }
    state.who = WHO.side;
    await served(FILE.sidePlan, "side on their own map");
    state.who = WHO.owner;
    await refused(FILE.sidePlan, "owner on a map without their space");
  });

  it("a file no map names is served to no one, an admin included; another community's plan neither", async () => {
    await refused(FILE.loose, "admin, loose file");
    await refused(FILE.foreignPlan, "admin of another community");
  });

  it("decided by its own rule alone, before the generic record-file path", async () => {
    state.who = WHO.owner;
    await served(FILE.plan, "owner");
    expect(asked).toEqual([]);
  });

  it("hoa_space_maps.image resolves a file to its community", () => {
    expect(DIRECT_OWNERS).toContainEqual({ collection: "hoa_space_maps", field: "image" });
  });
});

describe("POST /maps/:id/image", () => {
  it("stores a record file in Records › Spaces under a neutral name, capped at 2400, and saves its pixels", async () => {
    state.who = WHO.helper;
    const answer = await put("map-side");
    const file = state.db.directus_files!.find((f) => f.id === answer.image.id)!;
    expect(file).toMatchObject({ description: "record-space-map", folder: `spaces-${ORG}`, type: "image/jpeg" });
    expect(file.filename_download).toBe("space-map.jpg");
    expect(JSON.stringify(state.db.directus_files)).not.toContain("Olga");
    expect(optimizeCalls).toEqual([expect.objectContaining({ opts: { maxEdge: 2400 } })]);
    expect(map("map-side")).toMatchObject({ image: answer.image.id, width: 2400, height: 1600 });
    expect(answer.map).toMatchObject({ id: "map-side", image: answer.image.id, width: 2400, height: 1600 });
  });

  it("counts the new bytes and gives the old image's back, deleting it", async () => {
    await put("map-side");
    expect(state.storage[ORG]).toBe(JPEG.length - 3000);
    expect(state.db.directus_files!.some((f) => f.id === FILE.sidePlan)).toBe(false);
  });

  it("the new image is served to the map's occupants, the old one to no one", async () => {
    const { image } = await put("map-side");
    state.who = WHO.side;
    await served(image.id, "side");
    state.who = WHO.owner;
    await refused(image.id, "owner");
  });

  it("refused: a grid, a PDF, too big, a member, another community's map", async () => {
    await expect(put("map-grid")).rejects.toMatchObject({ statusCode: 409, data: { reason: "grid" } });
    await expect(put("map-side", PDF, "plan.pdf")).rejects.toMatchObject({ statusCode: 400 });
    await expect(put("map-side", Buffer.concat([JPEG, Buffer.alloc(10 * 1024 * 1024)]))).rejects.toMatchObject({ statusCode: 413 });
    await expect(put("map-foreign")).rejects.toMatchObject({ statusCode: 404 });
    state.who = WHO.owner;
    await expect(put("map-plan")).rejects.toMatchObject({ statusCode: 403 });
    expect(state.storage).toEqual({});
    expect(map("map-side")!.image).toBe(FILE.sidePlan);
  });

  it("when the map cannot be saved, the new file is removed and its bytes given back", async () => {
    const files = state.db.directus_files!.length;
    const counted = (globalThis as any).addOrgStorageUsage;
    // The map vanishes between the read and the write (deleted by another runner).
    vi.stubGlobal("addOrgStorageUsage", async (orgId: string, bytes: number) => {
      await counted(orgId, bytes);
      if (bytes > 0) state.db.hoa_space_maps = state.db.hoa_space_maps!.filter((m) => m.id !== "map-side");
    });
    try {
      await expect(put("map-side")).rejects.toBeTruthy();
    } finally {
      vi.stubGlobal("addOrgStorageUsage", counted);
    }
    expect(state.db.directus_files).toHaveLength(files);
    expect(state.storage[ORG]).toBe(0);
  });
});
