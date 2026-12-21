import { describe, expect, it } from "vitest";
import {
  dueEyebrow,
  fromAcknowledgments,
  fromApprovals,
  fromForms,
  fromManagerQueue,
  fromSetupIssues,
  fromStackItems,
  fromTasks,
  fromTeamQueue,
  fromTracking,
  fromUnread,
  fromUpNext,
} from "../../core/shared/home/need-sources";
import { rankNeeds, splitNeeds } from "../../core/shared/home/needs";
import type { UpNextItem } from "../../core/shared/home/up-next";

// Friday, Dec 11 2026, 3 pm UTC.
const NOW = new Date("2026-12-11T15:00:00Z");
const day = (s: string) => Date.parse(`${s}T00:00:00Z`);

describe("dueEyebrow", () => {
  it("speaks in days near, dates far", () => {
    expect(dueEyebrow("2026-12-08", NOW)).toBe("Overdue 3 days");
    expect(dueEyebrow("2026-12-11", NOW)).toBe("Due today");
    expect(dueEyebrow("2026-12-12", NOW)).toBe("Due tomorrow");
    expect(dueEyebrow("2026-12-15", NOW)).toBe("Due Tuesday");
    expect(dueEyebrow("2026-12-30", NOW)).toBe("Due Dec 30");
    expect(dueEyebrow(null, NOW)).toBe("No date");
  });

  it("counts the reader's day, not UTC's, in the evening", () => {
    // 8:18 pm on Dec 20 in New York; already Dec 21 in UTC.
    const evening = new Date("2026-12-21T01:18:00Z");
    expect(dueEyebrow("2026-12-01", evening, "Due", "America/New_York")).toBe("Overdue 19 days");
    expect(dueEyebrow("2026-12-20", evening, "Due", "America/New_York")).toBe("Due today");
    expect(dueEyebrow("2026-12-23", evening, "Due", "America/New_York")).toBe("Due Wednesday");
    expect(dueEyebrow("2026-12-01", evening, "Due", "UTC")).toBe("Overdue 20 days");
  });
});

describe("fromUpNext", () => {
  const dues = (at: string, payable = true): UpNextItem => ({
    key: `dues:${at}`,
    kind: "dues",
    title: "$385.00 · Quarterly dues",
    sub: "Due …",
    urgent: false,
    route: "/payments",
    icon: "",
    at: day(at),
    payable,
  });

  it("overdue dues are tier 0 and cannot be snoozed", () => {
    const [n] = fromUpNext([dues("2026-11-29")], "owner", NOW);
    expect(n).toMatchObject({ tier: 0, snoozable: false, eyebrow: "Overdue 12 days", source: "dues" });
    expect(n!.verb).toEqual({ label: "Pay $385", kind: "sheet", money: true });
  });

  it("a dues title keeps the month's capital and an acronym's", () => {
    const row = (title: string): UpNextItem => ({ ...dues("2026-12-24"), title });
    expect(fromUpNext([row("$250.00 · Monthly dues — November 2026")], "owner", NOW)[0]!.title).toBe("$250.00 monthly dues — November 2026");
    expect(fromUpNext([row("$90.00 · HOA dues")], "owner", NOW)[0]!.title).toBe("$90.00 HOA dues");
  });

  it("dues within three days are tier 1, later tier 2", () => {
    expect(fromUpNext([dues("2026-12-14")], "owner", NOW)[0]!.tier).toBe(1);
    expect(fromUpNext([dues("2026-12-24")], "owner", NOW)[0]!.tier).toBe(2);
  });

  it("a charge QuickBooks leads is a How to pay link", () => {
    expect(fromUpNext([dues("2026-12-14", false)], "owner", NOW)[0]!.verb).toEqual({ label: "How to pay", kind: "link" });
  });

  it("a vote closing soon is tier 1; a meeting is a tier-3 RSVP; the person's own request is not a need", () => {
    const rows: UpNextItem[] = [
      { key: "poll:1", kind: "poll", title: "Vote: 2027 budget", sub: "Closes Monday", urgent: false, route: "/polls/1", icon: "", at: day("2026-12-13") },
      { key: "meeting:1", kind: "meeting", title: "Annual meeting", sub: "Jan 4", urgent: false, route: "/meetings", icon: "", at: day("2026-12-20") },
      { key: "request:1", kind: "request", title: "Leak", sub: "", urgent: false, route: "/requests/1", icon: "", at: NOW.getTime() },
    ];
    const out = fromUpNext(rows, "owner", NOW);
    expect(out.map((n) => [n.key, n.tier, n.verb.label])).toEqual([
      ["poll:1", 1, "Vote"],
      ["meeting:1", 3, "RSVP"],
    ]);
    expect(out[0]!.title).toBe("Vote on 2027 budget");
  });
});

