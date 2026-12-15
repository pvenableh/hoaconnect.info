/** An expense's Ledger entry as an owner reads it while vendors are the board's (core/shared/ledger/owner-view.ts). */
import { describe, expect, it } from "vitest";
import { buildExpenseApprovedEntry, buildExpenseRecordedEntry, buildExpenseVoidedEntry } from "#core/shared/ledger/entries";
import { entriesForViewer } from "#core/shared/ledger/owner-view";
import { NO_ACCESS } from "#core/shared/ledger/visibility";

const owner = { ...NO_ACCESS, isMember: true };
const board = { ...owner, isBoard: true };
const actor = { userId: "u", name: "Tess Treasurer", email: null } as never;
const common = { organizationId: "o", organizationName: "Lenox", actor, occurredAt: "2027-03-01T00:00:00Z" };
const expense = (over = {}) => ({ expenseId: "e1", title: "Gutter repair", vendor: "Acme Roofing LLC", categoryLabel: "Repairs and maintenance", amount: "700.00", paidDate: "2027-03-01", ...over });
const recorded = (over = {}, reference = "Check 1042") => buildExpenseRecordedEntry({ ...common, expense: expense(over), previousStatus: "approved", paidReference: reference })!;
const read = (e: any, shown = false, viewer = owner) => entriesForViewer([e], viewer, { owners_see_vendors: shown })[0] as any;

describe("entriesForViewer", () => {
  it("leaves the vendor out of the sentence and the payload", () => {
    const e = read(recorded());
    expect(e.summary).toBe("$700.00 was paid for Gutter repair (Repairs and maintenance).");
    expect(JSON.stringify(e)).not.toMatch(/acme|1042/i);
  });

  it("a title that names the vendor goes too", () => {
    expect(read(recorded({ title: "Acme Roofing flashing" })).summary).toBe("$700.00 was paid for an expense (Repairs and maintenance).");
    expect(read(recorded({ title: "Acme Roofing LLC" })).summary).toBe("$700.00 was paid for an expense (Repairs and maintenance).");
  });

  it("an approval and a void, with the vendor in the typed reason", () => {
    const approved = buildExpenseApprovedEntry({ ...common, approvalId: "a", round: 1, expense: expense(), approvedBy: ["Pat (President)"], ratified: false });
    expect(read(approved).summary).toBe("$700.00 for Gutter repair was approved by Pat (President).");
    const voided = buildExpenseVoidedEntry({ ...common, expense: expense(), previousStatus: "paid", reason: "Acme Roofing was paid twice", approvalId: null });
    expect(voided.visibility).toBe("owners");
    expect(JSON.stringify(read(voided))).not.toMatch(/acme/i);
  });

  it("vendors on: as written, but never the bank's own wording", () => {
    const e = read(recorded({}, "Bank: ZELLE TO JANE DOE"), true);
    expect(e.summary).toContain("Acme Roofing LLC was paid $700.00");
    expect(JSON.stringify(e)).not.toContain("JANE DOE");
    expect(read(recorded(), true).payload.paid_reference).toBe("Check 1042");
  });

  it("the board reads the entry itself, and an unset switch reads as off", () => {
    const e = recorded();
    expect(read(e, false, board)).toBe(e);
    expect(JSON.stringify(entriesForViewer([e], owner, null))).not.toMatch(/acme/i);
  });
});
