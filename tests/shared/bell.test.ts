/**
 * The bell after Phase 2c reads `directus_notifications` rows, which carry far
 * less than the collection scans they replaced: a subject, a message, a
 * collection and an item id. Everything the three notification surfaces render
 * — type chip, filter tab, icon colour, deep link — is reconstructed from that.
 *
 * So this is where the cutover can go quietly wrong. A row whose type resolves
 * badly doesn't crash; it lands in the wrong filter tab with the wrong icon and
 * nobody notices for a month. These pin the mapping down.
 */

import { describe, it, expect } from "vitest";
import {
  toBellNotification,
  typeForRow,
  priorityForRow,
  categoryForType,
  mergeRow,
  sortRows,
  unreadByType,
  plainText,
  ideaPathFor,
  type BellRow,
} from "#core/shared/notifications/bell";
import { notificationTargetPath } from "#core/shared/notifications/grouping";

const row = (over: Partial<BellRow> = {}): BellRow => ({
  id: "n1",
  timestamp: "2026-08-24T12:00:00.000Z",
  status: "inbox",
  subject: "New task assigned",
  message: "You were assigned something.",
  collection: "hoa_tasks",
  item: "task-1",
  ...over,
});

describe("what kind of notification this is", () => {
  it("trusts the collection, which is why notifyUsers carries one", () => {
    const cases: Array<[string, string]> = [
      ["hoa_announcements", "announcement"],
      ["hoa_channel_mentions", "mention"],
      ["hoa_meetings", "meeting"],
      ["payment_requests", "payment"],
      ["hoa_documents", "document"],
      ["hoa_members", "membership"],
      ["hoa_join_requests", "membership"],
      ["hoa_comments", "comment"],
      ["hoa_requests", "request"],
      ["hoa_tasks", "task"],
      ["hoa_project_events", "task"],
      ["hoa_emails", "email"],
    ];
    for (const [collection, type] of cases) {
      expect(typeForRow(row({ collection }))).toBe(type);
    }
  });

  it("a money approval's notice badges Money and opens its page, not Community's feed", () => {
    const notice = (collection: string) => toBellNotification(row({ collection, subject: "An opening adjustment needs your approval", item: "a1" }));
    expect(notice("money_approvals").type).toBe("payment");
    expect(notificationTargetPath(notice("money_approvals"))).toBe("/approvals");
    expect(notificationTargetPath(notice("payment_expenses"))).toBe("/admin/expenses");
    expect(notificationTargetPath(notice("fund_transfers"))).toBe("/admin/payments");
    expect(notificationTargetPath(notice("opening_adjustments"))).toBe("/admin/payments/opening");
    expect(notificationTargetPath(notice("payment_requests"))).toBe("/payments");
  });

  it("beats the subject heuristic when both would answer", () => {
    // A comment ON a meeting is a comment. The collection is the fact; the
    // subject is a sentence someone wrote.
    expect(typeForRow(row({ collection: "hoa_comments", subject: "New meeting comment" }))).toBe(
      "comment"
    );
  });

  it("falls back to the subject for rows written before collections were passed", () => {
    const guess = (subject: string) => typeForRow(row({ collection: null, subject }));
    expect(guess("You were mentioned")).toBe("mention");
    expect(guess("Payment overdue")).toBe("payment");
    expect(guess("Milestone needs approval")).toBe("task");
    expect(guess("New inquiry submitted")).toBe("request");
    expect(guess("Welcome to Harborview")).toBe("membership");
  });

  it("lands somewhere renderable rather than nowhere when it cannot tell", () => {
    expect(typeForRow(row({ collection: null, subject: "Hello" }))).toBe("announcement");
    expect(typeForRow(row({ collection: "something_new", subject: "" }))).toBe("announcement");
  });

  it("an assistant insight is its own type: no dock badge, and it opens the page it names", () => {
    // Before, these rows had no collection and the subject guessed: "$250.00
    // unpaid, 21 days late: Monthly dues" read as the board member's OWN payment
    // and badged their Payments tab.
    const insight = row({ collection: "ai_notice_history", item: "/admin/payments", subject: "$250.00 unpaid, 21 days late: Monthly dues" });
    expect(typeForRow(insight)).toBe("insight");
    expect(categoryForType("insight")).toBe("ai_insight");
    const bell = toBellNotification(insight);
    expect(bell.type).toBe("insight");
    expect(bell.metadata).toMatchObject({ path: "/admin/payments" });
    expect(unreadByType([insight]).payment ?? 0).toBe(0);
  });

  it("a voicemail row is the phone type: it opens that message; the spend notices open the admin phone page", () => {
    const vm = row({ collection: "phone_calls", item: "call-1", subject: "Voicemail from (555) 555-0123" });
    expect(typeForRow(vm)).toBe("phone");
    expect(categoryForType("phone")).toBe("phone");
    expect(toBellNotification(vm).metadata).toEqual({ path: "/voicemail?call=call-1" });
    // An id cannot add a parameter or leave the page.
    expect(toBellNotification(row({ collection: "phone_calls", item: "a&b=c/../x" })).metadata).toEqual({ path: "/voicemail?call=a%26b%3Dc%2F..%2Fx" });
    const usage = row({ collection: "phone_accounts", item: "org-1", subject: "Your phone line is voicemail only until January 1" });
    expect(typeForRow(usage)).toBe("phone");
    expect(toBellNotification(usage).metadata).toEqual({ path: "/admin/phone" });
    // A phone row does not count against another type's badge.
    expect(unreadByType([vm, usage])).toEqual({ phone: 2 });
  });

  it("an idea row opens the idea; the board's folded row opens the board; a report opens the board, or Moderation for an admin", () => {
    const own = row({ collection: "hoa_ideas", item: "idea-1", subject: "Your idea is approved" });
    expect(typeForRow(own)).toBe("idea");
    expect(toBellNotification(own).metadata).toEqual({ path: "/ideas/idea-1" });
    expect(notificationTargetPath(toBellNotification(own))).toBe("/ideas/idea-1");

    // notifyUsers folds the board's "new idea" notices into one row per community.
    const folded = row({ collection: "hoa_ideas", item: "new:org-1", subject: "3 new in Ideas" });
    expect(notificationTargetPath(toBellNotification(folded))).toBe("/ideas");

    const reported = row({ collection: "hoa_idea_reports", item: "reported:org-1", subject: "2 new in Reported ideas" });
    expect(typeForRow(reported)).toBe("idea");
    // Decided 12: a feedback helper or a board seat runs ideas but cannot open
    // the admin-only Moderation page; the board's "Reported ideas" strip is theirs.
    expect(notificationTargetPath(toBellNotification(reported))).toBe("/ideas");
    expect(notificationTargetPath(toBellNotification(reported), { admin: false })).toBe("/ideas");
    expect(notificationTargetPath(toBellNotification(reported), { admin: true })).toBe("/admin/moderation");
    // Only a report has an admin page: an admin's own idea notice still opens the idea.
    expect(notificationTargetPath(toBellNotification(own), { admin: true })).toBe("/ideas/idea-1");
    expect(notificationTargetPath(toBellNotification(folded), { admin: true })).toBe("/ideas");

    // No dock badge of someone else's kind, and no preference category of its own.
    expect(categoryForType("idea")).toBeNull();
    expect(unreadByType([own]).announcement ?? 0).toBe(0);
  });

  it("never builds an idea path out of an item that is not a plain id", () => {
    expect(ideaPathFor("hoa_ideas", undefined)).toBe("/ideas");
    expect(ideaPathFor("hoa_ideas", "/admin/x")).toBe("/ideas");
    expect(ideaPathFor("hoa_ideas", "a b")).toBe("/ideas/a%20b");
    expect(ideaPathFor("hoa_idea_reports", "idea-1")).toBe("/ideas");
  });

  it("maps types back to the preference category that governs them", () => {
    expect(categoryForType("meeting")).toBe("meeting");
    expect(categoryForType("task")).toBe("task");
    // Email notifications exist in the bell but have no preference category of
    // their own — the mapping says so rather than inventing one.
    expect(categoryForType("email")).toBeNull();
    expect(categoryForType("nonsense")).toBeNull();
  });
});

