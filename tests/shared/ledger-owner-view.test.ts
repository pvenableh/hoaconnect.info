/** An expense's Ledger entry as an owner reads it (core/shared/ledger/owner-view.ts). */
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
const members = [{ first_name: "Jane", last_name: "Doe" }, { first_name: "Pat", last_name: "Roe" }, { first_name: "Park", last_name: null }];
const read = (e: any, viewer = owner) => entriesForViewer([e], viewer, members)[0] as any;

describe("entriesForViewer", () => {
  it("an owner reads which vendor was paid, as it was written", () => {
    const e = recorded({ title: "Acme Roofing flashing" });
    expect(read(e).summary).toBe(e.summary);
    expect(e.summary).toContain("Acme Roofing LLC was paid $700.00");
    expect(read(e).payload).toMatchObject({ vendor: "Acme Roofing LLC", paid_reference: "Check 1042" });
  });

  it("never the bank's own wording or row id", () => {
    const e = recorded({}, "Bank: ZELLE TO SOMEONE");
    (e.payload as any).bank_transaction = "t1";
    expect(JSON.stringify(read(e))).not.toMatch(/ZELLE|"t1"/);
  });

  it("an owner who was paid is not named, as vendor or in a title", () => {
    const e = read(recorded({ vendor: "Jane Doe", title: "Refund Doe, Jane for keys" }, "Zelle Jane Doe"));
    expect(e.summary).toBe("An owner was paid $700.00 for Refund an owner for keys (Repairs and maintenance).");
    expect(JSON.stringify(e)).not.toMatch(/jane/i);
    expect(read(recorded({ title: "Park benches" })).summary).toContain("Park benches");
  });

  it("who approved it stays named, also when an owner was paid", () => {
    const approved = buildExpenseApprovedEntry({ ...common, approvalId: "a", round: 1, expense: expense({ vendor: "Pat Roe" }), approvedBy: ["Pat Roe (President)"], ratified: false });
    expect(read(approved).summary).toBe("$700.00 to an owner for Gutter repair was approved by Pat Roe (President).");
  });

  it("a void's typed reason", () => {
    const voided = buildExpenseVoidedEntry({ ...common, expense: expense(), previousStatus: "paid", reason: "Jane Doe was paid twice.", approvalId: null });
    expect(voided.visibility).toBe("owners");
    expect(JSON.stringify(read(voided))).not.toMatch(/jane/i);
    expect(read(voided).summary).toContain("Acme Roofing LLC");
  });

  it("the board reads the entry itself", () => {
    const e = recorded({ vendor: "Jane Doe" });
    expect(read(e, board)).toBe(e);
  });
});
