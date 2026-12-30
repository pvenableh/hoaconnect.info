/** The detail page's recipient filter and search (core/shared/email/recipient-filter.ts). */
import { describe, it, expect } from "vitest";
import { ALL_STATUSES, filterRecipients, statusOptions } from "#core/shared/email/recipient-filter";

const rows = [
  { recipient_name: "Ann Lee", recipient_email: "ann@example.test", status: "sent" },
  { recipient_name: "Bo Ray", recipient_email: "bo@example.test", status: "sent", delivery_status: "delivered" },
  { recipient_name: "Cy Fox", recipient_email: "cy@example.test", status: "unknown" },
  { recipient_name: "Di Wu", recipient_email: "di@example.test", status: "failed" },
];

describe("statusOptions", () => {
  it("lists each outcome present with its people, most common first", () => {
    expect(statusOptions(rows).map((o) => [o.label, o.count])).toEqual([
      ["Accepted", 1],
      ["Delivered", 1],
      ["Failed", 1],
      ["Unknown", 1],
    ]);
  });
});

describe("filterRecipients", () => {
  it("keeps everyone for All and an empty search", () => {
    expect(filterRecipients(rows, ALL_STATUSES, "  ")).toHaveLength(4);
  });
  it("filters by outcome", () => {
    expect(filterRecipients(rows, "Unknown", "").map((r) => r.recipient_name)).toEqual(["Cy Fox"]);
  });
  it("searches name or address, any case, and combines with the outcome", () => {
    expect(filterRecipients(rows, ALL_STATUSES, "EXAMPLE").length).toBe(4);
    expect(filterRecipients(rows, ALL_STATUSES, "bo@").map((r) => r.recipient_name)).toEqual(["Bo Ray"]);
    expect(filterRecipients(rows, "Failed", "ann")).toEqual([]);
  });
});
