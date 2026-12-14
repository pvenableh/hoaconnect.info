/**
 * Import homes and owners, the routes (docs/spec-payments-onboarding.md §2.6,
 * §2.7, package 5.1): what is written, that nothing is invited or mailed, a
 * retry after a partial failure, and Undo.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ID, ORG, PERSONAS, seed, stubGlobals, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { day, PAYHOA_HEADERS, payhoaFiveHomes, xlsx } from "../fixtures/home-import/xlsx";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

/** Every way the app mails or invites somebody. None may be called. */
const mail = vi.hoisted(() => ({ calls: [] as string[] }));
const spy = vi.hoisted(() => (name: string) => async () => void mail.calls.push(name));
vi.mock("#core/server/utils/sendgrid", () => ({ sendEmail: spy("sendEmail"), sendBulkEmail: spy("sendBulkEmail"), sendOrganizationEmail: spy("sendOrganizationEmail") }));
vi.mock("#core/server/utils/invitations", () => ({ issueInvitation: spy("issueInvitation"), issueInvitations: spy("issueInvitations") }));
vi.mock("#core/server/utils/transactional-email", () => ({ sendBrandedTransactionalEmail: spy("sendBrandedTransactionalEmail") }));
vi.mock("#core/server/utils/invitation-email", () => ({ sendHoaInvitationEmail: spy("sendHoaInvitationEmail") }));
vi.mock("#core/server/utils/welcome-email", () => ({ sendWelcomeEmail: spy("sendWelcomeEmail") }));
vi.mock("#core/server/utils/notify", () => ({ notifyUsers: spy("notifyUsers") }));
vi.mock("#core/server/utils/email-send-enqueue", () => ({ enqueueDue: spy("enqueueDue"), enqueueScheduled: spy("enqueueScheduled") }));

type Fail = { failCreate?: string };
const state: { who: Who; db: Db; fail: Fail } = { who: PERSONAS.admin, db: {}, fail: {} };
let fake: ReturnType<typeof stubGlobals>;
let ledger: any[] = [];
const h: Record<string, (e: any) => Promise<any>> = {};

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) => (o.id === ORG ? { ...o, is_demo: false, books_start_date: "2027-01-01" } : o)),
    hoa_units: [],
    hoa_member_units: [],
    finance_funds: [{ id: "f-op", organization: ORG, kind: "operating", name: "Operating", status: "active" }],
    setup_imports: [],
    past_years: [],
    hoa_invitations: [],
    quickbooks_links: [],
  };
}

const parts = (form: Record<string, unknown>) =>
  Object.entries(form).map(([name, v]) =>
    name === "file"
      ? { name, filename: (v as Buffer)[0] === 0x50 ? "payhoa-units.xlsx" : "homes.csv", data: v as Buffer }
      : { name, data: Buffer.from(typeof v === "string" ? v : JSON.stringify(v)) });
const ev = (o: { form?: Record<string, unknown>; query?: any; body?: any; params?: any }) =>
  ({ __parts: o.form ? parts(o.form) : undefined, __query: o.query, __body: o.body, __params: o.params }) as any;

const csv = (text: string) => Buffer.from(text);
const preview = (file: Buffer) => h.preview!(ev({ form: { orgId: ORG, file } }));
/** Preview, then Import with the ticks the preview starts with. */
async function importFile(file: Buffer, over: Record<string, unknown> = {}) {
  const p = await preview(file);
  const apply = p.plan.homes.flatMap((x: any) => [...x.unit.changes, ...x.owners.flatMap((o: any) => o.changes)].filter((c: any) => c.apply).map((c: any) => c.id));
  return h.import!(ev({ form: { orgId: ORG, file, clientKey: crypto.randomUUID(), fingerprint: p.plan.fingerprint, apply, ...over } }));
}
const refused = (p: Promise<any>) => p.then((v) => ({ ok: v }), (e) => ({ status: e.statusCode, reason: e.data?.reason, message: e.message as string }));
const undo = (id: string) => h.undo!(ev({ params: { id }, body: { orgId: ORG } }));
const made = () => ({
  units: state.db.hoa_units!,
  members: state.db.hoa_members!.filter((m) => m.import_ref),
  links: state.db.hoa_member_units!,
});

