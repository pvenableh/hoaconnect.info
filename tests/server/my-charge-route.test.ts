/**
 * GET /api/org/money/my-charges/[id]: a resident's own charge, with its late
 * fees, its fund, the payments that cover it (from their allocation rows,
 * autopay's several-charge payments included) and the board's waive and move
 * approvals, cut to what a resident may see. Someone else's charge, or one in another community, is refused.
 *
 * The reads go through a small in-memory Directus that applies each filter
 * (_and, _or, _eq, _neq, _in, and `member.user`), so the route's own scoping is
 * what is tested, not a stub's.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const LENOX = "org-lenox";
const OTHER = "org-other";
const OWEN = { id: "m-owen", user: "u-owen" };
const SOFIA = { id: "m-sofia", user: "u-sofia" };
const OWEN_ELSEWHERE = { id: "m-owen-2", user: "u-owen" };

let TABLES: Record<string, any[]>;
let session: { user: { id: string } } | null;
/** The communities the caller is an active member of. */
let memberOf: string[];
let batches: Record<string, any>[];

function match(row: any, filter: any): boolean {
  if (!filter) return true;
  return Object.entries(filter).every(([k, cond]: [string, any]) => {
    if (k === "_and") return cond.every((f: any) => match(row, f));
    if (k === "_or") return cond.some((f: any) => match(row, f));
    const v = row[k];
    if (cond && typeof cond === "object" && !("_eq" in cond) && !("_neq" in cond) && !("_in" in cond)) {
      return Array.isArray(v) ? v.some((x) => match(x, cond)) : v && typeof v === "object" ? match(v, cond) : false;
    }
    const scalar = v && typeof v === "object" ? v.id : v;
    if ("_eq" in cond) return scalar === cond._eq;
    if ("_neq" in cond) return scalar !== cond._neq;
    if ("_in" in cond) return cond._in.includes(scalar);
    return false;
  });
}

const charge = (over: Record<string, any>) => ({
  organization: LENOX,
  member: OWEN,
  status: "active",
  request_type: "monthly_dues",
  source_id: null,
  amount: "250.00",
  ...over,
});
/** An allocation row, its transaction expanded as the batch read returns it. */
const alloc = (t: Record<string, any>, over: Record<string, any>) => ({
  organization: t.organization,
  member: typeof t.member === "object" ? t.member.id : t.member,
  kind: "payment",
  transaction: t,
  ...over,
});
const tx = (over: Record<string, any>) => ({
  organization: LENOX,
  member: OWEN,
  status: "succeeded",
  amount: "250.00",
  date_created: "2026-11-03T10:00:00Z",
  stripe_payment_intent_id: `pi_${over.id}`,
  payment_request: null,
  metadata: null,
  ...over,
});

