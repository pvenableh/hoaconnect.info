/**
 * The YP.4 schema script against an in-memory Directus: a dry run only reads,
 * one apply makes the one field, a second finds nothing to do, no row or policy
 * is written, and the preflight stops before any write.
 */
import { describe, it, expect } from "vitest";
import { runSharedThroughField, type SharedThroughApi } from "../../scripts/lib/shared-through-field";

const year = (id: string, state: string) => ({ id, year: 2026, source: "statements", state, organization: { id: "o1", name: "Test" } });

function fake(over: { collections?: string[]; fields?: any[]; permissions?: any[]; years?: any[] } = {}) {
  const fields: any[] = [{ field: "id", type: "uuid" }, ...(over.fields ?? [])];
  const calls: string[] = [];
  const bodies: any[] = [];
  const api: SharedThroughApi = async (path, init = {}) => {
    const method = init.method ?? "GET";
    const [route] = path.split("?");
    calls.push(`${method} ${route}`);
    if (method === "POST") {
      if (route === "/fields/past_years") {
        fields.push(init.body);
        bodies.push(init.body);
      }
      return null;
    }
    if (route === "/collections") return (over.collections ?? ["past_years"]).map((collection) => ({ collection }));
    if (route === "/fields/past_years") return fields;
    if (route === "/policies") return [{ id: "p-admin", admin_access: true }, { id: "p-member", admin_access: false }];
    if (route === "/permissions") return over.permissions ?? [];
    if (route === "/items/past_years") return over.years ?? [];
    throw new Error(`unexpected ${method} ${route}`);
  };
  return { api, calls, bodies };
}

const run = (api: SharedThroughApi, apply: boolean) => runSharedThroughField({ api, apply, log: () => {} });
const writes = (calls: string[]) => calls.filter((c) => !c.startsWith("GET"));

describe("add-shared-through", () => {
  it("dry run reads only and names the one change", async () => {
    const f = fake();
    const res = await run(f.api, false);
    expect(res.changes).toEqual(["create past_years.shared_through (string 7, nullable, default null)"]);
    expect(writes(f.calls)).toEqual([]);
  });

  it("apply makes the field once, and a second run changes nothing", async () => {
    const f = fake({ years: [year("y1", "closed")] });
    await run(f.api, true);
    expect(f.bodies).toEqual([expect.objectContaining({ field: "shared_through", type: "string", schema: { is_nullable: true, max_length: 7, default_value: null } })]);
    expect(writes(f.calls)).toEqual(["POST /fields/past_years", "POST /utils/cache/clear"]);
    f.calls.length = 0;
    const again = await run(f.api, true);
    expect(again.changes).toEqual([]);
    expect(writes(f.calls)).toEqual([]);
  });

  it("lists the years shared but not closed", async () => {
    const res = await run(fake({ years: [year("y1", "closed"), year("y2", "working")] }).api, false);
    expect(res.shared).toHaveLength(2);
    expect(res.sharedNotClosed.map((y) => y.id)).toEqual(["y2"]);
  });

  it("stops before any write", async () => {
    const cases = [
      fake({ collections: [] }),
      fake({ fields: [{ field: "shared_through", type: "date" }] }),
      fake({ fields: [{ field: "shared_through", type: "string", schema: { max_length: 255 } }] }),
      fake({ permissions: [{ id: 1, policy: "p-member", action: "read" }] }),
    ];
    for (const f of cases) {
      await expect(run(f.api, true)).rejects.toThrow(/Stopped, nothing written/);
      expect(writes(f.calls)).toEqual([]);
    }
  });

  it("allows an admin policy's rule", async () => {
    const res = await run(fake({ permissions: [{ id: 2, policy: "p-admin", action: "read" }] }).api, false);
    expect(res.changes).toHaveLength(1);
  });
});
