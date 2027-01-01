/** The covered months schema script against an in-memory Directus: two dates, and nothing else. */
import { describe, expect, it } from "vitest";
import { runCoveredMonthsFields } from "../../scripts/lib/covered-months-fields";

const fake = () => {
  const fields: any[] = [{ collection: "payment_expenses", field: "id", type: "uuid" }];
  const writes: string[] = [];
  const api = async (path: string, init: any = {}) => {
    const route = path.split("?")[0]!;
    if ((init.method ?? "GET") === "GET") return route === "/collections" ? [{ collection: "payment_expenses" }] : route === "/fields" ? fields : [];
    writes.push(`${init.method} ${route}`);
    if (route.startsWith("/fields/")) fields.push({ ...init.body, collection: "payment_expenses" });
    return null;
  };
  return { api, writes };
};

describe("add-covered-months", () => {
  it("writes nothing in a dry run, two fields on apply, and nothing the second time", async () => {
    const { api, writes } = fake();
    const run = (apply: boolean) => runCoveredMonthsFields({ api, apply, log: () => {} });
    expect((await run(false)).changes).toHaveLength(2);
    expect(writes).toEqual([]);
    await run(true);
    expect(writes).toEqual(["POST /fields/payment_expenses", "POST /fields/payment_expenses", "POST /utils/cache/clear"]);
    expect((await run(true)).changes).toEqual([]);
  });
});