beforeEach(() => {
  session = { user: { id: "u-owen" } };
  memberOf = [LENOX];
  batches = [];
  const auto = tx({ id: "t-auto", amount: "500.00", payment_request: "c-sep", metadata: { charge_ids: "c-sep,c-oct", autopay: "true" }, stripe_payment_method: "card", last4: "4242" });
  const failed = tx({ id: "t-failed", status: "failed", payment_request: "c-oct" });
  const sofias = tx({ id: "t-sofia", member: SOFIA, payment_request: "c-oct", metadata: { charge_ids: "c-oct" } });
  TABLES = {
    // No QuickBooks link: the lead lock is off (core/server/utils/quickbooks.ts).
    quickbooks_links: [],
    hoa_member_units: [],
    finance_funds: [
      { id: "f-op", organization: LENOX, kind: "operating", name: "Operating" },
      { id: "f-res", organization: LENOX, kind: "reserve", name: "Roof Reserve" },
      { id: "f-other", organization: OTHER, kind: "operating", name: "Their Operating" },
    ],
    payment_allocations: [
      alloc(auto, { payment_request: "c-sep", fund: "f-op", amount: "250.00" }),
      alloc(auto, { payment_request: "c-oct", fund: "f-res", amount: "250.00" }),
      alloc(failed, { payment_request: "c-oct", fund: "f-op", amount: "250.00" }),
      alloc(sofias, { payment_request: "c-oct", fund: "f-op", amount: "250.00" }),
    ],
    payment_requests: [
      charge({ id: "c-nov", title: "Monthly dues — November 2026", status: "overdue" }),
      charge({ id: "fee-nov", title: "Late fee — due November 1", request_type: "late_fee", source_id: "c-nov", amount: "25.00" }),
      charge({ id: "c-oct", title: "Monthly dues — October 2026", status: "paid", amount_paid: "250.00", fund: { id: "f-res", name: "Roof Reserve" } }),
      charge({ id: "c-sep", title: "Monthly dues — September 2026", status: "paid", amount_paid: "250.00" }),
      charge({ id: "c-sofia", member: SOFIA }),
      charge({ id: "c-elsewhere", organization: OTHER, member: OWEN_ELSEWHERE }),
      charge({ id: "c-draft", status: "draft" }),
    ],
    payment_transactions: [
      // Autopay paid September and October in one payment, linked to September only.
      tx({ id: "t-auto", amount: "500.00", payment_request: "c-sep", metadata: { charge_ids: "c-sep,c-oct", autopay: "true" }, stripe_payment_method: "card", last4: "4242" }),
      tx({ id: "t-failed", status: "failed", payment_request: "c-oct" }),
      tx({ id: "t-sofia", member: SOFIA, payment_request: "c-oct", metadata: { charge_ids: "c-oct" } }),
    ],
    money_approvals: [
      { organization: LENOX, charge: "c-nov", kind: "waive", state: "pending", amount: null, decided_at: null, reason: "Hardship", requested_by: "u-admin" },
      { organization: LENOX, charge: "c-nov", kind: "waive", state: "superseded", amount: "100.00", decided_at: "2026-11-20" },
      { organization: LENOX, charge: "fee-nov", kind: "waive", state: "approved", amount: "10.00", decided_at: "2026-11-21" },
      { organization: LENOX, charge: "c-sofia", kind: "waive", state: "approved", amount: null, decided_at: "2026-11-21" },
      { organization: LENOX, charge: "c-nov", kind: "spend", state: "approved" },
    ],
  };

  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("getQuery", (e: any) => e?.__query ?? {});
  vi.stubGlobal("getRouterParam", (e: any, k: string) => e?.__params?.[k]);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("requireAuthenticatedUser", async () => {
    if (!session) throw Object.assign(new Error("Authentication required"), { statusCode: 401 });
    return { userId: session.user.id };
  });
  vi.stubGlobal("requireMembership", async (_e: any, orgId: string) => {
    if (!memberOf.includes(orgId)) throw Object.assign(new Error("You must be a member of this organization"), { statusCode: 403 });
    return { isMember: true, memberId: orgId === LENOX ? OWEN.id : OWEN_ELSEWHERE.id };
  });
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    batches.push(specs);
    return Object.fromEntries(
      Object.entries(specs).map(([k, s]) => [k, TABLES[s.collection].filter((r) => match(r, s.filter)).map((r) => ({ ...r }))])
    );
  });
});

const call = async (id: string, orgId: string | undefined = LENOX) => {
  const { default: handler } = await import("#core/server/api/org/money/my-charges/[id].get");
  return (handler as any)({ __query: orgId ? { orgId } : {}, __params: { id } });
};

describe("a resident's own charge", () => {
  it("returns the charge, its late fee, and the open waiver as a resident may see it", async () => {
    const out = await call("c-nov");
    expect(out.charge.id).toBe("c-nov");
    expect(out.lateFees.map((f: any) => f.id)).toEqual(["fee-nov"]);
    expect(out.payments).toEqual([]);
    // Pending and approved waivers on the charge and its fee; superseded and non-charge kinds dropped.
    expect(out.approvals).toEqual([
      { charge: "c-nov", kind: "waive", state: "pending", amount: null, decided_at: null },
      { charge: "fee-nov", kind: "waive", state: "approved", amount: 10, decided_at: "2026-11-21" },
    ]);
    // Nothing of who asked or why.
    expect(JSON.stringify(out.approvals)).not.toMatch(/Hardship|u-admin|requested_by|reason/);
  });

  it("finds a payment that covers several charges by any of them, from its allocations", async () => {
    const oct = await call("c-oct");
    expect(oct.payments.map((p: any) => p.id)).toEqual(["t-auto"]);
    expect(oct.payments[0]).toMatchObject({ covers: 2, applied: 250, last4: "4242" });
    expect(oct.payments[0]).not.toHaveProperty("metadata");
    const sep = await call("c-sep");
    expect(sep.payments.map((p: any) => p.id)).toEqual(["t-auto"]);
  });

  it("a charge with the member's bank payment still clearing reads On its way (spec-payments-exact §3)", async () => {
    expect((await call("c-nov")).charge.on_its_way).toBe(false);
    TABLES.payment_transactions!.push(tx({ id: "t-bank", status: "pending", payment_request: null, metadata: { charge_ids: "c-nov" } }));
    expect((await call("c-nov")).charge.on_its_way).toBe(true);
  });

  it("names the fund of the charge and of each late fee; none set reads as Operating", async () => {
    expect((await call("c-oct")).charge.fundName).toBe("Roof Reserve");
    const nov = await call("c-nov");
    expect(nov.charge.fundName).toBe("Operating");
    expect(nov.lateFees[0].fundName).toBe("Operating");
  });

  it("reads only the charge member's own allocations, in this community", async () => {
    await call("c-oct");
    const { allocations, operating } = batches[1];
    expect(allocations.collection).toBe("payment_allocations");
    expect(allocations.filter).toEqual({ organization: { _eq: LENOX }, member: { _eq: OWEN.id } });
    expect(operating.filter).toEqual({ organization: { _eq: LENOX }, kind: { _eq: "operating" } });
  });

  it("asks for an offline payment's method, reference and day received only once the instance has them", async () => {
    const txFields = () => (batches.at(-1)!.allocations.fields as string[]).filter((f) => /method$|reference$|received_on$/.test(f));
    vi.stubEnv("RECEIVABLES_FIELDS", "0");
    await call("c-oct");
    expect(txFields()).toEqual(["transaction.stripe_payment_method"]);
    vi.stubEnv("RECEIVABLES_FIELDS", "1");
    await call("c-oct");
    expect(txFields()).toEqual(["transaction.stripe_payment_method", "transaction.method", "transaction.reference", "transaction.received_on"]);
    vi.unstubAllEnvs();
  });
});