beforeAll(async () => {
  fake = stubGlobals(state);
  vi.stubGlobal("readItemsBatch", (await import("#core/server/utils/directus-graphql")).readItemsBatchRest);
  vi.stubGlobal("readMultipartFormData", async (e: any) => e.__parts);
  vi.stubGlobal("requireAdminAccess", async () => {
    if (!state.who.admin) throw Object.assign(new Error("Admin access required"), { statusCode: 403 });
    return { isAdmin: true, userId: state.who.userId };
  });
  vi.stubGlobal("isDemoOrg", async (id: string) => !!state.db.hoa_organizations!.find((o) => o.id === id)?.is_demo);
  vi.stubGlobal("ensureOrgStorage", async () => ({ rootId: "root", map: { "records/imports": "folder-imports" } }));
  vi.stubGlobal("enforceStorageLimit", async () => undefined);
  vi.stubGlobal("addOrgStorageUsage", async () => undefined);
  vi.stubGlobal("recomputeMemberCount", async () => 0);
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { directusRoleMember: "role-member" } }));
  vi.stubGlobal("writeAuditEntry", async (e: any) => (ledger.push(e), "l1"));
  vi.stubGlobal("setResponseHeader", () => undefined);
  for (const name of ["issueInvitations", "sendEmail", "sendBrandedTransactionalEmail", "sendHoaInvitationEmail", "sendWelcomeEmail", "notifyUsers"]) {
    vi.stubGlobal(name, spy(name));
  }
  h.template = (await import("#core/server/api/org/setup/import/template.csv.get")).default;
  h.preview = (await import("#core/server/api/org/setup/import/preview.post")).default;
  h.import = (await import("#core/server/api/org/setup/import/index.post")).default;
  h.list = (await import("#core/server/api/org/setup/imports/index.get")).default;
  h.finish = (await import("#core/server/api/org/setup/imports/[id]/finish.post")).default;
  h.undo = (await import("#core/server/api/org/setup/imports/[id]/undo.post")).default;
});

beforeEach(() => {
  state.db = db();
  state.who = PERSONAS.admin;
  state.fail = {};
  ledger = [];
  mail.calls = [];
  fake.reset();
});

