/**
 * The PB.9a schema script against an in-memory Directus: a dry run only reads,
 * one apply makes the field and the choices, a second finds nothing to do, a
 * field there as another type stops the run before any write, and no policy
 * is made or changed.
 */
import { describe, it, expect } from "vitest";
import { runInstallmentFields, type InstallmentApi } from "../../scripts/lib/installment-fields";

const FREQ = ["monthly", "quarterly", "yearly", "once"].map((v) => ({ value: v, text: v }));

function fake(over: { fields?: any[]; permissions?: any[]; collections?: string[] } = {}) {
  const db = {
    collections: (over.collections ?? ["payment_schedules", "past_rates"]).map((collection) => ({ collection })),
    fields: [
      { collection: "payment_schedules", field: "id", type: "uuid" },
      { collection: "past_rates", field: "frequency", type: "string", meta: { interface: "select-dropdown", options: { choices: FREQ } } },
      ...(over.fields ?? []),
    ] as any[],
    permissions: (over.permissions ?? []) as any[],
  };
  const calls: string[] = [];
  const api: InstallmentApi = async (path, init = {}) => {
    const method = init.method ?? "GET";
    const [route] = path.split("?");
    const body = init.body as any;
    calls.push(`${method} ${route}`);
    if (method === "GET") {
      if (route === "/policies") return [{ id: "p-root", name: "Administrator", admin_access: true }, { id: "p-admin", name: "HOA Admin", admin_access: false }];
      return (db as any)[route!.slice(1)];
    }
    const [, kind, a, b] = route!.split("/");
    if (kind === "fields" && method === "POST") db.fields.push({ ...body, collection: a });
    if (kind === "fields" && method === "PATCH") db.fields.find((f) => f.collection === a && f.field === b).meta = { ...db.fields.find((f) => f.collection === a && f.field === b).meta, ...body.meta };
    return null;
  };
  const writes = () => calls.filter((c) => !c.startsWith("GET "));
  return { db, api, calls, writes };
}

const run = (api: InstallmentApi, apply: boolean, log: (l: string) => void = () => {}) => runInstallmentFields({ api, apply, log });

describe("add-installment-fields", () => {
  it("makes GET requests only on a dry run, and names what it would do", async () => {
    const { api, writes } = fake();
    const { changes } = await run(api, false);
    expect(writes()).toEqual([]);
    expect(changes).toEqual([
      "create payment_schedules.bill_monthly (boolean, not null, default false)",
      "add choice(s) quarterly_monthly, yearly_monthly to past_rates.frequency (was monthly, quarterly, yearly, once)",
    ]);
  });

  it("applies once, then finds nothing to do", async () => {
    const { api, db, writes } = fake();
    await run(api, true);
    const made = db.fields.find((f) => f.collection === "payment_schedules" && f.field === "bill_monthly");
    expect(made).toMatchObject({ type: "boolean", schema: { is_nullable: false, default_value: false } });
    const choices = db.fields.find((f) => f.collection === "past_rates" && f.field === "frequency").meta.options.choices.map((c: any) => c.value);
    expect(choices).toEqual(["monthly", "quarterly", "yearly", "once", "quarterly_monthly", "yearly_monthly"]);
    expect(writes()).toEqual(["POST /fields/payment_schedules", "PATCH /fields/past_rates/frequency", "POST /utils/cache/clear"]);

    const again = await run(api, true);
    expect(again.changes).toEqual([]);
    expect(writes()).toHaveLength(3);
  });

  it("stops before any write when the field is there as another type", async () => {
    const { api, writes } = fake({ fields: [{ collection: "payment_schedules", field: "bill_monthly", type: "string" }] });
    await expect(run(api, true)).rejects.toThrow(/bill_monthly exists as "string", expected "boolean"/);
    expect(writes()).toEqual([]);
  });

  it("stops when past_rates has not been made", async () => {
    const { api, db, writes } = fake();
    db.fields = db.fields.filter((f) => f.collection !== "past_rates");
    await expect(run(api, true)).rejects.toThrow(/past_rates.frequency does not exist/);
    expect(writes()).toEqual([]);
  });

  it("makes and changes no policy; a non-admin write rule is named, not touched", async () => {
    const lines: string[] = [];
    const { api, writes } = fake({ permissions: [{ id: 7, policy: "p-admin", collection: "payment_schedules", action: "update", fields: ["*"] }, { id: 8, policy: "p-root", collection: "payment_schedules", action: "update", fields: ["*"] }] });
    await run(api, true, (l) => lines.push(l));
    expect(writes().some((w) => w.includes("/permissions") || w.includes("/policies"))).toBe(false);
    expect(lines.some((l) => l.includes("HOA Admin has update on payment_schedules (#7)"))).toBe(true);
    expect(lines.some((l) => l.includes("#8"))).toBe(false);
  });
});
