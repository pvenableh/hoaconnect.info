/**
 * The signed-out page reads (docs/spec-pages.md, "Routes"; Decided 2, 6):
 * GET /api/public/pages/:orgSlug/:pageSlug answers a published PUBLIC page
 * only, with written blocks only and an explicit allow list of fields;
 * GET /api/public/page-files/:id serves only a `record-page` file that such a
 * page names. Everything else is the same 404, and neither needs a session.
 * Against the in-memory community (__fixtures__/pages-db.ts).
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FILE, ORG, WHO, ev, pagesDb, stubPageGlobals, type PageState } from "./__fixtures__/pages-db";
import { PUBLIC_PAGE_FIELDS } from "#core/server/utils/page-reads";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/pages-db")).pagesSdkMock());
vi.mock("#core/server/utils/asset-stream", () => ({ streamDirectusFile: async (_e: unknown, file: { id: string }) => ({ streamed: file.id }) }));

type Handler = (e: any) => Promise<any>;
const state: PageState = { who: WHO.nobody, db: pagesDb(), storage: {}, requests: [] };
let read: Handler, file: Handler;

beforeAll(async () => {
  stubPageGlobals(state);
  read = (await import("#core/server/api/public/pages/[orgSlug]/[pageSlug].get")).default as Handler;
  file = (await import("#core/server/api/public/page-files/[id].get")).default as Handler;
});

beforeEach(() => {
  state.db = pagesDb();
  state.who = WHO.nobody;
  state.requests = [];
});

const page = (orgSlug: string, pageSlug: string) => read(ev({ params: { orgSlug, pageSlug } }));
const serve = (id: string) => file(ev({ params: { id } }));
const row = (id: string) => state.db.hoa_pages!.find((p) => p.id === id)!;

describe("GET /api/public/pages/:orgSlug/:pageSlug", () => {
  it("a published public page, signed out, in one request", async () => {
    const answer = await page("oak", "about");
    expect(answer.page).toEqual({
      slug: "about",
      title: "About the building",
      intro: "Who we are.",
      cover: { id: FILE.cover, width: 1200, height: 800, tone: null },
      nav_slot: "public_menu",
      nav_icon: null,
      published_at: "2026-11-01T00:00:00.000Z",
      updated_at: "2026-11-02T00:00:00.000Z",
    });
    expect(state.requests).toEqual(["batch"]);
  });

  it("written blocks only: a live block the stored body holds is dropped", async () => {
    const { blocks } = await page("oak", "about");
    expect(blocks.map((b: any) => [b.id, b.type])).toEqual([["b-about", "content"], ["b-faq", "faq"]]);
    expect(JSON.stringify(blocks)).not.toContain("dec-all");
  });

  it("the new written blocks reach a public page, and its option image is served", async () => {
    await expect(serve(FILE.loose)).rejects.toMatchObject({ statusCode: 404 });
    row("p-about").blocks = [
      { id: "n1", type: "banner", eyebrow: "Hi" },
      { id: "n2", type: "info_cards", items: [{ title: "WiFi" }] },
      { id: "n3", type: "option_cards", options: [{ title: "A", images: [{ file: FILE.loose }] }] },
      { id: "n4", type: "compare", columns: ["A", "B"], rows: [{ label: "Cost", cells: [] }] },
    ];
    const { blocks } = await page("oak", "about");
    expect(blocks.map((b: any) => b.type)).toEqual(["banner", "info_cards", "option_cards", "compare"]);
    await expect(serve(FILE.loose)).resolves.toEqual({ streamed: FILE.loose });
  });

  it("the allow list: no id, author, status, visibility, sort or organization", async () => {
    expect([...PUBLIC_PAGE_FIELDS].sort()).toEqual(
      ["blocks", "cover.height", "cover.id", "cover.width", "date_updated", "intro", "nav_icon", "nav_slot", "published_at", "slug", "title"].sort()
    );
    const answer = await page("oak", "about");
    const text = JSON.stringify(answer);
    for (const key of ["\"id\":\"p-about\"", "user_created", "uEd", "Eve", "\"status\"", "\"visibility\"", "\"sort\"", "organization", ORG]) {
      expect(text, key).not.toContain(key);
    }
  });

  it("each community's own page by its slug; the address is not case-sensitive", async () => {
    await expect(page("elm", "about")).resolves.toMatchObject({ page: { title: "About Elm" } });
    await expect(page("Oak", "About")).resolves.toMatchObject({ page: { title: "About the building" } });
  });

  it("the same 404 for a members' page, a draft, an unknown page or community, a bad slug, and the module off", async () => {
    const answers: string[] = [];
    const tries: Array<[string, string]> = [["oak", "garage"], ["oak", "no-such"], ["nope", "about"], ["oak", "../about"], ["oak", "about--x"]];
    for (const [o, p] of tries) {
      const e = await page(o, p).catch((x) => x);
      answers.push(JSON.stringify({ s: e.statusCode, m: e.message }));
    }
    row("p-about").status = "draft";
    answers.push(JSON.stringify(await page("oak", "about").catch((x) => ({ s: x.statusCode, m: x.message }))));
    row("p-about").status = "published";
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.modules = { pages: false };
    answers.push(JSON.stringify(await page("oak", "about").catch((x) => ({ s: x.statusCode, m: x.message }))));
    expect(new Set(answers).size).toBe(1);
    expect(JSON.parse(answers[0]!)).toEqual({ s: 404, m: "Page not found" });
  });
});

describe("GET /api/public/page-files/:id", () => {
  it("serves a published public page's cover and block image, signed out", async () => {
    await expect(serve(FILE.cover)).resolves.toEqual({ streamed: FILE.cover });
    await expect(serve(FILE.block)).resolves.toEqual({ streamed: FILE.block });
    await expect(serve(FILE.foreign)).resolves.toEqual({ streamed: FILE.foreign });
  });

  it("the same 404 for a members' page's image, a draft's, a loose upload, a plain file, a bad id, and the module off", async () => {
    const answers: string[] = [];
    for (const id of [FILE.membersImg, FILE.boardImg, FILE.loose, FILE.plain, FILE.minutes, "not-a-uuid", "00000000-0000-4000-8000-000000000999"]) {
      const e = await serve(id).catch((x) => x);
      answers.push(JSON.stringify({ s: e.statusCode, m: e.message }));
    }
    row("p-about").visibility = "members";
    const e1 = await serve(FILE.cover).catch((x) => x);
    answers.push(JSON.stringify({ s: e1.statusCode, m: e1.message }));
    row("p-about").visibility = "public";
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.modules = { pages: false };
    const e2 = await serve(FILE.cover).catch((x) => x);
    answers.push(JSON.stringify({ s: e2.statusCode, m: e2.message }));
    expect(new Set(answers).size).toBe(1);
    expect(JSON.parse(answers[0]!)).toEqual({ s: 404, m: "File not found" });
  });

  it("a file in another community's folder is not named by this community's page", async () => {
    // p-about naming the other community's upload by id does not make it ours to serve as Oak's.
    row("p-foreign").status = "draft";
    row("p-about").cover = FILE.foreign;
    await expect(serve(FILE.foreign)).rejects.toMatchObject({ statusCode: 404 });
  });
});