describe("urgency, inferred from the words a sender chose", () => {
  it("hears overdue and urgent", () => {
    expect(priorityForRow(row({ subject: "Payment overdue" }))).toBe("urgent");
    expect(priorityForRow(row({ message: "URGENT: water shutoff" }))).toBe("urgent");
    expect(priorityForRow(row({ subject: "Past due balance" }))).toBe("urgent");
  });

  it("hears a request for action", () => {
    expect(priorityForRow(row({ subject: "Milestone needs approval" }))).toBe("high");
    expect(priorityForRow(row({ message: "Action required before Friday" }))).toBe("high");
    expect(priorityForRow(row({ subject: "Reminder: annual meeting" }))).toBe("high");
  });

  it("leaves ordinary notifications alone", () => {
    expect(priorityForRow(row())).toBe("normal");
    expect(priorityForRow(row({ subject: "New document available" }))).toBe("normal");
  });
});

describe("a row becomes something renderable", () => {
  it("carries the fields the surfaces read", () => {
    const n = toBellNotification(row());
    expect(n).toMatchObject({
      id: "n1",
      type: "task",
      title: "New task assigned",
      subtitle: "You were assigned something.",
      date: "2026-08-24T12:00:00.000Z",
      isRead: false,
      priority: "normal",
    });
    expect(n.metadata).toEqual({ taskId: "task-1", projectId: undefined });
  });

  it("reads archived as read — there is no second notion of read state", () => {
    expect(toBellNotification(row({ status: "archived" })).isRead).toBe(true);
    expect(toBellNotification(row({ status: "inbox" })).isRead).toBe(false);
  });

  it("strips markup out of the subtitle so a toast isn't full of tags", () => {
    const n = toBellNotification(row({ message: "<p>Look at   <b>this</b></p>" }));
    expect(n.subtitle).toBe("Look at this");
    expect(plainText(null)).toBe("");
  });

  it("names the sender when the message is empty", () => {
    const n = toBellNotification(
      row({ message: null, sender: { id: "u1", first_name: "Dana", last_name: "Reyes" } })
    );
    expect(n.subtitle).toBe("From Dana Reyes");
  });

  it("gives each type the one metadata key its route needs", () => {
    expect(toBellNotification(row({ collection: "hoa_requests", item: "r1" })).metadata).toEqual({
      requestId: "r1",
    });
    expect(toBellNotification(row({ collection: "hoa_documents", item: "d1" })).metadata).toEqual({
      documentId: "d1",
    });
  });
});