describe("fromApprovals", () => {
  const row = (p: Partial<Parameters<typeof fromApprovals>[0][number]> = {}) => ({
    id: "a1",
    kind: "expense",
    canDecide: true,
    waiting_on: [{ userId: "me", name: "Me" }, { userId: "sam", name: "Sam" }],
    subject: { type: "expense", title: "Roof repair", vendor: "Bayside Roofing", amount: 12400 },
    date_created: "2026-12-08T10:00:00Z",
    ...p,
  });

  it("is a tier-2 money sheet that names who it waits on", () => {
    const [n] = fromApprovals([row()], "board", "me", NOW);
    expect(n).toMatchObject({ tier: 2, key: "approval:a1", snoozable: true });
    expect(n!.verb).toEqual({ label: "Review & approve", kind: "sheet", money: true });
    expect(n!.detail).toBe("$12,400 · waiting on you and Sam");
  });

  it("waiting only on you for over a week is tier 0", () => {
    const [n] = fromApprovals([row({ waiting_on: [{ userId: "me", name: "Me" }], date_created: "2026-12-01T10:00:00Z" })], "board", "me", NOW);
    expect(n).toMatchObject({ tier: 0, snoozable: false });
  });

  it("drops approvals the viewer cannot decide", () => {
    expect(fromApprovals([row({ canDecide: false })], "board", "me", NOW)).toEqual([]);
  });
});

describe("acknowledgments and forms", () => {
  it("an acknowledgment is an instant verb, tier by due date", () => {
    const out = fromAcknowledgments(
      [
        { id: "n1", organization: "o", title: "Water shut-off", ack_due: "2026-12-12" },
        { id: "n2", organization: "o", title: "Pool rules" },
      ],
      "owner",
      NOW,
    );
    expect(out.map((n) => [n.tier, n.verb.kind, n.title])).toEqual([
      [1, "instant", "Acknowledge: Water shut-off"],
      [2, "instant", "Acknowledge: Pool rules"],
    ]);
  });

  it("a form opens the sign sheet", () => {
    const [n] = fromForms([{ id: "f1", organization: "o", title: "pet registration form", due_date: "2027-01-20" }], "owner", NOW);
    expect(n).toMatchObject({ tier: 2, title: "Sign the pet registration form", verb: { label: "Sign", kind: "sheet" } });
  });

  it("tracking becomes a card only when due within three days and people are missing", () => {
    const out = fromTracking(
      [
        { id: "1", title: "Pool rules", due: "2026-12-12", missing: 14, reached: 148 },
        { id: "2", title: "Far off", due: "2027-01-30", missing: 3 },
        { id: "3", title: "Everyone did", due: "2026-12-12", missing: 0 },
      ],
      "ack",
      "admin",
      NOW,
    );
    expect(out.map((n) => n.title)).toEqual(["Pool rules: 14 households haven't acknowledged"]);
    expect(out[0]!.detail).toBe("134 of 148 have");
  });
});

describe("team and manager", () => {
  it("tasks are instant Mark done, done tasks dropped", () => {
    const out = fromTasks(
      [
        { id: "t1", title: "Book gutters", due_date: "2026-12-12" },
        { id: "t2", title: "Newsletter" },
        { id: "t3", title: "Done", status: "completed" },
      ],
      "team",
      NOW,
    );
    expect(out.map((n) => [n.key, n.tier, n.verb.label])).toEqual([
      ["task:t1", 1, "Mark done"],
      ["task:t2", 2, "Mark done"],
    ]);
  });

  it("area queue counts are tier 3 links, empty areas dropped", () => {
    const out = fromTeamQueue(
      [
        { area: "documents", label: "Documents", count: 2, text: "2 draft documents", path: "/documents" },
        { area: "feedback", label: "Feedback", count: 0, text: "0 open polls", path: "/polls" },
      ],
      "team",
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ tier: 3, title: "2 draft documents waiting", route: "/documents" });
  });

  it("a manager request past SLA is tier 1, a fresh one tier 2", () => {
    const out = fromManagerQueue(
      [
        { id: "r1", title: "Leak", date_created: "2026-12-05T10:00:00Z", communityName: "Harbor Pointe" },
        { id: "r2", title: "Sticker", date_created: "2026-12-10T10:00:00Z", assigned_to: { first_name: "Ann" } },
      ],
      "manager",
      NOW,
    );
    expect(out.map((n) => [n.tier, n.eyebrow, n.detail])).toEqual([
      [1, "Past SLA · 6 days", "Harbor Pointe · unassigned"],
      [2, "Waiting 1 day", "Ann"],
    ]);
  });
});

