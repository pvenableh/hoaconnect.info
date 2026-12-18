/**
 * Live block resolution (docs/spec-pages.md, "Live block resolution";
 * core/server/utils/page-blocks.ts): a page with every live block reads its
 * records in ONE batch after the page, and each block's answer equals what
 * its record's own route answers the same viewer: the decision read (its
 * audience and results rule), the ideas board (what the viewer may see, the
 * sort and support counts), the members' documents list (published only),
 * the map read (own pins, every other space a blank shape). A block the
 * viewer may not see is absent, never a placeholder, and nothing of another
 * unit or community is in any answer.
 * Against the in-memory community (__fixtures__/pages-db.ts).
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FOLDER, ORG, OTHERS_SECRETS, WHO, ev, pagesDb, stringsIn, stubPageGlobals, type PageState } from "./__fixtures__/pages-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/pages-db")).pagesSdkMock());

type Handler = (e: any) => Promise<any>;
const state: PageState = { who: WHO.owner, db: pagesDb(), storage: {}, requests: [] };
const h: Record<string, Handler> = {};

beforeAll(async () => {
  stubPageGlobals(state);
  // The decision read's route uses its helpers as Nitro auto-imports.
  const reads = await import("#core/server/utils/decision-reads");
  vi.stubGlobal("decisionParam", reads.decisionParam);
  vi.stubGlobal("decisionOrgId", reads.decisionOrgId);
  vi.stubGlobal("loadDecision", reads.loadDecision);
  h.page = (await import("#core/server/api/org/pages/by-slug/[pageSlug].get")).default as Handler;
  h.poll = (await import("#core/server/api/org/polls/[id].get")).default as Handler;
  h.ideas = (await import("#core/server/api/org/ideas/index.get")).default as Handler;
  h.map = (await import("#core/server/api/org/spaces/maps/[id].get")).default as Handler;
});

beforeEach(() => {
  state.db = pagesDb();
  state.who = WHO.owner;
  state.requests = [];
});

const garage = async () => (await h.page!(ev({ params: { pageSlug: "garage" }, query: { orgId: ORG } }))).blocks as any[];
const block = (blocks: any[], id: string) => blocks.find((b) => b.id === id);
/** The own route's answer, or null when it refuses (403 or 404). */
const own = async (fn: () => Promise<any>) => {
  try {
    return await fn();
  } catch (e: any) {
    if (e?.statusCode === 403 || e?.statusCode === 404) return null;
    throw e;
  }
};
const pollRoute = (id: string) => own(() => h.poll!(ev({ params: { id }, query: { orgId: ORG } })));
const ideasRoute = (query: Record<string, unknown>) => own(() => h.ideas!(ev({ query: { orgId: ORG, ...query } })));
const mapRoute = (id: string) => own(() => h.map!(ev({ params: { id }, query: { orgId: ORG } })));

/** What the members' Documents page lists for a source: published, this community, newest first. */
function documentsPageList(source: { categoryId?: string; folderId?: string }) {
  return state.db.hoa_documents!
    .filter((d) => d.organization === ORG && d.status === "published")
    .filter((d) => (source.folderId ? d.folder === source.folderId : d.document_category === source.categoryId))
    .sort((a, b) => String(b.date_published ?? "").localeCompare(String(a.date_published ?? "")))
    .map((d) => d.id);
}

const VIEWERS = ["owner", "neighbour", "tenant", "pastTenant", "side", "plain", "board", "admin", "editor"] as const;

describe("one batch", () => {
  it("the page with the role context, then every record of every live block in one more request", async () => {
    await garage();
    expect(state.requests).toEqual(["batch+context", "batch"]);
  });

  it("a page with no live block makes one request", async () => {
    await h.page!(ev({ params: { pageSlug: "owners" }, query: { orgId: ORG } }));
    expect(state.requests).toEqual(["batch+context"]);
  });
});

describe("each block equals its record's own route, for the same viewer", () => {
  it.each(VIEWERS)("decisions — %s", async (who) => {
    state.who = WHO[who];
    const blocks = await garage();
    for (const [blockId, pollId] of [["b-dec-all", "dec-all"], ["b-dec-owners", "dec-owners"], ["b-dec-closed", "dec-closed"]] as const) {
      const route = await pollRoute(pollId);
      const b = block(blocks, blockId);
      if (route) expect(b?.decision, `${who} ${pollId}`).toEqual(route.decision);
      else expect(b, `${who} ${pollId}`).toBeUndefined();
    }
  });

  it.each(VIEWERS)("ideas — %s", async (who) => {
    state.who = WHO[who];
    const blocks = await garage();
    const amen = await ideasRoute({ category: "c-amen", sort: "supported" });
    const all = await ideasRoute({ sort: "new" });
    expect(block(blocks, "b-ideas-amen")?.ideas, who).toEqual(amen ? amen.ideas.slice(0, 3) : undefined);
    expect(block(blocks, "b-ideas-all")?.ideas, who).toEqual(all ? all.ideas.slice(0, 6) : undefined);
    if (amen) expect(block(blocks, "b-ideas-amen").canSubmit).toBe(amen.viewer.canSubmit);
  });

  it.each(VIEWERS)("space map — %s", async (who) => {
    state.who = WHO[who];
    const blocks = await garage();
    const route = await mapRoute("map-plan");
    const b = block(blocks, "b-map");
    if (route) expect(b?.map, who).toEqual(route.map);
    else expect(b, who).toBeUndefined();
  });

  it.each(VIEWERS)("documents — %s", async (who) => {
    state.who = WHO[who];
    const blocks = await garage();
    expect(block(blocks, "b-docs-rules").documents.map((d: any) => d.id), who).toEqual(documentsPageList({ categoryId: "dc-rules" }));
    expect(block(blocks, "b-docs-minutes").documents.map((d: any) => d.id), who).toEqual(documentsPageList({ folderId: FOLDER.minutes }));
  });
});

