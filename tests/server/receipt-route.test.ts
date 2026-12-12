// GET /api/org/money/receipts/<tx>.pdf (docs/spec-payments-owner.md §5.3,
// §5.6): another member's payment is a 403, a failed one a 404, and a receipt
// is a PDF.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fundContext } from "#core/server/utils/receivables";

vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
const handler = (await import("#core/server/api/org/money/receipts/[id].get")).default as (e: any) => Promise<any>;

type Row = Record<string, any>;
let TABLES: Record<string, Row[]>;
let me: string;
let id: string;
const headers: Record<string, string> = {};

beforeEach(() => {
  me = "m-owen";
  id = "t1.pdf";
  TABLES = {
    payment_transactions: [{ id: "t1", status: "succeeded", member: "m-owen", amount: "403.00", convenience_fee: "3.00", date_created: "2026-12-01T12:00:00Z", metadata: {} }],
    payment_allocations: [{ kind: "payment", amount: "400.00", date: "2026-12-01", payment_request: "c1" }],
    payment_requests: [{ id: "c1", title: "December dues", member: "m-owen", amount: "400.00" }],
    hoa_organizations: [{ name: "Oak Court" }],
    finance_funds: [{ id: "op", kind: "operating", name: "Operating" }],
    hoa_members: [{ id: "m-owen", first_name: "Owen", last_name: "Lee" }],
    hoa_member_units: [],
  };
  vi.stubGlobal("getQuery", () => ({ orgId: "org-1" }));
  vi.stubGlobal("getRouterParam", () => id);
  vi.stubGlobal("setHeader", (_e: unknown, k: string, v: string) => (headers[k] = v));
  vi.stubGlobal("requireAuthenticatedUser", async () => ({ userId: "u" }));
  vi.stubGlobal("requireMembership", async () => ({ memberId: me }));
  vi.stubGlobal("requireModule", vi.fn(async () => undefined));
  vi.stubGlobal("fundContext", fundContext);
  // The route's filters name one row each; the fake hands back the table.
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) =>
    Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, k === "links" ? [] : k === "credit" ? [] : (TABLES[s.collection] ?? [])])));
});

describe("receipts/[id].pdf", () => {
  it("returns a PDF of the caller's own payment", async () => {
    const pdf = (await handler({})) as Buffer;
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(headers["Content-Type"]).toBe("application/pdf");
    expect(headers["Content-Disposition"]).toBe('inline; filename="receipt-oak-court-2026-12-01.pdf"');
  });

  it("refuses another member's payment", async () => {
    me = "m-sofia";
    await expect(handler({})).rejects.toMatchObject({ statusCode: 403 });
  });

  it("has no receipt for a failed payment", async () => {
    TABLES.payment_transactions![0]!.status = "failed";
    await expect(handler({})).rejects.toMatchObject({ statusCode: 404 });
  });
});
