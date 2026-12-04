/**
 * Who hears about an idea and what they read (core/shared/ideas/notices.ts,
 * docs/spec-ideas.md "Notifications"): who runs ideas, as ideaViewerOf decides
 * it for each person; the author's and supporters' notices on a status change;
 * the runners' notices on a new idea and a report; and anonymity, which keeps
 * an anonymous author's name out of every notice.
 */
import { describe, expect, it } from "vitest";
import {
  hiddenNotice,
  ideaRunnerUserIds,
  newIdeaNotice,
  newIdeaSubject,
  reportNotice,
  reportSubject,
  statusChangeNotices,
  type IdeaRunnerInputs,
} from "#core/shared/ideas/notices";
import { parseCollapsedCount } from "#core/shared/channels/rules";

const ORG = "org-1";
const NOW = "2026-12-04T10:00:00.000Z";
const ROLES = { hoaAdmin: "r-admin", propertyManager: "r-pm" };

const member = (id: string, user: string, over: Record<string, unknown> = {}) => ({ id, user, status: "active", role: "r-member", manager_permissions: null, ...over });

const runners = (over: Partial<IdeaRunnerInputs> = {}) =>
  ideaRunnerUserIds({ orgId: ORG, roles: ROLES, members: [], terms: [], grants: [], teamMembers: [], now: NOW, ...over }).sort();

describe("ideaRunnerUserIds", () => {
  it("admins, and property managers holding the feedback grant", () => {
    expect(
      runners({
        members: [
          member("m1", "u-admin", { role: "r-admin" }),
          member("m2", "u-pm-feedback", { role: "r-pm", manager_permissions: { feedback: true } }),
          member("m3", "u-pm-other", { role: "r-pm", manager_permissions: { projects: true } }),
          member("m4", "u-owner"),
        ],
      })
    ).toEqual(["u-admin", "u-pm-feedback"]);
  });

  it("board seats with a current, published term on an active membership", () => {
    const members = [member("m1", "u-seat"), member("m2", "u-past"), member("m3", "u-future"), member("m4", "u-draft"), member("m5", "u-gone", { status: "inactive" })];
    expect(
      runners({
        members,
        terms: [
          { hoa_member: "m1", status: "published", term_start: "2026-01-01", term_end: null },
          { hoa_member: "m2", status: "published", term_start: "2025-01-01", term_end: "2026-06-30" },
          { hoa_member: "m3", status: "published", term_start: "2027-01-01", term_end: null },
          { hoa_member: "m4", status: "draft", term_start: null, term_end: null },
          { hoa_member: "m5", status: "published", term_start: null, term_end: null },
          { hoa_member: "m-elsewhere", status: "published", term_start: null, term_end: null },
        ],
      })
    ).toEqual(["u-seat"]);
  });

  it("helpers holding feedback, by membership or through an active team of this community", () => {
    const members = [member("m1", "u-helper"), member("m2", "u-team"), member("m3", "u-ended"), member("m4", "u-projects"), member("m5", "u-team-off")];
    const grant = (over: Record<string, unknown>) => ({ organization: ORG, area: "feedback", starts_at: "2026-01-01T00:00:00Z", ends_at: null, member: null, team: null, ...over });
    expect(
      runners({
        members,
        grants: [
          grant({ member: "m1" }),
          grant({ team: "t1" }),
          grant({ member: "m3", ends_at: "2026-06-01T00:00:00Z" }),
          grant({ member: "m4", area: "projects" }),
          grant({ team: "t2" }),
          grant({ member: "m1", organization: "org-2" }),
        ],
        teamMembers: [
          { user: "u-team", team: { id: "t1", status: "active", organization: ORG } },
          { user: "u-team-off", team: { id: "t2", status: "archived", organization: ORG } },
          { user: "u-not-a-member", team: { id: "t1", status: "active", organization: ORG } },
        ],
      })
    ).toEqual(["u-helper", "u-team"]);
  });

  it("not starting yet, and once only", () => {
    expect(
      runners({
        members: [member("m1", "u-admin", { role: "r-admin" }), member("m2", "u-later")],
        terms: [{ hoa_member: "m1", status: "published", term_start: null, term_end: null }],
        grants: [{ organization: ORG, area: "feedback", member: "m2", team: null, starts_at: "2027-01-01T00:00:00Z", ends_at: null }],
      })
    ).toEqual(["u-admin"]);
  });
});

