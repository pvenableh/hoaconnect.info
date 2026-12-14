/**
 * GET /api/org/money/my-charges: a resident's own charges with the name of the
 * fund each lands in (none set reads as Operating) and the credit they hold
 * (docs/spec-funds.md §6). Nobody else's charge, no draft, nothing from
 * another community.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const LENOX = "org-lenox";
const OWEN = { id: "m-owen", user: "u-owen" };
const SOFIA = { id: "m-sofia", user: "u-sofia" };

let TABLES: Record<string, any[]>;
let memberOf: string[];

function match(row: any, filter: any): boolean {
  if (!filter) return true;
  return Object.entries(filter).every(([k, cond]: [string, any]) => {
    if (k === "_and") return cond.every((f: any) => match(row, f));
    const v = row[k];
    if (cond && typeof cond === "object" && !["_eq", "_neq", "_in", "_null"].some((op) => op in cond)) {
      return Array.isArray(v) ? v.some((x) => match(x, cond)) : v && typeof v === "object" ? match(v, cond) : false;
    }
    const scalar = v && typeof v === "object" ? v.id : v;
    if ("_eq" in cond) return scalar === cond._eq;
    if ("_neq" in cond) return scalar !== cond._neq;
    if ("_in" in cond) return cond._in.includes(scalar);
    if ("_null" in cond) return (scalar == null) === cond._null;
    return false;
  });
}

const charge = (over: Record<string, any>) => ({ organization: LENOX, member: OWEN, status: "active", request_type: "monthly_dues", amount: "250.00", ...over });

beforeEach(() => {
  memberOf = [LENOX];
  TABLES = {
    // No QuickBooks link: the lead lock is off (core/server/utils/quickbooks.ts).
    quickbooks_links: [],
    hoa_member_units: [],
    finance_funds: [{ id: "f-op", organization: LENOX, kind: "operating", name: "Operating" }],
    hoa_organizations: [{ id: LENOX, allocation_order: "due_date_then_type" }],
    payment_transactions: [],
    payment_methods: [],
    payment_plans: [],
    payment_requests: [
      charge({ id: "c-dues" }),
      charge({ id: "c-roof", request_type: "assessment", fund: { id: "f-roof", name: "Roof Assessment" } }),
      charge({ id: "c-draft", status: "draft" }),
      charge({ id: "c-sofia", member: SOFIA }),
      charge({ id: "c-elsewhere", organization: "org-other" }),
    ],
    payment_allocations: [
      { organization: LENOX, member: "m-owen", payment_request: null, kind: "credit", amount: "40.00" },
      { organization: LENOX, member: "m-owen", payment_request: null, kind: "credit_applied", amount: "-15.00" },
      { organization: LENOX, member: "m-owen", payment_request: "c-dues", kind: "payment", amount: "250.00" },
      { organization: LENOX, member: "m-sofia", payment_request: null, kind: "credit", amount: "900.00" },
    ],
  };
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("requireAnyModule", async () => undefined);
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("getQuery", (e: any) => e?.__query ?? {});
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message), o));
  vi.stubGlobal("requireAuthenticatedUser", async () => ({ userId: "u-owen" }));
  vi.stubGlobal("requireMembership", async (_e: any, orgId: string) => {
    if (!memberOf.includes(orgId)) throw Object.assign(new Error("You must be a member of this organization"), { statusCode: 403 });
    return { isMember: true, memberId: OWEN.id };
  });
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) =>
    Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, TABLES[s.collection].filter((r) => match(r, s.filter)).map((r) => ({ ...r }))]))
  );
});

const call = async (orgId: string | null = LENOX) => {
  const { default: handler } = await import("#core/server/api/org/money/my-charges/index.get");
  return (handler as any)({ __query: orgId ? { orgId } : {} });
};

describe("a resident's own charges", () => {
  it("returns only the caller's, none of another household's, drafts or other communities'", async () => {
    const out = await call();
    expect(out.charges.map((c: any) => c.id).sort()).toEqual(["c-dues", "c-roof"]);
  });

  it("says whether the community is the demo, which takes no payments, from the read it already makes", async () => {
    expect((await call()).demo).toBe(false);
    TABLES.hoa_organizations = [{ id: LENOX, allocation_order: "due_date_then_type", is_demo: true }];
    expect((await call()).demo).toBe(true);
  });

  it("names each charge's fund; none set reads as Operating", async () => {
    const out = await call();
    const by = Object.fromEntries(out.charges.map((c: any) => [c.id, c]));
    expect(by["c-dues"]).toMatchObject({ fundName: "Operating", fund: "f-op" });
    expect(by["c-roof"]).toMatchObject({ fundName: "Roof Assessment", fund: "f-roof" });
  });

  it("says which part of an old balance a brought-forward charge is, and keeps the metadata", async () => {
    TABLES.payment_requests[0] = charge({ id: "c-dues", request_type: "balance_forward", metadata: { part: "fees", year: 2025 } });
    const by = Object.fromEntries((await call()).charges.map((c: any) => [c.id, c]));
    expect(by["c-dues"].balance_part).toBe("fees");
    expect(by["c-dues"]).not.toHaveProperty("metadata");
    expect(by["c-roof"]).not.toHaveProperty("balance_part");
  });

  it("returns the credit they hold, from their own allocations only", async () => {
    expect((await call()).credit).toBe(25);
  });

  it("says how much of each open charge the held credit will pay, oldest due first, so Pay can net it", async () => {
    TABLES.payment_requests[0]!.due_date = "2026-12-01";
    TABLES.payment_requests[1]!.due_date = "2026-11-01";
    TABLES.payment_requests[1]!.amount = "10.00";
    const by = Object.fromEntries((await call()).charges.map((c: any) => [c.id, c.credit_covers]));
    expect(by).toEqual({ "c-roof": 10, "c-dues": 15 });
  });

  it("a charge with the caller's bank payment still clearing reads On its way; nobody else's pending payment counts", async () => {
    TABLES.payment_transactions = [
      { organization: LENOX, member: OWEN, status: "pending", payment_request: null, metadata: { charge_ids: "c-roof" } },
      { organization: LENOX, member: OWEN, status: "failed", payment_request: "c-dues", metadata: {} },
      { organization: LENOX, member: SOFIA, status: "pending", payment_request: "c-dues", metadata: {} },
    ];
    const by = Object.fromEntries((await call()).charges.map((c: any) => [c.id, c.on_its_way]));
    expect(by).toEqual({ "c-dues": false, "c-roof": true });
  });

  it("no credit covers nothing", async () => {
    TABLES.payment_allocations = TABLES.payment_allocations.filter((a) => a.payment_request);
    expect((await call()).charges.every((c: any) => c.credit_covers === 0)).toBe(true);
  });

  it("without a QuickBooks link every charge is payable and counted, mirrored ones never payable", async () => {
    TABLES.payment_requests.push(charge({ id: "c-qbo", source: "quickbooks" }));
    const out = await call();
    const by = Object.fromEntries(out.charges.map((c: any) => [c.id, [c.payable, c.counted]]));
    expect(by).toEqual({ "c-dues": [true, true], "c-roof": [true, true], "c-qbo": [false, true] });
    expect(out.quickbooks_leads).toBe(false);
  });

  // docs/spec-quickbooks.md Decided 12: one source of truth while QuickBooks leads.
  it("while QuickBooks leads: nothing is payable, only the mirror counts, and the credit is the mirror's, promised to no charge", async () => {
    TABLES.quickbooks_links = [{ id: "link-1", organization: LENOX, mode: "quickbooks_leads", status: "live" }];
    TABLES.payment_requests.push(charge({ id: "c-qbo", source: "quickbooks", amount: "215.00" }));
    // An unapplied QuickBooks payment (the mirror's rows carry refund_ref qbo:…), beside the app credit held from before.
    TABLES.payment_allocations.push({ organization: LENOX, member: "m-owen", payment_request: null, kind: "credit", amount: "60.00", refund_ref: "qbo:realm:Payment:9:v1" });
    const out = await call();
    const by = Object.fromEntries(out.charges.map((c: any) => [c.id, [c.payable, c.counted, c.credit_covers]]));
    expect(by).toEqual({ "c-dues": [false, false, 0], "c-roof": [false, false, 0], "c-qbo": [false, true, 0] });
    expect(out).toMatchObject({ credit: 60, quickbooks_leads: true });

    // Frozen (disconnected): the app's own rows count again, app credit included.
    TABLES.quickbooks_links[0]!.status = "frozen";
    const after = await call();
    expect(after).toMatchObject({ credit: 85, quickbooks_leads: false });
    expect(after.charges.find((c: any) => c.id === "c-dues")).toMatchObject({ payable: true, counted: true });
  });

  // docs/spec-payments-owner.md §2.2: what the owner's bills need, in the same batch.
  it("places each charge on its unit (none = the home unit), lists the units, the order and autopay", async () => {
    TABLES.hoa_member_units = [
      { member_id: OWEN, unit_id: { id: "u-12", unit_number: "12" }, is_primary_unit: false, end_date: null },
      { member_id: OWEN, unit_id: { id: "u-4b", unit_number: "4B" }, is_primary_unit: true, end_date: null },
      { member_id: OWEN, unit_id: { id: "u-old", unit_number: "9" }, is_primary_unit: false, end_date: "2020-01-01" },
    ];
    TABLES.payment_requests[1]!.unit = { id: "u-12", unit_number: "12" };
    const batches: string[][] = [];
    const read = (globalThis as any).readItemsBatch;
    vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
      batches.push(Object.keys(specs));
      return read(specs);
    });
    let out = await call();
    expect(out.units).toEqual([
      { id: "u-4b", label: "Unit 4B", home: true },
      { id: "u-12", label: "Unit 12", home: false },
    ]);
    const by = Object.fromEntries(out.charges.map((c: any) => [c.id, c.unit]));
    expect(by).toEqual({ "c-dues": { id: "u-4b", label: "Unit 4B" }, "c-roof": { id: "u-12", label: "Unit 12" } });
    expect(out).toMatchObject({ apply_order: "due_date_then_type", autopay: { on: false } });
    expect(batches).toHaveLength(1);

    TABLES.payment_methods = [{ id: "pm", organization: LENOX, member: "m-owen", is_autopay: true, status: "active" }];
    out = await call();
    expect(out.autopay).toEqual({ on: true });
  });

  describe("managing a unit's billing for its owner", () => {
    const OLGA = { id: "m-olga", user: "u-olga", organization: LENOX, first_name: "Olga", last_name: "Ames", member_type: "owner" };
    const TESS = { id: "m-tess", user: "u-tess", organization: LENOX, first_name: "Tess", last_name: "Roe", member_type: "tenant" };
    const unit = (n: string) => ({ id: `u-${n}`, unit_number: n });
    /** The caller, Owen, represents unit 201; Olga owns 201 (home) and 305; Tess rents 201. */
    const links = (over: Record<string, any> = {}) => {
      const olgas = [{ unit_id: "u-201" }, { unit_id: "u-305" }];
      return [
        { unit_id: unit("201"), member_type: "representative", can_manage_billing: true, end_date: null, member_id: { ...OWEN, organization: LENOX, units: [{ unit_id: "u-201" }] }, ...over },
        // The link says nothing: her own row says owner.
        { unit_id: unit("201"), member_type: null, is_primary_unit: true, end_date: null, member_id: { ...OLGA, units: olgas } },
        { unit_id: unit("305"), member_type: "owner", is_primary_unit: false, end_date: null, member_id: { ...OLGA, units: olgas } },
        { unit_id: unit("201"), member_type: "tenant", is_primary_unit: true, end_date: null, member_id: { ...TESS, units: [{ unit_id: "u-201" }] } },
      ];
    };
    beforeEach(() => {
      TABLES.hoa_member_units = links();
      TABLES.payment_requests.push(
        charge({ id: "c-201", member: OLGA, unit: "u-201", due_date: "2026-12-01" }),
        charge({ id: "c-home", member: OLGA, unit: null, amount: "100.00", due_date: "2026-11-01" }),
        charge({ id: "c-305", member: OLGA, unit: "u-305", due_date: "2026-10-01", amount: "30.00" }),
        charge({ id: "c-201-draft", member: OLGA, unit: "u-201", status: "draft" }),
        charge({ id: "c-tess", member: TESS, unit: "u-201" }),
        charge({ id: "c-olga-elsewhere", member: OLGA, unit: "u-201", organization: "org-other" })
      );
      TABLES.payment_allocations.push({ organization: LENOX, member: "m-olga", payment_request: null, kind: "credit", amount: "70.00" });
    });
    const managed = (out: any) => out.charges.filter((c: any) => c.for_owner).map((c: any) => c.id).sort();

    it("adds the owner's charges for that unit, and never their other unit's, the tenant's, or a draft", async () => {
      const out = await call();
      expect(managed(out)).toEqual(["c-201", "c-home"]);
      expect(out.charges.map((c: any) => c.id)).toHaveLength(4);
      expect(out.charges.find((c: any) => c.id === "c-201").for_owner).toEqual({ name: "Olga Ames", unit: "201", memberId: "m-olga" });
      expect(out.charges.find((c: any) => c.id === "c-home").unit).toEqual({ id: "u-201", label: "Unit 201" });
    });

    it("nets the owner's credit as it will be applied (305 first), and returns only the caller's own credit", async () => {
      const out = await call();
      const by = Object.fromEntries(out.charges.map((c: any) => [c.id, c.credit_covers]));
      expect([by["c-home"], by["c-201"]]).toEqual([40, 0]);
      expect(out.credit).toBe(25);
    });

    it("shows none of it with billing off, or once the representation has ended", async () => {
      TABLES.hoa_member_units = links({ can_manage_billing: false });
      expect(managed(await call())).toEqual([]);
      TABLES.hoa_member_units = links({ end_date: "2020-01-01" });
      expect(managed(await call())).toEqual([]);
    });

    it("shows none of it once the owner's own link has ended", async () => {
      TABLES.hoa_member_units[1]!.end_date = "2020-01-01";
      expect(managed(await call())).toEqual([]);
    });
  });

  it("is gone when the community has payments off", async () => {
    vi.stubGlobal("requireModule", async (_e: unknown, _o: string, key: string) => {
      expect(key).toBe("payments");
      throw Object.assign(new Error("Not found"), { statusCode: 404 });
    });
    await expect(call()).rejects.toMatchObject({ statusCode: 404 });
  });

  it("is 403 for a non-member and 400 without a community", async () => {
    memberOf = [];
    await expect(call()).rejects.toMatchObject({ statusCode: 403 });
    await expect(call(null)).rejects.toMatchObject({ statusCode: 400 });
  });
});
