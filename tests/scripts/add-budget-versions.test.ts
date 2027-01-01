/** The budget versions schema script against an in-memory Directus: one list, and nothing else. */
import { describe, expect, it } from "vitest";
import { runBudgetVersionsFields } from "../../scripts/lib/budget-versions-fields";

const fake = () => {
  const fields: any[] = [{ collection: "budgets", field: "id", type: "uuid" }];
  const writes: string[] = [];
  const api = async (path: string, init: any = {}) => {
    const route = path.split("?")[0]!;
    if ((init.method ?? "GET") === "GET") return route === "/collections" ? [{ collection: "budgets" }] : route === "/fields" ? fields : [];
    writes.push(`${init.method} ${route}`);
    if (route.startsWith("/fields/")) fields.push({ ...init.body, collection: "budgets" });
    return null;
  };
  return { api, writes };
};

describe("add-budget-versions", () => {
  it("writes nothing in a dry run, one field on apply, and nothing the second time", async () => {
    const { api, writes } = fake();
    const run = (apply: boolean) => runBudgetVersionsFields({ api, apply, log: () => {} });
    expect((await run(false)).changes).toHaveLength(1);
    expect(writes).toEqual([]);
    await run(true);
    expect(writes).toEqual(["POST /fields/budgets", "POST /utils/cache/clear"]);
    expect((await run(true)).changes).toEqual([]);
  });
});
