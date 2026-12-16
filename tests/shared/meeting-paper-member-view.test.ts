import { describe, it, expect } from "vitest";
import { postedPaperOf } from "../../core/shared/meetings/paper/member-view";
import type { PaperBlock } from "../../core/shared/meetings/paper/blocks";

const posted: PaperBlock[] = [{ id: "i1", type: "item", text: "Posted", children: [] }];
const draft: PaperBlock[] = [{ id: "i1", type: "item", text: "Draft edit", children: [] }];

describe("postedPaperOf", () => {
  it("passes a member's posted paper through", () => {
    const p = postedPaperOf({ kind: "agenda", paper: { status: "posted", blocks: posted, posted_at: "a", revised_at: "b", approved_at: null } });
    expect(p).toEqual({ status: "posted", blocks: posted, postedAt: "a", revisedAt: "b", approvedAt: null, quorum: null, signature: null });
  });

  it("shows someone with meetings work the posted blocks, never the draft", () => {
    const p = postedPaperOf({
      kind: "agenda",
      seed: [],
      paper: { id: "1", status: "posted", blocks: draft, posted_blocks: posted, posted_at: "a", revised_at: null, approved_at: null, approved_at_meeting: null, date_updated: null, has_changes: true },
    });
    expect(p?.blocks).toBe(posted);
  });

  it("is null for a draft never posted, no paper, or an empty post", () => {
    const work = { id: "1", blocks: draft, posted_at: null, revised_at: null, approved_at: null, approved_at_meeting: null, date_updated: null, has_changes: false };
    expect(postedPaperOf({ kind: "agenda", seed: [], paper: { ...work, status: "draft", posted_blocks: null } })).toBeNull();
    expect(postedPaperOf({ kind: "agenda", seed: [], paper: { ...work, status: "draft", posted_blocks: posted } })).toBeNull();
    expect(postedPaperOf({ kind: "agenda", paper: null })).toBeNull();
    expect(postedPaperOf(null)).toBeNull();
    expect(postedPaperOf({ kind: "agenda", paper: { status: "posted", blocks: [], posted_at: null, revised_at: null, approved_at: null } })).toBeNull();
  });

  it("carries approval for work-shape minutes", () => {
    const p = postedPaperOf({
      kind: "minutes",
      seed: [],
      paper: { id: "1", status: "approved", blocks: draft, posted_blocks: posted, posted_at: "a", revised_at: null, approved_at: "2027-02-11", approved_at_meeting: null, date_updated: null, has_changes: false },
    });
    expect(p).toMatchObject({ status: "approved", approvedAt: "2027-02-11" });
  });
});