describe("keeping the live list coherent", () => {
  it("replaces a row rather than appending it a second time", () => {
    // Directus re-sends a row on update, and the bell also holds rows it wrote
    // optimistically — appending is the default bug here.
    const before = [row({ id: "a" }), row({ id: "b" })];
    const after = mergeRow(before, row({ id: "a", subject: "Edited" }));
    expect(after).toHaveLength(2);
    expect(after.find((r) => r.id === "a")!.subject).toBe("Edited");
  });

  it("inserts a genuinely new row in sorted position", () => {
    const before = [row({ id: "old", timestamp: "2026-08-01T00:00:00.000Z" })];
    const after = mergeRow(before, row({ id: "new", timestamp: "2026-08-24T00:00:00.000Z" }));
    expect(after.map((r) => r.id)).toEqual(["new", "old"]);
  });

  it("sorts newest first, and ties break stably rather than shuffling", () => {
    const same = "2026-08-24T12:00:00.000Z";
    const sorted = sortRows([row({ id: "b", timestamp: same }), row({ id: "a", timestamp: same })]);
    expect(sorted.map((r) => r.id)).toEqual(["a", "b"]);
    expect(sortRows([row({ id: "x", timestamp: null })])).toHaveLength(1);
  });

  it("counts unread per type, ignoring what has been read", () => {
    const counts = unreadByType([
      row({ id: "1", collection: "hoa_tasks" }),
      row({ id: "2", collection: "hoa_tasks" }),
      row({ id: "3", collection: "hoa_meetings" }),
      row({ id: "4", collection: "hoa_meetings", status: "archived" }),
    ]);
    expect(counts).toEqual({ task: 2, meeting: 1 });
  });
});

describe("a question about past finances (docs/plan-finance-open-questions.md §7)", () => {
  const notice = toBellNotification(row({ collection: "past_questions", item: "q-1", subject: "Pat Lee asked you a question about past finances", message: "" }));

  it("is its own kind, muted with Requests, never an announcement", () => {
    expect(notice.type).toBe("question");
    expect(categoryForType(notice.type)).toBe("request");
    expect(notice.subtitle).toBeUndefined();
  });

  it("opens the question on Past Years", () => {
    expect(notificationTargetPath(notice)).toBe("/admin/past-years?question=q-1");
  });
});
