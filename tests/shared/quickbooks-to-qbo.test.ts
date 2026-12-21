/**
 * Our records as Intuit's bodies (core/shared/quickbooks/to-qbo.ts;
 * docs/spec-quickbooks-push.md §5.1). Each entity against
 * tests/fixtures/quickbooks/to-qbo.json, hand-written after Intuit's
 * documented request shapes.
 */
import { describe, expect, it } from "vitest";
import cases from "../fixtures/quickbooks/to-qbo.json";
import { docNumberOf, noteOf, planPush, type PushState, type QboWrite } from "#core/shared/quickbooks/push";
import { LIMITS, toQbo, type ToQboOpts } from "#core/shared/quickbooks/to-qbo";

const all = cases as Array<{ name: string; record: QboWrite; opts?: ToQboOpts; want: unknown }>;

/** Every string in a body, with its key. */
function strings(v: unknown, key = "", out: Array<[string, string]> = []): Array<[string, string]> {
  if (typeof v === "string") out.push([key, v]);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, key, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) strings(x, k, out);
  return out;
}

describe("toQbo", () => {
  for (const c of all) {
    it(`${c.name} matches its fixture`, () => {
      expect(toQbo(c.record, c.opts)).toEqual(c.want);
    });
  }

  it("covers every entity we write", () => {
    expect(new Set(all.map((c) => c.record.entity))).toEqual(new Set(["Customer", "Invoice", "InvoiceVoid", "Payment", "CreditMemo", "JournalEntry", "Transfer"]));
  });

  it("never an email address, and invoices and credit memos are never emailed", () => {
    for (const c of all) {
      const out = toQbo(c.record, c.opts);
      for (const [k, s] of strings(out.body)) {
        expect(s, `${c.name}.${k}`).not.toMatch(/@/);
        expect(k, c.name).not.toMatch(/^(BillEmail|BillEmailCc|BillEmailBcc|PrimaryEmailAddr)$/);
      }
      if (out.entity === "Invoice" && !out.operation) expect(out.body.EmailStatus).toBe("NotSet");
      if (out.entity === "CreditMemo") expect(out.body.EmailStatus).toBe("NotSet");
    }
  });

  it("every note starts with the marker", () => {
    for (const c of all) {
      const out = toQbo(c.record, c.opts);
      if (out.operation === "void") continue;
      const note = (out.body.PrivateNote ?? out.body.Notes) as string;
      expect(note, c.name).toMatch(/^HOA Connect hc:\S+/);
    }
  });

  it("a doc number is at most 21 characters", () => {
    expect(docNumberOf("8f3a0c12-d4e5-4f00-9a11-222233334444")).toBe("HC-8f3a0c12d4e5");
    expect(docNumberOf("8f3a0c12-d4e5-4f00-9a11-222233334444").length).toBeLessThanOrEqual(LIMITS.docNumber);
    const long = toQbo({ entity: "Invoice", customerId: "1", day: "2027-01-01", due: null, docNumber: "HC-0123456789abcdef0123456789", lines: [], note: noteOf("x") });
    expect((long.body.DocNumber as string).length).toBeLessThanOrEqual(21);
  });

  it("a void needs the written record", () => {
    expect(() => toQbo({ entity: "InvoiceVoid", note: noteOf("c") })).toThrow();
  });

  it("what the planner writes has no household detail but the customer it points to", () => {
    const state: PushState = {
      link: { realm: "9130", mode: "app_leads", offlineRecorder: "app", pushFrom: "2027-01-01", environment: "sandbox", tracking: null },
      operatingFundId: "op",
      charges: [{ id: "c-1", memberId: "m-1", unitId: "u-1", unitName: "4B", fundId: null, requestType: "monthly_dues", title: "February dues", cents: 35000, day: "2027-02-01", due: "2027-02-15", status: "active" }],
      transactions: [],
      allocations: [],
      payouts: [],
      transfers: [],
      customers: [{ qboCustomerId: "58", unitId: "u-1", memberId: "m-1", status: "confirmed" }],
      accounts: [{ role: "item", fundId: null, requestType: null, qboId: "1" }],
      outbox: [],
      holds: [],
    };
    const [inv] = planPush(state).intents;
    const body = toQbo(inv!.record).body;
    expect(JSON.stringify(body)).not.toMatch(/m-1|u-1|4B/);
  });
});
