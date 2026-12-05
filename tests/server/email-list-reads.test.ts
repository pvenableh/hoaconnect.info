import { describe, it, expect } from "vitest";
import { emailListFilter, emailListPage, emailListQuery } from "#core/server/utils/email-list-reads";

describe("emailListFilter", () => {
  it("names the community, and the status only when one is asked for", () => {
    expect(emailListFilter("org-1")).toEqual({ organization: { _eq: "org-1" } });
    expect(emailListFilter("org-1", "")).toEqual({ organization: { _eq: "org-1" } });
    expect(emailListFilter("org-1", "sent")).toEqual({ organization: { _eq: "org-1" }, status: { _eq: "sent" } });
  });
});

describe("emailListQuery", () => {
  it("reads every email the filter names, with the fields the list shows", () => {
    const filter = emailListFilter("org-1", "sent");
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
});
