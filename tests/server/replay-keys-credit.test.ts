/**
 * Package 4.12 (a): held credit is applied once per balance. The billing
 * worker and `applyCreditNow` write the same rows (`creditApplicationRows`);
 * the credit side carries `payment_allocations.application_key`
 * (`credit_applied:<transaction>:<held cents before>`), unique, so two runs
 * from one balance write one application, even when they planned onto
 * different charges, and even with the per-line dedupe keys off.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ORG, fakeDirectus, uuid, type Db } from "./__fixtures__/responsibilities-db";
import { applyCredit } from "#core/shared/funds/allocate";
import { creditApplicationRows, isRecordNotUnique } from "#core/shared/funds/dedupe";
import { applyCreditNow } from "#core/server/utils/allocations";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const MEMBER = uuid(311);
const TX = uuid(501);
const OP = uuid(701);
const C = { a: uuid(601), b: uuid(602) };

const charge = (id: string, due: string) => ({
  id, organization: ORG, member: MEMBER, title: "Dues", request_type: "monthly_dues", amount: "30.00", amount_paid: "0.00", amount_remaining: "30.00",
  status: "active", due_date: due, fund: OP, metadata: null,
});
const db = (): Db => ({
  payment_requests: [charge(C.a, "2026-11-01"), charge(C.b, "2026-12-01")],
  payment_allocations: [{ id: uuid(901), organization: ORG, transaction: TX, member: MEMBER, payment_request: null, fund: OP, kind: "credit", amount: "50.00", date: "2026-11-20" }],
});

afterEach(() => vi.unstubAllEnvs());

const applied = (state: { db: Db }) => state.db.payment_allocations!.filter((r) => r.kind === "credit_applied");

describe("held credit applied once per balance (4.12)", () => {
  it("two applyCreditNow runs at once write one application, with the line keys off", async () => {
    vi.stubEnv("FUNDS_DEDUPE_KEYS", "0");
    const state = { db: db() };
    const d = fakeDirectus(state);
    const input = { orgId: ORG, transactionId: TX, memberId: MEMBER, date: "2026-12-13", operatingFundId: OP, order: "due_date_then_type" as const };
    await Promise.all([applyCreditNow(d as never, input), applyCreditNow(d as never, input)]);
    const rows = applied(state);
    expect(rows.map((r) => [r.payment_request, Number(r.amount)])).toEqual([[C.a, 30], [C.b, 20], [null, -50]]);
    expect(rows.filter((r) => r.application_key)).toEqual([expect.objectContaining({ payment_request: null, application_key: `credit_applied:${TX}:5000` })]);
    expect(state.db.payment_requests!.map((c) => Number(c.amount_paid))).toEqual([30, 20]);
  });

  it("a run that planned onto other charges from the same balance is refused", async () => {
    const state = { db: db() };
    const d = fakeDirectus(state);
    const one = (charges: string[]) =>
      creditApplicationRows(
        { transactionId: TX, memberId: MEMBER, lines: applyCredit(5000, charges.map((id) => ({ id, remainingCents: 3000, dueDate: "2026-11-01", type: "monthly_dues", fundId: OP }) as never), "due_date_then_type", OP) },
        { orgId: ORG, date: "2026-12-13", heldCentsBefore: 5000, dedupe: true },
      );
    // The worker saw only December's charge; applyCreditNow saw both.
    await d.request({ op: "createItems", collection: "payment_allocations", data: one([C.b]) });
    const second = await d.request({ op: "createItems", collection: "payment_allocations", data: one([C.a, C.b]) }).catch((e) => e);
    expect(isRecordNotUnique(second)).toBe(true);
    expect(applied(state).reduce((s, r) => s + Number(r.amount), 0)).toBe(0);
    expect(applied(state)).toHaveLength(2);
  });
});
