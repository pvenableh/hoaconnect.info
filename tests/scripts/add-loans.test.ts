/**
 * The loan schema script against an in-memory Directus: a dry run only reads,
 * one apply makes everything, a second finds nothing, a conflict stops the run
 * before any write, and no policy is made.
 */
import { describe, it, expect } from "vitest";
import { entryFor } from "#core/shared/export/collections";
import { runLoanFields, NEW_CHOICES, SERVER_ONLY_COLLECTIONS, type LoansApi } from "../../scripts/lib/loans-fields";

const EXISTING = ["hoa_organizations", "hoa_vendors", "finance_funds", "bank_accounts", "bank_transactions", "bank_row_lines", "ledger_lines", "payment_expenses"];

const listed = () =>
  NEW_CHOICES.map(({ collection, field }) => ({ collection, field, type: "string", meta: { options: { choices: [{ value: "other", text: "Other" }] } } }));

function fake(over: { fields?: any[]; permissions?: any[] } = {}) {
  const db = {
    collections: EXISTING.map((collection) => ({ collection })),
    fields: [...EXISTING.map((collection) => ({ collection, field: "id", type: "uuid" })), ...listed(), ...(over.fields ?? [])] as any[],
    relations: [] as any[],
    permissions: (over.permissions ?? []) as any[],
  };
  const calls: string[] = [];
  const api: LoansApi = async (path, init = {}) => {
    const method = init.method ?? "GET";
    const [route] = path.split("?");
    const body = init.body as any;
    calls.push(`${method} ${route}`);
    if (method === "GET") {
      if (route === "/policies") return [{ id: "p-root", name: "Administrator", admin_access: true }, { id: "p-admin", name: "HOA Admin", admin_access: false }];
      return structuredClone((db as any)[route!.slice(1)]);
    }
    const [, kind, a, b] = route!.split("/");
    if (kind === "collections") {
      db.collections.push({ collection: body.collection });
      db.fields.push({ collection: body.collection, field: "id", type: "uuid" });
    }
    if (kind === "fields" && method === "POST") db.fields.push({ ...body, collection: a });
    if (kind === "fields" && method === "PATCH") Object.assign(db.fields.find((f) => f.collection === a && f.field === b).meta, body.meta);
    if (kind === "relations") db.relations.push(body);
    return null;
  };
  const writes = () => calls.filter((c) => !c.startsWith("GET "));
  return { db, api, writes };
}

const run = (api: LoansApi, apply: boolean) => runLoanFields({ api, apply, log: () => {} });

describe("add-loans", () => {
  it("makes GET requests only on a dry run, and names what it would do", async () => {
    const { api, writes } = fake();
    const { changes } = await run(api, false);
    expect(writes()).toEqual([]);
    for (const collection of SERVER_ONLY_COLLECTIONS) expect(changes).toContain(`create collection ${collection} (no policy)`);
    expect(changes).toContain("create hoa_loans.title (string, not null)");
    expect(changes).toContain("create bank_row_lines.loan (uuid)");
    expect(changes).toContain("create ledger_lines.loan (uuid)");
    expect(changes).toContain('add choice loan_draw ("Loan draw"), loan_principal ("Loan principal") to bank_row_lines.kind (was other)');
    expect(changes).toContain('add choice loan_interest ("Loan interest") to payment_expenses.category (was other)');
  });

  it("applies once, then finds nothing to do, keeping the choices that were there", async () => {
    const { api, db, writes } = fake();
    await run(api, true);
    expect(db.collections.map((c) => c.collection)).toEqual(expect.arrayContaining([...SERVER_ONLY_COLLECTIONS]));
    expect(db.fields.find((f) => f.collection === "bank_transactions" && f.field === "match_kind").meta.options.choices.map((c: any) => c.value)).toEqual(["other", "loan"]);
    const made = writes().length;

    const again = await run(api, true);
    expect(again.changes).toEqual([]);
    expect(writes()).toHaveLength(made);
  });

  it("drops a loan's rows with it, keeps the rest, and will not let a loan's file be deleted", async () => {
    const { api, db } = fake();
    await run(api, true);
    const onDelete = (collection: string, field: string) => db.relations.find((r) => r.collection === collection && r.field === field)?.schema.on_delete;
    for (const collection of ["hoa_loan_terms", "hoa_loan_entries", "hoa_loan_files"]) expect(onDelete(collection, "loan")).toBe("CASCADE");
    expect(onDelete("hoa_loan_files", "file")).toBe("RESTRICT");
    for (const collection of ["bank_row_lines", "ledger_lines"]) expect(onDelete(collection, "loan")).toBe("SET NULL");
  });

  it("stops before any write when a field is there as another type", async () => {
    const { api, writes } = fake({ fields: [{ collection: "ledger_lines", field: "loan", type: "string" }] });
    await expect(run(api, true)).rejects.toThrow(/ledger_lines\.loan exists as "string", expected "uuid"/);
    expect(writes()).toEqual([]);
  });

  it("stops before any write when a list to add to is not there", async () => {
    const { api, db, writes } = fake();
    db.fields = db.fields.filter((f) => f.field !== "match_kind");
    await expect(run(api, true)).rejects.toThrow(/bank_transactions\.match_kind does not exist/);
    expect(writes()).toEqual([]);
  });

  it("makes no policy, and stops if a non-admin policy already names a new collection", async () => {
    const { api, writes } = fake();
    await run(api, true);
    expect(writes().some((w) => w.includes("/permissions") || w.includes("/policies"))).toBe(false);

    const held = fake({ permissions: [{ id: 9, policy: "p-admin", collection: "hoa_loans", action: "read" }] });
    await expect(run(held.api, true)).rejects.toThrow(/hoa_loans is server-only but HOA Admin has read on it \(permission #9\)/);
    expect(held.writes()).toEqual([]);
  });
});

describe("the export", () => {
  it("names all four new collections, scoped to the community, in the full copy only", () => {
    for (const collection of SERVER_ONLY_COLLECTIONS) {
      expect(entryFor(collection)).toMatchObject({ scope: { kind: "direct", field: "organization" }, tiers: ["full"] });
    }
  });
});
