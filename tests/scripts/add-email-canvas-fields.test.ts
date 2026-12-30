/** The H1 schema script against an in-memory Directus: a dry run only reads, an apply makes two fields once. */
import { describe, expect, it } from "vitest";
import { runEmailCanvasFields, type EmailCanvasApi } from "../../scripts/lib/email-canvas-fields";

function fake(over: { collections?: string[]; existing?: any; permissions?: any[] } = {}) {
  const fields: Record<string, any[]> = {
    hoa_emails: over.existing ? [over.existing] : [],
    hoa_email_templates: [],
  };
  const writes: string[] = [];
  const api: EmailCanvasApi = async (path, init = {}) => {
    const route = path.split("?")[0]!;
    const collection = route.replace("/fields/", "");
    if (init.method === "POST") {
      writes.push(route);
      if (route.startsWith("/fields/")) fields[collection]!.push(init.body);
      return null;
    }
    if (route === "/collections") return (over.collections ?? Object.keys(fields)).map((c) => ({ collection: c }));
    if (route === "/permissions") return over.permissions ?? [];
    return fields[collection];
  };
  return { api, writes };
}
const run = (api: EmailCanvasApi, apply: boolean) => runEmailCanvasFields({ api, apply, log: () => {} });

describe("add-email-canvas-fields", () => {
  it("a dry run writes nothing and names both fields", async () => {
    const f = fake();
    expect((await run(f.api, false)).changes).toHaveLength(2);
    expect(f.writes).toEqual([]);
  });

  it("an apply makes them once", async () => {
    const f = fake();
    await run(f.api, true);
    expect(f.writes).toEqual(["/fields/hoa_emails", "/fields/hoa_email_templates", "/utils/cache/clear"]);
    expect((await run(f.api, true)).changes).toEqual([]);
    expect(f.writes).toHaveLength(3);
  });

  it("stops before any write on a missing collection or another type", async () => {
    for (const f of [fake({ collections: ["hoa_emails"] }), fake({ existing: { field: "builder_canvas", type: "text" } })]) {
      await expect(run(f.api, true)).rejects.toThrow(/nothing written/);
      expect(f.writes).toEqual([]);
    }
  });

  it("names the permission rows that would not cover the field", async () => {
    const f = fake({
      permissions: [
        { id: 1, collection: "hoa_emails", action: "read", fields: ["*"] },
        { id: 2, collection: "hoa_email_templates", action: "create", fields: ["name"] },
      ],
    });
    expect((await run(f.api, false)).narrowPermissions).toEqual([2]);
  });
});
