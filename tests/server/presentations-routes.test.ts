/**
 * The deck and slide routes under /api/org/presentations
 * (docs/spec-meeting-presentations.md): every read and write is made with the
 * app's token behind the `meetings` area, a member reads only a deck they may
 * view, and a deck of another community is a 404. Run against the in-memory
 * Directus.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ev, stubGlobals, storageOf, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { D, F, M, ORG, OTHER, POLL, S, SLIDE_MARK, WHO, areaGate, presentationsDb } from "./__fixtures__/presentations-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
// sharp is not asked to read the test's few bytes: the image passes through at a known size.
vi.mock("#core/server/utils/image-optimize", () => ({
  optimizeImageBuffer: async (bytes: Buffer, type: string, filename: string) => ({ bytes, type, filename, optimized: false }),
  imageDimensions: async () => ({ width: 1600, height: 900 }),
}));

const state: { who: Who; db: Db; fail?: { failCreate?: string } } = { who: WHO.admin, db: presentationsDb() };
const usage: Array<[string, number]> = [];

type Call = (o: { query?: any; body?: any; params?: any }) => Promise<any>;
const route = async (path: string): Promise<Call> => {
  const handler = (await import(/* @vite-ignore */ path)).default as (e: any) => Promise<any>;
  return (o) => handler(ev(o));
};

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const PDF = Buffer.from("%PDF-1.7\n%%EOF\n");

const rows = (collection: string) => state.db[collection] ?? [];
const row = (collection: string, id: string) => rows(collection).find((r) => r.id === id);
const slidesOf = (deckId: string) =>
  rows("hoa_presentation_slides")
    .filter((s) => s.presentation === deckId)
    .sort((a, b) => a.sort - b.sort)
    .map((s) => s.id);

const WORKERS = [WHO.admin, WHO.manager, WHO.helper];
const NOT_WORKERS = [WHO.member, WHO.board, WHO.plainManager, WHO.outsider];

beforeAll(() => {
  stubGlobals(state);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("requireAreaWork", areaGate(state));
  vi.stubGlobal("requireAuthenticatedUser", async () => {
    if (!state.who.userId) throw Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    return { userId: state.who.userId };
  });
  vi.stubGlobal("readMultipartFormData", async (e: any) => e.__multipart);
  vi.stubGlobal("enforceStorageLimit", async () => undefined);
  vi.stubGlobal("addOrgStorageUsage", async (orgId: string, delta: number) => void usage.push([orgId, delta]));
});

beforeEach(() => {
  state.db = presentationsDb();
  state.who = WHO.admin;
  state.fail = undefined;
  usage.length = 0;
});

/** 401 without a session, 400 without orgId, 403 for everyone who does not work meetings. */
async function workOnly(call: Call, input: { query?: any; body?: any; params?: any }) {
  state.who = WHO.nobody;
  await expect(call(input)).rejects.toMatchObject({ statusCode: 401 });
  state.who = WHO.admin;
  await expect(
    call({ ...input, query: input.query && { ...input.query, orgId: undefined }, body: input.body && { ...input.body, orgId: undefined } })
  ).rejects.toMatchObject({ statusCode: 400 });
  for (const who of NOT_WORKERS) {
    state.who = who;
    await expect(call(input), JSON.stringify(who)).rejects.toMatchObject({ statusCode: 403 });
  }
  state.who = WHO.admin;
}

describe("GET /api/org/presentations", () => {
  let call: Call;
  beforeAll(async () => {
    call = await route("#core/server/api/org/presentations/index.get");
  });

  it("refuses without a session, an orgId or the meetings area", async () => {
    await workOnly(call, { query: { orgId: ORG } });
  });

  it("lists every deck of the community, drafts included, newest first, and no other community's", async () => {
    for (const who of WORKERS) {
      state.who = who;
      const { presentations } = await call({ query: { orgId: ORG } });
      const ids = presentations.map((p: any) => p.id);
      expect(ids[0]).toBe(D.open);
      expect([...ids].sort()).toEqual([D.open, D.draft, D.early, D.earlyOn, D.loose, D.onHidden].sort());
    }
  });

  it("gives each deck its slide count, first slide and meetings", async () => {
    const { presentations } = await call({ query: { orgId: ORG } });
    const open = presentations.find((p: any) => p.id === D.open);
    expect(open).toMatchObject({
      title: "Budget 2027",
      status: "published",
      show_before_meeting: false,
      slideCount: 5,
      firstSlide: { id: S.a, kind: "image", file: F.a },
    });
    expect(open.meetings.map((m: any) => m.id).sort()).toEqual([M.started, M.hidden].sort());
    expect(open.meetings.find((m: any) => m.id === M.hidden)).toMatchObject({ title: "Executive session", is_published: false });
    expect(presentations.find((p: any) => p.id === D.loose)).toMatchObject({ slideCount: 0, firstSlide: null, meetings: [] });
  });

  it("another community's decks are not an admin's to list", async () => {
    await expect(call({ query: { orgId: OTHER } })).resolves.toMatchObject({ presentations: [expect.objectContaining({ id: D.theirs })] });
    state.who = WHO.helper;
    const { presentations } = await call({ query: { orgId: ORG } });
    expect(presentations.map((p: any) => p.id)).not.toContain(D.theirs);
  });
});