describe("statusChangeNotices", () => {
  const base = { ideaId: "i1", title: "Bike racks", note: null, decisionId: null, actorUserId: "u-board", authorUserId: "u-author", supporterUserIds: ["u-s1", "u-s2", "u-board"] };

  it("the author on every change, with the board's note", () => {
    for (const to of ["submitted", "under_review", "approved", "done"] as const) {
      const [author] = statusChangeNotices({ ...base, to });
      expect(author).toMatchObject({ audience: "author", recipientUserIds: ["u-author"], path: "/ideas/i1" });
    }
    const [author] = statusChangeNotices({ ...base, to: "declined", note: "Reserve study covers it" });
    expect(author).toMatchObject({ subject: "Your idea “Bike racks” is not going ahead", message: "The board's note: Reserve study covers it" });
  });

  it("not the author when they made the change", () => {
    expect(statusChangeNotices({ ...base, to: "under_review", actorUserId: "u-author" })).toEqual([]);
  });

  it("supporters on voting, approved, declined and done, without the actor", () => {
    for (const to of ["voting", "approved", "declined", "done"] as const) {
      const notices = statusChangeNotices({ ...base, to, note: "x" });
      expect(notices.map((n) => n.audience), to).toEqual(["author", "supporters"]);
      expect(notices[1]!.recipientUserIds).toEqual(["u-s1", "u-s2"]);
    }
    for (const to of ["submitted", "under_review"] as const) {
      expect(statusChangeNotices({ ...base, to }).map((n) => n.audience), to).toEqual(["author"]);
    }
  });

  it("voting links the decision", () => {
    const notices = statusChangeNotices({ ...base, to: "voting", decisionId: "poll-9" });
    expect(notices.map((n) => n.path)).toEqual(["/polls/poll-9", "/polls/poll-9"]);
    expect(notices[1]!.subject).toBe("An idea you support, “Bike racks”, was put to a vote");
  });
});

describe("the runners' notices", () => {
  it("a new idea: never the anonymous author's name, never to the author", () => {
    const anon = newIdeaNotice({ ideaId: "i1", title: "Quiet hours", isAnonymous: true, authorName: "Jane Ames", authorUserId: "u-a", runnerUserIds: ["u-a", "u-b"] })!;
    expect(anon.recipientUserIds).toEqual(["u-b"]);
    expect(anon.message).toBe("A neighbour shared an idea: “Quiet hours”.");
    expect(JSON.stringify(anon)).not.toContain("Jane");
    const named = newIdeaNotice({ ideaId: "i1", title: "Quiet hours", isAnonymous: false, authorName: "Jane Ames", authorUserId: "u-a", runnerUserIds: ["u-b"] })!;
    expect(named.message).toBe("Jane Ames shared an idea: “Quiet hours”.");
    expect(newIdeaNotice({ ideaId: "i1", title: "T", isAnonymous: false, authorName: null, authorUserId: "u-a", runnerUserIds: ["u-a"] })).toBeNull();
  });

  it("a report: neither the reporter's nor the author's name, never to the reporter", () => {
    const n = reportNotice({ title: "Rude idea", reason: "offensive", reporterUserId: "u-r", runnerUserIds: ["u-r", "u-b"] })!;
    expect(n).toMatchObject({ recipientUserIds: ["u-b"], path: "/admin/moderation", message: "A member reported “Rude idea” as offensive." });
  });

  it("subjects fold into the bell's counted form", () => {
    expect(newIdeaSubject(1, "Bike racks")).toBe("New idea: “Bike racks”");
    expect(parseCollapsedCount(newIdeaSubject(1, "x"))).toBe(0);
    expect(newIdeaSubject(3, "x")).toBe("3 new in Ideas");
    expect(parseCollapsedCount(newIdeaSubject(3, "x"))).toBe(3);
    expect(reportSubject(2, "x")).toBe("2 new in Reported ideas");
    expect(parseCollapsedCount(reportSubject(2, "x"))).toBe(2);
  });
});

describe("hiddenNotice", () => {
  it("tells the author, with the reason, unless they hid it", () => {
    expect(hiddenNotice({ ideaId: "i1", title: "T", reason: "Personal details", actorUserId: "u-b", authorUserId: "u-a" })).toMatchObject({
      recipientUserIds: ["u-a"],
      subject: "Your idea “T” was hidden",
      message: "The board hid it from other members: Personal details",
    });
    expect(hiddenNotice({ ideaId: "i1", title: "T", reason: "r", actorUserId: "u-a", authorUserId: "u-a" })).toBeNull();
  });
});
