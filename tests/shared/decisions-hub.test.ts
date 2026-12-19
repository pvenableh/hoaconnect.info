/**
 * Package 2.2: the Decisions hub. The old Ideas list redirects to ?tab=ideas, an idea's card reads where it
 * is on the path, "Put to a vote" is offered only while it can be, and the draft it makes is filled in from
 * the idea (title, summary, body) and linked through `decision`.
 */
import { describe, it, expect } from "vitest";
import { ideasListTarget } from "#core/shared/nav/decisions-redirect";
import { canPutToVote, ideaPath } from "#core/shared/ideas/path";
import { ideaDecisionDraft } from "#core/shared/ideas/loop";
import { tabsOf, type NavContext } from "#core/shared/nav/registry";
import { capabilitiesFor } from "#core/shared/permissions";

const ctx = (o: { admin?: boolean; off?: string[] } = {}): NavContext => ({
  admin: !!o.admin,
  capabilities: capabilitiesFor(["member"]),
  canWork: () => !!o.admin,
  residency: "owner",
  isEnabled: (m) => !(o.off ?? []).includes(m),
  orgFlag: () => true,
});

describe("old Ideas list redirect", () => {
  it("lands on the polls route's Ideas tab, in the community's slug", () => {
    expect(ideasListTarget("harborview", {})).toEqual({ path: "/harborview/polls", query: { tab: "ideas" } });
  });
  it("carries the query along (share=1) and overrides a stale tab", () => {
    expect(ideasListTarget("c", { share: "1", tab: "x" })).toEqual({ path: "/c/polls", query: { share: "1", tab: "ideas" } });
  });
});

describe("tabs follow the feature switches", () => {
  const keys = (c: NavContext) => tabsOf("decisions", c).map((t) => t.key);
  it("shows all three, ideas off hides Ideas, polls off hides the votes", () => {
    expect(keys(ctx())).toEqual(["ideas", "open", "closed"]);
    expect(keys(ctx({ off: ["ideas"] }))).toEqual(["open", "closed"]);
    expect(keys(ctx({ off: ["polls"] }))).toEqual(["ideas"]);
  });
});

describe("ideaPath", () => {
  const cur = (i: Parameters<typeof ideaPath>[0]) => ideaPath(i).steps.find((s) => s.state === "current")?.key;
  it("walks shared → review → vote → approved → project", () => {
    expect(cur({ status: "submitted" })).toBe("shared");
    expect(cur({ status: "under_review" })).toBe("review");
    expect(cur({ status: "voting", decision: { status: "open" } })).toBe("vote");
    expect(cur({ status: "approved" })).toBe("approved");
    expect(cur({ status: "approved", project: { id: "p" } })).toBe("project");
    expect(cur({ status: "done" })).toBe("project");
  });
  it("marks earlier steps done and a declined idea off the path", () => {
    expect(ideaPath({ status: "approved" }).steps.map((s) => s.state)).toEqual(["done", "done", "done", "current", "todo"]);
    const d = ideaPath({ status: "declined" });
    expect(d.declined).toBe(true);
    expect(d.steps.every((s) => s.state === "todo")).toBe(true);
  });
});

describe("Put to a vote", () => {
  it("is offered to a new or reviewed idea with no decision, never a hidden or linked one", () => {
    expect(canPutToVote({ status: "submitted" })).toBe(true);
    expect(canPutToVote({ status: "under_review" })).toBe(true);
    expect(canPutToVote({ status: "submitted", isHidden: true })).toBe(false);
    expect(canPutToVote({ status: "under_review", decision: { id: "d" } })).toBe(false);
    expect(canPutToVote({ status: "approved" })).toBe(false);
    expect(canPutToVote({ status: "declined" })).toBe(false);
  });
  it("fills the new decision from the idea", () => {
    const d = ideaDecisionDraft({ title: " Bike racks ", body: "By the gate.\nMore." });
    expect(d.title).toBe("Bike racks");
    expect(d.description).toBe("By the gate.");
    expect(String(d.body)).toContain("More.");
  });
});
