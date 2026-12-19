/**
 * What counts as news, and what a member reads when it is.
 *
 * The planner is the half of the notify-event path that decides everything a
 * caller must NOT be able to choose — the copy, the category, the audience — so
 * it is pure and tested here without a Directus anywhere near it. The other
 * half (turning an audience descriptor into user ids) needs the database and
 * lives in `core/server/utils/notification-events.ts`.
 *
 * The bias under most of these cases: returning null is the normal answer.
 * Drafts, edits and republishes are not news, and a client that fires on every
 * save should get silence rather than a fan-out.
 */

import { describe, it, expect } from "vitest";
import {
  planNotifyEvent,
  isNotifiableCollection,
  formatMeetingDate,
  NOTIFIABLE_COLLECTIONS,
} from "#core/shared/notifications/events";

const plan = (
  collection: string,
  item: Record<string, unknown>,
  action: "create" | "update" = "create"
) => planNotifyEvent({ collection, action, item, itemId: String(item.id ?? "item-1") });

describe("what a client is allowed to announce", () => {
  it("accepts the three browser-written collections", () => {
    for (const c of NOTIFIABLE_COLLECTIONS) expect(isNotifiableCollection(c)).toBe(true);
  });

  it("refuses announcements even though the planner understands them", () => {
    // The AI executor creates announcements server-side, so a plan exists. No
    // browser should be able to address the whole community by naming a row.
    expect(isNotifiableCollection("hoa_announcements")).toBe(false);
    expect(plan("hoa_announcements", { id: "a1", status: "published", title: "Roof work" })).not.toBeNull();
  });

  it("refuses anything else, including a plausible-looking collection", () => {
    expect(isNotifiableCollection("hoa_requests")).toBe(false);
    expect(isNotifiableCollection("directus_users")).toBe(false);
    expect(isNotifiableCollection("")).toBe(false);
  });

  it("plans nothing for a collection with no plan", () => {
    expect(plan("hoa_requests", { id: "r1", title: "Leak" })).toBeNull();
  });

  it("plans nothing without an id to point at", () => {
    expect(planNotifyEvent({ collection: "hoa_meetings", action: "update", item: { is_published: true }, itemId: "" })).toBeNull();
  });
});

describe("mentions", () => {
  const mention = {
    id: "m1",
    mentioned_user: "u-recipient",
    mentioned_by: { id: "u-author", first_name: "Dana", last_name: "Reyes" },
    channel: { id: "c1", name: "Maintenance" },
    message: { id: "msg1", content: "<p>Can <strong>you</strong> look at   this?</p>" },
  };

  it("addresses the mentioned person and nobody else", () => {
    const p = plan("hoa_channel_mentions", mention)!;
    expect(p.audience).toEqual({ kind: "user", id: "u-recipient" });
    expect(p.category).toBe("mention");
    expect(p.actorId).toBe("u-author");
  });

  it("quotes the message with its markup stripped and whitespace collapsed", () => {
    const p = plan("hoa_channel_mentions", mention)!;
    expect(p.subject).toBe("Dana Reyes mentioned you");
    expect(p.message).toBe('In Maintenance: "Can you look at this?"');
  });

  it("still says something useful when the message body is missing", () => {
    const p = plan("hoa_channel_mentions", { ...mention, message: null })!;
    expect(p.message).toBe("Dana Reyes mentioned you in Maintenance.");
  });

  it("deep-links to the channel, falling back to the roster", () => {
    expect(plan("hoa_channel_mentions", mention)!.path).toBe("/admin/channels/c1");
    expect(plan("hoa_channel_mentions", { ...mention, channel: null })!.path).toBe("/admin/channels");
  });

  it("fires every time — each mention is genuinely new", () => {
    expect(plan("hoa_channel_mentions", mention)!.once).toBe(false);
  });

  it("says nothing without a recipient, and nothing on an update", () => {
    expect(plan("hoa_channel_mentions", { ...mention, mentioned_user: null })).toBeNull();
    expect(plan("hoa_channel_mentions", mention, "update")).toBeNull();
  });
});

