import { describe, expect, it } from "vitest";
import { buildIdeaOutcomeEntry, buildIdeaReconsideredEntry, type IdeaLedgerSubject } from "#core/shared/ledger/entries";
import { categoryFor, defaultVisibilityFor, descriptorFor, eventTypesInCategory } from "#core/shared/ledger/events";

const ORG = "org-1";
const AT = "2026-12-04T10:00:00.000Z";
const ACTOR = { userId: "user-board", name: "Bea Board", email: "bea@example.test" };
const AUTHOR_ID = "user-author-7f3a";
const AUTHOR_NAME = "Arlo Author";

const subject = (over: Partial<IdeaLedgerSubject> = {}): IdeaLedgerSubject => ({
  ideaId: "idea-1",
  title: "Bike room by the garage",
  category: "Amenities and shared spaces",
  supportCount: 12,
  decision: { id: "poll-1", title: "Build a bike room?" },
  project: null,
  ...over,
});

const PREVIOUS = { note: "The reserve study covers this next year.", at: "2026-11-20T09:00:00.000Z" };
const build = (from: string, to: string, note: string | null = null, idea: IdeaLedgerSubject = subject(), previous = PREVIOUS) =>
  buildIdeaOutcomeEntry({ organizationId: ORG, organizationName: "Elm Court", idea, from, to, note, actor: ACTOR, occurredAt: AT, previous });

describe("the catalogue", () => {
  it("has the three outcomes and the reconsideration, owner-visible, under governance", () => {
    for (const key of ["idea_approved", "idea_declined", "idea_done", "idea_reconsidered"]) {
      expect(descriptorFor(key).key).toBe(key);
      expect(defaultVisibilityFor(key)).toBe("owners");
      expect(categoryFor(key)).toBe("governance");
      expect(eventTypesInCategory("governance")).toContain(key);
    }
  });
});

describe("buildIdeaOutcomeEntry", () => {
  it("records an approval with the idea's title, category, note, decision, project and support count", () => {
    const entry = build("voting", "approved", "Approved at the December meeting", subject({ project: { id: "proj-1", title: "Bike room" } }));
    expect(entry).toMatchObject({
      organization: ORG,
      event_type: "idea_approved",
      visibility: "owners",
      occurred_at: AT,
      actor_user: "user-board",
      actor_name: "Bea Board",
      summary: "Idea “Bike room by the garage” was approved: Approved at the December meeting.",
    });
    expect(entry!.payload).toEqual({
      organization_name: "Elm Court",
      idea_id: "idea-1",
      title: "Bike room by the garage",
      category: "Amenities and shared spaces",
      status: "approved",
      previous_status: "voting",
      replaces: null,
      note: "Approved at the December meeting",
      decision_id: "poll-1",
      decision_title: "Build a bike room?",
      project_id: "proj-1",
      project_title: "Bike room",
      support_count: 12,
    });
  });

  it("records a decline with its reason, and done", () => {
    expect(build("under_review", "declined", "The reserve study covers this next year.")).toMatchObject({
      event_type: "idea_declined",
      summary: "Idea “Bike room by the garage” is not going ahead: The reserve study covers this next year.",
    });
    expect(build("approved", "done")).toMatchObject({ event_type: "idea_done", summary: "Idea “Bike room by the garage” was marked done." });
  });

  it("writes nothing for submitted, under review or voting, or a move the table refuses", () => {
    expect(build("submitted", "under_review")).toBeNull();
    expect(build("under_review", "voting")).toBeNull();
    expect(build("declined", "approved")).toBeNull();
    expect(build("approved", "approved")).toBeNull();
    expect(build("approved", "archived")).toBeNull();
  });

  it("a reversal writes the new status's entry, carrying the one it replaces", () => {
    const declined = build("approved", "declined", "Quotes came in at twice the estimate");
    expect(declined).toMatchObject({
      event_type: "idea_declined",
      summary: "Idea “Bike room by the garage” was marked declined, replacing approved: Quotes came in at twice the estimate.",
    });
    expect(declined!.payload).toMatchObject({
      replaces: "approved",
      previous_status: "approved",
      status: "declined",
      replaced_note: PREVIOUS.note,
      replaced_at: PREVIOUS.at,
    });
    expect(build("done", "approved")!.payload).toMatchObject({ replaces: "done", status: "approved" });
  });

  it("a plain outcome carries no replaced note", () => {
    const payload = build("voting", "approved")!.payload as Record<string, unknown>;
    expect(payload).not.toHaveProperty("replaced_note");
    expect(payload).not.toHaveProperty("replaced_at");
  });

  it("shows no category as Other, and a blank title as untitled", () => {
    const entry = build("submitted", "approved", null, subject({ category: null, title: "  ", decision: null }));
    expect(entry!.payload).toMatchObject({ category: "Other", title: "An untitled idea", decision_id: null, decision_title: null });
  });

  it("carries no author, on a named idea or an anonymous one, even when the caller hands over the whole row", () => {
    for (const is_anonymous of [false, true]) {
      const row = {
        ...subject(),
        user_created: AUTHOR_ID,
        user_updated: AUTHOR_ID,
        author: { id: AUTHOR_ID, name: AUTHOR_NAME },
        authorName: AUTHOR_NAME,
        is_anonymous,
      } as IdeaLedgerSubject;
      const entry = build("under_review", "approved", null, row)!;
      const text = JSON.stringify(entry);
      expect(text).not.toContain(AUTHOR_ID);
      expect(text).not.toContain(AUTHOR_NAME);
      expect(Object.keys(entry.payload)).not.toEqual(expect.arrayContaining(["user_created", "author", "is_anonymous"]));
    }
  });

  it("carries no author on a reconsideration either", () => {
    const row = { ...subject(), user_created: AUTHOR_ID, authorName: AUTHOR_NAME, is_anonymous: true } as IdeaLedgerSubject;
    const text = JSON.stringify(build("declined", "under_review", null, row));
    expect(text).not.toContain(AUTHOR_ID);
    expect(text).not.toContain(AUTHOR_NAME);
  });
});

