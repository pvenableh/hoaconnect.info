import { describe, it, expect } from "vitest";
import { emailListFilter, emailListPage, emailListQuery } from "#core/server/utils/email-list-reads";

describe("emailListFilter", () => {
  it("names the community only: the tab's status is taken after the read", () => {
    expect(emailListFilter("org-1")).toEqual({ organization: { _eq: "org-1" } });
  });
});

describe("emailListQuery", () => {
  it("reads every email the community has, with the fields the list shows", () => {
    const filter = emailListFilter("org-1");
    expect(emailListQuery(filter)).toEqual({
      filter,
      fields: [
        "id", "status", "subject", "email_type", "date_created", "sent_at", "scheduled_at",
        "recipient_count", "delivered_count", "failed_count",
      ],
      sort: ["-date_created"],
      limit: -1,
    });
  });
});

describe("emailListPage", () => {
  // Written in one order, sent in the other.
  const rows = [1, 2, 3].map((n) => ({
    id: n,
    status: "sent",
    date_created: `2026-08-0${4 - n}T00:00:00.000Z`,
    sent_at: `2024-0${n}-01T00:00:00.000Z`,
  }));

  it("orders before it cuts the page, and counts every row", () => {
    const first = emailListPage(rows, 1, 2);
    expect(first.emails.map((e) => e.id)).toEqual([3, 2]);
    expect(first.pagination).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
    expect(emailListPage(rows, 2, 2).emails.map((e) => e.id)).toEqual([1]);
  });

  it("takes the status asked for, and counts every status whatever it was", () => {
    const mixed = [...rows, { id: 4, status: "draft", date_created: "2026-09-01T00:00:00.000Z", sent_at: null }];
    const drafts = emailListPage(mixed, 1, 20, "draft");
    expect(drafts.emails.map((e) => e.id)).toEqual([4]);
    expect(drafts.pagination.total).toBe(1);
    expect(drafts.counts).toEqual({ sent: 3, scheduled: 0, draft: 1, failed: 0 });
    expect(emailListPage(mixed, 2, 2).counts).toEqual(drafts.counts);
  });

  it("searches subjects, case-insensitively, without changing the counts", () => {
    const named = [
      { id: 1, status: "sent", subject: "Pool closing", date_created: "2026-08-01T00:00:00.000Z", sent_at: "2026-08-01T00:00:00.000Z" },
      { id: 2, status: "draft", subject: "Roof meeting", date_created: "2026-08-02T00:00:00.000Z", sent_at: null },
    ];
    const hit = emailListPage(named, 1, 20, undefined, "  POOL ");
    expect(hit.emails.map((e) => e.id)).toEqual([1]);
    expect(hit.pagination.total).toBe(1);
    expect(hit.counts).toEqual({ sent: 1, scheduled: 0, draft: 1, failed: 0 });
    expect(emailListPage(named, 1, 20, "draft", "pool").emails).toEqual([]);
  });
});