describe("fromSetupIssues", () => {
  it("a failed payment is tier 0, unsnoozable, Update card", () => {
    const [n] = fromSetupIssues([{ key: "plan", label: "Billing", detail: "A payment failed", tone: "bad", path: "/p" }]);
    expect(n).toMatchObject({ tier: 0, snoozable: false, title: "Update the card on file", verb: { label: "Update card" } });
    expect(n!.eyebrow).toBe("Billing · Action needed");
    expect(n!.detail).toBe("A payment failed");
  });

  it("a trial ending within a week is tier 0; 8 to 14 days is tier 2", () => {
    expect(fromSetupIssues([{ key: "plan", label: "Billing", detail: "Trial ends in 5 days", tone: "warn", path: "/p" }])[0]!.tier).toBe(0);
    const [late] = fromSetupIssues([], { trialDaysLeft: 12 });
    expect(late).toMatchObject({ tier: 2, title: "Choose a plan" });
    expect(fromSetupIssues([], { trialDaysLeft: 20 })).toEqual([]);
  });

  it("payouts off with payments on is tier 0; a custom domain is tier 2", () => {
    const out = fromSetupIssues([
      { key: "payouts", label: "Payouts", detail: "Not connected, so no online dues yet", tone: "warn", path: "/p" },
      { key: "site", label: "Custom domain", detail: "x.org is not verified yet", tone: "warn", path: "/d" },
    ]);
    expect(out.map((n) => n.tier)).toEqual([0, 2]);
  });

  it("the eyebrow is the kind and urgency; the sentence is said once, as the title", () => {
    const [payouts, site] = fromSetupIssues([
      { key: "payouts", label: "Payouts", detail: "Not connected, so no online dues yet", tone: "warn", path: "/p" },
      { key: "site", label: "Custom domain", detail: "x.org is not verified yet", tone: "warn", path: "/d" },
    ]);
    expect(payouts).toMatchObject({ eyebrow: "Payouts · Needs setup", title: "Not connected, so no online dues yet" });
    expect(site).toMatchObject({ eyebrow: "Custom domain · When you can", title: "x.org is not verified yet" });
    for (const n of [payouts!, site!]) expect(n.eyebrow.toLowerCase()).not.toContain(n.title.toLowerCase());
  });
});

describe("fromStackItems and fromUnread", () => {
  it("Decide is a tier-2 sheet, Do a link, channels tier 3, Know dropped", () => {
    const out = fromStackItems(
      [
        { key: "aa:1", factKey: "act:x", pile: "decide", kind: "proposal", title: "Remind 6 owners", sub: "Send an email", action: { date_created: "2026-12-10T00:00:00Z" } },
        { key: "nt:1", factKey: "notice:1", pile: "do", kind: "notice", title: "3 requests over 30 days", sub: "", route: "/requests", routeLabel: "Open requests", notice: { priority: "high" } },
        { key: "ch:1", factKey: "chan:1", pile: "do", kind: "channel", title: "Board", sub: "2 unread", route: "/c" },
        { key: "nt:2", factKey: "notice:2", pile: "know", kind: "notice", title: "Insight", sub: "" },
      ],
      "admin",
      NOW,
    );
    expect(out.map((n) => [n.key, n.tier, n.verb.kind])).toEqual([
      ["act:x", 2, "sheet"],
      ["notice:1", 1, "link"],
      ["chan:1", 3, "link"],
    ]);
    // An admin's unread is list-only: it never becomes a card.
    expect(splitNeeds(rankNeeds(out, NOW)).listOnly.map((n) => n.key)).toEqual(["chan:1"]);
  });

  it("Do notices about one record each, of one kind, are one card", () => {
    const charge = (id: string, priority = "high") => ({
      key: `nt:invoice-overdue-${id}`,
      factKey: `notice:invoice-overdue-${id}`,
      pile: "do" as const,
      kind: "notice" as const,
      title: `$250.00 unpaid, 40 days late: Dues ${id}`,
      sub: "",
      route: "/admin/payments",
      routeLabel: "View payments",
      notice: { id: `invoice-overdue-${id}`, entityId: id, priority },
    });
    const out = fromStackItems(
      [
        charge("pr-1"),
        charge("pr-2"),
        charge("pr-3", "medium"),
        { key: "nt:x", factKey: "notice:x", pile: "do", kind: "notice", title: "3 requests over 30 days", sub: "", route: "/requests", notice: { id: "requests-aged", priority: "high" } },
      ],
      "admin",
      NOW,
    );
    expect(out.map((n) => n.key)).toEqual(["notices:invoice-overdue", "notice:x"]);
    expect(out[0]).toMatchObject({ title: "Overdue charges to follow up", detail: "Starting with $250.00 unpaid, 40 days late: Dues pr-1", tier: 1, route: "/admin/payments" });
    // A lone one stays as it is.
    expect(fromStackItems([charge("pr-9")], "admin", NOW)[0]!.key).toBe("notice:invoice-overdue-pr-9");
  });

  it("unread conversations skip empty channels", () => {
    expect(fromUnread([{ id: "1", name: "A", count: 0, route: "/c" }, { id: "2", name: "B", count: 3, route: "/c" }], "manager")).toHaveLength(1);
  });
});
