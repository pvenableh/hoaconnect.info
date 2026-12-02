import { describe, it, expect } from "vitest";
import { demoLedgerEntries, demoLedgerKey } from "#core/shared/demo/ledger";

const actor = { userId: "u-admin", name: "Ada Admin", email: "admin@example.test" };
const base = {
  organizationId: "org-1",
  organizationName: "Harborview Lofts",
  actor,
  now: new Date("2026-12-02T15:00:00Z"),
};
const doc = (title: string, status = "published") => ({ id: `d-${title}`, title, status, date_published: "2026-11-12T12:00:00.000Z", folder: "Governing documents" });
const expense = (title: string, paid: string, status = "paid") => ({
  id: `e-${title}`, title, vendor: "Bayside Grounds & Pool", amount: "175.00", category: "landscaping", status, expense_date: `${paid}T00:00:00.000Z`, paid_date: null,
});

describe("the demo Ledger", () => {
  it("records each published document and each expense paid in the last three months, oldest first", () => {
    const entries = demoLedgerEntries({
      ...base,
      documents: [doc("Bylaws"), doc("Parking rules (draft)", "draft")],
      expenses: [expense("Landscaping — November 2026", "2026-11-12"), expense("Landscaping — August 2026", "2026-08-12"), expense("Roof gutter repair", "2026-11-29", "submitted")],
      existing: new Set(),
    });
    expect(entries.map((e) => e.event_type)).toEqual(["document_published", "expense_recorded"]);
    expect(entries[0]!.summary).toBe("Bylaws was published to the document library under Governing documents.");
    expect(entries[1]!.summary).toBe("Bayside Grounds & Pool was paid $175.00 for Landscaping — November 2026 (Landscaping).");
    expect(entries.every((e) => e.visibility === "owners" && e.organization === "org-1" && e.actor_name === "Ada Admin")).toBe(true);
  });

  it("adds nothing already there, matched by kind and title", () => {
    const entries = demoLedgerEntries({
      ...base,
      documents: [doc("Bylaws")],
      expenses: [expense("Landscaping — November 2026", "2026-11-12")],
      existing: new Set([demoLedgerKey("document_published", "Bylaws"), demoLedgerKey("expense_recorded", "Landscaping — November 2026")]),
    });
    expect(entries).toEqual([]);
  });
});
