/**
 * DELETE /api/org/polls/:id (docs/spec-decisions.md, "Decided" 6): a draft is
 * deleted with its options, their junction rows and files, its cover, any
 * eligibility, vote and log rows, and its comments with their reactions; the
 * files' bytes go back to the storage counter. An open or closed decision is
 * 409, someone who may not edit it 403, another community's decision 404.
 * Against the in-memory community.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, OTHER, WHO, decisionsDb, ev, stubDecisionGlobals, type DecisionState } from "./__fixtures__/decisions-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/decisions-db")).sdkMock());

const state: DecisionState = { who: WHO.admin, db: decisionsDb(), notified: [] };
let del: (e: any) => Promise<any>;

beforeAll(async () => {
  await stubDecisionGlobals(state);
  del = (await import("#core/server/api/org/polls/[id].delete")).default as any;
});

beforeEach(() => {
  state.db = decisionsDb();
  state.who = WHO.admin;
  state.storage = {};
});

const call = (id: string, orgId = ORG) => del(ev({ params: { id }, query: { orgId } }));

/** Give the draft a cover, option files, stray vote rows and a thread with reactions. */
function furnishDraft() {
  const db = state.db;
  db.hoa_polls!.find((p) => p.id === "draft")!.cover_image = "f-cover";
  db.directus_files = [
    { id: "f-cover", filesize: 1000 },
    { id: "f-img", filesize: 100 },
    { id: "f-pdf", filesize: 300 },
    { id: "f-other", filesize: 7 },
  ];
  db.hoa_poll_options_images = [
    { id: "j1", hoa_poll_options_id: "draft-oa", directus_files_id: "f-img", sort: 1 },
    { id: "j9", hoa_poll_options_id: "poll-oa", directus_files_id: "f-other", sort: 1 },
  ];
  db.hoa_poll_options_attachments = [{ id: "j2", hoa_poll_options_id: "draft-ob", directus_files_id: "f-pdf", sort: 1 }];
  db.hoa_poll_eligible_units!.push({ id: "e-d", poll: "draft", organization: ORG, unit: "U1", unit_number: "1A", weight: "1" });
  db.hoa_poll_votes!.push({ id: "v-d", poll: "draft", organization: ORG, option_id: "draft-oa" }, { id: "v-p", poll: "poll", organization: ORG, option_id: "poll-oa" });
  db.hoa_poll_vote_log!.push({ id: "l-d", poll: "draft", organization: ORG, action: "cast" });
  db.hoa_comments = [
    { id: "c-d", organization: ORG, target_collection: "hoa_polls", target_id: "draft", status: "published" },
    { id: "c-p", organization: ORG, target_collection: "hoa_polls", target_id: "poll", status: "published" },
  ];
  db.hoa_reactions = [
    { id: "r-d", organization: ORG, target_collection: "hoa_comments", target_id: "c-d", emoji: "👍" },
    { id: "r-p", organization: ORG, target_collection: "hoa_comments", target_id: "c-p", emoji: "👍" },
  ];
}

describe("DELETE /api/org/polls/:id", () => {
  it("deletes a draft with everything that belongs to it, and gives its bytes back", async () => {
    furnishDraft();
    const res = await call("draft");
    expect(res).toMatchObject({ deleted: "draft", files: 3 });
    const db = state.db;
    expect(db.hoa_polls!.some((p) => p.id === "draft")).toBe(false);
    expect(db.hoa_poll_options!.filter((o) => o.poll === "draft")).toEqual([]);
    expect(db.hoa_poll_options_images!.map((j) => j.id)).toEqual(["j9"]);
    expect(db.hoa_poll_options_attachments).toEqual([]);
    expect(db.directus_files!.map((f) => f.id)).toEqual(["f-other"]);
    expect(state.storage![ORG]).toBe(-1400);
    expect(db.hoa_poll_eligible_units!.some((e) => e.poll === "draft")).toBe(false);
    expect(db.hoa_poll_votes!.map((v) => v.id)).toEqual(["v-p"]);
    expect(db.hoa_poll_vote_log).toEqual([]);
    expect(db.hoa_comments!.map((c) => c.id)).toEqual(["c-p"]);
    expect(db.hoa_reactions!.map((r) => r.id)).toEqual(["r-p"]);
    // The rest of the community is untouched.
    expect(db.hoa_poll_options!.filter((o) => o.poll === "poll")).toHaveLength(2);
    expect(db.hoa_poll_eligible_units!.filter((e) => e.poll === "ballot")).toHaveLength(2);
  });

  it("deletes a bare draft (no files, no thread)", async () => {
    await expect(call("draft")).resolves.toMatchObject({ deleted: "draft", files: 0 });
    expect(state.db.hoa_polls!.some((p) => p.id === "draft")).toBe(false);
    expect(state.storage![ORG]).toBeUndefined();
  });

  it("refuses an open or closed decision and deletes nothing", async () => {
    for (const id of ["poll", "ballot", "closed"]) {
      await expect(call(id)).rejects.toMatchObject({ statusCode: 409, data: { reason: "locked" } });
      expect(state.db.hoa_polls!.some((p) => p.id === id)).toBe(true);
      expect(state.db.hoa_poll_options!.filter((o) => o.poll === id)).toHaveLength(2);
    }
    expect(state.db.hoa_poll_eligible_units).toHaveLength(2);
  });

  it("refuses anyone who may not edit it", async () => {
    for (const who of [WHO.ownerA, WHO.tenant, WHO.endedOwner, WHO.outsider]) {
      state.who = who;
      await expect(call("draft")).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(state.db.hoa_polls!.some((p) => p.id === "draft")).toBe(true);
  });

  it("lets a board seat and a manager on the feedback grant delete, as they edit", async () => {
    state.who = WHO.board;
    await expect(call("draft")).resolves.toMatchObject({ deleted: "draft" });
    state.db = decisionsDb();
    state.who = WHO.manager;
    await expect(call("draft")).resolves.toMatchObject({ deleted: "draft" });
  });

  it("is 404 for another community's decision, and 403 naming a community the caller has no seat in", async () => {
    await expect(call("foreign")).rejects.toMatchObject({ statusCode: 404 });
    expect(state.db.hoa_polls!.some((p) => p.id === "foreign")).toBe(true);
    await expect(call("draft", OTHER)).rejects.toMatchObject({ statusCode: 403 });
  });
});
