/**
 * The line after a decision: one next step, or finished, or who it waits on.
 * Every action type and every status, read from what the executor really returned.
 */
import { describe, expect, it } from "vitest";
import { ACTION_CATALOG } from "../../core/shared/ai/actions";
import { batchFollowLine, followThrough, type FollowRow } from "../../core/shared/ai/follow-through";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW - h * 3600_000).toISOString();
const ran = (action_type: string, result: Record<string, any> = {}, payload: Record<string, any> = {}, over: Partial<FollowRow> = {}): FollowRow => ({
  id: `${action_type}-1`,
  action_type,
  status: "executed",
  payload,
  result,
  date_created: hoursAgo(2),
  date_updated: hoursAgo(1),
  ...over,
});
const opts = { now: NOW };

describe("an approved card that ran", () => {
  it("covers every action in the catalog with a line", () => {
    const results: Record<string, Record<string, any>> = {
      create_request: { requestId: "r1" },
      send_email: { emailId: "e1" },
    };
    for (const a of ACTION_CATALOG) {
      expect(followThrough(ran(a.key, results[a.key] ?? {}), opts), a.key).not.toBeNull();
    }
  });

  it("offers a scheduled meeting's notice as the ONE next step, as a question", () => {
    const f = followThrough(
      ran("schedule_meeting", { meetingId: "m1" }, { title: "Budget", meeting_date: "2027-01-12", location: "Clubhouse" }),
      { ...opts, canAsk: true }
    )!;
    expect(f.tone).toBe("next");
    expect(f.text).toBe("Scheduled. It was saved unpublished. Next: draft the notice?");
    expect(f.next?.kind).toBe("ask");
    expect((f.next as any).prompt).toBe("Draft a notice for the meeting “Budget” on 2027-01-12 at Clubhouse. Make it a draft email for me to review.");
  });

  it("does not offer the notice where the host cannot ask the assistant, and does not claim it", () => {
    const f = followThrough(ran("schedule_meeting", {}, { title: "Budget" }), opts)!;
    expect(f.next).toBeNull();
    expect(f.text).toBe("Scheduled. It was saved unpublished.");
  });

  it("does not offer the notice again when the same conversation already holds one", () => {
    const meeting = ran("schedule_meeting", {}, { title: "Budget" }, { conversation: "c1" });
    for (const status of ["pending", "executed"]) {
      const notice: FollowRow = { id: "n", action_type: "send_email", status, conversation: "c1", date_created: hoursAgo(1) };
      const f = followThrough(meeting, { ...opts, canAsk: true, siblings: [meeting, notice] })!;
      expect(f.next, status).toBeNull();
      expect(f.text).toMatch(/already in this conversation/);
    }
  });

  it("still offers it when the notice is in another conversation, was refused, undone, or came before", () => {
    const meeting = ran("schedule_meeting", {}, { title: "Budget" }, { conversation: "c1" });
    const others: FollowRow[] = [
      { id: "a", action_type: "send_email", status: "pending", conversation: "c2", date_created: hoursAgo(1) },
      { id: "b", action_type: "send_email", status: "rejected", conversation: "c1", date_created: hoursAgo(1) },
      { id: "c", action_type: "post_announcement", status: "executed", result: { _undone: true }, conversation: "c1", date_created: hoursAgo(1) },
      { id: "d", action_type: "send_email", status: "executed", conversation: "c1", date_created: hoursAgo(30) },
    ];
    expect(followThrough(meeting, { ...opts, canAsk: true, siblings: others })!.next?.kind).toBe("ask");
  });

  it("reads each outbound action as a draft email that goes out only when a person sends it, and opens it for free", () => {
    const want: Record<string, string> = {
      send_email: "Saved as a draft email. It goes out only when a person sends it.",
      post_announcement: "Saved as a draft email to all members. It goes out only when a person sends it.",
      notify_board: "Saved as a draft email to the board members. It goes out only when a person sends it.",
    };
    for (const [t, text] of Object.entries(want)) {
      const f = followThrough(ran(t, { emailId: "e-9" }), opts)!;
      expect(f.tone, t).toBe("waiting");
      expect(f.text, t).toBe(text);
      expect(f.next, t).toEqual({ kind: "open", label: "Open the draft", to: "/admin/communications/e-9" });
    }
  });

  it("claims no page for an older announcement draft: it only has an announcement id", () => {
    for (const t of ["post_announcement", "notify_board"]) {
      const f = followThrough(ran(t, { announcementId: "a1" }), opts)!;
      expect(f.tone).toBe("waiting");
      expect(f.next).toBeNull();
      expect(f.text).toBe("Saved as a draft announcement in the old place. It can't be opened from here.");
    }
    expect(followThrough(ran("send_email", { emailId: "../x" }), opts)!.next).toBeNull();
  });

  it("uses wording that stays true after the draft is sent: no 'nothing has been sent', no 'not published'", () => {
    for (const t of ["send_email", "post_announcement", "notify_board", "schedule_meeting", "update_request_status", "set_due_date", "assign_request"]) {
      const text = followThrough(ran(t, { emailId: "e1", status: "closed", dueDate: "2027-01-01", assignedTo: "Dana" }), { ...opts, canAsk: true })!.text;
      expect(text, t).not.toMatch(/Nothing has been sent|not published|\bis now\b|\bis (set|assigned|updated)\b/i);
    }
  });

  it("offers a free page for a new request, only with a safe id", () => {
    expect(followThrough(ran("create_request", { requestId: "r-1" }), opts)!.next).toEqual({ kind: "open", label: "Open the request", to: "/admin/requests/r-1" });
    const bad = followThrough(ran("create_request", { requestId: "../../x" }), opts)!;
    expect(bad.next).toBeNull();
    expect(bad.tone).toBe("finished");
  });

  it("says plainly that internal work is finished, using what the executor returned", () => {
    expect(followThrough(ran("update_request_status", { status: "in_progress" }), opts)!.text).toBe("Done. The request was changed to in progress.");
    expect(followThrough(ran("assign_request", { assignedTo: "Dana Reed" }), opts)!.text).toBe("Done. It was assigned to Dana Reed.");
    expect(followThrough(ran("update_member_field", { field: "phone" }), opts)!.text).toBe("Done. The member's phone was updated.");
    expect(followThrough(ran("log_violation", { requestId: "r" }), opts)!.text).toMatch(/Nothing was sent to the member/);
    for (const t of ["create_task", "add_comment", "assign_vendor", "set_due_date", "update_request_status", "assign_request", "update_member_field", "log_violation"]) {
      const f = followThrough(ran(t), opts)!;
      expect(f.tone, t).toBe("finished");
      expect(f.next, t).toBeNull();
    }
  });
});