describe("meetings", () => {
  const meeting = {
    id: "mt1",
    title: "Q3 budget review",
    type: "board",
    is_published: true,
    target_audience: "owners",
    meeting_date: "2026-03-04T18:00:00.000Z",
  };

  it("is news only once it is published", () => {
    expect(plan("hoa_meetings", { ...meeting, is_published: false }, "update")).toBeNull();
    expect(plan("hoa_meetings", meeting, "update")).not.toBeNull();
  });

  it("is not news once it has been held or called off", () => {
    expect(plan("hoa_meetings", { ...meeting, status: "completed" }, "update")).toBeNull();
    expect(plan("hoa_meetings", { ...meeting, status: "canceled" }, "update")).toBeNull();
    expect(plan("hoa_meetings", { ...meeting, status: "scheduled" }, "update")).not.toBeNull();
    const at = (now: string, meeting_date: unknown = meeting.meeting_date) =>
      planNotifyEvent({ collection: "hoa_meetings", action: "update", item: { ...meeting, meeting_date }, itemId: "mt1", now: new Date(now) });
    expect(at("2026-03-04T18:00:01.000Z")).toBeNull();
    expect(at("2026-03-04T17:59:59.000Z")).not.toBeNull();
    expect(at("2026-03-04T18:00:01.000Z", null)).not.toBeNull();
  });

  it("goes to the audience the meeting itself names", () => {
    const p = plan("hoa_meetings", meeting, "update")!;
    expect(p.audience).toEqual({ kind: "org-audience", audience: "owners" });
    expect(p.category).toBe("meeting");
  });

  it("defaults to the whole community when no audience is set", () => {
    const p = plan("hoa_meetings", { ...meeting, target_audience: null }, "update")!;
    expect(p.audience).toEqual({ kind: "org-audience", audience: "all" });
  });

  it("announces at most once, so a republish is not a second notice", () => {
    expect(plan("hoa_meetings", meeting, "update")!.once).toBe(true);
  });

  it("names the meeting type and carries the date in the body", () => {
    const p = plan("hoa_meetings", meeting, "update")!;
    expect(p.subject).toBe("Board meeting scheduled");
    expect(p.message).toContain("Q3 budget review");
    expect(p.message).toContain("—");
  });

  it("falls back to a generic label for an unknown type", () => {
    expect(plan("hoa_meetings", { ...meeting, type: "workshop" }, "update")!.subject).toBe(
      "Meeting scheduled"
    );
  });

  it("omits the date rather than printing an invalid one", () => {
    const p = plan("hoa_meetings", { ...meeting, meeting_date: "not a date" }, "update")!;
    expect(p.message).toBe("Q3 budget review");
    expect(formatMeetingDate("not a date")).toBe("");
    expect(formatMeetingDate(null)).toBe("");
  });

  it("on a person's own clock the time names its zone", () => {
    const at = "2026-12-17T00:00:00Z";
    expect(formatMeetingDate(at, "America/New_York")).toBe("Wed, Dec 16, 7:00 PM");
    expect(formatMeetingDate(at, "America/Los_Angeles", true)).toBe("Wed, Dec 16, 4:00 PM PST");
    const own = planNotifyEvent({ collection: "hoa_meetings", action: "update", item: { ...meeting, meeting_date: at }, itemId: "m", timeZone: "America/Los_Angeles", ownZone: true })!;
    expect(own.message).toContain("4:00 PM PST");
  });
});