describe("importing PayHOA's template", () => {
  it("makes five homes, six owners with no login, and their links", async () => {
    const res = await importFile(payhoaFiveHomes());
    expect(res.counts).toMatchObject({ state: "done", homes: 5, owners: 6 });
    const { units, members, links } = made();
    expect(units.map((u) => u.unit_number)).toEqual(["101", "102", "103", "104", "105"]);
    expect(units[0]).toMatchObject({ organization: ORG, status: "active", account_number: "ACCT-101", user_created: ID.userAdmin });
    expect(members).toHaveLength(6);
    expect(members[0]).toMatchObject({ first_name: "Ana", last_name: "Ruiz", email: "ana@example.com", status: "active", user: null, member_type: "owner", role: "role-member", import_ref: `${res.id}:2:1`, user_created: ID.userAdmin });
    expect(links).toHaveLength(7);
    // The two-home owner is one member with two links.
    expect(links.filter((l) => l.member_id === members[0]!.id)).toHaveLength(2);
    expect(links.filter((l) => l.is_primary_unit)).toHaveLength(5);

    const record = state.db.setup_imports![0]!;
    expect(record).toMatchObject({ status: "imported", created_by: ID.userAdmin, file_name: "payhoa-units.xlsx", client_key: expect.stringContaining(`${ORG}:`) });
    expect(state.db.directus_files!.at(-1)).toMatchObject({ description: "record-import", folder: "folder-imports" });
    expect(ledger).toEqual([expect.objectContaining({ event_type: "homes_imported", visibility: "board", actor_user: ID.userAdmin, summary: "Ada Min imported 5 homes and 6 owners from payhoa-units.xlsx." })]);
  });

  it("invites no one and mails no one", async () => {
    await importFile(payhoaFiveHomes());
    expect(state.db.hoa_invitations).toEqual([]);
    expect(mail.calls).toEqual([]);
    expect(fake.calls.filter((c) => c.op.startsWith("create")).map((c) => c.collection).sort()).toEqual(["hoa_member_units", "hoa_members", "hoa_units", "setup_imports"]);
  });

  it("the same file again adds nothing", async () => {
    await importFile(payhoaFiveHomes());
    const again = await preview(payhoaFiveHomes());
    expect(again.plan.counts).toMatchObject({ homesNew: 0, homesSame: 5, homesChanged: 0, ownersNew: 0, ownersSame: 6 });
    expect(await refused(importFile(payhoaFiveHomes()))).toMatchObject({ status: 409, reason: "nothing_new" });
    expect(made().units).toHaveLength(5);
    expect(made().members).toHaveLength(6);
  });

  it("an edited file writes only the difference and keeps the old value", async () => {
    await importFile(csv("Unit,Owner,Owner 1 Email,Phone\n1,Ana Ruiz,ana@example.com,\n"));
    const res = await importFile(csv("Unit,Owner,Owner 1 Email,Phone\n1,Ana Ruiz,ana@example.com,3055550101\n2,Sam Ortiz,,\n"));
    expect(res.counts).toMatchObject({ homes: 1, owners: 1 });
    expect(made().members.map((m) => m.phone)).toEqual(["3055550101", null]);
    expect(state.db.setup_imports!.at(-1)!.changes).toEqual([expect.objectContaining({ collection: "hoa_members", field: "phone", from: null, to: "3055550101" })]);
  });

  it("a date column sets each new owner's start date; a later one goes through Owned Since", async () => {
    await importFile(xlsx([["Unit", "Owner"], ["1", "Ana Ruiz"]]));
    await importFile(xlsx([["Unit", "Owner", "Owned Since"], ["1", "Ana Ruiz", day("2019-04-01")], ["2", "Sam Ortiz", day("2020-05-02")]]));
    expect(made().links.map((l) => l.start_date)).toEqual(["2019-04-01", "2020-05-02"]);
    expect(ledger.map((e) => e.event_type)).toEqual(["homes_imported", "owner_start_set", "homes_imported"]);
  });

  it("a double submit is one import", async () => {
    const file = payhoaFiveHomes();
    const p = await preview(file);
    const form = { orgId: ORG, file, clientKey: crypto.randomUUID(), fingerprint: p.plan.fingerprint, apply: [] };
    const first = await h.import!(ev({ form }));
    expect(await h.import!(ev({ form }))).toMatchObject({ id: first.id, counts: { state: "done" } });
    expect(made().units).toHaveLength(5);
    expect(state.db.setup_imports).toHaveLength(1);
  });

  it("refuses a plan that changed since the preview, a non-admin and the demo community", async () => {
    const file = payhoaFiveHomes();
    const p = await preview(file);
    state.db.hoa_units!.push({ id: "u-new", organization: ORG, unit_number: "101", status: "active" });
    const send = () => h.import!(ev({ form: { orgId: ORG, file, clientKey: crypto.randomUUID(), fingerprint: p.plan.fingerprint, apply: [] } }));
    expect(await refused(send())).toMatchObject({ status: 409, reason: "plan_changed" });
    state.db.hoa_organizations!.find((o) => o.id === ORG)!.is_demo = true;
    expect(await refused(send())).toMatchObject({ status: 403, reason: "demo_read_only" });
    state.who = PERSONAS.owner;
    expect(await refused(preview(file))).toMatchObject({ status: 403 });
    expect(await refused(h.template!(ev({ query: { orgId: ORG } })))).toMatchObject({ status: 403 });
  });
});

describe("a retry after a partial failure", () => {
  it("between members and links makes nothing twice", async () => {
    const file = payhoaFiveHomes();
    const p = await preview(file);
    const form = { orgId: ORG, file, clientKey: crypto.randomUUID(), fingerprint: p.plan.fingerprint, apply: [] };
    state.fail = { failCreate: "hoa_member_units" };
    fake.reset();
    await expect(h.import!(ev({ form }))).rejects.toThrow("boom");
    expect(made().members).toHaveLength(6);
    expect(made().links).toHaveLength(0);
    expect((await h.list!(ev({ query: { orgId: ORG } }))).imports).toEqual([expect.objectContaining({ state: "unfinished" })]);
    // Another file waits for this one.
    expect(await refused(importFile(csv("Unit,Owner\n9,Zed Z\n")))).toMatchObject({ status: 409, reason: "unfinished" });

    state.fail = {};
    expect((await h.import!(ev({ form }))).counts).toMatchObject({ state: "done", homes: 5, owners: 6 });
    expect(made().units).toHaveLength(5);
    expect(made().members).toHaveLength(6);
    expect(made().links).toHaveLength(7);
  });

  it("Finish runs the recorded job", async () => {
    state.fail = { failCreate: "hoa_members" };
    await expect(importFile(payhoaFiveHomes())).rejects.toThrow("boom");
    state.fail = {};
    const id = state.db.setup_imports![0]!.id;
    expect((await h.finish!(ev({ params: { id }, body: { orgId: ORG } }))).counts).toMatchObject({ state: "done" });
    expect(made().links).toHaveLength(7);
    expect(made().units).toHaveLength(5);
  });
});