describe("a card that did not run", () => {
  it("says nothing while it is waiting or running", () => {
    for (const status of ["pending", "approved"]) expect(followThrough({ action_type: "send_email", status, date_created: hoursAgo(1) }, opts)).toBeNull();
  });

  it("never reads a failed card as done, and offers nothing", () => {
    for (const t of ["create_task", "schedule_meeting", "send_email"]) {
      const f = followThrough({ action_type: t, status: "failed", error_message: "boom", date_updated: hoursAgo(1) }, { ...opts, canAsk: true })!;
      expect(f.tone).toBe("stopped");
      expect(f.text).toMatch(/didn't go through/);
      expect(f.text).not.toMatch(/Done|Scheduled|Saved/);
      expect(f.next).toBeNull();
    }
  });

  it("reads an undone card as undone: a removed draft, a restored record, a removed row", () => {
    const draft = followThrough(ran("send_email", { emailId: "e", _undone: true, _undo: { kind: "delete" } }), opts)!;
    expect(draft.text).toBe("Undone. The draft was removed, and nothing was sent.");
    expect(followThrough(ran("set_due_date", { _undone: true, _undo: { kind: "restore" } }), opts)!.text).toBe("Undone. It was put back as it was.");
    expect(followThrough(ran("create_task", { _undone: true, _undo: { kind: "delete" } }), opts)!.text).toBe("Undone. What it made was removed.");
    for (const f of [draft, followThrough(ran("schedule_meeting", { _undone: true }), { ...opts, canAsk: true })!]) expect(f.next).toBeNull();
  });

  it("tells a skipped card from one that expired", () => {
    expect(followThrough({ action_type: "create_task", status: "rejected", date_updated: hoursAgo(1) }, opts)!.text).toBe("Not done. Nothing was changed.");
    expect(followThrough({ action_type: "create_task", status: "rejected", error_message: "auto-expired after 7 days", date_updated: hoursAgo(1) }, opts)!.text).toBe(
      "Expired with no answer. Nothing was changed."
    );
  });

  it("stays quiet about history older than two days, and about kinds it does not know", () => {
    expect(followThrough(ran("schedule_meeting", {}, {}, { date_updated: hoursAgo(72) }), { ...opts, canAsk: true })).toBeNull();
    expect(followThrough(ran("something_new"), opts)).toBeNull();
    expect(followThrough(null, opts)).toBeNull();
  });
});

describe("after Approve Selected", () => {
  it("says the count and one short fact: the first free next step", () => {
    const rows = [
      ran("create_task", {}, {}, { title: "Task A" }),
      ran("create_request", { requestId: "r1" }, {}, { title: "Leak in 4B" }),
      ran("create_request", { requestId: "r2" }, {}, { title: "Loose step" }),
    ];
    expect(batchFollowLine(rows)).toBe("Approved 3. Next: open the request (Leak in 4B).");
  });

  it("never names a step that spends credits, and says a scheduled meeting was left unpublished", () => {
    const meeting = ran("schedule_meeting", {}, { title: "Budget" });
    expect(batchFollowLine([meeting, ran("create_task")])).toBe("Approved 2. The meeting was saved unpublished.");
  });

  it("says only the count when there is nothing to add", () => {
    expect(batchFollowLine([ran("create_task"), ran("add_comment")])).toBe("Approved 2.");
  });

  it("counts only what ran: a failed or undone card is not approved", () => {
    expect(batchFollowLine([ran("create_task"), { action_type: "create_task", status: "failed" }, ran("create_task", { _undone: true })])).toBe(
      "Approved 1. Done. The task was added."
    );
    expect(batchFollowLine([{ action_type: "create_task", status: "failed" }, undefined])).toBe("");
  });
});
