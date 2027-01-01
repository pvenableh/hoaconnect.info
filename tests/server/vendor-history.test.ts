/**
 * A vendor's people, papers and payments (core/server/utils/vendor-history.ts)
 * against the in-memory Directus. Made-up data.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest, liveFieldsOf: (c: string, f: readonly string[]) => (state.notReady && c.startsWith("vendor_") ? [] : [...f]) };
});
const stored = vi.fn(async (..._a: any[]) => ({ id: "file-new", filename: "q.pdf", type: "application/pdf" }));
vi.mock("#core/server/utils/private-uploads", () => ({ storeRecordUpload: stored }));
const streamed = vi.fn(async (..._a: any[]) => "streamed");
vi.mock("#core/server/utils/asset-stream", () => ({ streamDirectusFile: streamed }));

const V = { lift: uuid(8001), bid: uuid(8002), theirs: uuid(8003) };
const R = { lift: uuid(8101), bid: uuid(8102), theirs: uuid(8103) };
const db = (): Db => ({
  ...seed(),
  hoa_vendors: [
    { id: V.lift, organization: ORG, company: "Lift Co", name: "Sam", status: "active" },
    { id: V.bid, organization: ORG, company: "Bid Co", status: "reference" },
    { id: V.theirs, organization: OTHER, company: "Theirs", status: "active" },
  ],
  hoa_projects_vendors: [], hoa_projects: [], payment_expenses: [],
  vendor_contacts: [{ id: "c1", organization: ORG, vendor: V.bid, name: "Jo Lee" }],
  vendor_records: [
    { id: R.lift, organization: ORG, vendor: V.lift, kind: "contract", title: "Maintenance", outcome: "accepted", amount: "150.00", amount_per: "month" },
    { id: R.bid, organization: ORG, vendor: V.bid, kind: "proposal", title: "Cameras", outcome: "declined", amount: "900" },
    { id: R.theirs, organization: OTHER, vendor: V.theirs, kind: "contract", title: "Theirs", outcome: "accepted" },
  ],
  vendor_record_payments: [],
  bank_transactions: [
    { id: "b1", organization: ORG, date: "2024-01-18", amount: "-450.00", name: "CHECK 1", removed_at: null },
    { id: "b2", organization: ORG, date: "2024-04-01", amount: "-450.00", name: "CHECK 2", removed_at: null },
    { id: "b3", organization: ORG, date: "2024-05-01", amount: "-80.00", name: "POWER", removed_at: null },
  ],
  bank_row_lines: [
    { id: "l1", organization: ORG, row: "b1", vendor: V.lift, amount: "-450.00", confirmed_by: "u" },
    { id: "l2", organization: ORG, row: "b2", vendor: V.lift, amount: "-400.00", confirmed_by: "u" },
    { id: "l3", organization: ORG, row: "b3", vendor: V.lift, amount: "-80.00", confirmed_by: null },
  ],
  transaction_file_rows: [{ id: "t1", organization: ORG, row: "b1", document: { id: "d1", kind: "invoice" } }],
});

const state: { who: Who; db: Db; notReady: boolean } = { who: PERSONAS.admin, db: db(), notReady: false };
let api: typeof import("#core/server/utils/vendor-history");

beforeAll(async () => {
  stubGlobals(state);
  await stubMoney(state);
  vi.stubGlobal("requireAdminAccess", async () => {
    if (!state.who.admin) throw Object.assign(new Error("no"), { statusCode: 403 });
    return { userId: state.who.userId };
  });
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("addOrgStorageUsage", async () => undefined);
  api = await import("#core/server/utils/vendor-history");
});
beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  state.notReady = false;
  stored.mockClear();
  streamed.mockClear();
});
const e = () => ev({});

describe("a vendor's page", () => {
  it("shows its confirmed payments with their invoices, by its own part of a split row", async () => {
    const p = await api.vendorProfile(e(), ORG, V.lift);
    expect(p.standing).toBe("hired");
    expect(p.payments.map((x) => [x.id, x.amount, x.files.length])).toEqual([["row:b2", 400, 0], ["row:b1", 450, 1]]);
    expect(p.totals).toEqual({ paid: 850, received: 0 });
    expect(p.records[0]).toMatchObject({ amount: 150, amountPer: "month", outcome: "accepted" });
  });
  it("opens for one never hired, and not for another community's", async () => {
    const p = await api.vendorProfile(e(), ORG, V.bid);
    expect(p).toMatchObject({ standing: "quoted", payments: [], people: [{ name: "Jo Lee" }] });
    await expect(api.vendorProfile(e(), ORG, V.theirs)).rejects.toMatchObject({ statusCode: 404 });
  });
  it("is the board's: an owner gets nothing, a board seat reads and cannot write", async () => {
    state.who = PERSONAS.owner;
    await expect(api.vendorProfile(e(), ORG, V.bid)).rejects.toMatchObject({ statusCode: 403 });
    await expect(api.streamRecordFile(e(), ORG, V.bid, R.bid)).rejects.toMatchObject({ statusCode: 403 });
    state.who = { ...PERSONAS.board, office: "treasurer" } as Who;
    expect((await api.vendorProfile(e(), ORG, V.bid)).canEdit).toBe(false);
    await expect(api.saveContact(e(), ORG, V.bid, { name: "X" })).rejects.toMatchObject({ statusCode: 403 });
  });
  it("still opens before the schema is there, and refuses a write", async () => {
    state.notReady = true;
    expect(await api.vendorProfile(e(), ORG, V.lift)).toMatchObject({ ready: false, canEdit: false, records: [] });
    await expect(api.saveContact(e(), ORG, V.lift, { name: "X" })).rejects.toMatchObject({ statusCode: 409 });
  });
});

it("says where each vendor stands", async () => {
  const { vendors } = await api.vendorStandings(e(), ORG);
  expect(vendors[V.bid]).toEqual({ standing: "quoted", people: ["Jo Lee"], records: 1 });
  expect(vendors[V.lift]!.standing).toBe("hired");
  expect(vendors[V.theirs]).toBeUndefined();
});

describe("writing", () => {
  it("adds a person, and refuses a blank name or a bad email", async () => {
    await api.saveContact(e(), ORG, V.lift, { name: " Pat  Diaz ", phone: "305" });
    expect(state.db.vendor_contacts!.at(-1)).toMatchObject({ organization: ORG, vendor: V.lift, name: "Pat Diaz", phone: "305" });
    await expect(api.saveContact(e(), ORG, V.lift, { name: " " })).rejects.toMatchObject({ statusCode: 400 });
    await expect(api.saveContact(e(), ORG, V.lift, { name: "P", email: "no" })).rejects.toMatchObject({ statusCode: 400 });
  });
  it("saves a proposal with its file; going ahead makes the vendor hired", async () => {
    const part = { name: "file", filename: "q.pdf", data: Buffer.from("%PDF-x") };
    const { id } = await api.saveRecord(e(), ORG, V.bid, { kind: "proposal", title: "Gate", amount: "$1,200.50", outcome: "accepted" }, part);
    expect(stored.mock.calls[0]![3]).toMatchObject({ record: "vendor" });
    expect(state.db.vendor_records!.find((r) => r.id === id)).toMatchObject({ vendor: V.bid, amount: 1200.5, outcome: "accepted", file: "file-new" });
    expect(state.db.hoa_vendors!.find((v) => v.id === V.bid)!.status).toBe("active");
  });
  it("refuses a record of another vendor, a backwards term and another community's project", async () => {
    await expect(api.saveRecord(e(), ORG, V.bid, { recordId: R.lift, kind: "proposal", title: "X" }, undefined)).rejects.toMatchObject({ statusCode: 404 });
    await expect(api.saveRecord(e(), ORG, V.bid, { kind: "contract", title: "X", startsOn: "2024-02-01", endsOn: "2024-01-01" }, undefined)).rejects.toMatchObject({ statusCode: 400 });
    await expect(api.saveRecord(e(), ORG, V.bid, { kind: "contract", title: "X", projectId: "nope" }, undefined)).rejects.toMatchObject({ statusCode: 400 });
  });
  it("connects this vendor's payments only, and sets the list each time", async () => {
    await api.setRecordPayments(e(), ORG, V.lift, R.lift, ["row:b1", "row:b2"]);
    expect(state.db.vendor_record_payments!.map((l) => [l.row, l.row_text])).toEqual([["b1", "2024-01-18 · CHECK 1 · -450.00"], ["b2", "2024-04-01 · CHECK 2 · -400.00"]]);
    await expect(api.setRecordPayments(e(), ORG, V.lift, R.lift, ["row:b3"])).rejects.toMatchObject({ statusCode: 404 });
    await expect(api.setRecordPayments(e(), ORG, V.bid, R.bid, ["row:b1"])).rejects.toMatchObject({ statusCode: 404 });
    await api.setRecordPayments(e(), ORG, V.lift, R.lift, ["row:b2"]);
    expect((await api.vendorProfile(e(), ORG, V.lift)).records[0]!.payments).toEqual(["row:b2"]);
    expect(state.db.bank_row_lines).toEqual(db().bank_row_lines);
  });
});