describe("a published meeting's email", () => {
  const meeting = {
    id: "mt1",
    title: "Q3 budget review",
    type: "board",
    is_published: true,
    target_audience: "owners",
    meeting_date: "2026-03-04T23:00:00.000Z",
    location: "Clubhouse",
    attachments: [
      { directus_files_id: { filename_download: "Budget draft.pdf" } },
      { directus_files_id: { filename_download: " Site\nplan.png " } },
      { directus_files_id: null },
    ],
  };
  const email = (item: Record<string, any>, timeZone?: string) =>
    planNotifyEvent({ collection: "hoa_meetings", action: "update", item, itemId: "mt1", ...(timeZone ? { timeZone } : {}) })!.email!;

  it("says what, when and where, with a View meeting button", () => {
    const e = email(meeting, "America/New_York");
    expect(e.heading).toBe("Q3 budget review");
    expect(e.cta).toEqual({ label: "View meeting", path: "/meetings" });
    expect(e.bodyHtml).toContain("Board meeting: <strong>Q3 budget review</strong>");
    expect(e.bodyHtml).toContain("When: Wed, Mar 4, 6:00 PM");
    expect(e.bodyHtml).toContain("Where: Clubhouse");
  });

  it("states the time on the community's clock, as the bell does", () => {
    expect(email(meeting, "America/Los_Angeles").bodyHtml).toContain("3:00 PM");
    expect(planNotifyEvent({ collection: "hoa_meetings", action: "update", item: meeting, itemId: "mt1", timeZone: "America/Los_Angeles" })!.message).toContain("3:00 PM");
  });

  it("lists the attachments by name only: no file link, names tidied and escaped, eight at most", () => {
    const e = email(meeting);
    expect(e.bodyHtml).toContain("Budget draft.pdf");
    expect(e.bodyHtml).toContain("Site plan.png");
    expect(e.bodyHtml).toContain("Open them from the meeting page, signed in.");
    expect(e.bodyHtml).not.toMatch(/href=|\/assets\/|\/api\/directus\//);
    const many = email({
      ...meeting,
      attachments: ["<b>x</b>.pdf", ...Array.from({ length: 9 }, (_, i) => `F${i + 1}.pdf`)].map((n) => ({ directus_files_id: { filename_download: n } })),
    });
    expect(many.bodyHtml).toContain("&lt;b&gt;x&lt;/b&gt;.pdf");
    expect(many.bodyHtml).toContain("F7.pdf");
    expect(many.bodyHtml).not.toContain("F8.pdf");
    expect(many.bodyHtml).toContain("and 2 more");
  });

  it("escapes the title and location, and has no Attachments part without any", () => {
    const e = email({ ...meeting, title: "<script>x</script>", location: "A & B", attachments: [] });
    expect(e.bodyHtml).not.toContain("<script>");
    expect(e.bodyHtml).toContain("A &amp; B");
    expect(e.bodyHtml).not.toContain("Attachments");
  });
});

describe("comments", () => {
  const comment = {
    id: "c1",
    status: "published",
    body: "<p>I'll take a look tomorrow.</p>",
    target_collection: "hoa_requests",
    target_id: "req-9",
    user_created: { id: "u-author", first_name: "Sam", last_name: "Ito" },
  };

  it("reaches the people already on that target", () => {
    const p = plan("hoa_comments", comment)!;
    expect(p.audience).toEqual({ kind: "participants", collection: "hoa_requests", id: "req-9" });
    expect(p.category).toBe("comment");
    expect(p.actorId).toBe("u-author");
  });

  it("deep-links to the target, not to the comment row", () => {
    expect(plan("hoa_comments", comment)!.path).toBe("/requests/req-9");
    expect(plan("hoa_comments", { ...comment, target_collection: "hoa_meetings" })!.path).toBe("/meetings");
  });

  it("drops the link rather than guessing for an unmapped target", () => {
    expect(plan("hoa_comments", { ...comment, target_collection: "hoa_unmapped" })!.path).toBeNull();
  });

  it("says nothing for a draft or a deleted comment", () => {
    expect(plan("hoa_comments", { ...comment, status: "draft" })).toBeNull();
    expect(plan("hoa_comments", { ...comment, status: "deleted" })).toBeNull();
  });

  it("says nothing without a target to point at", () => {
    expect(plan("hoa_comments", { ...comment, target_id: null })).toBeNull();
    expect(plan("hoa_comments", { ...comment, target_collection: "" })).toBeNull();
  });

  it("plans an internal note the same way — who sees it is the resolver's call", () => {
    // `is_internal` narrows the audience server-side (staff only). The copy and
    // the category are identical, so the flag doesn't leak into the plan.
    const internal = plan("hoa_comments", { ...comment, is_internal: true })!;
    expect(internal.audience).toEqual(plan("hoa_comments", comment)!.audience);
    expect(internal.subject).toBe("Sam Ito commented");
  });
});

describe("a comment's mentions", () => {
  const comment = {
    id: "c1",
    status: "published",
    body: "<p>Hi <span>@Ana</span></p>",
    target_collection: "hoa_requests",
    target_id: "req-9",
    user_created: { id: "u-author", first_name: "Sam", last_name: "Ito" },
    mentioned_users: ["u-ana", "u-author", "u-ana"],
  };
  const edited = (item: Record<string, unknown>) => planNotifyEvent({ collection: "hoa_comments", action: "update", item, itemId: "c1" });

  it("names each person once, never the author, beside the conversation's own wording", () => {
    const p = plan("hoa_comments", comment)!;
    expect(p.subject).toBe("Sam Ito commented");
    expect(p.mention).toEqual({ userIds: ["u-ana"], subject: "Sam Ito mentioned you", message: 'In a comment: "Hi @Ana"' });
    expect(p.email).toBeUndefined();
  });

  it("an edit is planned for the mentioned alone, and is not news without one", () => {
    expect(edited(comment)!.audience).toEqual({ kind: "mentioned" });
    expect(edited({ ...comment, mentioned_users: null })).toBeNull();
    expect(edited({ ...comment, mentioned_users: ["u-author"] })).toBeNull();
  });
});

describe("announcements (server-created only)", () => {
  const announcement = {
    id: "a1",
    status: "published",
    title: "Elevator maintenance Thursday",
    content: "<p>The east elevator will be out from 9am.</p>",
    target_audience: "all",
  };

  it("is news only once published", () => {
    expect(plan("hoa_announcements", { ...announcement, status: "draft" })).toBeNull();
  });

  it("goes to its audience, once, and lands in the building feed", () => {
    const p = plan("hoa_announcements", announcement)!;
    expect(p.category).toBe("announcement");
    expect(p.audience).toEqual({ kind: "org-audience", audience: "all" });
    expect(p.once).toBe(true);
    expect(p.path).toBe("/feed");
  });

  it("uses the announcement's own title and a plain-text excerpt", () => {
    const p = plan("hoa_announcements", announcement)!;
    expect(p.subject).toBe("Elevator maintenance Thursday");
    expect(p.message).toBe("The east elevator will be out from 9am.");
  });
});

describe("excerpts stay inside a push payload", () => {
  it("truncates a long body on a boundary and marks the cut", () => {
    const long = "x".repeat(400);
    const p = plan("hoa_comments", {
      id: "c1",
      status: "published",
      body: long,
      target_collection: "hoa_requests",
      target_id: "r1",
    })!;
    expect(p.message.length).toBeLessThanOrEqual(140);
    expect(p.message.endsWith("…")).toBe(true);
  });
});

describe("where a comment's record opens (notificationTargetPath)", () => {
  // Every record type that carries a comment thread (docs/comment-rules.md).
  const cases: Array<[string, string | null]> = [
    ["hoa_requests", "/requests/r1"],
    ["hoa_documents", "/documents/r1"],
    ["hoa_meetings", "/meetings"],
    ["hoa_polls", "/polls/r1"],
    ["hoa_ideas", "/ideas/r1"],
    ["hoa_announcements", "/feed"],
    ["hoa_projects", "/admin/projects/r1"],
    ["payment_requests", "/payments"],
    ["hoa_something_else", null],
  ];
  it.each(cases)("%s", async (collection, path) => {
    const { notificationTargetPath } = await import("#core/shared/notifications/events");
    expect(notificationTargetPath(collection, "r1")).toBe(path);
  });
});
