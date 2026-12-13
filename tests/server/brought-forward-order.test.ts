/**
 * A balance brought forward's fees part ranks with late fees wherever the
 * server splits money (docs/spec-payments-desk.md §19.4, D-44, D-76): the
 * online booking (planPayment), held credit applied later, and the booking of
 * a payment with no lines. Under `interest_first` it is paid before older dues.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query: any) => ({ op: "read", collection, query }),
  createItems: (collection: string, rows: any[]) => ({ op: "create", collection, rows }),
  updateItem: (collection: string, id: string, patch: any) => ({ op: "update", collection, id, patch }),
}));

const { toAllocCharge, allocateTransaction, applyCreditNow, readOnlineBooking } = await import("#core/server/utils/allocations");

const ORG = "org";
const DUES = { id: "dues", organization: ORG, member: "m", status: "overdue", amount: "400.00", amount_paid: "0.00", due_date: "2026-01-01", request_type: "monthly_dues", fund: "op", metadata: null };
// Newer than the dues, so only its part puts it first.
const FEES = { id: "fees", organization: ORG, member: "m", status: "active", amount: "60.00", amount_paid: "0.00", due_date: "2026-12-01", request_type: "balance_forward", fund: "op", metadata: { part: "fees", year: 2025 } };
const OLD = { id: "old", organization: ORG, member: "m", status: "active", amount: "200.00", amount_paid: "0.00", due_date: "2025-12-01", request_type: "balance_forward", fund: "op", metadata: { part: "assessments", year: 2025 } };

/** A Directus that answers each collection from rows, and keeps what was created. */
function fake(credit: any[] = []) {
  const created: any[] = [];
  const asked: string[][] = [];
  const request = async (cmd: any) => {
    if (cmd.op === "create") {
      created.push(...cmd.rows);
      return cmd.rows;
    }
    if (cmd.op === "update") return {};
    if (cmd.collection === "payment_requests") {
      asked.push(cmd.query.fields);
      return [DUES, FEES, OLD];
    }
    if (cmd.collection === "finance_funds") return [{ id: "op", organization: ORG, kind: "operating", status: "active" }];
    if (cmd.collection === "hoa_organizations") return [{ allocation_order: "interest_first" }];
    if (cmd.collection === "payment_allocations") return cmd.query.filter?.payment_request?._null ? credit : [];
    return [];
  };
  return { client: { request }, created, asked };
}
const onCharges = (rows: any[]) => rows.filter((r) => r.payment_request).map((r) => [r.payment_request, r.amount]);

describe("toAllocCharge", () => {
  it("carries metadata.part, whether Directus sends it as an object or as text", () => {
    expect(toAllocCharge(FEES).part).toBe("fees");
    expect(toAllocCharge({ ...FEES, metadata: JSON.stringify(FEES.metadata) }).part).toBe("fees");
    expect(toAllocCharge(DUES).part).toBeNull();
  });
});

describe("under interest_first, the fees brought forward are paid first", () => {
  it("in an online payment's booking (planPayment)", async () => {
    const d = fake();
    const online = await readOnlineBooking(d.client, ORG, "m", ["dues", "fees", "old"]);
    expect(d.asked[0]).toContain("metadata");
    await allocateTransaction(d.client, { orgId: ORG, transactionId: "t", memberId: "m", date: "2026-12-10", amountCents: 10000, chargeIds: ["dues", "fees", "old"], online });
    expect(onCharges(d.created)).toEqual([["fees", 60], ["old", 40]]);
  });

  it("in a booking with no lines given", async () => {
    const d = fake();
    await allocateTransaction(d.client, { orgId: ORG, transactionId: "t", memberId: "m", date: "2026-12-10", amountCents: 10000, chargeIds: ["dues", "fees", "old"] });
    expect(onCharges(d.created)).toEqual([["fees", 60], ["old", 40]]);
  });

  it("when held credit is applied later", async () => {
    const d = fake([{ transaction: "t", member: "m", payment_request: null, amount: "100.00", date: "2026-11-01" }]);
    await applyCreditNow(d.client, { orgId: ORG, transactionId: "t", memberId: "m", date: "2026-12-10", operatingFundId: "op", order: "interest_first" });
    expect(onCharges(d.created)).toEqual([["fees", 60], ["old", 40]]);
  });
});
