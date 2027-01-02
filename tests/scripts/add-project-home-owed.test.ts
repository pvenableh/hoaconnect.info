/** The schema for what homes owe on a project: one server-only collection, deleted with its project or home. */
import { describe, expect, it } from "vitest";
import { PROJECT_HOME_OWED, runProjectHomeOwedFields } from "../../scripts/lib/project-home-owed-fields";

describe("add-project-home-owed", () => {
  it("only reads on a dry run, and makes the one collection", async () => {
    const methods: string[] = [];
    const existing = ["hoa_organizations", "hoa_projects", "hoa_units"];
    const api = async (path: string, init: { method?: string } = {}) => {
      methods.push(init.method ?? "GET");
      const route = path.split("?")[0];
      if (route === "/collections") return existing.map((collection) => ({ collection }));
      if (route === "/fields") return existing.map((collection) => ({ collection, field: "id", type: "uuid" }));
      return [];
    };
    const { changes } = await runProjectHomeOwedFields({ api: api as never, apply: false, log: () => {} });
    expect(new Set(methods)).toEqual(new Set(["GET"]));
    expect(changes).toContain("create collection project_home_owed (no policy)");
    expect(changes).toContain("create project_home_owed.owed (decimal, not null)");
  });
  it("goes with its project and its home", () => {
    const gone = PROJECT_HOME_OWED[0]!.fields().filter((f) => ["organization", "project", "unit"].includes(f.field)).map((f) => f.relation?.onDelete);
    expect(gone).toEqual(["CASCADE", "CASCADE", "CASCADE"]);
  });
});
