/**
 * Entering and changing an expense, moved off the admin's own Directus token
 * (core/shared/expenses/expense-writes.ts): the HOA Admin rules checked only
 * the row's own `organization`, so through the API an admin could name
 * another community's project, or another community's file as the receipt,
 * which the asset proxy then served to them as theirs.
 *
 *   POST  /api/org/expenses        money:enter: an admin, every board seat, a
 *                                  manager with the projects grant
 *   PATCH /api/org/expenses/[id]   the same (docs/spec-money-approvals.md)
 *
 * The admin persona is an admin of ORG only; OTHER is a community they are
 * not an admin of. `filesOutsideOrg` passes ID.fileOk only (the fixture).
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { ID, ORG, OTHER, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { editPlan, expenseActions, expenseCommunity, voidsAtOnce } from "#core/shared/expenses/expense-writes";
import { stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const X = {
  projectOther: uuid(801),
  expense: uuid(811),
  expensePaid: uuid(812),
  expenseOther: uuid(813),
  expenseStraddle: uuid(814),
  myUpload: uuid(821),
  myFiled: uuid(822),
  theirUpload: uuid(823),
  managerUpload: uuid(824),
  colleagueReceipt: uuid(825),
  fundOp: uuid(841),
  fundRes: uuid(842),
  fundClosed: uuid(843),
  fundTheirs: uuid(844),
};

const V = { green: uuid(951), other: uuid(952), archived: uuid(953), theirs: uuid(954) };

function db(): Db {
  const base = seed();
  return {
    ...base,
    hoa_projects: [...base.hoa_projects!, { id: X.projectOther, organization: OTHER, title: "Their pool" }],
    directus_files: [
      ...base.directus_files!,
      // Where POST /api/org/expenses/receipt puts a receipt: the caller's, in no folder.
      { id: X.myUpload, uploaded_by: ID.userAdmin, folder: null, type: "application/pdf" },
      { id: X.myFiled, uploaded_by: ID.userAdmin, folder: uuid(830), type: "application/pdf" },
      { id: X.theirUpload, uploaded_by: ID.userBob, folder: null, type: "application/pdf" },
      { id: X.managerUpload, uploaded_by: PERSONAS.manager.userId, folder: null, type: "image/jpeg" },
      { id: X.colleagueReceipt, uploaded_by: uuid(8), folder: null, type: "application/pdf" },
    ],
    finance_funds: [
      { id: X.fundOp, organization: ORG, name: "Operating", kind: "operating", status: "active" },
      { id: X.fundRes, organization: ORG, name: "Reserve", kind: "reserve", status: "active" },
      { id: X.fundClosed, organization: ORG, name: "Old pool", kind: "other", status: "closed" },
      { id: X.fundTheirs, organization: OTHER, name: "Reserve", kind: "reserve", status: "active" },
    ],
    hoa_vendors: [
      { id: V.green, organization: ORG, company: "GreenCo", category: "landscaping", status: "active" },
      { id: V.other, organization: ORG, company: "Acme Roofing", category: "other", status: "active" },
      { id: V.archived, organization: ORG, company: "Old Co", category: "other", status: "archived" },
      { id: V.theirs, organization: OTHER, company: "Their Co", category: "other", status: "active" },
    ],
    payment_expenses: [
      { id: X.expense, organization: ORG, title: "Gutters", amount: 400, status: "draft", project: ID.project, receipt: X.colleagueReceipt },
      { id: X.expensePaid, organization: ORG, title: "Insurance", amount: 9000, status: "paid", paid_date: "2026-10-01", project: null, receipt: null },
      { id: X.expenseOther, organization: OTHER, title: "Theirs", amount: 10, status: "draft", project: X.projectOther, receipt: ID.fileElsewhere },
      // Its own organization says ORG, its project is OTHER's: no one's to edit here.
      { id: X.expenseStraddle, organization: ORG, title: "Odd", amount: 5, status: "draft", project: X.projectOther, receipt: null },
    ],
  };
}

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
let post: (e: any) => Promise<any>;
let patch: (e: any) => Promise<any>;
let cap: Awaited<ReturnType<typeof stubMoney>>;

const as = (who: Who) => (state.who = who);
const writes = () => fake.calls.filter((c) => !c.op.startsWith("read"));
const expenses = () => state.db.payment_expenses!;
const row = (id: string) => expenses().find((e) => e.id === id);

const NEW = { title: "Landscaping — November", vendor_ref: V.green, category: "landscaping", amount: 1250.5, expense_date: "2026-11-14" };
const CREATE = { orgId: ORG, expense: NEW };
const PATCH = { orgId: ORG, patch: { amount: 425 } };
const patchOf = (id: string, body: Record<string, unknown> = PATCH) => ev({ params: { id }, body });

beforeAll(async () => {
  fake = stubGlobals(state);
  vi.stubGlobal("requireModule", async () => undefined);
  vi.stubGlobal("fundsOnFor", async () => true);
  // An admin of ORG only; a manager whose projects grant is for ORG only.
  // An admin of ORG only; a manager whose projects grant is for ORG only; a seat's office in ORG.
  cap = await stubMoney(state);
  vi.stubGlobal("resolveFund", (await import("#core/server/utils/funds")).resolveFund);
  post = (await import("#core/server/api/org/expenses/index.post")).default;
  patch = (await import("#core/server/api/org/expenses/[id].patch")).default;
});

beforeEach(() => {
  state.db = db();
  as(PERSONAS.admin);
  fake.reset();
  cap.ledger.length = 0;
});

describe("who may call", () => {
  it("401 signed out; 403 for a resident, a manager without the projects grant, and another community's admin", async () => {
    as(PERSONAS.nobody);
    await expect(post(ev({ body: CREATE }))).rejects.toMatchObject({ statusCode: 401 });
    await expect(patch(patchOf(X.expense))).rejects.toMatchObject({ statusCode: 401 });
    for (const who of [PERSONAS.owner, PERSONAS.editor]) {
      as(who);
      await expect(post(ev({ body: CREATE }))).rejects.toMatchObject({ statusCode: 403 });
      await expect(patch(patchOf(X.expense))).rejects.toMatchObject({ statusCode: 403 });
    }
    as(PERSONAS.admin);
    await expect(post(ev({ body: { ...CREATE, orgId: OTHER } }))).rejects.toMatchObject({ statusCode: 403 });
    await expect(patch(patchOf(X.expenseOther, { ...PATCH, orgId: OTHER }))).rejects.toMatchObject({ statusCode: 403 });
    expect(writes()).toHaveLength(0);
  });

  it("lets a board seat enter and change an expense (money:enter, docs/spec-money-approvals.md)", async () => {
    as(PERSONAS.board);
    const made = await post(ev({ body: CREATE }));
    expect(row(made.id)).toMatchObject({ organization: ORG, status: "draft", entered_by: PERSONAS.board.userId });
    await patch(patchOf(made.id));
    expect(row(made.id)).toMatchObject({ amount: 425 });
  });

  it("lets a manager with the projects grant enter and change an expense, with their own receipt", async () => {
    as(PERSONAS.manager);
    const made = await post(ev({ body: { ...CREATE, expense: { ...NEW, receipt: X.managerUpload } } }));
    expect(row(made.id)).toMatchObject({ organization: ORG, receipt: X.managerUpload });
    await patch(patchOf(X.expense));
    expect(row(X.expense)).toMatchObject({ amount: 425 });
  });
});

describe("the fund an expense is paid from (docs/spec-funds.md §4)", () => {
  it("takes an open fund of the community on entering, and none reads as Operating", async () => {
    const made = await post(ev({ body: { ...CREATE, expense: { ...NEW, fund: X.fundRes } } }));
    expect(row(made.id)).toMatchObject({ fund: X.fundRes });
    const plain = await post(ev({ body: CREATE }));
    expect(row(plain.id)!.fund ?? null).toBeNull();
  });

  it("refuses a closed fund, another community's fund and one that does not exist, on entering", async () => {
    for (const fund of [X.fundClosed, X.fundTheirs, uuid(899)]) {
      await expect(post(ev({ body: { ...CREATE, expense: { ...NEW, fund } } }))).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(writes()).toHaveLength(0);
  });

  it("moves an expense to an open fund, refuses a closed or foreign one, and clears it", async () => {
    await patch(patchOf(X.expense, { orgId: ORG, patch: { fund: X.fundRes } }));
    expect(row(X.expense)).toMatchObject({ fund: X.fundRes });
    for (const fund of [X.fundClosed, X.fundTheirs]) {
      await expect(patch(patchOf(X.expense, { orgId: ORG, patch: { fund } }))).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(row(X.expense)).toMatchObject({ fund: X.fundRes });
    await patch(patchOf(X.expense, { orgId: ORG, patch: { fund: null } }));
    expect(row(X.expense)!.fund).toBeNull();
  });

  it("lets an expense keep a fund that has since closed while its other fields change", async () => {
    row(X.expense)!.fund = X.fundClosed;
    await patch(patchOf(X.expense, { orgId: ORG, patch: { fund: X.fundClosed, notes: "Still the pool" } }));
    expect(row(X.expense)).toMatchObject({ fund: X.fundClosed, notes: "Still the pool" });
  });

  it("leaves a paid expense in its fund: only notes and receipt change", async () => {
    await expect(patch(patchOf(X.expensePaid, { orgId: ORG, patch: { fund: X.fundRes } }))).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("POST /api/org/expenses", () => {
  it("enters an expense in the community as a draft, by whoever entered it, and returns it with its id", async () => {
    const made = await post(ev({ body: CREATE }));
    expect(made).toMatchObject({ id: expect.any(String), amount: 1250.5 });
    expect(row(made.id)).toMatchObject({ ...NEW, organization: ORG, status: "draft", entered_by: ID.userAdmin });
  });

  it("takes a project of the community's, and a receipt of its own or one the admin uploaded and filed nowhere", async () => {
    for (const receipt of [ID.fileOk, X.myUpload]) {
      const made = await post(ev({ body: { ...CREATE, expense: { ...NEW, project: ID.project, receipt } } }));
      expect(row(made.id)).toMatchObject({ project: ID.project, receipt });
    }
  });

  it("refuses another community's project or file, a filed upload, and someone else's loose upload", async () => {
    await expect(post(ev({ body: { ...CREATE, expense: { ...NEW, project: X.projectOther } } }))).rejects.toMatchObject({
      statusCode: 400,
      message: "That project isn't in this community.",
    });
    await expect(post(ev({ body: { ...CREATE, expense: { ...NEW, project: uuid(899) } } }))).rejects.toMatchObject({ statusCode: 400 });
    for (const receipt of [ID.fileElsewhere, X.myFiled, X.theirUpload, X.managerUpload]) {
      await expect(post(ev({ body: { ...CREATE, expense: { ...NEW, receipt } } }))).rejects.toMatchObject({
        statusCode: 403,
        message: "That receipt isn't one of this community's files.",
      });
    }
    expect(writes()).toHaveLength(0);
  });

  it("takes no status, community, field or value of the caller's choosing", async () => {
    for (const expense of [
      { ...NEW, status: "paid" },
      { ...NEW, status: "approved" },
      { ...NEW, paid_date: "2026-11-01" },
      { ...NEW, entered_by: ID.userBob },
      { ...NEW, organization: OTHER },
      { ...NEW, id: uuid(898) },
      { ...NEW, project: { id: X.projectOther } },
      { ...NEW, receipt: { id: ID.fileElsewhere } },
      { ...NEW, receipt: "not-a-file" },
      { ...NEW, amount: -5 },
      { ...NEW, amount: 0 },
      { ...NEW, amount: "1250.50" },
      { ...NEW, category: "bribes" },
      { ...NEW, expense_date: "last Tuesday" },
      { ...NEW, title: "  " },
      { vendor: "GreenCo", amount: 10 },
    ]) {
      await expect(post(ev({ body: { ...CREATE, expense } }))).rejects.toMatchObject({ statusCode: 400 });
    }
    await expect(post(ev({ body: { ...CREATE, organization: OTHER } }))).rejects.toMatchObject({ statusCode: 400 });
    expect(writes()).toHaveLength(0);
  });
});

describe("PATCH /api/org/expenses/[id]", () => {
  it("changes a draft, its project and its receipt", async () => {
    const res = await patch(patchOf(X.expense, { ...PATCH, patch: { amount: 425, title: "Gutters (east)", project: null, receipt: X.myUpload } }));
    expect(res).toMatchObject({ id: X.expense, amount: 425 });
    expect(row(X.expense)).toMatchObject({ organization: ORG, amount: 425, title: "Gutters (east)", project: null, receipt: X.myUpload, status: "draft" });
  });

  it("keeps the receipt the expense already has, whoever uploaded it", async () => {
    // The form sends the receipt back on every save; a colleague's upload stays the expense's own.
    await patch(patchOf(X.expense, { ...PATCH, patch: { amount: 430, receipt: X.colleagueReceipt } }));
    expect(row(X.expense)).toMatchObject({ amount: 430, receipt: X.colleagueReceipt });
  });

  it("refuses another community's expense, one that straddles two, and one that doesn't exist", async () => {
    for (const id of [X.expenseOther, X.expenseStraddle, uuid(897)]) {
      await expect(patch(patchOf(id))).rejects.toMatchObject({ statusCode: 404, message: "No such expense in this community." });
    }
    expect(writes()).toHaveLength(0);
  });

  it("refuses another community's project or file, and someone else's loose upload", async () => {
    await expect(patch(patchOf(X.expense, { ...PATCH, patch: { project: X.projectOther } }))).rejects.toMatchObject({ statusCode: 400 });
    for (const receipt of [ID.fileElsewhere, X.myFiled, X.theirUpload]) {
      await expect(patch(patchOf(X.expense, { ...PATCH, patch: { receipt } }))).rejects.toMatchObject({
        statusCode: 403,
        message: "That receipt isn't one of this community's files.",
      });
    }
    expect(writes()).toHaveLength(0);
  });

  it("never takes a status, and changes only the notes and receipt of one already paid", async () => {
    await expect(patch(patchOf(X.expense, { ...PATCH, patch: { status: "paid" } }))).rejects.toMatchObject({ statusCode: 400 });
    expect(row(X.expense)!.status).toBe("draft");
    await patch(patchOf(X.expensePaid, { orgId: ORG, patch: { notes: "Policy #4471" } }));
    expect(row(X.expensePaid)).toMatchObject({ status: "paid", notes: "Policy #4471", paid_date: "2026-10-01" });
    await expect(patch(patchOf(X.expensePaid, { orgId: ORG, patch: { amount: 9100 } }))).rejects.toMatchObject({ statusCode: 400 });
  });

  it("will not move an expense to another community, and needs something to change", async () => {
    for (const p of [{ organization: OTHER }, { id: uuid(896) }, { project: { id: X.projectOther } }, {}]) {
      await expect(patch(patchOf(X.expense, { ...PATCH, patch: p }))).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(writes()).toHaveLength(0);
  });
});

describe("the pure checks", () => {
  it("expenseCommunity: its own community, and its project's when it names one, must agree", () => {
    expect(expenseCommunity({ organization: ORG, project: null })).toBe(ORG);
    expect(expenseCommunity({ organization: { id: ORG }, project: { organization: ORG } })).toBe(ORG);
    expect(expenseCommunity({ organization: ORG, project: { organization: OTHER } })).toBeNull();
    expect(expenseCommunity({ organization: null, project: { organization: ORG } })).toBeNull();
  });

  it("editPlan: amount, vendor and title reshape once decided, amend before; a paid one keeps all but notes and receipt", () => {
    const current = { amount: "400.00", vendor: "Acme", title: "Gutters", notes: null, project: { id: "p1" }, expense_date: "2026-11-01T00:00:00" };
    expect(editPlan("draft", current, { amount: 500 })).toEqual({ changed: ["amount"], refusal: null, newRound: false, amendsRound: false });
    expect(editPlan("submitted", current, { amount: 400, notes: "n" })).toEqual({ changed: ["notes"], refusal: null, newRound: false, amendsRound: false });
    expect(editPlan("submitted", current, { title: "Gutters (east)" })).toMatchObject({ newRound: false, amendsRound: true });
    expect(editPlan("submitted", current, { title: "Gutters (east)" }, 1)).toMatchObject({ newRound: true, amendsRound: false });
    for (const k of ["amount", "vendor", "title"]) {
      expect(editPlan("approved", current, { [k]: k === "amount" ? 401 : "Other" }).newRound, k).toBe(true);
    }
    expect(editPlan("submitted", current, { project: "p1", expense_date: "2026-11-01" }).changed).toEqual([]);
    expect(editPlan("paid", current, { notes: "n" }).refusal).toBeNull();
    expect(editPlan("paid", current, { amount: 1 }).refusal).toMatch(/void it and enter it again/);
    expect(editPlan("void", current, { notes: "n" }).refusal).toMatch(/voided/);
  });

  it("expenseActions: nothing without money:enter; delete and void-at-once only for the enterer or an admin", () => {
    const seat = { userId: "u-seat", isAdmin: false, canEnter: true };
    const facts = (status: string, over: Record<string, unknown> = {}) => ({ status, enteredBy: "u-dee", decisions: 0, voidPending: false, ...over });
    expect(expenseActions(facts("draft"), { ...seat, canEnter: false })).toEqual([]);
    expect(expenseActions(facts("draft"), seat)).toEqual(["edit", "submit"]);
    expect(expenseActions(facts("draft"), { ...seat, userId: "u-dee" })).toEqual(["edit", "submit", "delete"]);
    expect(expenseActions(facts("submitted"), { ...seat, isAdmin: true })).toEqual(["edit", "pay", "void"]);
    expect(expenseActions(facts("submitted", { decisions: 1 }), seat)).toEqual(["edit", "pay", "ask_void"]);
    expect(expenseActions(facts("approved", { voidPending: true }), seat)).toEqual(["edit", "pay"]);
    expect(expenseActions(facts("paid"), seat)).toEqual(["edit", "ask_void"]);
    expect(expenseActions(facts("void"), seat)).toEqual([]);
    expect(voidsAtOnce("submitted", 0)).toBe(true);
    expect(voidsAtOnce("submitted", 1)).toBe(false);
    expect(voidsAtOnce("paid", 0)).toBe(false);
  });
});


describe("re-tagging and the vendor directory (docs/plan-finance-dashboard.md §4a)", () => {
  it("re-tags a paid expense: its category and vendor change, one Ledger line, no approval round, money untouched", async () => {
    const before = { ...row(X.expensePaid) };
    const res = await patch(patchOf(X.expensePaid, { orgId: ORG, patch: { category: "insurance", vendor_ref: V.other } }));
    expect(res).toMatchObject({ category: "insurance", vendor_ref: V.other, vendor: "Acme Roofing", status: "paid", recorded: true });
    expect(row(X.expensePaid)).toMatchObject({ amount: before.amount, paid_date: before.paid_date, status: "paid", category: "insurance", vendor: "Acme Roofing" });
    expect(state.db.money_approvals ?? []).toHaveLength(0);
    expect(cap.ledger).toHaveLength(1);
    expect(cap.ledger[0]).toMatchObject({ event_type: "expense_retagged", visibility: "board" });
    expect(cap.ledger[0].summary).toMatch(/category from Other to Insurance/);
    expect(cap.ledger[0].summary).toMatch(/vendor from none to Acme Roofing/);
  });

  it("lets a board seat re-tag, and writes nothing when nothing changed", async () => {
    as(PERSONAS.board);
    await patch(patchOf(X.expensePaid, { orgId: ORG, patch: { category: "utilities" } }));
    expect(cap.ledger).toHaveLength(1);
    cap.ledger.length = 0;
    const again = await patch(patchOf(X.expensePaid, { orgId: ORG, patch: { category: "utilities" } }));
    expect(again.status).toBe("paid");
    expect(cap.ledger).toHaveLength(0);
  });

  it("keeps a paid expense's amount, fund and dates locked", async () => {
    for (const change of [{ amount: 1 }, { fund: X.fundRes }, { expense_date: "2026-01-01" }, { title: "New" }]) {
      await expect(patch(patchOf(X.expensePaid, { orgId: ORG, patch: { category: "utilities", ...change } }))).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(row(X.expensePaid)!.category).toBeUndefined();
  });

  it("will not save a vendor outside the directory: typed text, another community's, an archived one", async () => {
    await expect(post(ev({ body: { ...CREATE, expense: { ...NEW, vendor_ref: undefined, vendor: "GreenCo" } } }))).rejects.toMatchObject({ data: { reason: "vendor_not_in_directory" } });
    for (const vendor_ref of [V.theirs, V.archived, uuid(999)]) {
      await expect(post(ev({ body: { ...CREATE, expense: { ...NEW, vendor_ref } } }))).rejects.toMatchObject({ statusCode: 400 });
      await expect(patch(patchOf(X.expensePaid, { orgId: ORG, patch: { vendor_ref } }))).rejects.toMatchObject({ statusCode: 400 });
    }
    await expect(patch(patchOf(X.expense, { orgId: ORG, patch: { vendor: "Typed Co" } }))).rejects.toMatchObject({ data: { reason: "vendor_not_in_directory" } });
    expect(row(X.expensePaid)!.vendor_ref).toBeUndefined();
  });

  it("saves the directory vendor's name as the expense's vendor, so readers of the text still work", async () => {
    const made = await post(ev({ body: CREATE }));
    expect(made).toMatchObject({ vendor_ref: V.green, vendor: "GreenCo" });
  });
});

describe("the months an expense covers (docs/spec-finance-dashboard.md §9)", () => {
  const ready = async (on: boolean) => {
    const graphql = await import("#core/server/utils/directus-graphql");
    vi.spyOn(graphql, "liveFieldsOf").mockImplementation((_c: string, fields: readonly string[]) => (on ? [...fields] : []));
  };
  const dates = { covers_from: "2026-10-01", covers_to: "2028-09-30" };

  it("are saved on a paid expense, with its money untouched", async () => {
    await ready(true);
    await patch(patchOf(X.expensePaid, { orgId: ORG, patch: dates }));
    expect(row(X.expensePaid)).toMatchObject({ ...dates, amount: 9000, status: "paid", paid_date: "2026-10-01" });
  });
  it("are refused until the fields exist, and when they are not two months or more in order", async () => {
    await ready(false);
    await expect(patch(patchOf(X.expensePaid, { orgId: ORG, patch: dates }))).rejects.toMatchObject({ statusCode: 409 });
    await ready(true);
    await expect(patch(patchOf(X.expensePaid, { orgId: ORG, patch: { covers_from: "2026-10-01", covers_to: "2026-10-31" } }))).rejects.toMatchObject({ statusCode: 400 });
    await expect(patch(patchOf(X.expensePaid, { orgId: ORG, patch: { covers_from: "2026-10-01" } }))).rejects.toMatchObject({ statusCode: 400 });
  });
});