describe("a charge managed for a unit's owner", () => {
  const OLGA = { id: "m-olga", user: "u-olga", organization: LENOX, first_name: "Olga", last_name: "Ames", member_type: "owner", units: [{ unit_id: "u-201" }, { unit_id: "u-305" }] };
  const rep = { unit_id: { id: "u-201", unit_number: "201" }, member_type: "representative", can_manage_billing: true, end_date: null, member_id: { ...OWEN, organization: LENOX } };
  beforeEach(() => {
    TABLES.hoa_member_units = [
      rep,
      { unit_id: { id: "u-201", unit_number: "201" }, member_type: "owner", is_primary_unit: true, end_date: null, member_id: OLGA },
      { unit_id: { id: "u-305", unit_number: "305" }, member_type: "owner", end_date: null, member_id: OLGA },
    ];
    const u = (n: string) => ({ id: `u-${n}`, unit_number: n });
    TABLES.payment_requests!.push(
      charge({ id: "c-201", member: OLGA, unit: u("201"), amount: "100.00", status: "paid", amount_paid: "100.00" }),
      charge({ id: "c-305", member: OLGA, unit: u("305") })
    );
    const paid = tx({ id: "t-rep", member: OLGA.id, amount: "100.00", metadata: { paid_by_member_id: OWEN.id, paid_by_name: "Owen Park" } });
    TABLES.payment_allocations!.push(alloc(paid, { payment_request: "c-201", amount: "100.00" }));
  });

  it("opens, says whose it is and who paid, and names none of the owner's other homes", async () => {
    const out = await call("c-201");
    expect(out.for_owner).toEqual({ name: "Olga Ames", unit: "201" });
    expect(out.payments[0]).toMatchObject({ id: "t-rep", paid_by: "Owen Park" });
    expect(JSON.stringify(out)).not.toMatch(/305|u-olga|paid_by_member_id/);
  });

  it("is a 404 for the owner's other unit, and for this one with billing off", async () => {
    await expect(call("c-305")).rejects.toMatchObject({ statusCode: 404 });
    TABLES.hoa_member_units![0] = { ...rep, can_manage_billing: null };
    await expect(call("c-201")).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("refused", () => {
  it("while QuickBooks leads the charge is not payable online and the credit is the mirror's only (spec-quickbooks Decided 12)", async () => {
    expect(await call("c-nov")).toMatchObject({ charge: { payable: true }, quickbooks_leads: false });
    TABLES.quickbooks_links = [{ id: "link-1", organization: LENOX, mode: "quickbooks_leads", status: "live" }];
    TABLES.payment_allocations.push(
      { organization: LENOX, member: OWEN.id, payment_request: null, kind: "credit", amount: "30.00", refund_ref: null, transaction: null },
      { organization: LENOX, member: OWEN.id, payment_request: null, kind: "credit", amount: "45.00", refund_ref: "qbo:realm:Payment:9:v1", transaction: null }
    );
    const out = await call("c-nov");
    expect(out).toMatchObject({ charge: { id: "c-nov", payable: false }, credit: 45, quickbooks_leads: true });
  });

  it("someone else's charge in the same community is a 404, and nothing past the charge is read", async () => {
    await expect(call("c-sofia")).rejects.toMatchObject({ statusCode: 404 });
    // Past the charge, only whether the caller manages anyone's billing.
    expect(batches.map((b) => Object.keys(b))).toEqual([["charges"], ["links"]]);
  });

  it("a charge in another community is a 403 when the caller is not a member there", async () => {
    await expect(call("c-elsewhere", OTHER)).rejects.toMatchObject({ statusCode: 403 });
    expect(batches).toHaveLength(0);
  });

  it("a charge in another community, asked for under this one, is a 404", async () => {
    memberOf = [LENOX, OTHER];
    await expect(call("c-elsewhere", LENOX)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("a draft is not a charge yet", async () => {
    await expect(call("c-draft")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("needs a session and an orgId", async () => {
    await expect(call("c-nov", "")).rejects.toMatchObject({ statusCode: 400 });
    session = null;
    await expect(call("c-nov")).rejects.toMatchObject({ statusCode: 401 });
  });
});