describe("what each block shows", () => {
  it("a decision: the owners-only one is absent for a tenant, present for an owner, with the results rule applied", async () => {
    state.who = WHO.tenant;
    expect(block(await garage(), "b-dec-owners")).toBeUndefined();
    state.who = WHO.owner;
    const blocks = await garage();
    expect(block(blocks, "b-dec-owners").decision).toMatchObject({ id: "dec-owners", title: "Owners: new gate" });
    expect(block(blocks, "b-dec-all").decision.you).toMatchObject({ mine: { optionIds: ["dec-all-ob"] } });
  });

  it("a draft decision, one with none picked yet, one gone, and a switched-off block render nothing, even for an admin", async () => {
    for (const who of ["owner", "admin", "editor"] as const) {
      state.who = WHO[who];
      const ids = (await garage()).map((b) => b.id);
      for (const absent of ["b-dec-draft", "b-dec-none", "b-dec-gone", "b-off"]) expect(ids, `${who} ${absent}`).not.toContain(absent);
    }
  });

  it("ideas: the board's sort and limit, support counts, a hidden idea only for its author", async () => {
    state.who = WHO.owner;
    const amen = block(await garage(), "b-ideas-amen");
    expect(amen.ideas.map((i: any) => [i.id, i.supportCount ?? i.support_count])).toEqual([
      ["i-pool", 5], ["i-bike", 3], ["i-garden", 1],
    ]);
    expect(amen.category).toEqual({ id: "c-amen", label: "Amenities" });
    state.who = WHO.neighbour;
    expect(block(await garage(), "b-ideas-amen").ideas.map((i: any) => i.id)).toContain("i-rude");
  });

  it("an anonymous idea names no author to another member", async () => {
    state.who = WHO.owner;
    const pool = block(await garage(), "b-ideas-all").ideas.find((i: any) => i.id === "i-pool");
    expect(JSON.stringify(pool)).not.toMatch(/uN|Ned|Next/);
  });

  it("documents: published only, each opening through its documents page", async () => {
    state.who = WHO.tenant;
    const rules = block(await garage(), "b-docs-rules");
    expect(rules.sourceName).toBe("Rules");
    expect(rules.documents[0]).toMatchObject({ id: "d-rules", title: "House rules", path: "/documents/d-rules", category: { id: "dc-rules", name: "Rules" } });
    expect(rules.documents.map((d: any) => d.id)).not.toContain("d-rules-draft");
  });

  it("documents: an editor reads how many drafts the list leaves out; nobody else does", async () => {
    for (const who of ["admin", "editor"] as const) {
      state.who = WHO[who];
      state.requests = [];
      const blocks = await garage();
      // Still one batch for the records: the count rides in it.
      expect(state.requests, who).toEqual(["batch+context", "batch"]);
      const rules = block(blocks, "b-docs-rules");
      if (who === "editor" && !rules) continue; // works pages, not a member: documents are a member's read
      expect(rules, who).toBeDefined();
      expect(rules.draftCount, who).toBe(1);
      expect(rules.documents.map((d: any) => d.id), who).not.toContain("d-rules-draft");
      expect(block(blocks, "b-docs-minutes").draftCount, who).toBe(0);
    }
    for (const who of VIEWERS.filter((w) => w !== "admin" && w !== "editor")) {
      state.who = WHO[who];
      for (const b of (await garage()).filter((x: any) => x.type === "documents")) {
        expect(b, who).not.toHaveProperty("draftCount");
      }
    }
  });

  it("a map: the viewer's own pin in full, every other space a blank shape; absent for a member with no space on it", async () => {
    state.who = WHO.owner;
    const map = block(await garage(), "b-map").map;
    expect(map.spaces[0]).toMatchObject({ kind: "own", label: "P-1" });
    expect(map.spaces.slice(1).every((s: any) => s.kind === "shape" && Object.keys(s).join() === "kind,placement")).toBe(true);
    for (const who of ["side", "plain", "pastTenant", "editor"] as const) {
      state.who = WHO[who];
      expect(block(await garage(), "b-map"), who).toBeUndefined();
    }
  });

  it("a member's answer carries nothing of another unit or another community", async () => {
    for (const who of ["owner", "side", "plain"] as const) {
      state.who = WHO[who];
      const answer = await h.page!(ev({ params: { pageSlug: "garage" }, query: { orgId: ORG } }));
      const leaked = stringsIn(answer).filter((s) => OTHERS_SECRETS.some((secret) => s === secret || (secret.length > 3 && s.includes(secret))));
      expect(leaked, who).toEqual([]);
    }
  });

  it("a block the viewer may not see is absent: no placeholder naming the record", async () => {
    state.who = WHO.tenant;
    const answer = await h.page!(ev({ params: { pageSlug: "garage" }, query: { orgId: ORG } }));
    expect(JSON.stringify(answer)).not.toContain("dec-owners");
    expect(JSON.stringify(answer)).not.toContain("Owners: new gate");
  });
});