describe("POST /api/org/presentations", () => {
  let call: Call;
  beforeAll(async () => {
    call = await route("#core/server/api/org/presentations/index.post");
  });

  it("refuses without a session, an orgId or the meetings area", async () => {
    await workOnly(call, { body: { orgId: ORG, title: "New" } });
  });

  it("refuses a missing or overlong title", async () => {
    await expect(call({ body: { orgId: ORG, title: "  " } })).rejects.toMatchObject({ statusCode: 400 });
    await expect(call({ body: { orgId: ORG } })).rejects.toMatchObject({ statusCode: 400 });
    await expect(call({ body: { orgId: ORG, title: "x".repeat(301) } })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("creates a draft in the route's community, authored as the caller", async () => {
    for (const who of WORKERS) {
      state.who = who;
      const { presentation } = await call({ body: { orgId: ORG, title: " Spring walk-through ", description: "", status: "published", organization: OTHER } });
      expect(presentation).toMatchObject({ title: "Spring walk-through", status: "draft", description: null, show_before_meeting: false });
      expect(row("hoa_presentations", presentation.id)).toMatchObject({ organization: ORG, status: "draft", user_created: who.userId });
    }
  });
});

describe("GET /api/org/presentations/:id", () => {
  let call: Call;
  beforeAll(async () => {
    call = await route("#core/server/api/org/presentations/[id].get");
  });
  const open = (id: string, orgId: string | null = ORG) => call({ params: { id }, query: { orgId: orgId ?? undefined } });

  it("refuses without a session or an orgId, and anyone with no place in the community", async () => {
    state.who = WHO.nobody;
    await expect(open(D.open)).rejects.toMatchObject({ statusCode: 401 });
    state.who = WHO.admin;
    await expect(open(D.open, null)).rejects.toMatchObject({ statusCode: 400 });
    for (const who of [WHO.outsider, WHO.plainManager]) {
      state.who = who;
      await expect(open(D.open)).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it("whoever works meetings reads any deck of the community, slides in order", async () => {
    for (const who of WORKERS) {
      state.who = who;
      for (const id of [D.open, D.draft, D.early, D.loose, D.onHidden]) {
        await expect(open(id)).resolves.toMatchObject({ presentation: { id }, canWork: true });
      }
      const res = await open(D.open);
      expect(res.slides.map((s: any) => s.id)).toEqual([S.a, S.b, S.draftPoll, S.openPoll, S.gonePoll]);
      expect(res.slides[1]).toEqual({ id: S.b, sort: 2, kind: "image", file: F.b, width: 1920, height: 1080, alt_text: "Reserve chart", live_ref: null });
      expect(res.presentation.meetings.map((m: any) => m.id).sort()).toEqual([M.started, M.hidden].sort());
    }
  });

  it("a member reads a published deck on a started, published meeting, without draft-poll slides or unpublished meetings", async () => {
    for (const who of [WHO.member, WHO.board]) {
      state.who = who;
      const res = await open(D.open);
      expect(res.canWork).toBe(false);
      expect(res.slides.map((s: any) => s.id)).toEqual([S.a, S.b, S.openPoll, S.gonePoll]);
      expect(res.presentation.meetings.map((m: any) => m.id)).toEqual([M.started]);
    }
  });

  it("a member's deck is a 404 while it is a draft, unattached, on an unpublished meeting or before its meeting", async () => {
    state.who = WHO.member;
    for (const id of [D.draft, D.loose, D.onHidden, D.early]) {
      await expect(open(id), id).rejects.toMatchObject({ statusCode: 404 });
    }
  });

  it("a pending membership opens no deck, as a non-member (403); a pending admin still does", async () => {
    for (const who of [{ ...WHO.member, pending: true }, { ...WHO.board, pending: true }] as Who[]) {
      state.who = who;
      for (const id of [D.open, D.earlyOn]) await expect(open(id), id).rejects.toMatchObject({ statusCode: 403 });
    }
    state.who = { ...WHO.admin, pending: true } as Who;
    await expect(open(D.open)).resolves.toMatchObject({ presentation: { id: D.open }, canWork: true });
  });

  it("a member's deck is a 404 when its only published, started meeting does not reach them (docs/spec-meeting-audience.md)", async () => {
    state.db.hoa_meetings!.find((m) => m.id === M.started)!.target_audience = "owners";
    state.who = { ...WHO.member, residency: "tenant" };
    await expect(open(D.open)).rejects.toMatchObject({ statusCode: 404 });
    // The owner it reaches, a board seat and whoever works meetings still read it.
    for (const who of [{ ...WHO.member, residency: "owner" } as Who, WHO.board, ...WORKERS]) {
      state.who = who;
      await expect(open(D.open), JSON.stringify(who)).resolves.toMatchObject({ presentation: { id: D.open } });
    }
  });

  it("a member's read leaves out a meeting that does not reach them, and no meeting carries its audience", async () => {
    state.db.hoa_meetings!.find((m) => m.id === M.undated)!.target_audience = "board_members";
    state.db.hoa_meetings_presentations!.push({ id: uuid(2599), hoa_meetings_id: M.undated, hoa_presentations_id: D.open, sort: 3 });
    state.who = { ...WHO.member, residency: "owner" };
    const res = await open(D.open);
    expect(res.presentation.meetings.map((m: any) => m.id)).toEqual([M.started]);
    state.who = WHO.board;
    const board = await open(D.open);
    expect(board.presentation.meetings.map((m: any) => m.id).sort()).toEqual([M.started, M.undated].sort());
    for (const m of [...res.presentation.meetings, ...board.presentation.meetings]) {
      expect(m).not.toHaveProperty("target_audience");
      expect(m).not.toHaveProperty("reaches");
    }
  });

  it("a member reads a deck before its meeting when the switch is on", async () => {
    state.who = WHO.member;
    await expect(open(D.earlyOn)).resolves.toMatchObject({ presentation: { id: D.earlyOn, show_before_meeting: true } });
  });

  it("a deck of another community is a 404, for a member and for an admin", async () => {
    for (const who of [WHO.member, WHO.admin, WHO.helper]) {
      state.who = who;
      await expect(open(D.theirs)).rejects.toMatchObject({ statusCode: 404 });
    }
    await expect(open(uuid(9999))).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("PATCH /api/org/presentations/:id", () => {
  let call: Call;
  beforeAll(async () => {
    call = await route("#core/server/api/org/presentations/[id].patch");
  });
  const patch = (id: string, body: Record<string, unknown>) => call({ params: { id }, body: { orgId: ORG, ...body } });

  it("refuses without a session, an orgId or the meetings area", async () => {
    await workOnly(call, { params: { id: D.draft }, body: { orgId: ORG, title: "x" } });
  });

  it("refuses a body that changes nothing or names a status that is not one", async () => {
    await expect(patch(D.draft, {})).rejects.toMatchObject({ statusCode: 400 });
    await expect(patch(D.draft, { status: "archived" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(patch(D.draft, { title: "" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(patch(D.draft, { show_before_meeting: "yes" })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("refuses to publish a deck with no slides, and leaves it a draft", async () => {
    state.db.hoa_presentations!.find((d) => d.id === D.loose)!.status = "draft";
    await expect(patch(D.loose, { status: "published" })).rejects.toMatchObject({ statusCode: 400, message: "Add a slide before publishing" });
    expect(row("hoa_presentations", D.loose).status).toBe("draft");
    // Everything else about an empty deck can still change, and it can go back to a draft.
    await expect(patch(D.loose, { title: "Empty", show_before_meeting: true })).resolves.toMatchObject({ presentation: { title: "Empty" } });
    await expect(patch(D.draft, { status: "published" })).resolves.toMatchObject({ presentation: { status: "published" } });
    await expect(patch(D.draft, { status: "draft" })).resolves.toMatchObject({ presentation: { status: "draft" } });
  });

  it("a deck of another community is a 404 and is not changed", async () => {
    await expect(patch(D.theirs, { title: "Ours now" })).rejects.toMatchObject({ statusCode: 404 });
    expect(row("hoa_presentations", D.theirs).title).toBe("Theirs");
  });

  it("writes only what the body names, and never the organization", async () => {
    for (const who of WORKERS) {
      state.db = presentationsDb();
      state.who = who;
      const res = await patch(D.draft, { status: "published", show_before_meeting: true, organization: OTHER });
      expect(res.presentation).toMatchObject({ id: D.draft, title: "Roof options", status: "published", show_before_meeting: true });
      expect(row("hoa_presentations", D.draft)).toMatchObject({ organization: ORG, title: "Roof options", status: "published", show_before_meeting: true });
    }
    await patch(D.draft, { title: "Roof, three options", description: "" });
    expect(row("hoa_presentations", D.draft)).toMatchObject({ title: "Roof, three options", description: null });
  });
});

describe("DELETE /api/org/presentations/:id", () => {
  let call: Call;
  beforeAll(async () => {
    call = await route("#core/server/api/org/presentations/[id].delete");
  });

  it("refuses without a session, an orgId or the meetings area", async () => {
    await workOnly(call, { params: { id: D.open }, query: { orgId: ORG } });
    expect(row("hoa_presentations", D.open)).toBeTruthy();
  });

  it("a deck of another community is a 404 and keeps its slides and files", async () => {
    await expect(call({ params: { id: D.theirs }, query: { orgId: ORG } })).rejects.toMatchObject({ statusCode: 404 });
    expect(row("hoa_presentations", D.theirs)).toBeTruthy();
    expect(row("hoa_presentation_slides", S.theirs)).toBeTruthy();
    expect(row("directus_files", F.theirs)).toBeTruthy();
  });

  it("deletes the deck, its slides and their files, and nothing of another deck", async () => {
    state.who = WHO.helper;
    await expect(call({ params: { id: D.open }, query: { orgId: ORG } })).resolves.toEqual({ deleted: D.open });
    expect(row("hoa_presentations", D.open)).toBeUndefined();
    expect(slidesOf(D.open)).toEqual([]);
    expect(row("directus_files", F.a)).toBeUndefined();
    expect(row("directus_files", F.b)).toBeUndefined();
    expect(usage).toEqual([[ORG, -3000]]);
    // The meeting it was on stays, and so does every other deck.
    expect(row("hoa_meetings", M.started)).toBeTruthy();
    expect(row("hoa_presentation_slides", S.draft)).toBeTruthy();
    expect(row("directus_files", F.draft)).toBeTruthy();
  });
});

describe("POST /api/org/presentations/:id/slides", () => {
  let handler: (e: any) => Promise<any>;
  beforeAll(async () => {
    handler = (await import("#core/server/api/org/presentations/[id]/slides/index.post")).default as any;
  });
  const upload = (id: string, o: { orgId?: string | null; data?: Buffer | null; filename?: string; alt?: string } = {}) =>
    handler({
      ...ev({ params: { id } }),
      __multipart: [
        ...(o.orgId === null ? [] : [{ name: "orgId", data: Buffer.from(o.orgId ?? ORG) }]),
        ...(o.alt === undefined ? [] : [{ name: "alt_text", data: Buffer.from(o.alt) }]),
        ...(o.data === null ? [] : [{ name: "file", filename: o.filename ?? "page-1.jpg", type: "image/jpeg", data: o.data ?? JPEG }]),
      ],
    });

  it("refuses without a session, an orgId or the meetings area", async () => {
    state.who = WHO.nobody;
    await expect(upload(D.draft)).rejects.toMatchObject({ statusCode: 401 });
    state.who = WHO.admin;
    await expect(upload(D.draft, { orgId: null })).rejects.toMatchObject({ statusCode: 400 });
    for (const who of NOT_WORKERS) {
      state.who = who;
      await expect(upload(D.draft)).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(slidesOf(D.draft)).toEqual([S.draft]);
  });

  it("refuses no file, a file that is not an image, one over 4 MB and overlong alt text", async () => {
    await expect(upload(D.draft, { data: null })).rejects.toMatchObject({ statusCode: 400 });
    await expect(upload(D.draft, { data: PDF, filename: "deck.pdf" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(upload(D.draft, { data: Buffer.concat([JPEG, Buffer.alloc(4 * 1024 * 1024)]) })).rejects.toMatchObject({ statusCode: 413 });
    await expect(upload(D.draft, { alt: "x".repeat(2001) })).rejects.toMatchObject({ statusCode: 400 });
    expect(slidesOf(D.draft)).toEqual([S.draft]);
    expect(rows("directus_files").filter((f) => f.folder === storageOf(ORG).map["records/presentations"])).toEqual([]);
  });

  it("a deck of another community is a 404 and stores nothing", async () => {
    const before = rows("directus_files").length;
    await expect(upload(D.theirs)).rejects.toMatchObject({ statusCode: 404 });
    expect(rows("directus_files")).toHaveLength(before);
  });

  it("stores the image as a record file and adds an image slide at the end", async () => {
    for (const who of WORKERS) {
      state.db = presentationsDb();
      usage.length = 0;
      state.who = who;
      const { slide } = await upload(D.open, { data: PNG, filename: "chart.png", alt: " Reserve balance by year " });
      expect(slide).toMatchObject({ sort: 6, kind: "image", width: 1600, height: 900, alt_text: "Reserve balance by year", live_ref: null });
      expect(slidesOf(D.open).at(-1)).toBe(slide.id);
      expect(row("hoa_presentation_slides", slide.id)).toMatchObject({ presentation: D.open, organization: ORG, file: slide.file });
      expect(row("directus_files", slide.file)).toMatchObject({
        folder: storageOf(ORG).map["records/presentations"],
        description: SLIDE_MARK,
        type: "image/png",
        uploaded_by: who.userId,
      });
      expect(usage).toEqual([[ORG, PNG.length]]);
    }
  });

  it("the first slide of an empty deck is slide 1, with no alt text", async () => {
    const { slide } = await upload(D.loose);
    expect(slide).toMatchObject({ sort: 1, alt_text: null });
  });

  it("refuses the 201st slide and stores nothing", async () => {
    state.db.hoa_presentation_slides!.push(
      ...Array.from({ length: 200 }, (_, i) => ({ id: uuid(5000 + i), presentation: D.loose, organization: ORG, sort: i + 1, kind: "image", file: null }))
    );
    const before = rows("directus_files").length;
    await expect(upload(D.loose)).rejects.toMatchObject({ statusCode: 400 });
    expect(rows("directus_files")).toHaveLength(before);
  });

  it("removes the stored image when the slide cannot be created", async () => {
    state.fail = { failCreate: "hoa_presentation_slides" };
    const before = rows("directus_files").length;
    await expect(upload(D.draft)).rejects.toThrow("boom");
    expect(rows("directus_files")).toHaveLength(before);
    expect(usage).toEqual([[ORG, JPEG.length], [ORG, -JPEG.length]]);
  });
});

describe("PATCH /api/org/presentations/:id/slides/:slideId", () => {
  let call: Call;
  beforeAll(async () => {
    call = await route("#core/server/api/org/presentations/[id]/slides/[slideId].patch");
  });
  const patch = (id: string, slideId: string, alt_text: unknown) => call({ params: { id, slideId }, body: { orgId: ORG, alt_text } });

  it("refuses without a session, an orgId or the meetings area", async () => {
    await workOnly(call, { params: { id: D.open, slideId: S.a }, body: { orgId: ORG, alt_text: "x" } });
  });

  it("refuses alt text over 2000 characters, or none named", async () => {
    await expect(patch(D.open, S.a, "x".repeat(2001))).rejects.toMatchObject({ statusCode: 400 });
    await expect(patch(D.open, S.a, undefined)).rejects.toMatchObject({ statusCode: 400 });
  });

  it("another community's slide, and a slide of another deck, are 404", async () => {
    await expect(patch(D.theirs, S.theirs, "x")).rejects.toMatchObject({ statusCode: 404 });
    await expect(patch(D.open, S.theirs, "x")).rejects.toMatchObject({ statusCode: 404 });
    await expect(patch(D.open, S.draft, "x")).rejects.toMatchObject({ statusCode: 404 });
    expect(row("hoa_presentation_slides", S.theirs).alt_text).toBeNull();
    expect(row("hoa_presentation_slides", S.draft).alt_text).toBeNull();
  });

  it("writes the alt text and nothing else; blank clears it", async () => {
    state.who = WHO.helper;
    const res = await patch(D.open, S.a, " Cover page ");
    expect(res.slide).toMatchObject({ id: S.a, alt_text: "Cover page", file: F.a, sort: 1 });
    expect(row("hoa_presentation_slides", S.a)).toMatchObject({ alt_text: "Cover page", file: F.a, sort: 1, kind: "image" });
    await patch(D.open, S.b, "");
    expect(row("hoa_presentation_slides", S.b).alt_text).toBeNull();
    await patch(D.open, S.a, null);
    expect(row("hoa_presentation_slides", S.a).alt_text).toBeNull();
  });
});

describe("DELETE /api/org/presentations/:id/slides/:slideId", () => {
  let call: Call;
  beforeAll(async () => {
    call = await route("#core/server/api/org/presentations/[id]/slides/[slideId].delete");
  });
  const remove = (id: string, slideId: string) => call({ params: { id, slideId }, query: { orgId: ORG } });

  it("refuses without a session, an orgId or the meetings area", async () => {
    await workOnly(call, { params: { id: D.open, slideId: S.a }, query: { orgId: ORG } });
    expect(row("hoa_presentation_slides", S.a)).toBeTruthy();
  });

  it("another community's slide, and a slide of another deck, are 404 and stay", async () => {
    await expect(remove(D.theirs, S.theirs)).rejects.toMatchObject({ statusCode: 404 });
    await expect(remove(D.open, S.draft)).rejects.toMatchObject({ statusCode: 404 });
    expect(row("hoa_presentation_slides", S.theirs)).toBeTruthy();
    expect(row("directus_files", F.theirs)).toBeTruthy();
    expect(row("directus_files", F.draft)).toBeTruthy();
  });

  it("deletes the slide and its file, and leaves the rest of the deck", async () => {
    state.who = WHO.manager;
    await expect(remove(D.open, S.b)).resolves.toEqual({ deleted: S.b });
    expect(slidesOf(D.open)).toEqual([S.a, S.draftPoll, S.openPoll, S.gonePoll]);
    expect(row("directus_files", F.b)).toBeUndefined();
    expect(row("directus_files", F.a)).toBeTruthy();
    expect(usage).toEqual([[ORG, -2000]]);
  });

  it("a live slide has no file to delete", async () => {
    await expect(remove(D.open, S.openPoll)).resolves.toEqual({ deleted: S.openPoll });
    expect(usage).toEqual([]);
    expect(row("hoa_polls", POLL.open)).toBeTruthy();
  });
});

describe("PUT /api/org/presentations/:id/slides/order", () => {
  let call: Call;
  beforeAll(async () => {
    call = await route("#core/server/api/org/presentations/[id]/slides/order.put");
  });
  const order = (id: string, ids: unknown) => call({ params: { id }, body: { orgId: ORG, ids } });
  const all = [S.a, S.b, S.draftPoll, S.openPoll, S.gonePoll];

  it("refuses without a session, an orgId or the meetings area", async () => {
    await workOnly(call, { params: { id: D.open }, body: { orgId: ORG, ids: [...all].reverse() } });
    expect(slidesOf(D.open)).toEqual(all);
  });

  it("refuses an order that misses a slide, repeats one, names another deck's, or is not a list", async () => {
    for (const ids of [all.slice(1), [S.a, S.a, S.draftPoll, S.openPoll, S.gonePoll], [...all.slice(1), S.draft], [...all, S.theirs], undefined, "abc"]) {
      await expect(order(D.open, ids)).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(slidesOf(D.open)).toEqual(all);
  });

  it("a deck of another community is a 404", async () => {
    await expect(order(D.theirs, [S.theirs])).rejects.toMatchObject({ statusCode: 404 });
  });

  it("stores the new order, writing only the slides that moved", async () => {
    const fake = stubGlobals(state);
    vi.stubGlobal("requireAreaWork", areaGate(state));
    state.who = WHO.helper;
    const next = [S.b, S.a, S.draftPoll, S.openPoll, S.gonePoll];
    await expect(order(D.open, next)).resolves.toEqual({ ids: next });
    expect(slidesOf(D.open)).toEqual(next);
    const writes = fake.calls.filter((c: any) => c.op === "updateItemsBatch");
    expect(writes).toHaveLength(1);
    expect(writes[0].data).toEqual([
      { id: S.b, sort: 1 },
      { id: S.a, sort: 2 },
    ]);
  });

  it("writes nothing when the order is the one stored", async () => {
    const fake = stubGlobals(state);
    vi.stubGlobal("requireAreaWork", areaGate(state));
    await order(D.open, all);
    expect(fake.calls.filter((c: any) => c.op === "updateItemsBatch")).toEqual([]);
  });
});