describe("Undo This Import", () => {
  it("removes what it made and nothing else", async () => {
    const before = state.db.hoa_members!.length;
    const res = await importFile(payhoaFiveHomes());
    expect(await undo(res.id)).toMatchObject({ undone: true });
    expect(state.db.hoa_units).toEqual([]);
    expect(state.db.hoa_member_units).toEqual([]);
    expect(state.db.hoa_members).toHaveLength(before);
    expect(state.db.setup_imports![0]).toMatchObject({ status: "undone", undone_by: ID.userAdmin });
    expect(ledger.at(-1)).toMatchObject({ event_type: "homes_import_undone" });
  });

  it("removes what an unfinished import made", async () => {
    state.fail = { failCreate: "hoa_member_units" };
    await expect(importFile(payhoaFiveHomes())).rejects.toThrow("boom");
    state.fail = {};
    await undo(state.db.setup_imports![0]!.id);
    expect(state.db.hoa_units).toEqual([]);
    expect(made().members).toEqual([]);
  });

  it("is refused once a charge exists", async () => {
    const res = await importFile(payhoaFiveHomes());
    state.db.payment_requests = [{ id: "c1", organization: ORG, unit: state.db.hoa_units![0]!.id, member: null }];
    expect(await refused(undo(res.id))).toMatchObject({ status: 409, reason: "import_in_use", message: expect.stringContaining("a charge") });
    expect(state.db.hoa_units).toHaveLength(5);
  });

  it("is refused once a launch kit gave an owner a pay link (5.5)", async () => {
    const res = await importFile(payhoaFiveHomes());
    state.db.pay_links = [{ id: "pl1", organization: ORG, member: made().members[0]!.id, revoked_at: null }];
    expect(await refused(undo(res.id))).toMatchObject({ status: 409, reason: "import_in_use", message: expect.stringContaining("a pay link") });
    expect(state.db.hoa_units).toHaveLength(5);
    state.db.pay_links[0]!.revoked_at = "2026-12-01T00:00:00Z";
    expect(await undo(res.id)).toMatchObject({ undone: true });
  });

  it("is refused once an owner signs in, is invited, or a later import changed them", async () => {
    const res = await importFile(payhoaFiveHomes());
    const owner = made().members[0]!;
    owner.user = "someone";
    expect(await refused(undo(res.id))).toMatchObject({ message: expect.stringContaining("signed in") });
    owner.user = null;
    state.db.hoa_invitations = [{ id: "i1", organization: ORG, email: "sam@example.com", unit: null }];
    expect(await refused(undo(res.id))).toMatchObject({ message: expect.stringContaining("an invitation") });
    state.db.hoa_invitations = [];
    await importFile(csv("Unit,Owner,Owner 1 Email,Phone\n102,Sam Ortiz,sam@example.com,3055550102\n"));
    state.db.setup_imports!.at(-1)!.date_created = "2026-11-16T00:00:00Z";
    expect(await refused(undo(res.id))).toMatchObject({ message: expect.stringContaining("a later import") });
  });
});

describe("the preview", () => {
  it("asks for columns it cannot find, and answers an unreadable file in words", async () => {
    expect(await preview(csv("Apartment,Who\n1,A B\n"))).toMatchObject({ state: "needs_map", missing: ["unit", "owner1"], samples: { Apartment: ["1"] } });
    expect(await preview(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0]))).toMatchObject({ state: "unreadable", message: "Save it as .xlsx or .csv and try again." });
    expect(state.db.setup_imports).toEqual([]);
  });

  it("gives the rows with a problem back as a file", async () => {
    const p = await preview(csv("Unit,Owner,Owner 1 Email\n1,A B,bad\n2,C D,\n"));
    expect(p.problemsCsv).toBe('Unit,Owner,Owner 1 Email,Problem\n1,A B,bad,"""bad"" is not an email address."');
  });

  it("the template is PayHOA's columns in order, then ours", async () => {
    const text = await h.template!(ev({ query: { orgId: ORG } }));
    expect(text.split("\n")[0].split(",").slice(0, 4)).toEqual(PAYHOA_HEADERS.slice(0, 4));
    expect((await preview(csv(text))).plan.counts).toMatchObject({ homesNew: 2, ownersNew: 3, rowsWithProblems: 0 });
  });
});