describe("idea_reconsidered (Decided 9)", () => {
  it("declined → under_review corrects the decline, naming the outcome it sets aside", () => {
    const entry = build("declined", "under_review", "New quotes are in");
    expect(entry).toMatchObject({
      organization: ORG,
      event_type: "idea_reconsidered",
      visibility: "owners",
      actor_user: "user-board",
      summary: "Idea “Bike room by the garage” is back under review, setting aside the decision not to go ahead: New quotes are in.",
    });
    expect(entry!.payload).toEqual({
      organization_name: "Elm Court",
      idea_id: "idea-1",
      title: "Bike room by the garage",
      category: "Amenities and shared spaces",
      status: "under_review",
      previous_status: "declined",
      replaces: "declined",
      note: "New quotes are in",
      decision_id: "poll-1",
      decision_title: "Build a bike room?",
      project_id: null,
      project_title: null,
      support_count: 12,
      replaced_note: PREVIOUS.note,
      replaced_at: PREVIOUS.at,
    });
    expect(build("declined", "under_review")!.summary).toBe(
      "Idea “Bike room by the garage” is back under review, setting aside the decision not to go ahead."
    );
  });

  it("the builder answers only declined → under_review", () => {
    const base = { organizationId: ORG, organizationName: null, idea: subject(), note: null, actor: ACTOR, occurredAt: AT };
    expect(buildIdeaReconsideredEntry({ ...base, from: "declined", to: "under_review" })!.event_type).toBe("idea_reconsidered");
    for (const [from, to] of [["voting", "under_review"], ["under_review", "declined"], ["declined", "approved"]]) {
      expect(buildIdeaReconsideredEntry({ ...base, from, to }), `${from} → ${to}`).toBeNull();
    }
    expect(buildIdeaReconsideredEntry({ ...base, from: "declined", to: "under_review" })!.payload).toMatchObject({ replaced_note: null, replaced_at: null });
  });
});
